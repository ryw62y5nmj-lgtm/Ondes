/* Ondes — séparation IA en 4 pistes (voix, batterie, basse, autres), EXPÉRIMENTAL, réservée au compte administrateur.
   Modèle HTDemucs (Meta, licence MIT) exporté en ONNX par demucs-web (licence MIT, copie dans vendor/demucs-web),
   exécuté par ONNX Runtime Web sur la carte graphique (WebGPU) ou, à défaut, sur le processeur (un seul fil : pas besoin d'isolation d'origine).
   Le modèle (~172 Mo) est téléchargé une fois puis gardé dans le cache de l'appareil. */
import {DemucsProcessor,CONSTANTS} from './vendor/demucs-web/index.js';

const ORT_VER='1.31.1',ORT_BASE='https://cdn.jsdelivr.net/npm/onnxruntime-web@'+ORT_VER+'/dist/';
const MODEL_URL=CONSTANTS.DEFAULT_MODEL_URL,CACHE='ondes-modeles-v1',SR=CONSTANTS.SAMPLE_RATE;
let proc=null,loading=null;
export const info={backend:null,loadMs:null,status:'non chargé',native:false,thermal:null,cloud:null};

// Dans l'application iPhone / Android (Capacitor), la séparation passe par le module natif « OndesStems » : le calcul se fait dans
// l'application elle-même (ONNX Runtime natif, Core ML sur iPhone), hors de la page web, ce qui évite la fermeture de Safari par manque de mémoire.
// Le site n'embarque pas @capacitor/core : on utilise directement l'objet que l'application injecte dans la page
// (Capacitor.Plugins.OndesStems, dont les méthodes passent par nativePromise). registerPlugin n'existe qu'avec @capacitor/core.
const IN_APP=(()=>{try{return !!window.Capacitor?.isNativePlatform?.()}catch{return false}})();
const NATIVE=(()=>{try{if(!IN_APP)return null;const C=window.Capacitor,P=C.Plugins?.OndesStems;
  if(P&&typeof P.separate==='function'&&typeof P.prepare==='function')return P;
  return typeof C.registerPlugin==='function'?C.registerPlugin('OndesStems'):null}catch{return null}})();
export const isNative=!!NATIVE;
const toB64=(L,R)=>{const n=L.length,v=new DataView(new ArrayBuffer(n*4));
  for(let i=0;i<n;i++){v.setInt16(4*i,Math.max(-32768,Math.min(32767,Math.round(L[i]*32768))),true);v.setInt16(4*i+2,Math.max(-32768,Math.min(32767,Math.round(R[i]*32768))),true)}
  const u=new Uint8Array(v.buffer);let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s)};
const fromB64=b=>{const s=atob(b),n=s.length>>2,L=new Float32Array(n),R=new Float32Array(n);
  for(let i=0;i<n;i++){const o=4*i,l=(s.charCodeAt(o)|(s.charCodeAt(o+1)<<8))<<16>>16,r=(s.charCodeAt(o+2)|(s.charCodeAt(o+3)<<8))<<16>>16;L[i]=l/32768;R[i]=r/32768}
  return [L,R]};
let nativeStatus=null;
const memTxt=e=>e&&e.memMB>=0?' · mémoire libre '+e.memMB+' Mo':'';
if(NATIVE)NATIVE.addListener('progress',e=>(e&&e.thermal!=null&&(info.thermal=e.thermal),nativeStatus?.(e.phase==='download'?'Téléchargement du modèle IA : '+Math.round(100*e.value)+' %'+memTxt(e)
  :'Séparation IA : '+(e.segments?'tranche '+e.segment+'/'+e.segments+' · ':'')+Math.min(100,Math.round(100*e.value))+' %'+memTxt(e))));

// Une seule copie du modèle en mémoire : le téléchargement remplit directement un tableau de la bonne taille (Safari sur iPhone ferme la page
// au-delà d'environ 1 Go ; l'ancienne version gardait jusqu'à 3 copies de 172 Mo). La mise en cache se fait ensuite, par un second
// téléchargement écrit directement sur le disque, sans passer par la mémoire de la page.
async function modelBuffer(onStatus){
  let cached=false;
  try{const c=await caches.open(CACHE),hit=await c.match(MODEL_URL);if(hit){cached=true;onStatus?.('Modèle IA trouvé sur l’appareil');return {buf:await hit.arrayBuffer(),cached}}}catch{}
  const res=await fetch(MODEL_URL);if(!res.ok)throw new Error('téléchargement du modèle refusé ('+res.status+')');
  const total=+res.headers.get('Content-Length')||0;
  if(!total||!res.body){onStatus?.('Téléchargement du modèle IA…');return {buf:await res.arrayBuffer(),cached}}
  const buf=new Uint8Array(total),reader=res.body.getReader();let got=0,last=0;
  for(;;){const {done,value}=await reader.read();if(done)break;buf.set(value,got);got+=value.length;
    if(Date.now()-last>400){last=Date.now();onStatus?.('Téléchargement du modèle IA : '+Math.round(100*got/total)+' %')}}
  return {buf:buf.buffer,cached};
}
function cacheLater(){setTimeout(async()=>{try{const c=await caches.open(CACHE);if(!(await c.match(MODEL_URL))){const r=await fetch(MODEL_URL);if(r.ok)await c.put(MODEL_URL,r)}}catch{}},20000)}

export function ready(onStatus,opts={}){
  if(proc)return Promise.resolve(proc);
  if(loading)return loading;
  if(NATIVE){
    loading=(async()=>{const t0=performance.now();info.status='chargement';nativeStatus=onStatus;onStatus?.('Préparation du modèle IA dans l’application…');
      const r=await NATIVE.prepare();info.backend='application, '+r.backend+(r.memMB>=0?' · mémoire libre '+r.memMB+' Mo':'');info.loadMs=Math.round(performance.now()-t0);info.status='prêt';info.native=true;proc='native';return proc})()
      .catch(e=>{loading=null;info.status='erreur : '+(e.message||e);throw e});
    return loading;
  }
  // Dans l'application, jamais de repli sur la carte graphique de la page : c'est ce qui fermait l'app sur iPhone.
  if(IN_APP)return Promise.reject(new Error('module natif de séparation introuvable dans l’application'));
  loading=(async()=>{
    const t0=performance.now();info.status='chargement';
    const ort=await import(ORT_BASE+'ort.webgpu.min.mjs');
    ort.env.wasm.wasmPaths=ORT_BASE;ort.env.wasm.numThreads=1;
    let gpu=false;try{gpu=!!(navigator.gpu&&await navigator.gpu.requestAdapter())}catch{}
    // sans carte graphique, le calcul passe sur le processeur, sur le fil principal : environ 30 s par tranche de 7,8 s mesurés sur un serveur,
    // ce qui bloquerait la page et la programmation des transitions. Réservé à la page de laboratoire.
    if(!gpu&&!opts.allowCpu)throw new Error('WebGPU indisponible sur cet appareil : la séparation sur le processeur serait trop lente');
    let {buf,cached}=await modelBuffer(onStatus);
    onStatus?.('Préparation du modèle IA…');
    const p=new DemucsProcessor({ort,sessionOptions:{executionProviders:gpu?['webgpu','wasm']:['wasm'],graphOptimizationLevel:'basic',enableCpuMemArena:false,enableMemPattern:false}});
    await p.loadModel(buf);buf=null;if(!cached)cacheLater();
    info.backend=gpu?'carte graphique (WebGPU)':'processeur';info.loadMs=Math.round(performance.now()-t0);info.status='prêt';
    proc=p;return p;
  })().catch(e=>{loading=null;info.status='erreur : '+(e.message||e);throw e});
  return loading;
}

async function resample(L,R,from,to){
  if(from===to)return [L,R];
  const n=Math.max(1,Math.round(L.length*to/from)),oc=new OfflineAudioContext(2,n,to),b=new AudioBuffer({numberOfChannels:2,length:L.length,sampleRate:from});
  b.copyToChannel(L,0);b.copyToChannel(R,1);const s=oc.createBufferSource();s.buffer=b;s.connect(oc.destination);s.start();
  const out=await oc.startRendering();return [out.getChannelData(0).slice(),out.getChannelData(1).slice()];
}
const fit=(x,n)=>{if(x.length===n)return x;const y=new Float32Array(n);y.set(x.subarray(0,Math.min(n,x.length)));return y};

// État thermique du téléphone (0 normal, 1 tiède, 2 chaud, 3 critique) ; null si l'application ne le donne pas (ancienne version, navigateur)
export async function thermal(){
  if(!NATIVE||typeof NATIVE.status!=='function')return info.thermal;
  try{const r=await NATIVE.status();if(r&&r.thermal!=null)info.thermal=r.thermal;return info.thermal}catch{return info.thermal}}

// Sépare un extrait stéréo (Float32Array, fréquence sr quelconque) en 4 pistes de même longueur et même fréquence.
export async function separate(L,R,sr,onStatus,opts={}){
  const check=()=>{if(opts.signal?.aborted)throw new Error('préparation remplacée')};check();const p=await ready(onStatus,opts);check();
  const [l,r]=await resample(L,R,sr,SR);check();
  if(p==='native'){
    nativeStatus=onStatus;const out=await NATIVE.separate({pcm:toB64(l,r)}),res={};check();if(out&&out.thermal!=null)info.thermal=out.thermal;
    for(const k of ['vocals','drums','bass','other']){const [a0,b0]=fromB64(out[k]);const [a,b]=await resample(a0,b0,SR,sr);res[k]={L:fit(a,L.length),R:fit(b,L.length)}}
    return res;
  }
  p.onProgress=({progress})=>onStatus?.('Séparation IA : '+Math.min(100,Math.round(progress*100))+' %');
  const out=await p.separate(l,r),res={};check();
  for(const k of ['vocals','drums','bass','other']){const [a,b]=await resample(out[k].left,out[k].right,SR,sr);res[k]={L:fit(a,L.length),R:fit(b,L.length)}}
  return res;
}

// ---------- Séparation dans le cloud (serveur Ondes sur Modal, carte graphique Nvidia T4) ----------
// Une seule échelle pour les deux canaux. Ne jamais modifier les buffers de lecture.
function transportScale(L,R){
  let peak=0;
  for(let i=0;i<L.length;i++)peak=Math.max(peak,Math.abs(L[i]),Math.abs(R[i]));
  if(!Number.isFinite(peak))throw Error('Signal audio non fini');
  return Math.max(1,peak*32768/32767);
}

// Mélange cohérent : répartir le résidu selon l'énergie, sans le concentrer
// sur les instruments. Coefficients stéréo communs, interpolés entre fenêtres.
// Corriger uniquement une copie faible et fortement corrélée voix/instruments.
// Les attaques de batterie et la phase basse ne servent jamais de soustracteur.
export function refineStems(st,L,R,sr){
  const n=L.length,hop=Math.max(1,Math.round(sr*.016));
  const {vocals:v,drums:d,bass:b,other:o}=st;
  const stats=start=>{
    let V=0,D=0,B=0,O=0,C=0;
    for(let i=start;i<Math.min(n,start+2*hop);i++){
      V+=v.L[i]**2+v.R[i]**2;D+=d.L[i]**2+d.R[i]**2;
      B+=b.L[i]**2+b.R[i]**2;O+=o.L[i]**2+o.R[i]**2;
      C+=v.L[i]*o.L[i]+v.R[i]*o.R[i];
    }
    const sum=V+D+B+O;
    if(!Number.isFinite(sum))throw Error('Piste non finie');
    const strong=Math.max(V,O),weak=Math.min(V,O);
    const corr=C/Math.sqrt(V*O+1e-20);
    const leak=strong>hop*1e-6&&weak<strong*.09&&corr>.82
      ? .45*Math.min(1,(corr-.82)/.18)*Math.min(1,(.09-weak/strong)/.05)*C/strong:0;
    return [V/(sum||1),D/(sum||1),B/(sum||1),V>O?leak:0,O>V?leak:0];
  };
  let prev=stats(0);
  for(let j=0;j<n;j+=hop){
    // Calcul anticipé sur des échantillons encore intacts.
    const next=j+hop<=n?stats(j):prev,end=Math.min(n,j+hop);
    for(const ch of ['L','R']){
      const x=ch==='L'?L:R,a=v[ch],k=d[ch],z=b[ch],m=o[ch];
      for(let i=j;i<end;i++){
        const f=(i-j)/hop,g=1-f;
        const err=x[i]-a[i]-k[i]-z[i]-m[i];
        const move=(prev[3]*g+next[3]*f)*a[i]-(prev[4]*g+next[4]*f)*m[i];
        a[i]+=err*(prev[0]*g+next[0]*f)+move;
        k[i]+=err*(prev[1]*g+next[1]*f);
        z[i]+=err*(prev[2]*g+next[2]*f);
        m[i]+=err*(1-(prev[0]+prev[1]+prev[2])*g-(next[0]+next[1]+next[2])*f)-move;
      }
    }
    prev=next;
  }
  return st;
}

const cloudFmt='pcm';
const toPCM=(L,R,scale)=>{const n=L.length,v=new DataView(new ArrayBuffer(n*4));
  for(let i=0;i<n;i++){v.setInt16(4*i,Math.max(-32768,Math.min(32767,Math.round(L[i]*32768/scale))),true);v.setInt16(4*i+2,Math.max(-32768,Math.min(32767,Math.round(R[i]*32768/scale))),true)}
  return new Uint8Array(v.buffer)};
const fromPCM=u=>{const n=u.length>>2,v=new DataView(u.buffer,u.byteOffset,u.length),L=new Float32Array(n),R=new Float32Array(n);
  for(let i=0;i<n;i++){L[i]=v.getInt16(4*i,true)/32768;R[i]=v.getInt16(4*i+2,true)/32768}return {L,R}};
async function fromFLAC(u,n){const ctx=new OfflineAudioContext(2,Math.max(1,n),SR),ab=await ctx.decodeAudioData(u.slice().buffer);
  if(ab.sampleRate!==SR||ab.length!==n)throw new Error('FLAC décodé à '+ab.length+' échantillons au lieu de '+n);
  return {L:ab.getChannelData(0).slice(),R:ab.getChannelData(ab.numberOfChannels>1?1:0).slice()}}
export async function cloudPing(url){let r;try{r=await fetch(url.replace(/\/+$/,'')+'/',{cache:'no-store'})}catch{throw new Error('serveur injoignable')}if(!r.ok)throw new Error('serveur '+r.status);return r.json()}
// Une fenêtre, une seule requête, même avec un ancien serveur.

export function cloudRequestBudget(samples,sr,timeoutMs=120000){
  if(!Number.isFinite(samples)||!Number.isFinite(sr)||sr<=0||samples<=0||samples>30*sr)throw new Error('Séparation limitée à 30 secondes');
  return Math.max(1000,Math.min(120000,Number.isFinite(timeoutMs)?timeoutMs:120000));
}
export async function cloudSeparate(L,R,sr,onStatus,opts={}){
  if(opts.signal?.aborted)throw new Error('préparation remplacée');
  const timeoutMs=cloudRequestBudget(L.length,sr,opts.timeoutMs);
  if(R.length!==L.length)throw new Error('Canaux audio incompatibles');
  return cloudSeparateOne(L,R,sr,onStatus,{...opts,timeoutMs});
}

async function cloudSeparateOne(L,R,sr,onStatus,{url,token,qual='pro',timeoutMs=120000,signal}={}){
  const check=()=>{if(signal?.aborted)throw new Error('préparation remplacée')};check();
  if(!url)throw new Error('adresse du serveur absente');
  if(!token)throw new Error('connexion au compte requise');
  const [l,r]=await resample(L,R,sr,SR);check();const scale=transportScale(l,r),body=toPCM(l,r,scale),t0=performance.now(),n=l.length;
  const ask=async fmt=>{check();const ac=new AbortController(),abort=()=>ac.abort(),to=setTimeout(abort,timeoutMs);signal?.addEventListener('abort',abort,{once:true});
    onStatus?.('Séparation dans le cloud : envoi de '+(body.length/1e6).toFixed(1).replace('.',',')+' Mo…');
    try{const res=await fetch(url.replace(/\/+$/,'')+'/separate',{method:'POST',body,signal:ac.signal,cache:'no-store',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream','X-Ondes-Format':fmt,'X-Ondes-Qualite':qual==='haute'?'haute-4':qual}});
      if(!res.ok){let m='';try{m=(await res.json()).error||''}catch{}throw new Error('serveur '+res.status+(m?' : '+m:''))}
      onStatus?.('Séparation dans le cloud : réception des pistes…');
      return new Uint8Array(await res.arrayBuffer())}
    catch(e){check();if(e&&e.name==='AbortError')throw new Error('pas de réponse du serveur en '+Math.round(timeoutMs/1000)+' s');
      if(e instanceof TypeError)throw new Error('serveur injoignable (pas de réseau ?)');throw e}
    finally{clearTimeout(to);signal?.removeEventListener('abort',abort)}};
  const parse=async buf=>{if(buf.length<8||String.fromCharCode(buf[0],buf[1],buf[2],buf[3])!=='OND1')throw new Error('réponse inattendue du serveur');
    const hl=new DataView(buf.buffer,buf.byteOffset+4,4).getUint32(0,true);
    if(!hl||hl>buf.length-8||hl>65536)throw Error('En-tête audio incomplet');
    const head=JSON.parse(new TextDecoder().decode(buf.subarray(8,8+hl)));
    if(head.n!==n||!Array.isArray(head.stems)||![3,4].includes(head.stems.length))throw Error('Pistes audio incomplètes');
    let off=8+hl;const st={};
    for(const s of head.stems){check();
      if(!['vocals','drums','bass','other'].includes(s.name)||!['flac','pcm'].includes(s.format)||st[s.name]||!Number.isSafeInteger(s.bytes)||s.bytes<=0||s.bytes>buf.length-off||(s.format!=='flac'&&s.bytes!==4*n))throw Error('Piste audio invalide');
      const u=buf.subarray(off,off+s.bytes);off+=s.bytes;st[s.name]=s.format==='flac'?await fromFLAC(u,head.n):fromPCM(u);if(st[s.name].L.length!==n||st[s.name].R.length!==n)throw Error('Taille de piste incorrecte');
      const gain=scale*(s.scale??1);
      if(!Number.isFinite(s.scale??1)||(s.scale??1)<1||(s.scale??1)>256)throw Error('Échelle audio invalide');
      if(gain!==1)for(const x of [st[s.name].L,st[s.name].R])for(let i=0;i<n;i++)x[i]*=gain;
    }
    if(off!==buf.length)throw Error('Taille de réponse audio incorrecte');
    if(head.n!==n||!st.vocals||!st.drums||!st.bass)throw new Error('réponse incomplète du serveur');
    return {head,st}};
  const buf=await ask(cloudFmt),got=await parse(buf);
  const {head,st}=got,direct=!!st.other;
  if(!direct){
    const o={L:new Float32Array(n),R:new Float32Array(n)};
    for(let i=0;i<n;i++){o.L[i]=l[i]-st.vocals.L[i]-st.drums.L[i]-st.bass.L[i];o.R[i]=r[i]-st.vocals.R[i]-st.drums.R[i]-st.bass.R[i]}
    st.other=o;
  }
  const res={};
  for(const k of ['vocals','drums','bass','other']){check();const [a,b]=await resample(st[k].L,st[k].R,SR,sr);res[k]={L:fit(a,L.length),R:fit(b,L.length)}}
  check();refineStems(res,L,R,sr);
  check();info.cloud={direct,qualite:head.qualite||qual,gpu:head.gpu||'',msGpu:head.ms_gpu||0,cold:!!head.cold,loadMs:head.load_ms||0,up:body.length,down:buf.length,fmt:cloudFmt,ms:Math.round(performance.now()-t0)};
  return res;
}


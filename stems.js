/* Ondes — séparation IA en 4 pistes (voix, batterie, basse, autres), EXPÉRIMENTAL, réservée au compte administrateur.
   Modèle HTDemucs (Meta, licence MIT) exporté en ONNX par demucs-web (licence MIT, copie dans vendor/demucs-web),
   exécuté par ONNX Runtime Web sur la carte graphique (WebGPU) ou, à défaut, sur le processeur (un seul fil : pas besoin d'isolation d'origine).
   Le modèle (~172 Mo) est téléchargé une fois puis gardé dans le cache de l'appareil. */
import {DemucsProcessor,CONSTANTS} from './vendor/demucs-web/index.js';

const ORT_VER='1.31.1',ORT_BASE='https://cdn.jsdelivr.net/npm/onnxruntime-web@'+ORT_VER+'/dist/';
const MODEL_URL=CONSTANTS.DEFAULT_MODEL_URL,CACHE='ondes-modeles-v1',SR=CONSTANTS.SAMPLE_RATE;
let proc=null,loading=null;
export const info={backend:null,loadMs:null,status:'non chargé',native:false,thermal:null};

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
  const p=await ready(onStatus,opts);
  const [l,r]=await resample(L,R,sr,SR);
  if(p==='native'){
    nativeStatus=onStatus;const out=await NATIVE.separate({pcm:toB64(l,r)}),res={};if(out&&out.thermal!=null)info.thermal=out.thermal;
    for(const k of ['vocals','drums','bass','other']){const [a0,b0]=fromB64(out[k]);const [a,b]=await resample(a0,b0,SR,sr);res[k]={L:fit(a,L.length),R:fit(b,L.length)}}
    return res;
  }
  p.onProgress=({progress})=>onStatus?.('Séparation IA : '+Math.min(100,Math.round(progress*100))+' %');
  const out=await p.separate(l,r),res={};
  for(const k of ['vocals','drums','bass','other']){const [a,b]=await resample(out[k].left,out[k].right,SR,sr);res[k]={L:fit(a,L.length),R:fit(b,L.length)}}
  return res;
}

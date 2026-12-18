/* Ondes — séparation IA en 4 pistes (voix, batterie, basse, autres), EXPÉRIMENTAL, réservée au compte administrateur.
   Modèle HTDemucs (Meta, licence MIT) exporté en ONNX par demucs-web (licence MIT, copie dans vendor/demucs-web),
   exécuté par ONNX Runtime Web sur la carte graphique (WebGPU) ou, à défaut, sur le processeur (un seul fil : pas besoin d'isolation d'origine).
   Le modèle (~172 Mo) est téléchargé une fois puis gardé dans le cache de l'appareil. */
import {DemucsProcessor,CONSTANTS} from './vendor/demucs-web/index.js';

const ORT_VER='1.31.1',ORT_BASE='https://cdn.jsdelivr.net/npm/onnxruntime-web@'+ORT_VER+'/dist/';
const MODEL_URL=CONSTANTS.DEFAULT_MODEL_URL,CACHE='ondes-modeles-v1',SR=CONSTANTS.SAMPLE_RATE;
let proc=null,loading=null;
export const info={backend:null,loadMs:null,status:'non chargé'};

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

// Sépare un extrait stéréo (Float32Array, fréquence sr quelconque) en 4 pistes de même longueur et même fréquence.
export async function separate(L,R,sr,onStatus,opts={}){
  const p=await ready(onStatus,opts);
  const [l,r]=await resample(L,R,sr,SR);
  p.onProgress=({progress})=>onStatus?.('Séparation IA : '+Math.min(100,Math.round(progress*100))+' %');
  const out=await p.separate(l,r),res={};
  for(const k of ['vocals','drums','bass','other']){const [a,b]=await resample(out[k].left,out[k].right,SR,sr);res[k]={L:fit(a,L.length),R:fit(b,L.length)}}
  return res;
}

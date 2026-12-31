import {localDrumSwap} from './drum-local.js?v=2612311900';
import {chooseRemix,remixProfile,remixMix,rollDrums} from './grandmix-remix.js?v=2612311900';
import {tempoRelation,separationBudget} from './intelligence-v4.js';
import {structureSectionAt} from './music-structure.js?v=2612292400';
import {chooseDjEntry,renderDjEntry,entryGrid} from './dj-entry.js?v=2612311800';
import {mathematicalScore,acousticCompatibility} from './mathematical-intelligence.js?v=2612262500';
/* Ondes — GrandMix.
   Deux titres : la voix reste celle de A et B fournit soit la mélodie,
   soit la batterie et la basse. L'horloge de B est celle du raccord AutoMix.
   Tout est mesuré, rien n'est deviné :
   - le tempo et les temps (grille de l'analyse ; chaque temps du titre donneur est posé sur un temps du titre en cours) ;
   - l'harmonie (chroma mesure par mesure, sans transposition du titre entrant) ;
   - le calage (attaques de batterie, corrigé après étirement) ;
   - le niveau (chaque piste remplacée au niveau de celle qu'elle remplace) ;
   - le clip final (niveau sans trou ni bosse, pas de craquement ajouté) avant d'être programmé.
   Ce fichier sert à la fois au fil principal (plan, enchaînement des étapes) et au worker (calculs lourds : gmOps). */
import {incomingSourceAt,leadElapsedAtSource,rateIntegral} from './mix-clock.js?v=2612272000';
import {stretch,strongOnsets,limit,zpf,clickRate,estimatedTruePeak,PEAK_CEILING} from './dsp.js?v=2612292400';
import {loudness,makeFFT,onsetFeatures,FRAME_RATE,SR as ASR} from './analysis.js?v=2612292400';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smoothstep=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0;
const median=a=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y);return s[s.length>>1]};

export const GM={
  bars:[8],             // huit mesures minimum
  maxSec:30,            // durée maximale du passage remixé
  endGuardBars:0,       // le passage remixé va jusqu'à la transition : il finit sur le dernier temps fort avant son début
  minStartSec:25,       // jamais dans les 25 premières secondes : on entend d'abord le morceau tel quel
  maxGap:0.18,          // écart de tempo maximal avec un titre donneur (octave comprise)
  maxShift:2,           // transposition maximale des mélodies et de la basse d'un donneur (demi-tons)
  harmMin:0.5,          // accord harmonique minimal (voir harmScore) pour prendre les mélodies ou la basse d'un titre
  shiftCost:0.03,       // pénalité par demi-ton de transposition
  maxCand:4,            // titres donneurs examinés (décodés) au plus
  chromaCacheEntries:96,chromaCacheBytes:8*1024*1024, // spectres uniquement, jamais de PCM dans ce cache
  marginSec:1.0,        // son d'origine au début du clip, avant le premier changement
  tailSec:0.75,         // son d'origine à la fin du clip, après le retour
  sepMaxSec:30,maxSepCalls:4,maxCloudSec:120, // budget par préparation
  chunkSec:26,          // le passage est séparé et rendu par morceaux de 26 s au plus (mémoire du téléphone)
  sepPadSec:2,        // contexte de part et d'autre de chaque morceau séparé (bords de la séparation)
  vocHpHz:140,          // voix du titre en cours filtrée sous 140 Hz quand la batterie vient d'un autre titre (fuite de grosse caisse)
  maxBumpDb:3,holeDb:6,holeSec:2,maxAlignMs:20,maxClickAdd:1.2,
  levelTargetDb:0.8,maxLevelCutDb:9,maxLevelBoostDb:3,levelPasses:2
};
export const ORIG={other:'A',drums:'A',bass:'A'};
const ROLES=['other','drums','bass'];

/* ---------- Grille ---------- */
function nearestIdx(a,t){let lo=0,hi=a.length-1;if(hi<0)return -1;while(hi-lo>1){const m=(lo+hi)>>1;if(a[m]<t)lo=m;else hi=m}return Math.abs(a[lo]-t)<=Math.abs(a[hi]-t)?lo:hi}
export function beatAt(beats,x){ // instant du temps d'indice fractionnaire x (prolongé aux bords avec l'écart local)
  const n=beats.length;if(n<2)return NaN;
  if(x<=0)return beats[0]+x*(beats[1]-beats[0]);
  if(x>=n-1)return beats[n-1]+(x-n+1)*(beats[n-1]-beats[n-2]);
  const i=Math.floor(x),f=x-i;return beats[i]+(beats[i+1]-beats[i])*f;
}
export function tempoFit(a,b,plan){const fit=tempoRelation(plan?.tempo?.tA??a.grid.beatBPM,plan?.tempo?.tB??b.grid.beatBPM,{factors:Number.isFinite(plan?.tempo?.k)&&plan.tempo.k>0?[plan.tempo.k]:[1,.5,2]});return fit?{k:fit.k,gap:fit.gap}:null}
// Apply the user's cap to the actual deformation of each synchronized deck,
// symmetrically in both directions. The octave-normalized raw gap is only a
// fallback when no rate curve exists (for example during an early preview).
export function grandMixTempoAllowed(fit,plan,maxGap=GM.maxGap){
  if(!fit||!Number.isFinite(fit.gap)||fit.gap<=-1)return false;
  const points=plan?.rate?.points;
  const rates=points?.length&&(plan.tempo||plan.grandMixRequested||plan.verifier)?[plan.aRate?.rA??1,...points.map(p=>p[1])]:[1+fit.gap];
  return rates.every(r=>Number.isFinite(r)&&r>0&&Math.max(r,1/r)-1<=maxGap+1e-8);
}
function phraseBars(a){const s=new Set();for(const x of a.sections||[])for(let b=x.startBar;b<x.endBar;b+=4)s.add(b);return s}
const sectionOf=(a,b)=>(a.sections||[]).find(s=>b>=s.startBar&&b<s.endBar);
// Only use labels measured on the same downbeat grid. A recovered local
// clock and the shifted overlap fallback have different bar coordinates.
export function mixSectionAt(a,bar){
  if(!a?.structure||a.grid?.source==='ultra-local'||!Number.isInteger(bar)||bar<0)return null;
  const s=structureSectionAt(a,bar);
  return s?.confidence>=.62&&s.label&&s.label!=='unknown'?s:null;
}
const gridOk=a=>{const g=a?.grid;return !!(g&&Number.isFinite(g.beatBPM)&&g.beatBPM>0&&g.beats&&g.beats.length>=33&&g.pulsesPerBar&&g.pulsesPerBar%4===0&&g.downbeats&&g.downbeats.length>=9&&(g.confidence??1)>=0.5)};

// Fin du relais dans le temps source de A. La durée du chevauchement AutoMix
// peut excéder le budget de 4 ou 8 mesures de l'annonce.
function releaseDuration(plan){
  const bar=plan.barSec??2;
  // Le premier échantillon de B est généralement muet. Laisser monter ses bandes
  // avant la fin de l'annonce, dans la limite de deux mesures.
  return Math.min(1.85*bar,Math.max(.5*bar,(plan.Lo||0)*.4));
}
// Mesurer la montée programmée de B, y compris les bandes d'EQ qui
// transmettent la batterie. Une enveloppe monotone évite les réapparitions
// du donneur si un filtre ou une coupe fait brièvement baisser B.
function automationAt(points,t,fallback=1){
  if(!points?.length)return fallback;
  if(t<=points[0].t)return points[0].v;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];if(t>b.t)continue;
    let q=clamp((t-a.t)/Math.max(1e-9,b.t-a.t),0,1);
    if(b.curve==='smooth')q=smoothstep(q);
    else if(b.curve==='sin')q=Math.sin(q*Math.PI/2);
    else if(b.curve==='cos')q=1-Math.cos(q*Math.PI/2);
    else if(b.curve==='exp'&&a.v>0&&b.v>0)return a.v*Math.pow(b.v/a.v,q);
    return a.v+(b.v-a.v)*q;
  }
  return points.at(-1).v;
}
export function drumRelay(plan,role='drums'){
  const Lo=plan.Lo,delay=plan.bDelay||0;
  if(!Array.isArray(plan.automation)||!Number.isFinite(Lo)||Lo<=delay)return null;
  const curves=new Map(plan.automation.map(x=>[x.target,x.points]));
  const at=(target,t)=>automationAt(curves.get(target),t);
  const energy=t=>{
    const fader=at('B.gain',t),bands=plan.spectralSweep?clamp(Math.log(9000/Math.max(25,at('B.hpfHz',t)))/Math.log(9000/(role==='melody'?250:80)),0,1):plan.bands?(role==='melody'?(.8*at('B.gMid',t)+.2*at('B.gHigh',t)):(.45*at('B.gLow',t)+.30*at('B.gMid',t)+.25*at('B.gHigh',t))):1;
    return Number.isFinite(fader*bands)?clamp(fader*bands,0,1):0;
  };
  const ratio=1+(plan.tempo?.gap??0),wide=role==='drums'&&ratio>0&&Math.max(ratio,1/ratio)-1>=.15;
  let start=null,end=null,max=0;
  const values=[],n=Math.max(2,Math.ceil((Lo-delay)*40));
  for(let i=0;i<=n;i++){
    const t=delay+(Lo-delay)*i/n;max=Math.max(max,energy(t));values.push([t,max]);
    if(start===null&&max>=.30)start=t;
    if(end===null&&max>=(wide?.98:.84))end=t;
  }
  if(start===null)return null;
  if((plan.spectralSweep||wide||plan.grandMixRequested&&Lo-delay>=8*(plan.barSec??2)-.02)&&max>=.65)end=Lo;
  if(end===null&&max>=.65)end=Lo;
  if(end===null)return null;
  // Au moins un temps de fondu, même si les basses basculent d'un coup.
  end=Math.min(Lo,Math.max(end,start+Math.min(plan.beatSec||.5,(Lo-delay)*.25)));
  // L'entrant prend progressivement la main ; une coupe ultérieure ne fait
  // pas revenir le donneur. Les points sont exprimés en temps joué.
  const span=Math.max(.001,end-start),points=[[start,1]];
  for(const [t,b] of values){
    if(t<=start||t>=end)continue;
    const timeProgress=clamp((t-start)/span,0,1);
    const gainProgress=clamp((b-.30)/((wide?.98:.84)-.30),0,1);
    const progress=clamp(wide?.30*gainProgress+.70*timeProgress:.65*gainProgress+.35*timeProgress,0,1);
    points.push([t,Math.min(points.at(-1)[1],1-smoothstep(progress))]);
  }
  points.push([end,0]);
  return {start,end,points};
}
export function grandMixHandoffEnd(plan){
  const rate=plan.aRate?.rA??1,relay=drumRelay(plan);
  if(plan.spectralSweep)return plan.exit.time+plan.Lo*rate;
  return plan.exit.time+(relay?.end??((plan.bDelay||0)+releaseDuration(plan)))*rate;
}
export function gmWindow(a,earliest,limitSec,estimateSec,handoff=0,accept=null,maxBars=8,shortWindows=false,relayBars=0,minBars=0){
  if(!gridOk(a))return {ok:false,why:'grille des temps trop incertaine pour caler d\'autres titres'};
  const g=a.grid,beats=g.beats,db=g.downbeats,beat=60/g.beatBPM,bar=4*beat,ph=phraseBars(a),barLU=a.perBar?.barLUFS||[],body=median(barLU);
  const endMax=limitSec-GM.endGuardBars*bar-0.75;
  let timeLimited=false;
  const budget=8,extra=Math.max(0,Math.min(12,Math.ceil(relayBars)||0));
  const candidates=shortWindows?[...GM.bars.filter(n=>n>=8&&n<=budget),...Array.from({length:extra},(_,i)=>budget+i+1),...(minBars===4?[4]:[])]:GM.bars.filter(n=>n>=8);
  for(const nb of [...new Set(candidates)]){
    if(nb<minBars||nb>budget+extra)continue;
    if(nb*bar>Math.min(30,GM.maxSec)+0.01)continue;
    // Le temps de préparation dépend de la durée du passage. Il vaut mieux un GrandMix court,
    // correctement calé et vérifié, qu'un long passage qui ne sera jamais prêt à temps.
    const est=typeof estimateSec==='function'?estimateSec(nb,nb*bar):0;
    const bodyStart=nb<=4?Math.max(8,(a.audible?.start||0)+4):Math.max(GM.minStartSec,(a.audible?.start||0)+20);
    const prep=Math.max(0,Number.isFinite(est)?est:0),startMin=Math.max(earliest+prep,bodyStart);
    let best=null,rank=0;
    for(let e=db.length-1;e>=nb&&rank<16;e--){
      if(db[e]>endMax)continue;if(handoff&&db[e]<handoff-0.01)break;const s=e-nb;if(db[s]<startMin){if(db[s]>=bodyStart)timeLimited=true;break}rank++;
      const i0=nearestIdx(beats,db[s]);if(i0<0||Math.abs(beats[i0]-db[s])>0.25*beat||i0+4*nb>beats.length-1)continue;
      const sec=sectionOf(a,s);if(nb>4&&sec&&/intro|outro/.test(sec.label)&&!shortWindows)continue;
      const lu=barLU.slice(s,e);if(lu.length&&mean(lu)<body-4)continue;
      // Among valid handoffs prefer complete sections and avoid starting
      // halfway through a hook. Never change the clock or length to fit.
      const section=mixSectionAt(a,s),boundary=section?.startBar===s;
      const shape=section?(boundary?1.35:0)+(section.endBar===e?.65:0)
        -(section.endBar<e?.8:0)-(!boundary&&['chorus','drop'].includes(section.label)?.65:0):0;
      const score=0.7*ph.has(s)-0.4*(rank-1)+shape;
      const w0=beats[i0],beatT=Array.from({length:4*nb+1},(_,k)=>beats[i0+k]-w0);
      const window={ok:true,nb,i0,startBar:s,prepSec:prep,w0,w1:beats[i0+4*nb],T:beatT[4*nb],beatT,beat,bar,phrase:ph.has(s)};
      if(section){window.section=section.label;window.phrase||=boundary}
      // Tester chaque placement, pas seulement le meilleur avant le test de raccord.
      if(window.T>Math.min(30,GM.maxSec)||accept&&!accept(window))continue;
      if(!best||score>best.score)best={score,window};
    }
    if(best)return best.window;
  }
  // raison précise : trop tard dans le titre (le temps de préparer) ou titre trop court avant la transition
  if(timeLimited)return {ok:false,late:true,why:'temps de préparation insuffisant avant la transition : lecture normale conservée'};
  return {ok:false,why:'aucune fenêtre musicale disponible avant la transition'};
}

/* Débuts possibles dans un titre donneur : débuts de phrases hors intro et outro, d'où l'on peut jouer needBeats temps,
   rangés par énergie (niveau des mesures) avec un bonus pour les débuts de section. */
export function donorStarts(d,needBeats,max=4){
  const g=d.grid,beats=g.beats,db=g.downbeats,ph=phraseBars(d),barLU=d.perBar?.barLUFS||[],tEnd=(d.audible?.end??d.durationSec)-6,tBeg=(d.audible?.start||0)+4,out=[];
  for(let b=0;b<db.length;b++){
    const section=mixSectionAt(d,b);
    if(!ph.has(b)&&section?.startBar!==b)continue;const j=nearestIdx(beats,db[b]);if(j<0||Math.abs(beats[j]-db[b])>0.1)continue;
    if(db[b]<tBeg||beatAt(beats,j+needBeats)>tEnd)continue;
    const sec=section||sectionOf(d,b);if(sec&&/intro|outro/.test(sec.label))continue;
    const lu=mean(barLU.slice(b,b+Math.ceil(needBeats/4)));
    out.push({j,bar:b,t:db[b],lu,sectionStart:!!(sec&&sec.startBar===b),score:lu+(sec&&sec.startBar===b?1:0)});
  }
  out.sort((x,y)=>y.score-x.score);
  const keep=[];for(const c of out){if(keep.every(k=>Math.abs(k.bar-c.bar)>=8))keep.push(c);if(keep.length>=max)break}
  return keep;
}

/* ---------- Chroma (12 demi-tons) ---------- */
export const CHROMA_FS=11025,CHROMA_N=8192,CHROMA_HOP=2048;
// son mono réduit à 11 025 Hz (double moyenne glissante = passe-bas triangulaire avant décimation)
export function monoForChroma(L,R,sr){
  return chromaSamples(L,R,sr,false).next().value;
}
async function prepareMono(L,R,sr,stop){
  const blocks=chromaSamples(L,R,sr,true);
  for(;;){
    const block=blocks.next();
    if(block.done)return block.value;
    if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();
    else await new Promise(resolve=>setTimeout(resolve,0));
    stop();
  }
}
function* chromaSamples(L,R,sr,interactive){
  let start=interactive?performance.now():0;
  const r=sr/CHROMA_FS,n=Math.floor(L.length/r),out=new Float32Array(n),w=Math.max(1,Math.round(r));
  for(let i=0;i<n;i++){
    if(interactive&&i%8192===0&&performance.now()-start>=6){yield;start=performance.now()}
    const c=Math.round((i+0.5)*r);let s=0,ws=0;for(let k=-w;k<=w;k++){const j=c+k;if(j<0||j>=L.length)continue;const q=w+1-Math.abs(k);s+=q*(L[j]+R[j]);ws+=q}out[i]=ws?0.5*s/ws:0}
  return out;
}
export function chromaFrames(mono,tuneCents=0){
  // par trame : pic de chaque demi-ton (de Do 2 à La 5), racine, puis on retire la médiane de la trame (le bruit large bande de la batterie) ;
  // le pic par demi-ton (et non la somme des cases FFT) évite que les notes aiguës d'une octave, couvertes par plus de cases, pèsent plus
  const N=CHROMA_N,hop=CHROMA_HOP,fs=CHROMA_FS,fft=makeFFT(N),re=new Float64Array(N),im=new Float64Array(N),win=new Float64Array(N);
  for(let i=0;i<N;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/N);
  const m0=36,m1=93,nm=m1-m0+1,lo=new Int32Array(nm),hi=new Int32Array(nm),ref=440*2**(tuneCents/1200);
  for(let j=0;j<nm;j++){const m=m0+j;lo[j]=Math.max(1,Math.round(ref*2**((m-69-0.5)/12)*N/fs));hi[j]=Math.max(lo[j],Math.round(ref*2**((m-69+0.5)/12)*N/fs)-1)}
  const nF=Math.max(0,Math.floor((mono.length-N)/hop)+1),out=new Float32Array(12*nF),v=new Float64Array(nm),srt=new Float64Array(nm);
  for(let f=0;f<nF;f++){
    const st=f*hop;for(let i=0;i<N;i++){re[i]=mono[st+i]*win[i];im[i]=0}
    fft(re,im);
    for(let j=0;j<nm;j++){let mx=0;for(let k=lo[j];k<=hi[j];k++){const a=re[k]*re[k]+im[k]*im[k];if(a>mx)mx=a}v[j]=Math.pow(mx,0.25);srt[j]=v[j]}
    srt.sort();const med=srt[nm>>1];
    for(let j=0;j<nm;j++){const x=v[j]-med;if(x>0)out[12*f+(m0+j)%12]+=x}
  }
  return out;
}
// Cache des seuls spectres chromatiques (12 valeurs/trame). Compatible avec la pré-analyse
// de la playlist ; une nouvelle qualité audio n'est pas nécessaire pour réutiliser ces mesures.
function rememberChroma(cache,key,frames){
  if(!cache||key==null||!(frames instanceof Float32Array)||frames.length%12!==0)return;
  cache.delete(key);
  if(frames.byteLength>GM.chromaCacheBytes)return;
  cache.set(key,frames);
  let bytes=0;for(const f of cache.values())bytes+=f?.byteLength||0;
  while(cache.size>GM.chromaCacheEntries||bytes>GM.chromaCacheBytes){
    const first=cache.keys().next().value;bytes-=cache.get(first)?.byteLength||0;cache.delete(first);
  }
}
export async function precomputeGrandMixChroma(track,engine,cache,{cancelled,loadChroma,saveChroma}={}){
  const stop=()=>{if(cancelled?.())throw new Error('GrandMix remplacé')};stop();
  const key=track.key;
  if(cache?.has(key)){
    const frames=cache.get(key);cache.delete(key);cache.set(key,frames);return frames;
  }
  if(typeof loadChroma==='function'){
    let frames;try{frames=await loadChroma(key)}catch{}stop();
    if(frames instanceof Float32Array&&frames.length>0&&frames.length%12===0){
      rememberChroma(cache,key,frames);return frames;
    }
  }
  let mono=track.mono;
  if(!mono){
    // Le buffer est libéré AVANT d'attendre le worker. Pas de PCM complet conservé dans le cache.
    try{
      const b=track.buffer||await track.load();stop();
      mono=await prepareMono(b.getChannelData(0),b.getChannelData(Math.min(1,b.numberOfChannels-1)),b.sampleRate,stop);
    }finally{track.release?.()}
  }else if(!(mono instanceof Float32Array)){
    throw new TypeError('GrandMix : mono 11025 Hz attendu (Float32Array)');
  }
  stop();
  // Si mono provient de la pré-analyse, son tableau est transféré au worker et ne doit plus être utilisé.
  const r=await engine.call({op:'gmChroma',mono,tune:track.analysis?.key?.tuningCents||0},[mono.buffer]);stop();
  if(!(r.frames instanceof Float32Array)||r.frames.length%12!==0)throw new TypeError('GrandMix : chroma invalide');
  rememberChroma(cache,key,r.frames);
  if(typeof saveChroma==='function'&&r.frames.length){
    try{await saveChroma(key,r.frames)}catch{}stop();
  }
  return r.frames;
}
const frameCenter=i=>(i*CHROMA_HOP+CHROMA_N/2)/CHROMA_FS;
export function barChroma(fr,t0,t1){ // somme des trames dont le centre tombe dans [t0, t1)
  const v=new Float64Array(12),nF=fr.length/12;
  let i=Math.max(0,Math.ceil((t0*CHROMA_FS-CHROMA_N/2)/CHROMA_HOP));
  for(;i<nF&&frameCenter(i)<t1;i++)for(let p=0;p<12;p++)v[p]+=fr[12*i+p];
  return v;
}
function pear(a,b){let ma=0,mb=0;for(let p=0;p<12;p++){ma+=a[p];mb+=b[p]}ma/=12;mb/=12;let s=0,x=0,y=0;for(let p=0;p<12;p++){const u=a[p]-ma,w=b[p]-mb;s+=u*w;x+=u*u;y+=w*w}return x>1e-12&&y>1e-12?s/Math.sqrt(x*y):0}
const roll=(v,s)=>{const o=new Float64Array(12);for(let p=0;p<12;p++)o[(((p+s)%12)+12)%12]=v[p];return o};
/* Accord harmonique entre le titre en cours et un donneur transposé de s demi-tons : moyenne de la corrélation des chroma mesure par mesure
   (les accords qui se suivent) et de la corrélation des profils sur tout le passage (la tonalité). 0 = sans rapport, 1 = identique.
   Mesuré sur les 7 titres d'essai : même tonalité 0,57 à 0,76 ; tonalités éloignées 0,12 à 0,35 ; la transposition trouvée remonte
   les paires à un ton d'écart (Fa mineur → Sol mineur : 0,17 → 0,65 avec +2). Seuil retenu : 0,5. */
export function harmScore(barsA,barsD,s){
  const gA=new Float64Array(12),gD=new Float64Array(12);let m=0,c=0,compatible=0;
  const valid=v=>v?.length===12&&Array.from(v).every(x=>Number.isFinite(x)&&x>=0);
  const energy=v=>valid(v)?v.reduce((x,y)=>x+y,0):0;
  const eA=barsA.map(energy),eD=barsD.map(energy),thA=0.05*median(eA.filter(x=>x>0)),thD=0.05*median(eD.filter(x=>x>0));
  const n=Math.max(barsA.length,barsD.length);
  for(let b=0;b<n;b++){
    // Comparer uniquement les mesures où les deux profils sont réellement
    // observés. Un seul accord commun ne valide pas toute une phrase.
    if(!(eA[b]>thA&&eD[b]>thD))continue;
    for(let p=0;p<12;p++){gA[p]+=barsA[b][p];gD[p]+=barsD[b][p]}
    const r=pear(barsA[b],roll(barsD[b],s));m+=r;c++;if(r>=.24)compatible++;
  }
  const per=c?m/c:0,glob=pear(gA,roll(gD,s));
  return {per:+per.toFixed(3),glob:+glob.toFixed(3),score:+(0.5*per+0.5*glob).toFixed(3),
    coverage:n?c/n:0,compatibleFraction:c?compatible/c:0,measuredBars:c};
}
export function grandMixHarmonyOk(h,overlapOnly=false){
  return Number.isFinite(h?.score)&&h.score>=(overlapOnly?.65:GM.harmMin)&&h.per>=.24&&h.coverage>=.5&&h.compatibleFraction>=.60;
}

/* ---------- Calage (attaques de grosse caisse et de caisse claire) : même mesure que les transitions ---------- */
function toMono22(L,R,sr,from,to){const ratio=sr/ASR,n=Math.max(0,Math.floor((to-from)/ratio)),out=new Float32Array(n);
  for(let i=0;i<n;i++){const a=from+i*ratio,b=a+ratio;let i0=Math.floor(a),i1=Math.max(i0+1,Math.ceil(b)),s=0,c=0;for(let k=i0;k<i1&&k<L.length;k++){if(k>=0){s+=0.5*(L[k]+R[k]);c++}}out[i]=c?s/c:0}return out}
function kickSnareEnv(mono){const f=onsetFeatures(mono),n=f.N,e=new Float64Array(n);const q=a=>{const s=Float64Array.from(a).sort();return s[Math.floor(0.95*(s.length-1))]||1};const qk=q(f.kick),qs=q(f.snare);for(let i=0;i<n;i++)e[i]=f.kick[i]/qk+f.snare[i]/qs;return e}
function xlag(a,b,M,i0,i1){const n=Math.min(a.length,b.length);i0=Math.max(0,i0);i1=Math.min(n,i1);let ea=0,eb=0;for(let i=i0;i<i1;i++){ea+=a[i]*a[i];eb+=b[i]*b[i]}
  if(ea<1e-9||eb<1e-9||i1-i0<20)return {lag:0,r:0};let bi=0,bv=-Infinity;const R=[];
  for(let l=-M;l<=M;l++){let s=0;for(let i=i0;i<i1;i++){const j=i+l;if(j>=0&&j<n)s+=a[i]*b[j]}const v=s/Math.sqrt(ea*eb);R.push(v);if(v>bv){bv=v;bi=l+M}}
  let frac=0;if(bi>0&&bi<R.length-1){const y0=R[bi-1],y1=R[bi],y2=R[bi+1],d=y0-2*y1+y2;if(d<0)frac=clamp(0.5*(y0-y2)/d,-0.5,0.5)}return {lag:bi-M+frac,r:bv}}
export function measureAlign(aL,aR,bL,bR,sr,from,to){const ma=toMono22(aL,aR,sr,from,to),mb=toMono22(bL,bR,sr,from,to);if(ma.length<ASR*2)return {ms:0,r:0,ok:false};
  const ea=kickSnareEnv(ma),eb=kickSnareEnv(mb),n=Math.min(ea.length,eb.length),E=Math.round(0.25*FRAME_RATE);for(let i=0;i<n;i++)if(i<E||i>=n-E){ea[i]=0;eb[i]=0}
  const x=xlag(ea,eb,10,0,n);return {ms:x.lag*1000/FRAME_RATE,r:x.r,ok:x.r>0.12}}

/* ---------- Étapes et cuts ---------- */
const sameSrc=(a,b)=>ROLES.every(r=>a[r]===b[r]);
export function makeStages(W,roles,rnd){
  const U=W.nb/4,ut=u=>W.beatT[16*u];let seq;
  if(roles.mel!=null){
    const MEL={other:roles.mel,drums:'A',bass:'A'},FULL={other:roles.mel,drums:roles.drums,bass:roles.bass},GRV={other:'A',drums:roles.drums,bass:roles.bass};
    seq=U<=1?[[0.5,MEL],[0.5,FULL]]:U<=2?[[1,MEL],[1,FULL]]:U<=3?[[1,MEL],[1,FULL],[1,rnd()<0.5?GRV:FULL]]:U<=4?[[1,MEL],[2,FULL],[1,rnd()<0.5?GRV:FULL]]:U<=6?[[2,MEL],[2,FULL],[1,GRV],[1,FULL]]:[[2,MEL],[3,FULL],[1,GRV],[2,FULL]];
  }else seq=[[U,{other:'A',drums:roles.drums,bass:roles.bass}]];
  // Une fois introduites, les pistes restent jusqu'au passage au titre suivant.
  if(W.handoff&&roles.mel!=null)for(const step of seq)step[1]={...step[1],other:roles.mel};
  const sq=[];for(const x of seq){const l=sq[sq.length-1];if(l&&sameSrc(l[1],x[1]))l[0]+=x[0];else sq.push([x[0],x[1]])} // étapes identiques fusionnées
  let u=0;const st=[];for(const [len,src] of sq){st.push({u0:u,u1:u+len,t0:ut(u),t1:ut(u+len),src});u+=len}
  return st;
}
// Cuts créatifs uniquement à l'intérieur d'une scène : un changement de donneur se fait maintenant
// par fondu progressif, sans couper les instruments juste avant son arrivée.
export function makeCuts(W,stages,rnd){
  const bt=W.beatT,beat=W.beat,nb=beat<0.55?2:1,cuts=[],tb=k=>k>=0?bt[k]:bt[0]+k*beat;
  for(const s of stages)for(let u=s.u0+1;u<s.u1;u++){const k=16*u,x=rnd();
    if(x<0.55){for(const j of [3,2])cuts.push({t0:tb(k-j)+0.5*(tb(k-j+1)-tb(k-j)),t1:tb(k-j+1),kind:'chop'})}
    else if(x<0.8)cuts.push({t0:tb(k-nb),t1:tb(k),kind:'break'})}
  return cuts.sort((x,y)=>x.t0-y.t0);
}
const srcOf=(gm,k)=>k<0||k>=gm.stages.length?ORIG:gm.stages[k].src;
export function gmStage(gm,t){const st=gm.stages;if(t<0)return -1;if(t>=gm.T)return st.length;let k=0;while(k<st.length-1&&t>=st[k].t1)k++;return k}
export function gmCut(gm,t){let c=0;for(const x of gm.cuts){if(t<=x.t0||t>=x.t1)continue;c=Math.max(c,smoothstep(Math.min((t-x.t0)/0.025,(x.t1-t)/0.025)))}return c}
/* Volume de chaque piste de chaque titre à l'instant t (secondes depuis le début du passage). Le même calcul sert au rendu et à l'affichage.
   A = titre en cours (sa voix reste à 1) ; D[i] = titre donneur i ; o = part du son d'origine (bords du clip) ; hp = voix filtrée sous 140 Hz. */
// Fondus centrés sur les temps forts : les mélodies arrivent plus doucement que la batterie.
// Demi-durée du fondu autour du temps fort. Les mélodies se croisent sur
// quatre temps environ, la basse et la batterie restent plus précisément calées.
const roleFade=(gm,r)=>r==='other'?clamp(gm.beat*2,0.48,1.25):r==='bass'?clamp(gm.beat,0.24,0.65):clamp(gm.beat*0.65,0.16,0.42);
function originalWeight(gm,t){
  if(gm.remix)return 1-remixMix(gm.remix,t,releaseAmount(gm,t));
  if(gm.vocalRelay)return 1-vocalRelayAmount(gm,t);
  if(gm.v===2){
    const m=gm.melodyRelease;
    // Le signal d'origine est intact avant l'annonce et après le relais.
    const fadeIn=smoothstep(t/Math.min(m.bar,Math.max(0.1,m.t/2)));
    if(m.relay?.length){
      const pts=m.relay;
      let v=t<pts[0][0]?1:0;
      for(let i=1;t>=pts[0][0]&&i<pts.length;i++){
        const [a,x]=pts[i-1],[b,y]=pts[i];
        if(t<=b){v=x+(y-x)*clamp((t-a)/Math.max(.0001,b-a),0,1);break}
      }
      return 1-fadeIn*v;
    }
    return 1-fadeIn*(1-smoothstep((t-m.t)/(m.duration??(0.5*m.bar))));
  }
  const oa=gm.oT0,ob=oa+0.45;
  return t<=oa?1:t<ob?1-smoothstep((t-oa)/(ob-oa)):t<=gm.T-0.35?0:smoothstep((t-(gm.T-0.35))/0.80);
}
export function gmGains(gm,t){
  const k=gmStage(gm,t),n=gm.stages.length;
  const t0=k<0?-1e9:k>=n?gm.T:gm.stages[k].t0,t1=k<0?0:k>=n?1e9:gm.stages[k].t1,cur=srcOf(gm,k),prev=srcOf(gm,k-1),next=srcOf(gm,k+1);
  const g={A:{vocals:1,other:0,drums:0,bass:0},D:gm.donors.map(()=>({other:0,drums:0,bass:0})),o:0,hp:0,cut:0};
  if(gm.remix){
    const p=gm.remix;
    const take=gm.localDrums?smoothstep((t-p.start)/.01)*smoothstep((p.end-t)/.025):1-originalWeight(gm,t);
    // Avant le drop, passer progressivement du master à la voix isolée.
    // Sur le premier temps, rendre la mélodie et la basse de A avec la batterie B.
    const solo=p.id==='acapellaDrop'?take*smoothstep((p.drop-t)/.009):0;
    g.cut=solo;
    for(const r of ROLES){
      const amount=gm.melodyRelease.roles.includes(r)?take-solo:0;
      g.D[0][r]=amount;
      g.A[r]=1-amount-solo;
    }
    return g;
  }
  if(gm.recovery){
    for(const r of ROLES)g.A[r]=1;
    const fade=gm.integrated?Math.min(1.2,gm.T/3):Math.min(gm.bar||2,gm.T/3);
    g.D[0].drums=(gm.amount??.25)*smoothstep(t/fade)*smoothstep((gm.T-t)/fade);
    return g;
  }
  if(gm.vocalRelay){
    const v=gm.vocalRelay,amount=vocalRelayAmount(gm,t);
    g.cut=t<v.downbeat?amount:0;
    for(const r of ROLES){
      g.A[r]=1-amount;
      const start=v.entries[r],fade=Math.min(.09,gm.beat*.16);
      g.D[0][r]=amount*smoothstep((t-start)/fade);
    }
    return g;
  }
  if(gm.v===2){
    // Laisser intact le reste du master, avec une seule paire de graves.
    // Les cuts portent sur l'annonce et laissent jouer le titre d'origine.
    const m=gm.melodyRelease;
    g.cut=gmCut(gm,t);
    const mix=(1-originalWeight(gm,t))*(1-g.cut);
    for(const r of ROLES){
      const amount=m.roles.includes(r)?mix*(['hybrid','drumLead'].includes(gm.variant)?(r==='other'?0.56:0.80):r==='other'?0.72:0.94)*(gm.amount??1):0;
      g.D[0][r]=amount;
      g.A[r]=1-amount;
    }
    return g;
  }
  const set=(src,r,v)=>{(src==='A'?g.A:g.D[src])[r]+=v};
  for(const r of ROLES){
    const s=cur[r],span=Math.max(0.01,(t1-t0)/3);
    // Les bords utilisent déjà le fondu du son original.
    const fi=Math.min(roleFade(gm,r),k===0||k>=n?0.18:span);
    const fo=Math.min(roleFade(gm,r),k<0||k===n-1?0.18:span);
    if(prev[r]!==s&&t<t0+fi){
      const x=smoothstep((t-t0+fi)/(2*fi));set(prev[r],r,1-x);set(s,r,x);
    }else if(next[r]!==s&&t>t1-fo){
      const x=smoothstep((t-t1+fo)/(2*fo));set(s,r,1-x);set(next[r],r,x);
    }else set(s,r,1);
  }
  // Le motif annoncé s'efface quand le titre natif entre. Éviter de jouer
  // deux fois sa mélodie, puis laisser les instruments sortants au fondu.
  if(gm.melodyRelease){
    const m=gm.melodyRelease,x=smoothstep((t-m.t+m.bar/2)/m.bar);
    if(g.D[m.donor])for(const role of m.roles||['other'])g.D[m.donor][role]*=1-x;
  }
  const c=gmCut(gm,t);g.cut=c;if(c>0)for(const r of ROLES){g.A[r]*=1-c;for(const d of g.D)d[r]*=1-c}
  // Le filtre de la voix suit le fondu de batterie, plutôt que de changer d'un coup.
  g.hp=g.D.reduce((sum,d)=>sum+d.drums,0);g.o=originalWeight(gm,t);
  return g;
}
// texte de l'étape en cours (affichage)
export function gmScene(gm,t){
  if(gm.remix){
    const p=gm.remix;
    if(t<p.start)return 'Morceau original';
    if(t>=p.end)return gm.localDrums&&t<gm.autoStart?'Morceau original':'Relais AutoMix';
    if(p.id==='acapellaDrop')return p.label+(t<p.drop?' · voix seule':' · batterie B');
    if(p.id==='loopRoll'&&t>=p.roll[0]&&t<p.roll.at(-1))return p.label+' · boucle resserrée';
    if(p.switches)return p.label+(gmGains(gm,t).D[0].drums>.5?' · platine B':' · retour à A');
    return p.label;
  }
  const entry=gm.djEntry;
  if(entry&&t>=entry.start&&t<entry.end){
    const loop=entry.family==='loop'||entry.family==='combo'&&t>=entry.loopStart;
    return loop?'Boucle de B qui se resserre':'Cuts alternés A ↔ B';
  }
  if(gm.integrated&&t>=0&&t<gm.T)return 'Annonce rythmique intégrée au mélange';
  if(gm.recovery)return t<0||t>=gm.T?'Morceau original':'Annonce rythmique filtrée de '+(gm.donors[0]?.name||'titre suivant')+' · titre en cours conservé';
  const k=gmStage(gm,t),c=gmCut(gm,t)>0.5,nm=i=>gm.donors[i]?.name||'?';
  if(k<0)return 'Morceau original';if(k>=gm.stages.length)return 'Retour du morceau original';
  if(gm.vocalRelay){
    const v=gm.vocalRelay;
    if(t<v.start)return 'Morceau original';
    if(t<v.downbeat)return 'Cut '+v.label+' · voix seule';
    return 'Relais vocal · '+v.order.filter(r=>t>=v.entries[r]).map(r=>({drums:'batterie',bass:'basse',other:'instruments'})[r]).join(' + ');
  }
  if(gm.v===2&&c)return 'Cut de l’annonce · titre original maintenu';
  if(gm.v===2&&originalWeight(gm,t)===1)return 'Morceau original';
  if(c){const x=gm.cuts.find(x=>t>x.t0&&t<x.t1);return x&&x.kind==='chop'?'Hachures : la voix continue':'Cut : voix seule'}
  const s=gm.stages[k].src,parts=[];
  if(s.other!=='A')parts.push('mélodies de '+nm(s.other));
  if(s.drums!=='A'&&s.bass===s.drums)parts.push('batterie et basse de '+nm(s.drums));
  else{if(s.drums!=='A')parts.push((gm.variant==='percussion'?'percussions de ':'batterie de ')+nm(s.drums));if(s.bass!=='A')parts.push('basse de '+nm(s.bass))}
  return 'Voix d\'origine sur '+(parts.length?parts.join(', '):'ses instruments');
}

/* ---------- Calculs lourds (worker) ---------- */
function cubicAt(x,p){const i=Math.floor(p),t=p-i,x0=x[i-1]||0,x1=x[i]||0,x2=x[i+1]||0,x3=x[i+2]||0;return x1+0.5*t*(x2-x0+t*(2*x0-5*x1+4*x2-x3+t*(3*(x1-x2)+x3-x0)))}
function mapAt(map,t){ // map : [[temps du passage, temps du donneur], …] croissant ; linéaire par morceaux, prolongé aux bords
  let lo=1,hi=map.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(map[mid][0]<t)lo=mid+1;else hi=mid}const a=map[lo-1],b=map[lo];const sl=(b[1]-a[1])/(b[0]-a[0]);return {d:a[1]+(t-a[0])*sl,sl}}
export function grandMixClockMap(plan,from,to,origin,initialRate=1){
  const n=Math.max(1,Math.ceil((to-from)*32));
  return Array.from({length:n+1},(_,i)=>{const t=from+(to-from)*i/n;return [t-origin,incomingSourceAt(plan,t,initialRate)]});
}
export function grandMixAlignmentOk(a){
  if(!a?.ok||!Number.isFinite(a.afterMs)||Math.abs(a.afterMs)>GM.maxAlignMs)return false;
  // Old diagnostic records did not include half-window measurements.
  if(a.firstHalfMs==null&&a.secondHalfMs==null)return true;
  return !!a.firstHalfOk&&!!a.secondHalfOk&&[a.firstHalfMs,a.secondHalfMs].every(Number.isFinite)&&
    Math.max(Math.abs(a.firstHalfMs),Math.abs(a.secondHalfMs),Math.abs(a.secondHalfMs-a.firstHalfMs))<=GM.maxAlignMs;
}
function activeRms(x,y,gate,sr){ // RMS des blocs de 50 ms où gate>0,5 et où le son n'est pas un silence (30 dB sous le bloc le plus fort)
  const B=Math.round(0.05*sr),pw=[];for(let b=0;b+B<=x.length;b+=B){if(gate&&!(gate[Math.min(gate.length-1,Math.floor((b+B/2)/sr*1000))]>0.5))continue;let s=0;for(let i=b;i<b+B;i++)s+=x[i]*x[i]+y[i]*y[i];pw.push(s/(2*B))}
  if(!pw.length)return 0;const mx=Math.max(...pw),th=mx*1e-3;const a=pw.filter(v=>v>th);return a.length?Math.sqrt(mean(a)):0}
const DB=x=>20*Math.log10(Math.max(x,1e-9));
// Même mesure de niveau (puissance pondérée K, environ 3 s) pour la correction et la validation.
const LEVEL_HOP=0.1,LEVEL_W=30;
function smoothLevel(a){
  const o=new Float32Array(a.length),P=Float64Array.from(a,v=>10**(v/10));let s=0,c=0;
  for(let i=0;i<a.length;i++){s+=P[i];c++;if(i>=LEVEL_W){s-=P[i-LEVEL_W];c--}o[i]=10*Math.log10(Math.max(s/c,1e-12))}
  return o;
}
const levelTime=(t0,i)=>t0+(i-LEVEL_W/2+2)*LEVEL_HOP;
const nearCut=(gm,t)=>gm.cuts.some(x=>t>x.t0-1.6&&t<x.t1+1.6);
function compensateLevel(L,R,sr,gm,clipT0,reference){
  // Deux passes bornées, sans relever les cuts créatifs ni les silences ; le raccord original reste intact.
  // La correction est complémentaire au gain par stem et se fait sur le mix réel (les signaux peuvent être corrélés).
  const correction=new Float32Array(reference.length);let maxBefore=0,passes=0,minGain=0,maxGain=0;
  for(let pass=0;pass<GM.levelPasses;pass++){
    const current=smoothLevel(loudness(L,R,sr).momentary),len=Math.min(current.length,reference.length);
    if(len<=LEVEL_W)break;
    const target=new Float32Array(len);let needed=false;
    for(let i=LEVEL_W;i<len;i++){
      const t=levelTime(clipT0,i),d=current[i]-reference[i];
      if(t<0||t>gm.T||reference[i]<-50||!Number.isFinite(d))continue;
      if(pass===0&&!nearCut(gm,t))maxBefore=Math.max(maxBefore,d);
      const db=d>GM.levelTargetDb?-(d-GM.levelTargetDb):d<-GM.levelTargetDb&&!nearCut(gm,t)?-d-GM.levelTargetDb:0;
      target[i]=clamp(db,-GM.maxLevelCutDb-correction[i],GM.maxLevelBoostDb-correction[i]);
      if(Math.abs(target[i])>0.15)needed=true;
    }
    if(!needed)break;
    // Lissage symétrique sur ~0,7 s ; interpolation continue en dB, sans variations échantillon à échantillon.
    const sm=new Float32Array(len),radius=7;
    for(let i=0;i<len;i++){let sum=0,w=0;for(let j=Math.max(0,i-radius);j<=Math.min(len-1,i+radius);j++){const v=radius+1-Math.abs(j-i);sum+=target[j]*v;w+=v}
      sm[i]=clamp(sum/w,-GM.maxLevelCutDb-correction[i],GM.maxLevelBoostDb-correction[i]);correction[i]+=sm[i];
      minGain=Math.min(minGain,correction[i]);maxGain=Math.max(maxGain,correction[i])}
    const off=LEVEL_W/2-2;
    for(let i=0;i<L.length;i++){
      const t=clipT0+i/sr,x=clamp(i/sr/LEVEL_HOP+off,0,len-1),j=Math.floor(x),f=x-j;
      const db=(sm[j]+(sm[Math.min(len-1,j+1)]-sm[j])*f)*(1-originalWeight(gm,t));
      const g=10**(db/20);L[i]*=g;R[i]*=g;
    }
    passes++;
  }
  return {levelPasses:passes,bumpBeforeDb:+maxBefore.toFixed(1),levelCutDb:+minGain.toFixed(1),levelBoostDb:+maxGain.toFixed(1)};
}

/* Repli GrandMix indépendant : une annonce rythmique extraite du vrai
   fichier B, avant le début du clip AutoMix (ou avant la reprise native).
   Pas de séparation factice : le master A n'est jamais remplacé par des stems
   estimés. Les attaques de B sont filtrées, découpées et placées sur A. */
export function recoveryWindow(a,earliest,boundary){
  if(!Number.isFinite(earliest)||!Number.isFinite(boundary)||boundary-earliest<3.2)return null;
  const g=a?.grid||{},end=Math.min(boundary-.18,a?.audible?.end??boundary),startMin=Math.max(earliest+1.4,a?.audible?.start??0);
  const beats=Array.from(g.beats||[]),db=Array.from(g.downbeats||[]);
  const valid=x=>x.length>=2&&x.every((v,i)=>Number.isFinite(v)&&(!i||v>x[i-1]));
  if(valid(beats)&&valid(db)){
    for(const nb of [8,4,2]){
      for(let e=db.length-1;e>=nb;e--){
        if(db[e]>end)continue;
        const w0=db[e-nb],w1=db[e],T=w1-w0;
        if(w0<startMin)break;
        if(T>29||T<3.2)continue;
        const times=beats.filter(t=>t>=w0-.025&&t<w1-.025).map(t=>Math.max(0,t-w0));
        if(times.length<nb*2||times.some((t,i)=>i&&t-times[i-1]<.12))continue;
        const beat=median(times.slice(1).map((t,i)=>t-times[i]));
        return {w0,w1,T,nb,beat,bar:T/nb,beatT:times,gridBased:true};
      }
    }
  }
  // Aucun nombre de mesures inventé si la grille est absente : le worker
  // recherche les attaques effectivement présentes dans le dernier extrait.
  const w1=end,w0=Math.max(startMin,w1-16),T=w1-w0;
  return T>=1.5?{w0,w1,T,nb:null,beat:.5,bar:2,beatT:null,gridBased:false}:null;
}
const pcmChannel=(b,ch)=>b.getChannelData(Math.min(ch,b.numberOfChannels-1));
// Les repères sont relatifs au passage GrandMix, même quand son préambule
// traverse la rampe de tempo d'AutoMix. Réserver le relais au plan d'origine.
function grandMixEntry({a,b,plan,beatT,until,sourceA,sourceB,aligned,recentEntries,recentEntryVariant,seed,offset}){
  if(!Array.isArray(recentEntries)||plan?.djEntry||plan?.align===false||!aligned||
      !gridOk(a)||!gridOk(b)||!beatT?.length)return null;
  const grid=entryGrid(a.grid);
  // Pour une grille en demi-tempo, ne subdiviser que sur des pulsations
  // effectivement détectées. Le raccord conserve le tempo de la grille initiale.
  if(grid!==a.grid.beats){
    beatT=offset==null?grid.filter(t=>t>=sourceA-.001&&t<=sourceA+until+.001).map(t=>Math.max(0,t-sourceA)):
      joinedRecoveryBeats(plan,a,b,offset,offset+until+.001,grid);
  }
  const barAt=(track,t)=>Math.max(0,nearestIdx(track.grid.downbeats,t));
  return chooseDjEntry({mode:'grand',a,b,aligned,recentEntries,recentEntryVariant,seed,
    exitBar:barAt(a,sourceA),entryBar:barAt(b,sourceB),
    beatTimes:Array.from(beatT).filter(t=>t<=until+.001)});
}
export async function buildGrandMixRecovery(o){
  const at=()=>typeof o.position==='function'?o.position():o.earliest;
  if(o.cancelled?.())return {ok:false,why:'préparation remplacée'};
  let W=recoveryWindow(o.A.analysis,Math.max(o.earliest,at()),o.boundary);
  const next=(o.cands||[]).find(c=>c.key===o.incomingKey&&c.key!==o.A.key&&c.isNext!==false);
  if(!W||!next)return {ok:false,why:!next?'aucun titre suivant disponible':'temps insuffisant pour une annonce'};
  const t0=performance.now(),b=await next.load();
  if(o.cancelled?.())return {ok:false,why:'préparation remplacée'};
  W=recoveryWindow(o.A.analysis,Math.max(o.earliest,at()),o.boundary);
  if(!W)return {ok:false,why:'temps insuffisant pour une annonce'};
  const a=o.A.buffer,sr=a.sampleRate,bsr=b.sampleRate;
  if(!(sr>0&&bsr>0))return {ok:false,why:'audio non disponible'};
  const a0=Math.max(0,Math.round(W.w0*sr)),a1=Math.min(a.length,Math.round(W.w1*sr)),n=a1-a0;
  if(n<1.5*sr)return {ok:false,why:'extrait sortant trop court'};
  const aL=pcmChannel(a,0).slice(a0,a1),aR=pcmChannel(a,1).slice(a0,a1);
  // Chercher dans le véritable début audible de B ou autour de son entrée,
  // sans lire ni transmettre le titre entier. Les deux zones sont locales.
  const beg=Math.max(0,next.analysis?.audible?.start??0);
  const entry=Number.isFinite(o.entry)?o.entry:beg;
  const end=Math.min(b.length/bsr,next.analysis?.audible?.end??b.length/bsr);
  const starts=[Math.max(beg,entry-.3),beg,Math.min(end-1,beg+8),beg+(end-beg)*.45,Math.max(beg,end-14)].filter((v,i,l)=>v>=0&&v<end-.3&&l.findIndex(x=>Math.abs(x-v)<.5)===i);
  let result=null,sourceStart=beg;
  for(const start of starts){
    if(o.cancelled?.()||at()>=W.w0-.4)break;
    const j0=Math.floor(start*bsr),j1=Math.min(b.length,Math.ceil(Math.min(end,start+14)*bsr));
    if(j1-j0<.25*bsr)continue;
    const bL=pcmChannel(b,0).slice(j0,j1),bR=pcmChannel(b,1).slice(j0,j1);
    const donorBeats=Array.from(next.analysis?.grid?.beats||[]).filter(t=>t>=j0/bsr&&t<j1/bsr-.06).map(t=>t-j0/bsr);
    const L=aL.slice(),R=aR.slice();
    const djEntry=grandMixEntry({a:o.A.analysis,b:next.analysis,plan:o.incomingPlan,beatT:W.beatT,until:W.T-W.beat,
      sourceA:W.w0,sourceB:start,aligned:W.gridBased&&donorBeats.length>=4,recentEntries:o.recentEntries,recentEntryVariant:o.recentEntryVariant,seed:o.seed});
    result=await o.engine.call({op:'gmRecovery',sr,bsr,L,R,bL,bR,beatT:W.beatT,donorBeats,djEntry,pattern:o.pattern,playbackGain:o.playbackGain??1,T:n/sr},[L.buffer,R.buffer,bL.buffer,bR.buffer]);
    if(result.recoveryOk!=null)result.ok=result.recoveryOk;
    if(result.ok){sourceStart=j0/bsr;break}
  }
  if(o.cancelled?.())return {ok:false,why:'préparation remplacée'};
  next.release?.();
  if(!result?.ok)return {ok:false,why:result?.why||'aucune attaque exploitable avant le prochain titre'};
  const T=n/sr,gm={v:2,recovery:true,texture:!!result.metrics.texture,variant:'percussion',amount:result.amount,w0:a0/sr,w1:a1/sr,T,nb:W.nb,
    beat:W.beat,bar:W.bar,beatT:W.beatT||[],oT0:0,stages:[{u0:0,u1:(W.nb||4)/4,t0:0,t1:T,src:{other:'A',drums:0,bass:'A'}}],cuts:[],
    melodyRelease:{donor:0,roles:['drums'],t:Math.max(0,T-Math.min(W.bar,T/3)),duration:Math.min(W.bar,T/3),bar:W.bar},
    donors:[{key:next.key,idx:next.idx,name:next.name,roles:['drums'],shift:0,startSec:sourceStart,note:'annonce audio filtrée, sans séparation IA'}]};
  // Réserve autonome : même annonce de cuts avant les premiers extraits.
  const cueN=Math.max(0,Math.min(Math.round(2.5*sr),a0-Math.ceil((at()+.8)*sr))),cue0=a0-cueN;
  let L=result.L,R=result.R,outStart=a0,outN=n,clipT0=0;
  if(result.djEntry)gm.djEntry=result.djEntry;
  if(!o.noCue&&!gm.djEntry&&cueN>=.25*sr){
    const l=new Float32Array(cueN+n),r=new Float32Array(cueN+n);
    l.set(pcmChannel(a,0).subarray(cue0,a0));r.set(pcmChannel(a,1).subarray(cue0,a0));l.set(L,cueN);r.set(R,cueN);
    const cuts=applyGrandMixCueCuts(l,r,sr,{end:cueN/sr,beat:W.beat,beatTimes:(o.A.analysis?.grid?.beats||[]).filter(t=>t>=cue0/sr&&t<a0/sr).map(t=>t-cue0/sr)});
    const peak=estimatedTruePeak(l,r)*(o.playbackGain??1);
    if(cuts.length&&Number.isFinite(peak)&&peak<=PEAK_CEILING*10**(.05/20)){
      L=l;R=r;outStart=cue0;outN=l.length;clipT0=-cueN/sr;gm.cuts=cuts.map(c=>({...c,t0:c.t0+clipT0,t1:c.t1+clipT0}));
      result.metrics.truePeak=peak;result.metrics.truePeakDb=+DB(peak).toFixed(2);
    }
  }
  return {ok:true,joined:false,recovery:true,L,R,a0:outStart,n:outN,clipT0,gm,metrics:{...result.metrics,sepCalls:0,sepMs:0,durationSec:T,ms:Math.round(performance.now()-t0)}};
}
// Annonce intégrée au PCM AutoMix déjà vérifié. Aucun second lecteur,
// aucune nouvelle séparation cloud et aucune modification de l'horloge.
export function joinedRecoveryPlacement(plan,_recent=[],{availableBefore=0,dj=false}={}){
  const P=plan.preSec||0,T=plan.T,beat=clamp(plan.beatSec||.5,.20,1.5),bar=4*beat;
  // Deux temps de cuts et au moins quelques temps d'annonce avant le fondu.
  // Le préfixe est du PCM natif local : l'horloge et la durée AutoMix ne bougent pas.
  const prefix=Math.min(Math.max(0,availableBefore),Math.max(3,6*beat,dj?Math.min(12*beat-P,65-T-P):0));
  const cueStart=-prefix,space=prefix+P;
  const start=space>.25?cueStart+Math.min(2.5*beat,space*.45):cueStart;
  return {mode:'before',start,end:P+T,beat,bar,cueStart,prefix};
}
// Coupures courtes et lissées qui se TERMINENT sur des temps de A.
// Les motifs varient, mais aucun cut ne dépasse le début de GrandMix.
export function applyGrandMixCueCuts(L,R,sr,{start=0,end,beat=.5,beatTimes=[],pattern='pulsation'}={}){
  const max=Math.min(L.length,R.length)/sr,from=clamp(start,0,max),to=clamp(end,from,max),span=to-from;
  if(span<.22)return [];
  const step=clamp(beat,.2,1.5);
  let boundaries=beatTimes.filter(t=>Number.isFinite(t)&&t>from+.10&&t<=to-.025).sort((a,b)=>a-b);
  if(boundaries.length<2){
    // Grille absente : privilégier des attaques réellement audibles.
    const real=Array.from(strongOnsets(L.subarray(Math.round(from*sr),Math.round(to*sr)),R.subarray(Math.round(from*sr),Math.round(to*sr)),sr),v=>from+v/sr).filter(t=>t>from+.10&&t<to-.025);
    if(real.length>=2)boundaries=real;
  }
  if(boundaries.length<2)boundaries=[from+span*.43,from+span*.93];
  const count=pattern==='montée'?3:2,cuts=[];
  for(const [k,t1] of boundaries.slice(-count).entries()){
    const last=cuts.at(-1),dur=Math.min(step*(pattern==='contre-accents'?(k%2?.34:.20):pattern==='montée'?.18+k*.07:.25),span*.22);
    const t0=Math.max(from+.015,last?last.t1+.035:from+.015,t1-dur);
    if(t1-t0<.035)continue;
    const i0=Math.round(t0*sr),i1=Math.round(t1*sr),edge=Math.max(1,Math.min(Math.round(.012*sr),Math.floor((i1-i0)/3)));
    for(let i=i0;i<i1;i++){const wet=smoothstep(Math.min((i-i0)/edge,(i1-1-i)/edge)),gain=1-.86*wet;L[i]*=gain;R[i]*=gain}
    cuts.push({t0,t1,kind:'announcement'});
  }
  return cuts;
}
export function joinedRecoveryBeats(plan,a,b,start,end,sourceGrid=a?.grid?.beats||[]){
  const P=plan.preSec||0,rate=plan.aRate?.rA??1,exit=plan.exit.time,src0=plan.clipStart??exit;
  const raw=[];
  for(const s of sourceGrid){
    if(s<src0+Math.min(0,start)||s>exit+plan.Lo*rate+.01)continue;
    const t=s<src0?s-src0:s<exit?leadElapsedAtSource(P,rate,s-src0):P+(s-exit)/rate;
    if(t>=start&&t<Math.min(end,P+plan.Lo))raw.push(t-start);
  }
  const bAt=t=>plan.entry.time+rateIntegral(plan.rate.points,t+(plan.advanceSec||0)-(plan.bDelay||0));
  const tail0=bAt(plan.Lo),tail1=bAt(plan.T);
  for(const s of b?.grid?.beats||[]){
    if(s<tail0||s>tail1)continue;
    let lo=plan.Lo,hi=plan.T;for(let j=0;j<24;j++){const m=(lo+hi)/2;if(bAt(m)<s)lo=m;else hi=m}
    const t=P+(lo+hi)/2;if(t>=start&&t<end-.08)raw.push(t-start);
  }
  return raw.sort((x,y)=>x-y).filter((t,i,v)=>!i||t-v[i-1]>.10);
}
// Trois phrasés du repli local : ce sont des accents sur les attaques
// réelles de B, pas de fausses pistes séparées. Pas de nouvelle requête IA.
export const LOCAL_GM_PATTERNS=Object.freeze(['pulsation','contre-accents','montée']);
export function chooseLocalGmPattern(recent=[]){
  const list=recent.slice(-6);
  return [...LOCAL_GM_PATTERNS].sort((a,b)=>list.filter(x=>x===a).length-list.filter(x=>x===b).length+
    4*(Number(a===list.at(-1))-Number(b===list.at(-1))))[0];
}
export function localGmAccent(pattern,k,total){
  if(pattern==='contre-accents')return [.48,1,.48,.92][k%4];
  if(pattern==='montée')return (.56+.44*clamp(k/Math.max(1,total-1),0,1))*[1,.74,.92,.78][k%4];
  return [1,.72,.92,.72][k%4];
}
export async function buildJoinedGrandMixRecovery({engine,base,A,B,recent=[],recentPatterns=[],recentEntries,recentEntryVariant,recentRemixes,recentVariants=[],seed,earliest=0,cancelled=()=>false}){
  const plan=base.plan,buf=base.buffer,donor=B.buffer,sr=buf.sampleRate,bsr=donor.sampleRate;
  if((!plan.align&&plan.continuity!=='native')||!Number.isFinite(plan.T)||cancelled())return {ok:false,why:'raccord indisponible'};
  const source0=Math.round((plan.clipStart??plan.exit.time)*sr);
  const available=A.buffer?.sampleRate===sr?Math.max(0,(source0-Math.max(0,Math.ceil(earliest*sr)))/sr):0;
  const dj=Array.isArray(recentEntries)&&plan.align&&!plan.djEntry&&gridOk(A.analysis)&&gridOk(B.analysis);
  const w=joinedRecoveryPlacement(plan,recent,{availableBefore:available,dj}),pattern=chooseLocalGmPattern(recentPatterns);
  const prefixN=Math.round(w.prefix*sr),prefixSec=prefixN/sr,sourceStart=source0-prefixN;
  const end=prefixN+buf.length,start=clamp(prefixN+Math.round(w.start*sr),0,end),n=end-start,T=n/sr;
  // La durée de 30 s de calcul cloud reste inchangée. Cette annonce locale
  // englobe aussi le préambule natif et la rampe de tempo.
  if(T<1.5||T>65)return {ok:false,why:'fenêtre intégrée indisponible'};
  const rawL=new Float32Array(end),rawR=new Float32Array(end),gain=plan.gains?.A??1;
  if(prefixN)for(const [ch,dst] of [[0,rawL],[1,rawR]]){
    const src=pcmChannel(A.buffer,ch);
    for(let k=0;k<prefixN;k++)dst[k]=src[sourceStart+k]*gain;
  }
  rawL.set(pcmChannel(buf,0),prefixN);rawR.set(pcmChannel(buf,1),prefixN);
  const offset=(start-prefixN)/sr,beatT=joinedRecoveryBeats(plan,A.analysis,B.analysis,offset,buf.length/sr);
  const cueBeats=joinedRecoveryBeats(plan,A.analysis,B.analysis,-prefixSec,offset);
  const entry=plan.entry.time,first=B.analysis?.audible?.start??0,last=donor.duration??donor.length/bsr;
  // Les intros silencieuses ou sans attaques ne doivent pas condamner toute l'annonce.
  const starts=[Math.max(first,entry-.3),first,first+8,first+(last-first)*.45,Math.max(first,last-14)].filter((v,i,l)=>v<last-.3&&l.findIndex(x=>Math.abs(x-v)<.5)===i);
  const t0=performance.now();let r=null,beg=first;
  const autoStart=(plan.preSec||0)-offset;
  // Quand B commence à zéro, aucun préambule à séparer. Prendre une
  // mesure déjà décodée, sans sauter l'intro et sans avancer sa reprise.
  const local=dj&&Array.isArray(recentRemixes)&&sr===bsr&&
    (recentRemixes.at(-1)!=='drumSwap'||recentVariants.at(-1)==='percussion')&&
    [A,B].every(t=>t.analysis.grid.confidence>=.75&&!['unknown','uncertain'].includes(t.analysis.grid.tempoStatus));
  const lastBeat=local?beatT.findIndex(t=>Math.abs(t-autoStart)<.025):-1;
  const entryOnBar=local&&B.analysis.grid.downbeats.some(t=>Math.abs(t-entry)<.025);
  const exitOnBar=local&&A.analysis.grid.downbeats.some(t=>Math.abs(t-plan.exit.time)<.025);
  for(const candidate of starts){
    if(cancelled())return {ok:false,why:'préparation remplacée'};
    beg=candidate;const j0=Math.floor(beg*bsr),j1=Math.floor(Math.min(last,beg+14)*bsr);
    if(j1-j0<.25*bsr)continue;
    const bL=pcmChannel(donor,0).slice(j0,j1),bR=pcmChannel(donor,1).slice(j0,j1);
    const donorBeats=(B.analysis?.grid?.beats||[]).filter(t=>t>=j0/bsr&&t<j1/bsr-.06).map(t=>t-j0/bsr);
    const L=rawL.slice(start,end),R=rawR.slice(start,end);
    const djEntry=grandMixEntry({a:A.analysis,b:B.analysis,plan,beatT,offset,until:(plan.preSec||0)-offset,
      sourceA:(sourceStart+start)/sr,sourceB:beg,aligned:dj&&donorBeats.length>=4,recentEntries,recentEntryVariant,seed});
    let drumWindow=null;
    if(lastBeat>=4&&entryOnBar&&exitOnBar&&candidate===starts[0]){
      const j=donorBeats.findIndex(t=>Math.abs(t+j0/bsr-entry)<.025);
      const size=lastBeat>=8&&beatT[lastBeat]-beatT[lastBeat-8]<=5.6?8:4;
      if(j>=0&&j+size<donorBeats.length)
        drumWindow={beats:beatT.slice(lastBeat-size,lastBeat+1),source:donorBeats.slice(j,j+size+1)};
    }
    r=await engine.call({op:'gmRecovery',sr,bsr,L,R,bL,bR,beatT:beatT.length>=4?beatT:null,donorBeats,djEntry,drumWindow,playbackGain:1,T,joined:true,pattern},[L.buffer,R.buffer,bL.buffer,bR.buffer]);
    if(r.recoveryOk??r.ok)break;
  }
  if(cancelled())return {ok:false,why:'préparation remplacée'};
  if(!(r?.recoveryOk??r?.ok))return {ok:false,why:r?.why||'annonce intégrée non validée'};
  // Le rendu est en temps audio, pas en secondes source. Les bords de
  // l'annonce sont identiques au clip AutoMix ; le raccord natif reste exact.
  rawL.set(r.L,start);rawR.set(r.R,start);
  const cueCuts=r.djEntry||r.remix?[]:applyGrandMixCueCuts(rawL,rawR,sr,{start:0,end:start/sr,beat:w.beat,beatTimes:cueBeats,pattern});
  const peak=estimatedTruePeak(rawL,rawR);
  const outL=rawL.slice(prefixN),outR=rawR.slice(prefixN);
  if(!Number.isFinite(peak)||peak>PEAK_CEILING*10**(.05/20))return {ok:false,why:'crête du clip intégré trop haute'};
  const beat=w.beat,bar=w.bar,nb=beatT.length>=4?Math.floor(beatT.length/4):null,fade=Math.min(1.2,T/3);
  const gm={v:2,recovery:true,texture:!!r.metrics.texture,integrated:true,placement:offset<(plan.preSec||0)?'before':'during',pattern,variant:'percussion',amount:r.amount,w0:0,w1:T,T,nb:nb||null,beat,bar,beatT,oT0:0,
    stages:[{u0:0,u1:(nb||4)/4,t0:0,t1:T,src:{other:'A',drums:0,bass:'A'}}],cuts:cueCuts.map(c=>({...c,t0:c.t0-start/sr,t1:c.t1-start/sr})),
    melodyRelease:{donor:0,roles:['drums'],t:T-fade,duration:fade,bar},
    donors:[{key:B.key,idx:B.idx,name:B.name,roles:['drums'],shift:0,startSec:beg,note:'annonce audio filtrée, sans séparation IA'}]};
  if(r.djEntry)gm.djEntry=r.djEntry;
  if(r.remix){
    Object.assign(gm,{localDrums:true,remix:r.remix,autoStart,variant:'drums'});
    gm.donors[0].note='batterie estimée localement';
    delete gm.pattern;
  }
  return {ok:true,joined:true,L:outL,R:outR,offset,prefix:prefixN?{L:rawL.slice(0,prefixN),R:rawR.slice(0,prefixN),duration:prefixSec}:null,gm,metrics:{...r.metrics,truePeak:peak,truePeakDb:+DB(peak).toFixed(2),sepCalls:0,sepMs:0,durationSec:T,ms:Math.round(performance.now()-t0)}};
}
// Sans pistes séparées, seule la bande d'attaques participe au dialogue.
// La soustraction de cette même bande conserve le grave de A, même pendant
// une reprise de B. Le signal de contrôle et les bords restent inchangés.
function recoveryEntry(m,DL,DR,amount,aOns,bOns,donors,H,J){
  const {djEntry:entry,L,R,sr,bsr}=m;
  if(!entry||entry.start<0||entry.end>Math.min(16,L.length/sr))return null;
  const times=entry.beatTimes;
  const hits=donors.filter(d=>bOns.includes(d.t));
  if(hits.length<2||times.filter(t=>aOns.some(x=>Math.abs(x-t)<.045)).length<2)return null;
  const n=Math.round(entry.end*sr);
  const a={L:zpf(L.subarray(0,n),'highpass',850,sr,1),R:zpf(R.subarray(0,n),'highpass',850,sr,1)};
  const mix={L:a.L.slice(),R:a.R.slice()},b={L:new Float32Array(n),R:new Float32Array(n)};
  for(let i=0;i<n;i++){mix.L[i]+=amount*DL[i];mix.R[i]+=amount*DR[i]}
  for(let k=0;k<times.length-1;k++){
    const start=Math.round(times[k]*sr),src=hits[k%hits.length].t*bsr;
    for(let i=0;i<.115*sr&&start+i<n;i++){
      const t=i/sr,q=src+t*bsr,w=smoothstep(t/.003)*smoothstep((.115-t)/.025);
      b.L[start+i]=w*cubicAt(H,q);b.R[start+i]=w*cubicAt(J,q);
    }
  }
  if(!renderDjEntry({entry,a,b,mix,sr,gainB:amount}))return null;
  for(let i=Math.round(entry.start*sr);i<n;i++){
    DL[i]=(mix.L[i]-a.L[i])/amount;DR[i]=(mix.R[i]-a.R[i])/amount;
  }
  return entry;
}
// Une seule crête tardive du fondu ne doit pas rendre toute l'entrée
// inaudible. Réduire localement le signal ajouté, en stéréo, sans toucher
// à A. Le contrôle final des crêtes inter-échantillons reste obligatoire.
function fitRecoveryPeaks(L,R,DL,DR,sr,amount,ceiling){
  const block=Math.round(sr*.01),count=Math.ceil(L.length/block),gains=new Float32Array(count).fill(1);
  const safe=ceiling*.985;
  for(let i=0;i<L.length;i++){
    const dl=amount*DL[i],dr=amount*DR[i];
    if(Math.abs(L[i]+dl)<=safe&&Math.abs(R[i]+dr)<=safe)continue;
    const k=Math.floor(i/block);
    if(Math.abs(L[i]+dl)>safe&&dl)gains[k]=Math.min(gains[k],Math.max(0,(safe*Math.sign(dl)-L[i])/dl));
    if(Math.abs(R[i]+dr)>safe&&dr)gains[k]=Math.min(gains[k],Math.max(0,(safe*Math.sign(dr)-R[i])/dr));
  }
  for(let k=0;k<count;k++){
    const a=Math.min(gains[k-1]??1,gains[k]),b=Math.min(gains[k],gains[k+1]??1);
    if(a===1&&b===1)continue;
    for(let i=k*block;i<Math.min(L.length,(k+1)*block);i++){
      const g=a+(b-a)*smoothstep(i/block-k);DL[i]*=g;DR[i]*=g;
    }
  }
}
function recoveryRender(m){
  const {sr,bsr,L,R,bL,bR}=m,n=Math.min(L.length,R.length),T=n/sr;
  const reject=why=>({ok:false,why});
  if(!(sr>0&&bsr>0&&n>=sr*1.5&&bL.length>bsr*.2&&bR.length===bL.length))return reject('extrait audio insuffisant');
  if(!Number.isFinite(estimatedTruePeak(L,R))||!Number.isFinite(estimatedTruePeak(bL,bR)))return reject('audio non fini');
  if(m.drumWindow){
    const swap=localDrumSwap({...m,...m.drumWindow});
    if(swap){
      const {mix,start,end,pairs,bump,hole,deltaDb}=swap;
      const peak=estimatedTruePeak(mix.L,mix.R),original=clickRate(L,R,sr,start,end),clicks=clickRate(mix.L,mix.R,sr);
      if(peak<=PEAK_CEILING&&clicks-original<=GM.maxClickAdd){
        L.set(mix.L,start);R.set(mix.R,start);
        return {ok:true,L,R,amount:1,remix:{id:'drumSwap',label:'Drum Swap · estimation locale',start:start/sr,end:end/sr},
          metrics:{events:pairs,recovery:true,gridBased:true,deltaDb,bumpDb:bump,holeDb:hole,holeSec:0,
            clicks,clicksOrig:original,peakValid:true,limitDb:0},transfer:[L.buffer,R.buffer]};
      }
    }
  }
  // Haute fréquence : pas de kick/basse doublés. Les très courtes enveloppes
  // privilégient les transitoires, sans prétendre isoler les vraies percussions.
  let H=zpf(bL,'highpass',Math.min(850,bsr*.15),bsr,1),J=zpf(bR,'highpass',Math.min(850,bsr*.15),bsr,1);
  const aOns=Array.from(strongOnsets(L,R,sr),x=>x/sr),bOns=Array.from(strongOnsets(H,J,bsr),x=>x/bsr);
  const near=(times,t,max)=>{let best=t,d=max;for(const x of times){const e=Math.abs(x-t);if(e<d){best=x;d=e}}return best};
  let targets=Array.isArray(m.beatT)&&m.beatT.length>=4?m.beatT.map(t=>near(aOns,t,.045)):aOns.filter((t,i,l)=>t>0&&t<T-.15&&(!i||t-l[i-1]>=.12));
  targets=targets.filter((t,i,l)=>Number.isFinite(t)&&t>=0&&t<T-.13&&(!i||t-l[i-1]>=.12));
  const texture=targets.length<4;
  // Sans pulsation fiable, annoncer des touches de son réel avec des
  // enveloppes douces, sans prétendre avoir mesuré un tempo.
  if(texture){const step=Math.max(.35,Math.min(1.2,T/5));targets=Array.from({length:Math.max(3,Math.floor(T/step))},(_,i)=>(i+.35)*step).filter(t=>t<T-.14);}
  let donors=Array.isArray(m.donorBeats)&&m.donorBeats.length>=2?m.donorBeats.map(t=>near(bOns,t,.10)):bOns;
  if(donors.length<2){
    // Même pour un morceau instrumental sans attaque franche : de courtes
    // touches de son réel, filtrées et cadencées, jamais un signal synthétique.
    donors=Array.from({length:Math.min(32,Math.floor(bL.length/bsr/.25))},(_,i)=>i*.25);
  }
  const snippetSec=texture?.32:.115,span=Math.round(snippetSec*bsr),score=t=>{
    const j=Math.max(0,Math.round(t*bsr));let q=0,c=0;
    for(let i=j;i<Math.min(H.length,j+span);i+=2){q+=H[i]*H[i]+J[i]*J[i];c+=2}
    return c?Math.sqrt(q/c):0;
  };
  donors=donors.filter(t=>Number.isFinite(t)&&t>=0&&t+snippetSec<=H.length/bsr).map(t=>({t,energy:score(t)}));
  const candidateTimes=donors.map(d=>d.t);
  const audible=ds=>{const top=Math.max(0,...ds.map(d=>d.energy));return ds.filter(d=>d.energy>Math.max(.00025,top*.08)).slice(0,24)};
  donors=audible(donors);
  if(!donors.length){
    // Chercher une plage médium réelle si B manque de hautes fréquences,
    // tout en laissant la basse de A intacte.
    H=zpf(bL,'highpass',Math.min(220,bsr*.1),bsr,1);J=zpf(bR,'highpass',Math.min(220,bsr*.1),bsr,1);
    donors=audible(candidateTimes.map(t=>({t,energy:score(t)})));
  }
  if(!donors.length)return reject('aucun extrait audible du titre suivant');
  const DL=new Float32Array(n),DR=new Float32Array(n);
  const fade=m.joined?Math.min(1.2,T/3):Math.min(T/3,Math.max(.55,T*.12)),env=t=>smoothstep(t/fade)*smoothstep((T-t)/fade);
  let events=0;
  for(let k=0;k<targets.length;k++){
    const t=targets[k],i0=Math.round(t*sr),offset=m.pattern==='contre-accents'?1:0,d=donors[(k+offset)%donors.length],j0=Math.round(d.t*bsr);
    const dur=Math.min(snippetSec,(targets[k+1]??T)-t-.008,T-t);
    if(!(dur>.025))continue;
    const len=Math.round(dur*sr),attack=Math.min(texture?.075:.006,dur*.2),release=Math.min(texture?.12:.035,dur*.4);
    for(let i=0;i<len&&i0+i<n;i++){
      const u=i/sr,q=j0+u*bsr,w=smoothstep(u/attack)*smoothstep((dur-u)/release)*env(t+u)*(m.joined||m.pattern?localGmAccent(m.pattern,k,targets.length):1);
      DL[i0+i]+=w*cubicAt(H,q);DR[i0+i]+=w*cubicAt(J,q);
    }
    events++;
  }
  let pa=0,pd=0;
  for(let i=0;i<n;i++){pa+=L[i]*L[i]+R[i]*R[i];pd+=DL[i]*DL[i]+DR[i]*DR[i]}
  if(events<(texture?2:4)||pd<1e-10)return reject('annonce sans énergie exploitable');
  const gainA=Number.isFinite(m.playbackGain)&&m.playbackGain>0?m.playbackGain:1,ceil=PEAK_CEILING*10**(.05/20);
  let amount=Math.min(6,.22*Math.sqrt(Math.max(pa,1e-8)/pd)),outL,outR,peak,bump,hole,delta;
  const djEntry=texture?null:recoveryEntry(m,DL,DR,amount,aOns,bOns,donors,H,J);
  if(djEntry)fitRecoveryPeaks(L,R,DL,DR,sr,amount,ceil/gainA);
  const devs=[];
  for(let attempt=0;attempt<5;attempt++){
    outL=new Float32Array(n);outR=new Float32Array(n);let dif=0;
    for(let i=0;i<n;i++){outL[i]=L[i]+amount*DL[i];outR[i]=R[i]+amount*DR[i];dif+=(outL[i]-L[i])**2+(outR[i]-R[i])**2}
    // Bord natif exact. Une crête excessive est corrigée sur le donneur,
    // jamais en abaissant brutalement le morceau sortant.
    outL[0]=L[0];outR[0]=R[0];outL[n-1]=L[n-1];outR[n-1]=R[n-1];
    peak=estimatedTruePeak(outL,outR)*gainA;delta=Math.sqrt(dif/Math.max(pa,1e-8));
    devs.length=0;const block=Math.round(sr);
    for(let b=0;b+block<=n;b+=block){let p=0,q=0;for(let i=b;i<b+block;i+=2){p+=L[i]**2+R[i]**2;q+=outL[i]**2+outR[i]**2}if(p>1e-6)devs.push(10*Math.log10((q+1e-9)/(p+1e-9)))}
    bump=Math.max(0,...devs);hole=Math.min(0,...devs);
    if(Number.isFinite(peak)&&peak<=ceil&&bump<=GM.maxBumpDb&&hole>=-GM.holeDb)break;
    amount*=.48;
  }
  // En cas d'échec du contrôle, conserver l'annonce locale déjà disponible.
  const fallback=why=>djEntry?recoveryRender({...m,djEntry:null}):reject(why);
  if(!Number.isFinite(peak)||peak>ceil||bump>GM.maxBumpDb||hole< -GM.holeDb||delta<.018)return fallback('annonce trop faible ou niveau non validé');
  const cO=clickRate(L,R,sr),cR=clickRate(outL,outR,sr);
  if(cR-cO>GM.maxClickAdd+2)return fallback('annonce : discontinuités audio mesurées');
  return {ok:true,L:outL,R:outR,djEntry,amount:Math.min(.5,Math.max(.05,delta)),metrics:{recovery:true,events,texture,gridBased:!texture&&Array.isArray(m.beatT),deltaDb:+DB(delta).toFixed(1),truePeak:peak,truePeakDb:+DB(peak).toFixed(2),peakValid:true,bumpDb:+bump.toFixed(1),holeDb:+hole.toFixed(1),holeSec:0,medianDevDb:+median(devs).toFixed(1),clicks:cR,clicksOrig:cO,limitDb:0},transfer:[outL.buffer,outR.buffer]};
}

export const gmOps={
  gmRecovery:recoveryRender,
  gmChroma(m){return {frames:chromaFrames(m.mono,m.tune||0)}},
  /* titre donneur étiré temps par temps sur la grille du titre en cours (et transposé), puis recalé sur ses attaques */
  gmStretch(m){
    const sr=m.sr,p=2**(m.shift/12),n=m.n,iA=clamp(Math.round((m.tA-m.clipT0)*sr),0,n),iB=clamp(Math.round((m.tB-m.clipT0)*sr),0,n),len=iB-iA;
    const wt0=m.clipT0+iA/sr,startIn=(mapAt(m.map,wt0).d-m.segT0)*sr,nS=Math.ceil(len*p)+8;
    const st=stretch(m.L,m.R,sr,startIn,nS,u=>mapAt(m.map,wt0+u/p).sl/p,strongOnsets(m.L,m.R,sr),{
      // Même repère absolu que le fondu, même après un changement de pente.
      positionAt:u=>(mapAt(m.map,wt0+u/p).d-m.segT0)*sr,maxShiftSec:.007
    });
    let L,R;if(Math.abs(p-1)<1e-5){L=st.L.slice(0,len);R=st.R.slice(0,len)}
    else{L=new Float32Array(len);R=new Float32Array(len);for(let i=0;i<len;i++){L[i]=cubicAt(st.L,i*p);R[i]=cubicAt(st.R,i*p)}}
    // calage : retard mesuré entre les attaques du titre en cours et celles du donneur étiré, sur la partie où le donneur joue
    const a0=clamp(Math.round((m.useA-m.clipT0)*sr),iA,iB),a1=clamp(Math.round((m.useB-m.clipT0)*sr),iA,iB);
    const oA={L:m.oL.subarray(a0-m.oOff,a1-m.oOff),R:m.oR.subarray(a0-m.oOff,a1-m.oOff)},b=measureAlign(oA.L,oA.R,L.subarray(a0-iA,a1-iA),R.subarray(a0-iA,a1-iA),sr,0,a1-a0);
    let adv=0,after=b;
    if(!m.preserveClock&&b.ok&&Math.abs(b.ms)<=40){adv=Math.round(b.ms*sr/1000);if(adv){const L2=new Float32Array(len),R2=new Float32Array(len);for(let i=0;i<len;i++){const k=i+adv;if(k>=0&&k<len){L2[i]=L[k];R2[i]=R[k]}}L=L2;R=R2;
      after=measureAlign(oA.L,oA.R,L.subarray(a0-iA,a1-iA),R.subarray(a0-iA,a1-iA),sr,0,a1-a0)}}
    const ci=clamp(Math.round((mapAt(m.map,m.useA).d-m.segT0)*sr),0,m.L.length),cj=clamp(Math.round((mapAt(m.map,m.useB).d-m.segT0)*sr),ci,m.L.length);
    const dL=L.subarray(a0-iA,a1-iA),dR=R.subarray(a0-iA,a1-iA),mid=Math.floor((a1-a0)/2);
    const first=measureAlign(oA.L,oA.R,dL,dR,sr,0,mid),second=measureAlign(oA.L,oA.R,dL,dR,sr,mid,a1-a0);
    return {L,R,i0:iA,clicksIn:cj-ci>sr?+clickRate(m.L,m.R,sr,ci,cj).toFixed(2):0,align:{ok:b.ok&&after.ok,r:+after.r.toFixed(3),beforeMs:+b.ms.toFixed(1),afterMs:+after.ms.toFixed(1),
      firstHalfMs:+first.ms.toFixed(1),secondHalfMs:+second.ms.toFixed(1),firstHalfOk:first.ok,secondHalfOk:second.ok,clockPreserved:!!m.preserveClock},transfer:[L.buffer,R.buffer]};
  },
  /* un morceau du passage : pistes du titre en cours et des donneurs, volumes de gmGains, niveaux égalisés piste par piste */
  gmRender(m){
    const sr=m.sr,len=m.len,gm=m.gm,hz=1000,nG=Math.ceil(len/sr*hz)+2,tAt=j=>m.clipT0+(m.i0)/sr+j/hz;
    const nd=gm.donors.length,G={solo:new Float32Array(nG),o:new Float32Array(nG),hp:new Float32Array(nG),A:{},D:[]};
    for(const r of ['vocals',...ROLES])G.A[r]=new Float32Array(nG);
    for(let d=0;d<nd;d++){G.D.push({});for(const r of ROLES)G.D[d][r]=new Float32Array(nG)}
    for(let j=0;j<nG;j++){const g=gmGains(gm,tAt(j));G.o[j]=g.o;G.hp[j]=g.hp;G.solo[j]=g.cut;for(const r of ['vocals',...ROLES])G.A[r][j]=g.A[r];for(let d=0;d<nd;d++)for(const r of ROLES)G.D[d][r][j]=g.D[d][r]}
    if(gm.variant==='percussion'){
      const high=stem=>stem&&{L:zpf(stem.L,'highpass',220,sr,1),R:zpf(stem.R,'highpass',220,sr,1)};
      m.A={...m.A,drums:high(m.A.drums)};
      m.D=m.D.map(d=>d?{...d,drums:high(d.drums)}:d);
    }
    const lev=m.lev||{},stats={};
    // niveau : chaque piste d'un donneur est mise au niveau de la piste qu'elle remplace (blocs actifs, ±9 dB au plus), une fois pour tout le passage
    for(let d=0;d<nd;d++)for(const r of ROLES){const key=d+'.'+r,DS=m.D[d]&&m.D[d][r];if(!DS||lev[key]!=null)continue;
      const gate=G.D[d][r];let on=0;for(const v of gate)if(v>0.5)on++;if(on<((gm.remix||gm.vocalRelay||gm.overlapOnly||gm.nb<=4)?.55:2)*hz)continue; // courte fenêtre : mesurer au moins 550 ms de niveau actif
      const ra=activeRms(m.A[r].L,m.A[r].R,gate,sr),rd=activeRms(DS.L,DS.R,gate,sr);
      lev[key]=rd<1e-5?1:ra<1e-4?clamp(0.5*activeRms(m.oL,m.oR,gate,sr)/rd,0.35,2.8):clamp(ra/rd,0.35,2.8);stats[key]={aDb:+DB(ra).toFixed(1),dDb:+DB(rd).toFixed(1),gainDb:+DB(lev[key]).toFixed(1)}}
    if(gm.vocalRelay){
      // Crossfade the original residual out with the accompaniment, preserving
      // the separated voice itself. No donor vocal enters this bus.
      const L=m.oL.slice(),R=m.oR.slice(),VL=new Float32Array(len),VR=new Float32Array(len);
      if(!m.A.vocals)throw Error('Voix séparée indisponible');
      for(const role of ROLES)if(!m.A[role]||!m.D[0]?.[role])throw Error('Piste de relais indisponible');
      for(let i=0;i<len;i++){
        const q=i/sr*hz,j=Math.floor(q),f=q-j,ip=x=>x[j]+(x[j+1]-x[j])*f;
        const a=ip(G.A.drums);
        L[i]=a*m.oL[i]+(1-a)*m.A.vocals.L[i];
        R[i]=a*m.oR[i]+(1-a)*m.A.vocals.R[i];
        for(const role of ROLES){
          const b=m.D[0][role],g=ip(G.D[0][role]),lv=clamp(lev['0.'+role]??1,.5,1.6);
          L[i]+=g*b.L[i]*lv;R[i]+=g*b.R[i]*lv;
        }
      }
      return {L,R,VL,VR,lev,stats,vocShare:0,transfer:[L.buffer,R.buffer,VL.buffer,VR.buffer]};
    }
    if(gm.v===2){
      // Remplacer uniquement la différence B−A. Une séparation imparfaite
      // des autres instruments ne peut plus altérer leur reconstruction.
      const L=m.oL.slice(),R=m.oR.slice(),VL=new Float32Array(len),VR=new Float32Array(len);
      let djEntry=null;
      if(gm.remix?.id==='acapellaDrop'&&tAt(0)<gm.remix.drop){
        const voice=m.A.vocals;
        if(!voice)throw Error('Voix isolée indisponible');
        for(let i=0;i<len;i++){
          const q=i/sr*hz,j=Math.floor(q),g=G.solo[j]+(G.solo[j+1]-G.solo[j])*(q-j);
          L[i]+=g*(voice.L[i]-m.oL[i]);R[i]+=g*(voice.R[i]-m.oR[i]);
        }
      }
      for(const role of gm.melodyRelease.roles){
        const a=m.A[role],src=m.D[0]?.[role],gate=G.D[0][role],key='0.'+role;
        const b=role==='drums'&&gm.remix?.roll?rollDrums(src,gm.remix,sr,tAt(0)):src;
        if(!a||!b)throw Error('Piste indisponible pour le raccord');
        const lv=clamp(lev[key]??1,0.5,1.6);
        if(stats[key])stats[key].gainDb=+DB(lv).toFixed(1);
        // Ne retravailler que la batterie de la première mesure (ou des
        // deux premières). Le même fondu reste en place sous les raccords.
        const entry=role==='drums'&&!gm.remix?m.djEntry:null,offsetS=-tAt(0);
        const to=entry?Math.min(len,Math.round((offsetS+entry.end)*sr)):0;
        const mix=to>0?{L:new Float32Array(to),R:new Float32Array(to)}:null;
        for(let i=0;i<len;i++){
          const q=i/sr*hz,j=Math.floor(q),g=gate[j]+(gate[j+1]-gate[j])*(q-j);
          const dL=g*(b.L[i]*lv-a.L[i]),dR=g*(b.R[i]*lv-a.R[i]);
          if(i<to){mix.L[i]=a.L[i]+dL;mix.R[i]=a.R[i]+dR}
          else{L[i]+=dL;R[i]+=dR}
        }
        if(mix){
          if(renderDjEntry({entry,a,b,mix,sr,offsetS,gainB:lv}))djEntry=entry;
          for(let i=0;i<to;i++){L[i]+=mix.L[i]-a.L[i];R[i]+=mix.R[i]-a.R[i]}
        }
      }
      return {L,R,VL,VR,lev,stats,djEntry,vocShare:0,transfer:[L.buffer,R.buffer,VL.buffer,VR.buffer]};
    }
    const vhL=zpf(m.A.vocals.L,'highpass',GM.vocHpHz,sr),vhR=zpf(m.A.vocals.R,'highpass',GM.vocHpHz,sr);
    const VL=new Float32Array(len),VR=new Float32Array(len),L=new Float32Array(len),R=new Float32Array(len);let pv=0,pt=0;
    for(let i=0;i<len;i++){const q=i/sr*hz,j=Math.floor(q),f=q-j,ip=a=>a[j]+(a[j+1]-a[j])*f;
      const o=ip(G.o),hp=ip(G.hp),va=ip(G.A.vocals);
      VL[i]=(1-o)*va*(m.A.vocals.L[i]+hp*(vhL[i]-m.A.vocals.L[i]));VR[i]=(1-o)*va*(m.A.vocals.R[i]+hp*(vhR[i]-m.A.vocals.R[i]));let l=0,r=0;
      for(const k of ROLES){const g=ip(G.A[k]);if(g>1e-4){l+=g*m.A[k].L[i];r+=g*m.A[k].R[i]}}
      for(let d=0;d<nd;d++){const D=m.D[d];if(!D)continue;for(const k of ROLES){if(!D[k])continue;const g=ip(G.D[d][k]);if(g>1e-4){const lv=lev[d+'.'+k]??1;l+=g*lv*D[k].L[i];r+=g*lv*D[k].R[i]}}}
      L[i]=o*m.oL[i]+(1-o)*l;R[i]=o*m.oR[i]+(1-o)*r; // bus « instruments » (avec le son d'origine aux bords)
      if(o<0.5){const a=m.A.vocals.L[i],b=m.A.vocals.R[i];pv+=a*a+b*b;pt+=m.oL[i]*m.oL[i]+m.oR[i]*m.oR[i]}}
    return {L,R,VL,VR,lev,stats,vocShare:pt>0?pv/pt:0,transfer:[L.buffer,R.buffer,VL.buffer,VR.buffer]};
  },
  /* clip complet : limiteur, puis vérification contre le son d'origine (niveau lissé sur 3 s, craquements) */
  gmFinish(m){
    const sr=m.sr,playbackGain=Number.isFinite(m.playbackGain)&&m.playbackGain>0?m.playbackGain:1,ceil=Math.min(Number.isFinite(m.ceil)&&m.ceil>0?m.ceil:PEAK_CEILING/playbackGain,PEAK_CEILING/playbackGain),gm=m.gm,diag={},n=m.IL.length,L=new Float32Array(n),R=new Float32Array(n);
    // Étape par étape (hors cuts), le niveau des instruments est réglé pour que voix + instruments aient la même énergie que le passage
    // d'origine (puissances pondérées K, voix et instruments supposés indépendants) : ±4 dB au plus, fondu lissé de 500 ms centré sur chaque temps fort.
    const pV=loudness(m.VL,m.VR,sr).blockPower,pI=loudness(m.IL,m.IR,sr).blockPower,pO=loudness(m.oL,m.oR,sr).blockPower,bt=k=>m.clipT0+(k+0.5)*0.1,trims=[];
    for(const st of gm.stages){let v=0,i2=0,o2=0,c=0;for(let k=0;k<pO.length;k++){const t=bt(k);if(t<st.t0+0.2||t>st.t1-0.2||gm.cuts.some(x=>t>x.t0-0.15&&t<x.t1+0.15))continue;v+=pV[k];i2+=pI[k];o2+=pO[k];c++}
      trims.push(gm.v!==2&&c&&i2>1e-12?clamp(Math.sqrt(Math.max(o2-v,0.1*o2)/i2),0.63,1.58):1)}
    const tr=t=>{
      const k=gmStage(gm,t),g=k<0||k>=trims.length?1:trims[k],gp=k<=0?1:trims[k-1],gn=k<0?trims[0]:(k+1>=trims.length?1:trims[k+1]);
      const t0=k<0?-Infinity:k>=trims.length?gm.T:gm.stages[k].t0,t1=k<0?0:k>=trims.length?Infinity:gm.stages[k].t1,f=0.25;
      if(t<t0+f)return gp+(g-gp)*smoothstep((t-t0+f)/(2*f));
      if(t>t1-f)return g+(gn-g)*smoothstep((t-t1+f)/(2*f));
      return g;
    };
    for(let i=0;i<n;i++){const t=m.clipT0+i/sr,g=tr(t);L[i]=m.VL[i]+g*m.IL[i];R[i]=m.VR[i]+g*m.IR[i]}
    diag.trimsDb=trims.map(g=>+DB(g).toFixed(1));
    const reference=smoothLevel(loudness(m.oL,m.oR,sr).momentary),comp=compensateLevel(L,R,sr,gm,m.clipT0,reference);
    if(m.diag){const B=Math.round(0.25*sr),ov=[];for(let b=0;b+B<=L.length;b+=B){let p=0;for(let i=b;i<b+B;i++){const v=Math.max(Math.abs(L[i]),Math.abs(R[i]));if(v>p)p=v}if(p>ceil*1.12)ov.push([+(m.clipT0+b/sr).toFixed(2),+DB(p/ceil).toFixed(1)])}diag.over=ov}
    if(m.diag){const w0=clamp(Math.round((0-m.clipT0)*sr),0,L.length),w1=clamp(Math.round((gm.T-m.clipT0)*sr),0,L.length);diag.clicksPre=+clickRate(L,R,sr,w0,w1).toFixed(2)}
    const red=limit(L,R,sr,ceil,0.3);
    // bords : exactement le son d'origine (raccord échantillon pour échantillon avec la lecture du titre), quel que soit le limiteur
    {for(let i=0;i<n;i++){const t=m.clipT0+i/sr,o=originalWeight(gm,t);if(o>0&&(gm.v!==2||o===1)){L[i]=o*m.oL[i]+(1-o)*L[i];R[i]=o*m.oR[i]+(1-o)*R[i]}}}
    // Contrôler le signal réellement livré, après réinjection des bords
    // natifs. Préserver leur continuité uniquement si le gain de lecture
    // commun maintient le clip sous le plafond de crête inter-échantillons.
    const finalPeak=estimatedTruePeak(L,R)*playbackGain;
    if(!Number.isFinite(finalPeak))throw Error('Signal GrandMix non fini');
    if(m.diag){const cl=[];for(let b=0;b+sr<=L.length;b+=sr){const c=clickRate(L,R,sr,b,b+sr),c0=clickRate(m.oL,m.oR,sr,b,b+sr);if(c-c0>=2)cl.push([+(m.clipT0+b/sr).toFixed(1),c,c0])}diag.clicks=cl}
    const so=smoothLevel(loudness(L,R,sr).momentary),sr2=reference,W=LEVEL_W,hop=LEVEL_HOP,tOf=i=>levelTime(m.clipT0,i);
    let bump=-99,hole=0,run=0,holeDb=0,devs=[];
    for(let i=W;i<so.length;i++){const t=tOf(i);if(t<0.5||t>gm.T-0.3)continue;
      if(nearCut(gm,t)){run=0;continue}
      const d=so[i]-sr2[i];devs.push(d);if(d>bump)bump=d;
      if(d<-GM.holeDb){run++;hole=Math.max(hole,run*hop);holeDb=Math.min(holeDb,d)}else run=0}
    const w0=clamp(Math.round((0-m.clipT0)*sr),0,L.length),w1=clamp(Math.round((gm.T-m.clipT0)*sr),0,L.length);
    const cO=clickRate(L,R,sr,w0,w1),cR=clickRate(m.oL,m.oR,sr,w0,w1);
    return {L,R,metrics:{...comp,bumpDb:+bump.toFixed(1),holeSec:+hole.toFixed(1),holeDb:+holeDb.toFixed(1),medianDevDb:+median(devs).toFixed(1),clicks:+cO.toFixed(2),clicksOrig:+cR.toFixed(2),limitDb:+DB(red).toFixed(1),truePeak:finalPeak,truePeakDb:+DB(finalPeak).toFixed(2),peakValid:finalPeak<=PEAK_CEILING*10**(.05/20),trimsDb:diag.trimsDb},diag,transfer:[L.buffer,R.buffer]};
  }
};

/* ---------- Préparation complète (fil principal) ----------
   o.A = {key,name,analysis,buffer} titre en cours ; o.cands = [{key,name,idx,analysis,isNext,load()→AudioBuffer,release()}] ;
   o.earliest / o.limit : bornes du passage dans le titre en cours (secondes) ; o.separate(L,R,sr) → {vocals,drums,bass,other} ;
   o.chroma : Map facultative (cache des chroma par titre) ; o.estimateSec(nb,duree) estime la préparation d'un passage ;
   o.position() : position musicale pour abandonner une préparation devenue trop tardive. Renvoie {ok, why, gm, L, R, a0, metrics, …}. */
function rng(seed){let a=seed>>>0||1;return ()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296}}
// Le titre entrant est déjà joué par la transition. Ne pas superposer
// un autre extrait de ce titre, calé sur une position différente.
export function eligibleGrandMixDonor(candidate,incomingKey){
  return incomingKey==null||candidate.key!==incomingKey;
}
// Position fractionnaire d'un instant sur la grille des temps.
function beatIndex(beats,t){
  const i=nearestIdx(beats,t);
  if(i<0||beats.length<2)return NaN;
  const j=clamp(t<beats[i]?i-1:i,0,beats.length-2);
  return j+(t-beats[j])/(beats[j+1]-beats[j]);
}
// Place la mélodie du prochain titre sur le même temps que son entrée réelle.
export function incomingMelodyAnchor(master,incoming,W,plan){
  const tf=tempoFit(master,incoming,plan);
  if(!gridOk(incoming)||!grandMixTempoAllowed(tf,plan))return null;
  if(plan.align===false)return null;
  const q=1/tf.k,rate=(plan.tempo?.tA??master.grid.beatBPM)*(plan.aRate?.rA??1)/(tf.k*(plan.tempo?.tB??incoming.grid.beatBPM));
  const beats=incoming.grid.beats,t=incomingSourceAt(plan,W.w0,rate);
  const end=beatIndex(beats,incomingSourceAt(plan,W.w1??(W.w0+W.T),rate));
  const j=beatIndex(beats,t);
  if(![j,end,t,rate].every(Number.isFinite)||rate<=0||t<beats[0]-.025||end>beats.length-1||end<=j)return null;
  if(t<(incoming.audible?.start||0)-.025||beatAt(beats,end)>(incoming.audible?.end??incoming.durationSec)+.001)return null;
  // The whole window, not only its start, must follow the same beat phase.
  // Local grid evidence may be uncertain; measured attacks take priority for
  // rhythmic variants. This is the conservative gate for melody-only previews.
  let phaseError=null,phaseOffset=null,phaseErrorMs=null;
  if(W.beatT?.length>1&&master.grid?.beats?.length>1){
    const a=master.grid.beats,entryA=plan.exit.time+(plan.bDelay||0)*(plan.aRate?.rA??1);
    const refA=beatIndex(a,entryA),refB=beatIndex(beats,plan.entry.time);
    // Les battements du donneur ne sont utiles que tant que A est audible.
    // Ne pas comptabiliser sa rampe native après la fin du relais.
    const activeEnd=Math.min(W.w1??(W.w0+W.T),W.handoff??Infinity,
      Number.isFinite(plan.Lo)?plan.exit.time+plan.Lo*(plan.aRate?.rA??1):Infinity);
    const errors=W.beatT.filter(dt=>W.w0+dt<=activeEnd+.001).map(dt=>{
      const at=W.w0+dt,expected=refB+(beatIndex(a,at)-refA)*q,mapped=beatIndex(beats,incomingSourceAt(plan,at,rate));
      return mapped-expected;
    });
    if(errors.length>=2&&errors.every(Number.isFinite)){
      phaseOffset=errors[0];phaseError=Math.max(...errors.map(e=>Math.abs(e-phaseOffset)));
      phaseErrorMs=Math.max(...errors.map(Math.abs))*60000/incoming.grid.beatBPM;
    }
  }
  return {j,t,q,rate,phaseError,phaseOffset,phaseErrorMs};
}
// Si B commence dès son premier temps, son préambule avant l'entrée n'existe
// pas. Le donneur est alors pris au même instant que B, pendant le fondu.
export function joinedGrandMixWindow(a,b,plan,{earliest,limit,estimateSec,handoff,maxBars=8,melodyOnly=false,allowShort=false,beforeRequired=false}){
  const entry=plan.exit.time+(plan.bDelay||0)*(plan.aRate?.rA??1);
  const bar=(plan.barSec??2)*(plan.aRate?.rA??1);
  const anchor=w=>incomingMelodyAnchor(a,b,w,plan);
  const relayBars=drumRelay(plan)?Math.ceil(Math.max(0,handoff-entry)/bar):0;
  const preludeBudget=8*bar;
  const timely=w=>Math.min(w.w0,plan.clipStart??plan.exit.time)>=earliest+w.prepSec+GM.marginSec+1;
  let failure=null;
  for(const minimum of allowShort&&!melodyOnly?[8,4]:[8]){
    if(!beforeRequired&&plan.grandMixPlacement==='during'&&!melodyOnly){
      const preferred=gmWindow(a,earliest,limit,estimateSec,handoff,w=>timely(w)&&w.w0>=entry-.025&&handoff-w.w0>=.7*bar&&!!anchor(w),maxBars,true,relayBars,minimum);
      if(preferred.ok)return {...preferred,overlapOnly:true};
    }
    const normal=gmWindow(a,earliest,limit,estimateSec,handoff,w=>timely(w)&&w.w0>=entry-preludeBudget-.025&&w.w0<entry-.25*bar&&!!anchor(w),maxBars,true,relayBars,minimum);
    if(normal.ok)return {...normal,overlapOnly:false};
    failure=failure?.late?failure:normal;
    if(melodyOnly||beforeRequired)continue;
    const overlap=gmWindow(a,earliest,limit,estimateSec,handoff,w=>{
      // Même horloge que B ; le passage peut se construire directement pendant AutoMix.
      return timely(w)&&w.w0>=entry-.025&&handoff-w.w0>=.7*bar&&!!anchor(w);
    },maxBars,true,relayBars,minimum);
    if(overlap.ok)return {...overlap,overlapOnly:true};
    failure=failure?.late?failure:overlap;
    // Si le temps fort de fin tombe au-delà de la traîne disponible, essayer
    // les trois autres phases de temps. La fenêtre reste huit mesures entières
    // sur la même grille, sans décaler le titre B ni inventer de préambule.
    for(let phase=1;phase<4;phase++){
      const beats=a.grid.beats,downbeats=a.grid.downbeats.map(t=>beats[nearestIdx(beats,t)+phase]).filter(Number.isFinite);
      const shifted={...a,structure:undefined,grid:{...a.grid,downbeats}};
      const alternative=gmWindow(shifted,earliest,limit,estimateSec,handoff,w=>
        timely(w)&&w.w0>=entry-.025&&handoff-w.w0>=.7*bar&&!!anchor(w),maxBars,true,relayBars,minimum);
      if(alternative.ok)return {...alternative,overlapOnly:true,beatPhase:phase};
      if(alternative.late)failure=alternative;
    }
    // À la toute fin de A, la transition met déjà son fader à zéro.
    // Autoriser un passage qui atteint exactement le dernier temps disponible,
    // sans exiger une traîne de 750 ms inexistante après la fin du fichier.
    if(plan.grandMixRequested&&Number.isFinite(a.durationSec)&&limit>=a.durationSec-.001){
      const edge=gmWindow(a,earliest,limit+.75,estimateSec,handoff,w=>
        timely(w)&&w.w0>=entry-.025&&w.w1<=a.durationSec+.001&&handoff-w.w0>=.7*bar&&!!anchor(w),maxBars,true,relayBars,minimum);
      if(edge.ok)return {...edge,overlapOnly:true,endAtTrackEnd:true};
    }
  }
  if(failure?.late)return failure;
  if(!gridOk(a)||!gridOk(b)||plan.align===false)return failure;
  if(!allowShort&&!melodyOnly&&Number.isFinite(plan.Lo)&&plan.Lo<8*(plan.barSec??2)&&incomingSourceAt(plan,entry-8*bar)<(b.audible?.start||0))
    return {ok:false,why:'huit mesures indisponibles : intro et recouvrement trop courts'};
  return failure;
}
// Un seul donneur et une seule famille d'instruments, sur toute la fenêtre.
// Demucs exposes four stems. Percussions are the high-passed drum stem,
 // not a fifth cloud separation. Preserve the original kick and bass.
export const GM_VARIANTS=Object.freeze({
  percussion:Object.freeze(['drums']),drums:Object.freeze(['drums']),
  groove:Object.freeze(['drums','bass']),drumLead:Object.freeze(['drums','other']),melody:Object.freeze(['other']),
  hybrid:Object.freeze(['other','drums','bass']),vocalRelay:Object.freeze(['other','drums','bass'])
});
export function eligibleGrandMixVariants({harmonicOk=false,aligned=false,melodyOnly=false,wideTempo=false,vocalRelayOk=false}={}){
  if(melodyOnly)return harmonicOk?['melody']:[];
  const eligible=[];
  if(aligned)eligible.push('percussion','drums');
  if(harmonicOk){eligible.push('melody');if(aligned){eligible.push('groove');if(!wideTempo){eligible.push('hybrid');if(vocalRelayOk)eligible.push('vocalRelay');eligible.push('drumLead')}}}
  return eligible;
}
// Après la seule séparation du donneur, tester les pistes réellement présentes.
// Ne jamais choisir une piste absente ou une combinaison exclue par la phase/harmonie.
export function chooseAudibleGrandMixVariant(preferred,eligible,stems,history=[]){
  const rms=role=>{const x=stems?.[role];if(!x?.L||!x?.R||!x.L.length)return 0;let p=0,n=0;for(let i=0;i<Math.min(x.L.length,x.R.length);i+=8){p+=x.L[i]**2+x.R[i]**2;n+=2}return n?Math.sqrt(p/n):0};
  const energy=Object.fromEntries(ROLES.map(r=>[r,rms(r)]));
  const top=Math.max(0,...Object.values(energy));
  const valid=v=>eligible.includes(v)&&GM_VARIANTS[v].every(r=>Number.isFinite(energy[r])&&energy[r]>=Math.max(10**(-55/20),top*.04));
  const alternatives=['groove','drums','percussion','melody','hybrid','drumLead','vocalRelay'].filter(valid);
  alternatives.sort((a,b)=>history.slice(-6).filter(v=>v===a).length-history.slice(-6).filter(v=>v===b).length);
  if(valid(preferred))return preferred;
  // Missing bass should not erase a clear, harmonically checked lead.
  if(preferred==='hybrid'&&valid('drumLead'))return 'drumLead';
  if(preferred==='groove'&&valid('drums'))return 'drums';
  return alternatives[0]||null;
}
export function chooseGrandMixVariant({rhythmPriority=false,harmonicOk=false,aligned=false,melodyOnly=false,preferMelody=false,wideTempo=false,vocalRelayOk=false,overlapOnly=false,preferGroove=false,history=[],comboHistory=[],technique='',bias=()=>0}={}){
  const eligible=eligibleGrandMixVariants({harmonicOk,aligned,melodyOnly,wideTempo,vocalRelayOk});
  if(!eligible.length)return null;
  if(preferMelody&&(!rhythmPriority||melodyOnly||!aligned)&&eligible.includes('melody'))return 'melody';
  if(rhythmPriority&&aligned&&!melodyOnly){
    const last=history.at(-1),recent=history.slice(-4);
    if(preferMelody&&history.length>=3&&eligible.includes('hybrid')&&!recent.some(v=>['hybrid','drumLead','melody','vocalRelay'].includes(v)))return last==='groove'?'drumLead':'hybrid';
    if(history.length>=4&&eligible.includes('hybrid')&&!recent.some(v=>['hybrid','drumLead','melody','vocalRelay'].includes(v)))
      return vocalRelayOk&&history.includes('hybrid')?'vocalRelay':bias('bass')<-.15?'drumLead':'hybrid';
    if(eligible.includes('groove')&&last!=='groove'&&
       (last==='drums'||preferGroove||bias('bass')>.3))return 'groove';
    return 'drums';
  }
  const recent=history.slice(-5);
  const score=v=>{
    const i=recent.lastIndexOf(v),repeat=i<0?0:1+(i+1)/recent.length;
    const roles=GM_VARIANTS[v],learn=roles.reduce((n,r)=>n+(Number(bias(r==='other'?'melody':r))||0),0)/roles.length;
    const combined=comboHistory.slice(-12).filter(c=>c===technique+'|'+v).length,frequency=recent.filter(x=>x===v).length;
    return (v===(preferGroove?'groove':'melody')?.2:0)+learn*.25-repeat-frequency*.6-combined*.65-(recent.at(-1)===v?3:0);
  };
  return eligible.sort((a,b)=>score(b)-score(a))[0];
}
// The cut belongs to A's measured downbeat, not a synthetic/shifted
// four-beat window. All three profiles end on the same musical boundary.
const VOCAL_CUTS=[
  {id:'vocal-court',label:'demi-temps',beats:.5,order:['drums','bass','other'],offsets:[0,1,2]},
  {id:'vocal-long',label:'temps entier',beats:1,order:['drums','other','bass'],offsets:[0,1,2]},
  {id:'vocal-suspendu',label:'suspension',beats:1.5,order:['other','drums','bass'],offsets:[0,.5,1.5]}
];
export function vocalRelayPlan(W,grid,transitionStart,releaseEnd,recent=[]){
  if(W.overlapOnly||W.beatPhase||!(grid?.confidence>=.5)||!grid.downbeats?.length||!grid.beats?.length)return null;
  const profiles=[...VOCAL_CUTS].sort((a,b)=>{
    const score=p=>recent.filter(x=>x===p.id).length+(recent.at(-1)===p.id?10:0);
    return score(a)-score(b);
  });
  const startOfTransition=transitionStart-W.w0;
  // At least the final half beat is before the transition; the downbeat
  // itself may coincide with its start. Never infer a new measure phase.
  for(const p of profiles){
    const downbeats=Array.from(grid.downbeats).filter(t=>t<=transitionStart+1e-6&&t>=W.w0).reverse();
    for(const absolute of downbeats){
      const k=nearestIdx(grid.beats,absolute);
      if(k<2||Math.abs(grid.beats[k]-absolute)>.015||k+3>=grid.beats.length)continue;
      const downbeat=absolute-W.w0,start=beatAt(grid.beats,k-p.beats)-W.w0;
      if(start<.08||startOfTransition-downbeat>W.bar*1.5)continue;
      const entries=Object.fromEntries(p.order.map((r,i)=>[r,beatAt(grid.beats,k+p.offsets[i])-W.w0]));
      if(Math.max(...Object.values(entries))+Math.max(.7,W.beat)>releaseEnd||downbeat>W.T-.7)continue;
      return {...p,start,downbeat,entries,edge:Math.min(.035,(downbeat-start)*.15)};
    }
  }
  return null;
}
function vocalRelayAmount(gm,t){
  const v=gm.vocalRelay;
  return smoothstep((t-v.start)/v.edge)*releaseAmount(gm,t);
}
function releaseAmount(gm,t){
  const m=gm.melodyRelease;
  let hold=1;
  if(m.relay?.length){
    const pts=m.relay;
    if(t>=pts.at(-1)[0])hold=0;
    else if(t>pts[0][0]){
      // Appel par échantillon pendant la compensation et le contrôle final.
      let lo=0,hi=pts.length-1;
      while(hi-lo>1){const mid=(lo+hi)>>1;if(pts[mid][0]<t)lo=mid;else hi=mid}
      const [a,x]=pts[lo],[b,y]=pts[hi];
      hold=x+(y-x)*clamp((t-a)/Math.max(.0001,b-a),0,1);
    }
  }else hold=1-smoothstep((t-m.t)/Math.max(.1,m.duration));
  return clamp(hold,0,1)*(1-smoothstep((t-(gm.T-.15))/.15));
}
export function vocalRelayAudible(stems,original,sr,start,end){
  const v=stems?.vocals;
  if(!v?.L||!v?.R||!original?.L||!original?.R)return false;
  const lo=Math.max(0,Math.ceil(start*sr)),hi=Math.min(v.L.length,v.R.length,original.L.length,original.R.length,Math.floor(end*sr));
  if(hi-lo<Math.max(1,.08*sr))return false;
  let a=0,b=0,n=0;
  for(let i=lo;i<hi;i+=4){a+=v.L[i]**2+v.R[i]**2;b+=original.L[i]**2+original.R[i]**2;n+=2}
  return Number.isFinite(a+b)&&Math.sqrt(a/n)>=.006&&a>=b*.025;
}
export function incomingStage(W,mode,release){
  const variant=mode===true?'melody':mode===false?'groove':mode;
  const roles=GM_VARIANTS[variant]||GM_VARIANTS.groove;
  const src=Object.fromEntries(ROLES.map(r=>[r,roles.includes(r)?0:'A']));
  const cuts=[];
  // Un demi-temps juste avant une frontière de quatre mesures, hors raccord.
  for(let k=16;variant==='melody'&&k<4*W.nb&&W.beatT[k]<release-W.beat;k+=16){
    const t1=W.beatT[k],t0=(W.beatT[k-1]+t1)/2;
    cuts.push({t0,t1,kind:'chop'});
  }
  return {stages:[{u0:0,u1:W.nb/4,t0:0,t1:W.T,src}],cuts};
}
export function grandMixRoleScores(a,b,{harmony,rhythm,melodyBias=0,drumsBias=0,bassBias=0}={}){
  const acoustic=acousticCompatibility(a,b);
  const energy=Number.isFinite(a?.loudness?.integratedLUFS)&&Number.isFinite(b?.loudness?.integratedLUFS)?1-clamp(Math.abs(a.loudness.integratedLUFS-b.loudness.integratedLUFS)/12,0,1):undefined;
  const melody=mathematicalScore({...acoustic,harmony,rhythm,energy,learning:(1+clamp(melodyBias,-1,1))/2});
  const groove=mathematicalScore({rhythm,energy,collision:acoustic.collision,learning:(1+clamp((drumsBias+bassBias)/2,-1,1))/2});
  return {melody,groove,preferGroove:melody.coverage>=.65&&groove.coverage>=.45&&groove.score>melody.score+8};
}
export async function buildGrandMix(o){
  const result=await buildGrandMixAttempt(o);
  if(result.ok)return {...result,joined:true};
  if(o.handoff)o.log?.('GrandMix : aucun passage autonome, maintien de la transition AutoMix');
  return {...result,joined:false,fallbackReason:result.why};
}
async function buildGrandMixAttempt(o){
  const {engine,A,separate}=o,log=o.log||(()=>{});
  const now=()=>(typeof performance!=='undefined'?performance.now():Date.now()),T0=now(),sr=A.buffer.sampleRate,aa=A.analysis,info={sep:0,sepMs:0};
  const next=o.handoff&&o.incomingPlan?(o.cands||[]).find(c=>c.key!==A.key&&c.key===o.incomingKey&&c.isNext!==false):null;
  if(typeof o.position==='function'&&o.position()>=o.limit-GM.marginSec-1)return {ok:false,late:true,why:'GrandMix trop tard : passage non programmé',metrics:{sepCalls:0,sepMs:0,durationSec:0,ms:Math.round(now()-T0),partial:true}};
  const fit=next&&gridOk(next.analysis)?tempoFit(aa,next.analysis,o.incomingPlan):null;
  const canPreview=grandMixTempoAllowed(fit,o.incomingPlan);
  if(!canPreview)return {ok:false,why:'aucun donneur compatible : titres trop courts ou tempo incompatible'};
  let W=joinedGrandMixWindow(aa,next.analysis,o.incomingPlan,{earliest:o.earliest,limit:o.limit,estimateSec:o.estimateSec,handoff:o.handoff,maxBars:o.maxBars,melodyOnly:o.incomingMelodyOnly,allowShort:!!o.allowShort,beforeRequired:!!o.beforeRequired});
  if(!next&&o.handoff)return {ok:false,why:'aucun donneur compatible pour le prochain titre'};
  W.handoff=o.handoff;
  if(!W.ok)return {ok:false,why:W.why,late:W.late};
  if(!Number.isFinite(W.T)||W.T<=0||W.T>30)return {ok:false,why:'GrandMix : fenêtre hors limites 10–30 s'};
  // Le préambule de tempo de A peut démarrer avant la fenêtre remixée.
  const scheduleAt=Math.min(W.w0,o.incomingPlan?.clipStart??o.incomingPlan.exit.time,o.deadline??Infinity)-GM.marginSec;
  const stop=()=>{if(o.cancelled?.())throw new Error('GrandMix remplacé');if(typeof o.position==='function'&&o.position()>=scheduleAt-1)throw Object.assign(new Error('GrandMix trop tard : passage non programmé'),{code:'GM_LATE'})};
  const timing=partial=>({sepCalls:info.sep,sepMs:Math.round(info.sepMs),durationSec:W.T,ms:Math.round(now()-T0),partial});
  const budget=separationBudget({maxCalls:GM.maxSepCalls,maxSeconds:GM.maxCloudSec,maxRequest:GM.sepMaxSec});
  const sepTimed=async(L,R,sr)=>{stop();if(!budget.reserve(L.length/sr))throw Error("GrandMix : budget de séparation atteint");const t=now();info.sep++;try{return await separate(L,R,sr,typeof o.position==='function'?Math.max(1,scheduleAt-o.position()-1):120)}finally{info.sepMs+=now()-t}};
  try{stop();
  const anchor=incomingMelodyAnchor(aa,next.analysis,W,o.incomingPlan);
  if(!anchor)return {ok:false,why:'préambule du titre suivant trop court pour le raccord'};
  const chromaOf=t=>precomputeGrandMixChroma(t,engine,o.chroma,{cancelled:()=>{stop();return false},loadChroma:o.loadChroma,saveChroma:o.saveChroma});
  const bars=(fr,time)=>Array.from({length:W.nb},(_,i)=>barChroma(fr,time(4*i),time(4*i+4)));
  const master=k=>W.w0+W.beatT[k];
  let h={score:0,per:0};
  if(!W.overlapOnly||Array.isArray(o.recentVariants)){const chA=await chromaOf(A);stop();const chB=await chromaOf(next);stop();
    h=harmScore(bars(chA,master),bars(chB,k=>incomingSourceAt(o.incomingPlan,master(k),anchor.rate)),0)}
  const preference=role=>clamp(Number(o.donorBias?.(next,role))||0,-1,1);
  const harmonicOk=grandMixHarmonyOk(h,W.overlapOnly);
  // Une annonce locale déjà prête suffit si la variante mélodique est incompatible.
  // Ne pas lancer des séparations supplémentaires uniquement pour contourner ce verdict.
  if(!o.rhythmPriority&&o.preferMelody&&o.localReserveReady&&!harmonicOk)return {ok:false,why:'annonce locale retenue pour cette harmonie'};
  const rhythmOnly=W.overlapOnly||!harmonicOk&&!o.incomingMelodyOnly;
  if(!harmonicOk&&!rhythmOnly)return {ok:false,why:'accord insuffisant pour la mélodie anticipée du titre suivant'};
  const roles=grandMixRoleScores(aa,next.analysis,{harmony:h.coverage>=.5?h.score:undefined,rhythm:fit?1-clamp(Math.abs(fit.gap)/GM.maxGap,0,1):undefined,melodyBias:preference('melody'),drumsBias:preference('drums'),bassBias:preference('bass')});
  const v3=roles.melody;
  const tempoRatio=1+(o.incomingPlan.tempo?.gap??0),wideTempo=tempoRatio>0&&Math.max(tempoRatio,1/tempoRatio)-1>=.15;
  const keepHook=['chorus','drop'].includes(W.section);
  const preferGroove=rhythmOnly||!o.incomingMelodyOnly&&(wideTempo||keepHook)||h.score+0.04*preference('melody')<0.6+0.02*(preference('drums')+preference('bass'))||(!o.incomingMelodyOnly&&(roles.preferGroove||v3.coverage>=.45&&v3.score<55));
  const incoming={...next,tf:fit,q:anchor.q,start:anchor,best:{s:0,sc:h.score},shift:0,useA:0,useB:W.T};
  const donors=[incoming],entry=o.incomingPlan.exit.time+(o.incomingPlan.bDelay||0)*(o.incomingPlan.aRate?.rA??1);
  const releaseEnd=Math.min(W.w1,o.handoff)-W.w0;
  const fadeTime=W.overlapOnly?Math.min(.5*W.bar,releaseEnd*.45):releaseDuration(o.incomingPlan)*(o.incomingPlan.aRate?.rA??1);
  const release=W.overlapOnly?releaseEnd-fadeTime:entry-W.w0;
  if(release<=0)return {ok:false,why:'aucun préambule avant le titre suivant'};
  const relayClock=drumRelay(o.incomingPlan),relayStart=relayClock?o.incomingPlan.exit.time-W.w0+relayClock.start*(o.incomingPlan.aRate?.rA??1):release;
  const vocalPlan=o.recoverVariants&&!o.incomingMelodyOnly?vocalRelayPlan(W,o.originalGrid||aa.grid,o.incomingPlan.exit.time,relayStart,o.recentPatterns||[]):null;
  const {stages,cuts}=incomingStage(W,rhythmOnly?'drums':true,release);
  const minCut=cuts.length?Math.min(...cuts.map(x=>x.t0)):0,oT0=Math.min(-0.85,minCut-0.08),m=Math.max(GM.marginSec,-oT0+0.15);
  const gm={v:2,mathematicalScore:v3,roleScores:roles,dominanceProfile:o.incomingPlan.dominanceProfile,overlapOnly:W.overlapOnly,T:W.T,beat:W.beat,bar:W.bar,nb:W.nb,w0:W.w0,w1:W.w1,stages,cuts,oT0,
    melodyRelease:{donor:0,roles:rhythmOnly?['drums']:['other'],t:release,duration:fadeTime,bar:(o.incomingPlan.barSec??W.bar)*(o.incomingPlan.aRate?.rA??1)},
    donors:donors.map(c=>({key:c.key,idx:c.idx,name:c.name,shift:+c.shift.toFixed(2),gapPct:+(c.tf.gap*100).toFixed(1),harm:W.overlapOnly&&!Array.isArray(o.recentVariants)?null:c.best.sc,startSec:+c.start.t.toFixed(1),note:W.overlapOnly?'relais rythmique dans le fondu':rhythmOnly?'percussions seules (harmonie incompatible)':c.note||''}))};
  const rhythmicRelay=(role='drums')=>{
    const r=drumRelay(o.incomingPlan,role);if(!r)return;
    const factor=o.incomingPlan.aRate?.rA??1,base=o.incomingPlan.exit.time-W.w0;
    let points=r.points.map(([t,v])=>[base+t*factor,v]);
    if(points.at(-1)[0]>W.T+.012||points.at(-1)[0]<=0)return;
    if(points[0][0]<0){
      const j=points.findIndex(([t])=>t>=0);
      if(j<1)return;
      const [x,a]=points[j-1],[y,b]=points[j];
      points=[[0,a+(b-a)*(-x)/(y-x)],...points.slice(j).filter(([t])=>t>0)];
    }
    gm.melodyRelease.relay=points;
    gm.melodyRelease.t=points[0][0];
    gm.melodyRelease.duration=points.at(-1)[0]-points[0][0];
    // Éviter les hachures quand B a déjà commencé : une seule pulsation continue.
    gm.cuts=gm.cuts.filter(c=>c.t1<entry-W.w0-W.beat*.5);
  };
  if(rhythmOnly)rhythmicRelay();
  else if(Number.isInteger(o.incomingPlan.dominanceProfile))rhythmicRelay('melody');
  // 5) clip : du début du passage − marge à la fin + traîne, échantillon pour échantillon sur le titre en cours
  const a0=Math.max(0,Math.round((W.w0-m)*sr)),clipT0=a0/sr-W.w0,n=Math.min(A.buffer.length-a0,Math.round((W.T+GM.tailSec-clipT0)*sr));
  if(n+2<(W.T+(W.endAtTrackEnd?0:0.7)-clipT0)*sr)return {ok:false,why:'fin du titre trop proche'};
  const oL=A.buffer.getChannelData(0).slice(a0,a0+n),oR=A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1)).slice(a0,a0+n);
  const gainA=o.playbackGain??o.incomingPlan.gains?.A,playbackGain=Number.isFinite(gainA)&&gainA>0?gainA:1;
  // 6) donneurs étirés sur la grille, transposés, recalés
  const DS=[];
  let eligibleVariants=[];
  const setVariant=variant=>{
    gm.variant=variant;delete gm.vocalRelay;delete gm.pattern;
    gm.donors[0].note=variant==='vocalRelay'?'relais vocal, instruments entrants progressifs':variant==='percussion'?'percussions filtrées, grosse caisse originale préservée':variant==='drumLead'?'batterie et mélodie, basse originale':variant==='hybrid'?'relais instrumental hybride':variant==='groove'?'batterie et basse':variant==='melody'?'mélodie':'batterie';
    const stage=incomingStage(W,variant,release);
    stages[0].src=stage.stages[0].src;gm.cuts=stage.cuts;
    gm.melodyRelease={...gm.melodyRelease,roles:[...GM_VARIANTS[variant]],t:release,duration:fadeTime};
    delete gm.melodyRelease.relay;
    if(GM_VARIANTS[variant].includes('drums'))rhythmicRelay();
    else if(Number.isInteger(o.incomingPlan.dominanceProfile)||Array.isArray(o.recentRemixes))rhythmicRelay('melody');
    if(o.rhythmPriority&&variant!=='vocalRelay'&&GM_VARIANTS[variant].includes('drums')){
      // Cut only the incoming layer, keeping A intact before the handoff.
      const k=W.beatT.findLastIndex((t,i)=>i%4===0&&t<Math.min(release,entry-W.w0)-W.beat*.5);
      if(k>=4){
        const beats=o.recentVariants?.at(-1)===variant?[2,1]:[1];
        gm.cuts=beats.map(j=>({t0:(W.beatT[k-j]+W.beatT[k-j+1])/2,t1:W.beatT[k-j+1],kind:'chop'}));
      }
    }
    if(variant==='vocalRelay'){
      gm.vocalRelay=vocalPlan;gm.pattern=vocalPlan.id;
      gm.cuts=[{t0:vocalPlan.start,t1:vocalPlan.downbeat,kind:'vocal-relay'}];
    }
    if(DS[0]){DS[0].roles=[...GM_VARIANTS[variant]];gm.donors[0].roles=DS[0].roles;}
  };
  for(const [i,c] of donors.entries()){
    const mapP=grandMixClockMap(o.incomingPlan,beatAt(aa.grid.beats,W.i0-8),beatAt(aa.grid.beats,W.i0+4*W.nb+8),W.w0,anchor.rate);
    const tA=Math.max(clipT0,c.useA-W.bar-0.5),tB=Math.min(clipT0+n/sr,c.useB+1.30),dA=mapAt(mapP,tA).d-2,dB=mapAt(mapP,tB).d+2;
    const buf=await c.load();stop();const s0=clamp(Math.floor(dA*buf.sampleRate),0,buf.length),s1=clamp(Math.ceil(dB*buf.sampleRate),0,buf.length);
    const L=buf.getChannelData(0).slice(s0,s1),R=buf.getChannelData(Math.min(1,buf.numberOfChannels-1)).slice(s0,s1);c.release&&c.release();
    // pour le calage, seule la partie du titre en cours où ce donneur joue est envoyée (mémoire du téléphone)
    const u0=clamp(Math.round((c.useA-clipT0)*sr),0,n),u1=clamp(Math.round((c.useB-clipT0)*sr),u0,n),xa=oL.slice(u0,u1),xb=oR.slice(u0,u1);
    const r=await engine.call({op:'gmStretch',sr,L,R,segT0:s0/buf.sampleRate,map:mapP,tA,tB,useA:c.useA,useB:c.useB,clipT0,n,shift:c.shift,preserveClock:true,oL:xa,oR:xb,oOff:u0},[L.buffer,R.buffer,xa.buffer,xb.buffer]);stop();
    // L'alternative batterie + basse exige un accord local acceptable et
    // un calage mesuré. Ce choix précède tout appel au séparateur.
    const aligned=grandMixAlignmentOk(r.align);
    // Melody can use the verified AutoMix clock when rhythmic attacks in the
    // raw tracks are sparse, but not when the mapped grid demonstrably drifts.
    const melodicPhaseOk=aligned||!r.align?.ok&&anchor.phaseErrorMs!=null&&anchor.phaseErrorMs<=GM.maxAlignMs;
    if(o.preferMelody&&o.localReserveReady&&!melodicPhaseOk)return {ok:false,why:'annonce locale retenue pour ce calage'};
    if(o.incomingMelodyOnly&&!melodicPhaseOk)
      return {ok:false,why:'phase du titre entrant non vérifiable'};
    const variant=Array.isArray(o.recentVariants)?chooseGrandMixVariant({rhythmPriority:o.rhythmPriority,harmonicOk:harmonicOk&&melodicPhaseOk,aligned,melodyOnly:o.incomingMelodyOnly,preferMelody:o.preferMelody,
      wideTempo,vocalRelayOk:!!vocalPlan,overlapOnly:W.overlapOnly,preferGroove,history:o.recentVariants,comboHistory:o.recentCombinations||[],technique:o.incomingPlan?.technique,bias:preference}):
      rhythmOnly?'drums':preferGroove&&!o.incomingMelodyOnly&&aligned?'groove':'melody';
    if(!variant)return {ok:false,why:'aucune combinaison de pistes compatible avec le calage mesuré'};
    eligibleVariants=eligibleGrandMixVariants({harmonicOk:harmonicOk&&melodicPhaseOk,aligned,melodyOnly:o.incomingMelodyOnly,wideTempo,vocalRelayOk:!!vocalPlan});
    setVariant(variant);
    DS.push({L:r.L,R:r.R,i0:r.i0,align:r.align,roles:ROLES.filter(rr=>stages.some(s=>s.src[rr]===i))});gm.donors[i].align=r.align;gm.donors[i].phaseVerified=melodicPhaseOk;gm.donors[i].phaseErrorBeats=anchor.phaseError;gm.donors[i].phaseErrorMs=anchor.phaseErrorMs;gm.donors[i].harmonicCoverage=h.coverage??null;gm.donors[i].clicksIn=r.clicksIn;gm.donors[i].roles=DS[i].roles;
    const activeBeats=W.beatT.map(dt=>[dt,incomingSourceAt(o.incomingPlan,W.w0+dt,anchor.rate)]).filter(p=>p[0]>=c.useA&&p[0]<=c.useB);
    if(activeBeats.length>=2){
      const first=activeBeats[0],last=activeBeats[activeBeats.length-1],beatsN=activeBeats.length-1;
      if(last[0]>first[0]&&last[1]>first[1]){
        gm.donors[i].masterBpm=+(60*beatsN/(last[0]-first[0])).toFixed(2);
        const bBeats=next.analysis.grid.beats,donorBeats=beatIndex(bBeats,last[1])-beatIndex(bBeats,first[1]);
        gm.donors[i].donorSourceBpm=+(60*donorBeats/(last[1]-first[1])).toFixed(2);
        gm.donors[i].donorEffectiveBpm=+(60*donorBeats*fit.k/(last[0]-first[0])).toFixed(2);
        gm.donors[i].tempoRatio=+((last[1]-first[1])/(last[0]-first[0])).toFixed(4);
      }
    }
  }
  log('GrandMix : passage de '+W.nb+' mesures à '+fmtT(W.w0)+' · '+gm.donors.map((d,i)=>d.name.slice(0,26)+' ('+rolesTxt(stages,i)+(d.shift?', '+(d.shift>0?'+':'')+d.shift.toFixed(1).replace('.',',')+' demi-ton':'')+', accord '+(d.harm==null?'non évalué':String(d.harm).replace('.',','))+')').join(' · '));
  // 7) séparation et rendu par morceaux (26 s au plus, aux frontières de 4 mesures)
  const U=Math.ceil(W.nb/4),ub=[];for(let u=0;u<=U;u++)ub.push(W.beatT[Math.min(4*W.nb,16*u)]);
  const edges=[clipT0];let last=clipT0;for(let u=1;u<U;u++)if(ub[u+1]-last>GM.chunkSec){edges.push(ub[u]);last=ub[u]}edges.push(clipT0+n/sr);
  const X=Math.round(0.02*sr),pad=Math.round(GM.sepPadSec*sr),outL=new Float32Array(n),outR=new Float32Array(n),vL=new Float32Array(n),vR=new Float32Array(n),idx=t=>clamp(Math.round((t-clipT0)*sr),0,n);
  let lev={},vs=0,vn=0;const stats={};
  for(let k=0;k+1<edges.length;k++){
    const i0=idx(edges[k]),i1=idx(edges[k+1]),r0=Math.max(0,i0-X),r1=Math.min(n,i1+X),s0=Math.max(0,i0-pad),s1=Math.min(n,i1+pad);
    const act=DS.map((d,i)=>stages.some(s=>ROLES.some(r=>s.src[r]===i)&&s.t0<edges[k+1]+1.30&&s.t1>edges[k]-1.30));
    const dWin=DS.map((d,i)=>{if(!act[i])return null;const a=Math.max(s0,d.i0),b=Math.min(s1,d.i0+d.L.length);return b-a<sr?null:[a,b]});
    log('GrandMix : séparation '+(k+1)+'/'+(edges.length-1)+' ('+(1+dWin.filter(Boolean).length)+' envois successifs)');
    const cut=(st,from,to,keys)=>{const o2={};for(const key of keys){const z=x=>{const y=new Float32Array(r1-r0);for(let i=Math.max(r0,from);i<Math.min(r1,to);i++)y[i-r0]=x[i-from];return y};o2[key]={L:z(st[key].L),R:z(st[key].R)}}return o2};
    // Séparer B en premier : ses quatre pistes sont déjà incluses dans
    // le même appel. Si la variante choisie est presque muette, sélectionner
    // une autre combinaison compatible AVANT de séparer A.
    const DD=[];
    let firstDonor=null;
    const enableRemix=k===0&&o.rhythmPriority&&o.recoverVariants&&
      !o.incomingMelodyOnly&&!W.overlapOnly&&grandMixAlignmentOk(DS[0]?.align);
    for(const [i,w] of dWin.entries()){stop();if(!w){DD.push(null);continue}
      const d=DS[i],st=await sepTimed(d.L.slice(w[0]-d.i0,w[1]-d.i0),d.R.slice(w[0]-d.i0,w[1]-d.i0),sr);stop();
      if(k===0&&i===0&&o.recoverVariants){
        const available=o.rhythmPriority&&GM_VARIANTS[gm.variant].includes('drums')?eligibleVariants.filter(v=>GM_VARIANTS[v].includes('drums')):eligibleVariants;
        const replacement=chooseAudibleGrandMixVariant(gm.variant,available,st,o.recentVariants||[]);
        if(!replacement)return {ok:false,why:'aucune piste compatible audible après séparation',metrics:timing(true)};
        if(replacement!==gm.variant){log('GrandMix : '+gm.variant+' → '+replacement+' (piste entrante faible, mêmes pistes calculées)');setVariant(replacement)}
      }
      // Ne découper et transférer que les instruments retenus, une fois
      // les deux extraits évalués. Les tampons du cache restent en lecture seule.
      if(enableRemix&&i===0)firstDonor={st,w};
      else DD.push(cut(st,w[0],w[1],d.roles));
      stop();
    }
    const separatedA=await sepTimed(oL.slice(s0,s1),oR.slice(s0,s1),sr);stop();
    if(firstDonor){
      const {st,w}=firstDonor;
      const until=Math.min(relayStart,edges[1]-.04,(r1/sr+clipT0)-.025);
      const beats=W.beatT.filter(t=>t<=until+.001).slice(0,25);
      if(beats.length>=5){
        const a=remixProfile(separatedA,t=>idx(t)-s0,beats,sr);
        const b=remixProfile(st,t=>idx(t)-w[0],beats,sr);
        const vocal=vocalRelayAudible(separatedA,{L:oL.subarray(s0,s1),R:oR.subarray(s0,s1)},sr,
          (idx(beats[3])-s0)/sr,(idx(beats[4])-s0)/sr);
        const factor=o.incomingPlan.aRate?.rA??1,offset=o.incomingPlan.exit.time-W.w0;
        const occupied=(o.incomingPlan.djSequence||[]).map(g=>[offset+factor*g.start,offset+factor*(g.start+g.duration)]);
        const incomingBar=nearestIdx(next.analysis.grid.downbeats,anchor.t);
        const remix=chooseRemix({beats,until,a,b,vocal,occupied,eligible:eligibleVariants,history:o.recentRemixes,
          energy:clamp(aa.perBar?.activity?.[W.startBar]??.5,0,1),section:W.section,entrySection:mixSectionAt(next.analysis,incomingBar)?.label,
          downbeatLimit:offset,preferMelody:o.preferMelody,harmony:h.score,bassBias:preference('bass'),wide:wideTempo});
        if(remix){
          setVariant(remix.variant);
          const m=gm.melodyRelease;
          remix.end=Math.min(W.T,m.t+m.duration);
          gm.remix=remix;
          gm.cuts=remix.drop?[{t0:remix.start,t1:remix.drop,kind:'acapella'}]:[];
          log('GrandMix · '+remix.label+' · '+rolesTxt(stages,0));
        }
      }
      DD.push(cut(st,w[0],w[1],DS[0].roles));
    }
    if(gm.vocalRelay){
      const v=gm.vocalRelay,cutStart=idx(v.start),cutEnd=idx(v.downbeat);
      if(cutStart>=s0&&cutEnd<=s1&&!gm.vocalChecked){
        if(!vocalRelayAudible(separatedA,{L:oL.subarray(s0,s1),R:oR.subarray(s0,s1)},sr,(cutStart-s0)/sr,(cutEnd-s0)/sr)){
          if(k!==0)return {ok:false,why:'Relais vocal : aucune voix audible au cut',metrics:timing(true)};
          log('GrandMix : voix absente au cut, relais instrumental sans séparation supplémentaire');setVariant('hybrid');
        }else gm.vocalChecked=true;
      }
      if(gm.vocalRelay&&cutStart<r1&&!gm.vocalChecked)return {ok:false,why:'Relais vocal : voix non vérifiable au cut',metrics:timing(true)};
    }
    const needed=gm.vocalRelay||gm.remix?.drop?['vocals',...gm.melodyRelease.roles]:gm.melodyRelease.roles;
    const AS=cut(separatedA,s0,s1,needed);
    const tr=[];for(const s of [AS,...DD.filter(Boolean)])for(const v of Object.values(s))tr.push(v.L.buffer,v.R.buffer);
    const djEntry=k===0&&!gm.remix&&!gm.vocalRelay&&!W.overlapOnly&&AS.drums?grandMixEntry({
      a:aa,b:next.analysis,plan:o.incomingPlan,aligned:grandMixAlignmentOk(gm.donors[0].align),
      sourceA:W.w0,sourceB:anchor.t,recentEntries:o.recentEntries,recentEntryVariant:o.recentEntryVariant,seed:o.seed,beatT:W.beatT,
      until:Math.min(release,gm.melodyRelease.t,edges[k+1]-.02,...gm.cuts.map(c=>c.t0))
    }):null;
    const r=await engine.call({op:'gmRender',sr,clipT0,i0:r0,len:r1-r0,gm,djEntry,lev,A:AS,D:DD,oL:oL.slice(r0,r1),oR:oR.slice(r0,r1)},tr);stop();
    if(r.djEntry)gm.djEntry=r.djEntry;
    lev=r.lev;Object.assign(stats,r.stats);vs+=r.vocShare*(i1-i0);vn+=i1-i0;
    for(let i=r0;i<r1;i++){let w=1;if(k>0&&i<i0+X)w=(i-(i0-X))/(2*X);if(k+2<edges.length&&i>i1-X)w=Math.min(w,((i1+X)-i)/(2*X));w=clamp(w,0,1);outL[i]+=w*r.L[i-r0];outR[i]+=w*r.R[i-r0];vL[i]+=w*r.VL[i-r0];vR[i]+=w*r.VR[i-r0]}
  }
  const vocShare=vn?vs/vn:0;
  // Les titres instrumentaux restent admissibles.
  // 8) limiteur et vérification
  const f=await engine.call({op:'gmFinish',sr,IL:outL,IR:outR,VL:vL,VR:vR,oL,oR,clipT0,gm,ceil:PEAK_CEILING/playbackGain,playbackGain,diag:!!o.diag},[outL.buffer,outR.buffer,vL.buffer,vR.buffer,oL.buffer,oR.buffer]);stop();
  const M={...f.metrics,vocShare:+vocShare.toFixed(2),levels:stats,align:gm.donors.map(d=>d.align),sepCalls:info.sep,sepMs:Math.round(info.sepMs),durationSec:W.T,ms:Math.round(now()-T0)},bad=[];
  for(const role of gm.melodyRelease.roles){
    const level=stats['0.'+role];
    if(!level||level.dDb< -55||level.dDb<level.aDb-15)bad.push('piste entrante trop faible ('+({drums:'batterie',other:'mélodie',bass:'basse'})[role]+')');
  }
  if(M.bumpDb>GM.maxBumpDb)bad.push('bosse de niveau de '+M.bumpDb+' dB');
  if(M.holeSec>=GM.holeSec)bad.push('creux de niveau de '+(-M.holeDb)+' dB pendant '+M.holeSec+' s');
  const clkRef=Math.max(M.clicksOrig,...gm.donors.map(d=>d.clicksIn||0));M.clicksRef=clkRef;
  if(M.clicks-clkRef>GM.maxClickAdd)bad.push('craquements ('+M.clicks+'/s contre '+clkRef+'/s dans les titres d\'origine)');
  for(const d of gm.donors){
    // L'annonce mélodique est déjà liée à l'horloge exacte du futur clip ;
    // ne pas la décaler sur les attaques du titre A, ni exiger une batterie
    // corrélée alors qu'elle n'est pas utilisée. Un donneur rythmique conserve
    // le contrôle strict des attaques effectivement jouées.
    if(d.align?.clockPreserved&&d.phaseVerified&&d.roles?.every(r=>r==='other'))continue;
    if(!d.align?.ok)bad.push('calage non mesurable : '+d.name.slice(0,20));
    else if(!grandMixAlignmentOk(d.align))bad.push('dérive de phase du donneur '+d.name.slice(0,20)+' : '+[d.align.firstHalfMs,d.align.secondHalfMs].filter(Number.isFinite).join(' / ')+' ms');
  }
  const start=Math.max(0,Math.min(a0,Math.round(scheduleAt*sr))),prefix=a0-start;
  // Les échantillons précédant l'annonce sont copiés à l'identique, sans
  // allonger les séparations, pour permettre le rendu du préambule de A.
  const prepend=(data,ch)=>{
    if(!prefix)return data;
    const out=new Float32Array(n+prefix);
    out.set(A.buffer.getChannelData(Math.min(ch,A.buffer.numberOfChannels-1)).subarray(start,a0));
    out.set(data,prefix);return out;
  };
  const L=prepend(f.L,0),R=prepend(f.R,1);
  // Mesurer aussi la prélecture native réutilisée avant le clip, et la
  // jonction exacte avec son premier échantillon. Ce PCM n'était pas envoyé
  // au worker afin de préserver le budget de séparation.
  let finalPeak=Number.isFinite(M.truePeak)?M.truePeak:Infinity;
  if(prefix>0||M.peakValid==null||!Number.isFinite(finalPeak))finalPeak=estimatedTruePeak(L,R)*playbackGain;
  M.truePeak=Number.isFinite(finalPeak)?finalPeak:null;M.truePeakDb=Number.isFinite(finalPeak)?+DB(finalPeak).toFixed(2):null;
  if(!Number.isFinite(finalPeak))bad.push('signal GrandMix non fini');
  else if(M.peakValid===false||finalPeak>PEAK_CEILING*10**(.05/20))bad.push('crête inter-échantillons GrandMix au-dessus du plafond');
  if(![M.bumpDb,M.holeSec,M.holeDb,M.clicks,M.clicksOrig].every(Number.isFinite))bad.push('mesures GrandMix non finies');
  return {ok:!bad.length,why:bad.join(' ; '),gm,L,R,a0:start,n:n+prefix,clipT0:clipT0-prefix/sr,metrics:M,diag:f.diag};
  }catch(e){if(o.cancelled?.())throw e;if(e?.code==='GM_LATE')return {ok:false,late:true,why:e.message,metrics:timing(true)};return {ok:false,fatal:true,why:'préparation interrompue : '+String(e.message||e).slice(0,120),metrics:timing(true)}}
}
const fmtT=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
function rolesTxt(stages,i){const r=[];if(stages.some(s=>s.src.other===i))r.push('mélodies');if(stages.some(s=>s.src.drums===i))r.push('batterie');if(stages.some(s=>s.src.bass===i))r.push('basse');return r.join(' + ')}








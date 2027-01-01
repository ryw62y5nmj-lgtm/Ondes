import {structureSectionAt,structureBoundary} from './music-structure.js?v=2612292400';
import {tempoRelation,phaseEvidence,localPhraseHarmony} from './intelligence-v4.js';
import {mathematicalScore,acousticCompatibility,contextualCompatibility} from './mathematical-intelligence.js?v=2612262500';
import {musicalRoute,localEvidence,enhancementPolicy} from './musical-policy.js?v=2612262500';
/* Onde V9 — moteur de transition (fil principal) : planificateur, rendu hors ligne, vérificateur sur le clip réellement rendu.
   Toute constante réglable est dans CONFIG. Aucun Math.random : une même paire + un même réglage donnent le même plan. */

import {rateIntegral,leadRatePoints} from './mix-clock.js?v=2612272000';
import {stemGains,zpf,bufferTruePeak,PEAK_CEILING,spectralDeck,limit} from './dsp.js?v=2612292400';
import {crossfadeCompensation} from './crossfade.js?v=2612231600';
import {planDjFx,planDjSequence,doubleDropCurves} from './dj-fx-plan.js?v=2612312300';
import {chooseDjEntry,entryGrid} from './dj-entry.js?v=2612312300';
import {applyDjEffect} from './effects.js?v=2612270400';
import {detectDoubleDrop,dropBarSet} from './double-drop.js?v=2612231800';

export const CONFIG={exitLeadSec:9.5,stemMarginSec:2.0,stemDuckDb:6,exitLead:{hpfHz:180,lpfHz:5000,lowGain:0.5,highGain:0.63},
  targetLUFS:-14,            // niveau cible par titre (réglable dans l'interface)
  levelMaxDb:8,              // mise à niveau : gain permis au-delà de la crête (rattrapé par le limiteur à anticipation) pour un titre trop faible
  minTransitionSec:10,
  maxTransitionSec:30,
  targetTransitionSec:24,        // aucune transition, repli compris, en dessous
  minPlayedFrac:0.40,
  preferredOutroSec:30,
  earlyOutroSec:48,        // un titre est joué au moins à cette fraction avant de sortir
  gap:{direct:0.08,ramp:0.25},   // écart de tempo (octave comprise) : calage direct / rampe de tempo / au-delà : sortie par écho sans étirement
  intensities:{
    discret:  {label:'Discret',   sec:[16,22],   floorHz:2500,hpfStartHz:6000,echo:0,   holdBars:1,rampBars:2},
    equilibre:{label:'Équilibré', sec:[20,28],  floorHz:500, hpfStartHz:5000,echo:0,   holdBars:1,rampBars:4},
    dj:       {label:'DJ',        sec:[22,30], floorHz:250, hpfStartHz:5000,echo:0.4, holdBars:1,rampBars:6},
    long:     {label:'Long',      sec:[24,30], floorHz:160, hpfStartHz:4500,echo:0,   holdBars:2,rampBars:8}
  },
  barChoices:[2,4,6,8,12,16,24,32],
  aOutBeats:0.25,            // A est coupé sur le dernier quart de temps avant le premier temps d'échange
  bOpenBeats:0.65,            // les graves de B s'ouvrent en 0,3 temps
  bInRatio:0.85,              // B atteint son plein niveau à cette fraction du recouvrement
  aSweepEnd:0.92,            // le filtre de A atteint son plancher à cette fraction du recouvrement
  maxAlignShiftMs:120,         // reprise locale uniquement si les deux moitiés corroborent le retard au-delà de 40 ms
  driftTrimMs:3,
  buildBudgetMs:30000,       // budget souple : explorer plusieurs points distincts avant abandon             // si l'écart de calage entre les deux moitiés du recouvrement dépasse cette valeur, le tempo de B est ajusté et le clip recalculé
  verify:{maxAlignMs:10,maxBassOverlapSec:0.6,maxLoudnessDevLU:2.0,maxLoudnessDevLUStems:3.0,maxStemBreakLU:14,maxTempoErrPct:0.5,maxHoleDb:6,maxHoleSec:2},
  loudnessComp:{maxDb:7,smoothSec:1.5,thresholdLU:1.0,maxBoostDb:1.5}
};

const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)); // bornes par défaut 0..1 (les appels à un seul argument en dépendent)
const median=a=>{if(!a.length)return 0;const s=Float64Array.from(a).sort();const n=s.length;return n%2?s[(n-1)/2]:(s[n/2-1]+s[n/2])/2};
const hash=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0)/4294967296};
export const intensityLabel=k=>CONFIG.intensities[k]?.label||k;
/* Bibliothèque de techniques de DJ (source unique pour l'interface et le guide). */
export const TECHNIQUES={
  'bass-down':{label:'Fondu filtré vers les graves',short:'Fondu filtré',desc:'le sortant perd d\'abord ses aigus puis ses médiums (filtre passe-bas qui descend vers les graves) pendant que l\'entrant arrive par le haut (passe-haut qui s\'ouvre) ; une seule basse à la fois, échange sur un temps fort. Technique de base, la plus polyvalente.'},
  'blend-eq':{label:'Blend EQ à 3 bandes',short:'Blend EQ',desc:'longue superposition façon table de mixage : séparation en graves / médiums / aigus (Linkwitz-Riley 4, coupures à 250 Hz et 2,5 kHz), chaque bande est baissée ou montée à son tour. Uniquement des coupures, jamais de boost d\'égalisation.'},
  'filter-sweep':{label:'Filtre HPF / LPF',short:'Filtre',desc:'le sortant est vidé progressivement de ses graves puis de sa matière (passe-haut qui monte), l\'entrant arrive voilé (passe-bas qui s\'ouvre) après la sortie de la basse du premier.'},
  'echo-out':{label:'Sortie par écho et filtre',short:'Sortie écho',desc:'le sortant se referme et part dans un écho calé sur le tempo ; l\'entrant démarre sur son propre premier temps, sans étirement. Utilisée d\'office quand l\'écart de tempo dépasse 25 %.'},
  'cut':{label:'Cut propre',short:'Cut',desc:'bascule d\'un coup sur un temps fort de fin de phrase : le sortant s\'arrête net (queue d\'écho sur le dernier temps), l\'entrant démarre à sa première mesure à son propre tempo. Pratique entre styles ou tempos très différents.'},
  'brake':{label:'Frein (tape stop)',short:'Frein',desc:'le sortant ralentit et s\'assombrit comme un disque qu\'on arrête, puis l\'entrant tombe sur le temps fort à son propre tempo.'},
  'loop':{label:'Boucle synchronisée',short:'Boucle',desc:'la dernière mesure du sortant est bouclée plusieurs fois pendant que le filtre se referme et que l\'entrant s\'installe, avec l\'échange de basses habituel.'},
  'long-blend':{label:'Mix prolongé',short:'Prolongé',desc:'longue superposition (8 mesures ou plus) où les médiums des deux titres se croisent sur toute la durée ; réservé aux paires harmoniquement compatibles.'},
  'percussion-bridge':{label:'Passage rythmique (EQ)',short:'Rythmique',desc:'pour les tonalités éloignées : seuls la rythmique et les aigus se superposent, les médiums (le mélodique) se croisent sur une fenêtre très courte et le sortant finit par un passe-haut.'},
  'filter-blend':{label:'Transition filtrée',short:'Filtrée',desc:'le sortant s\'assombrit vers 310 Hz sur ses 8 derniers temps pendant que l\'entrant, voilé au départ, s\'ouvre jusqu\'à 16 kHz ; basses échangées au milieu du recouvrement en mode automatique.'},
  'highpass-release':{label:'Sortie passe-haut',short:'Passe-haut',desc:'le sortant se vide de ses graves par un filtre passe-haut qui monte de 150 Hz à 1,7 kHz, ce qui évite tout conflit de basses avec l\'entrant.'},
  'crossfade':{label:'Fondu à puissance constante',short:'Fondu',desc:'fondu enchaîné simple aux faders (cos / sin) sans égalisation ni calage de tempo. Les basses des deux titres se superposent, ce que le plan signale.'},
  'reverb-out':{label:'Sortie par réverbération',short:'Réverbération',desc:'le sortant est coupé net en envoyant sa dernière mesure dans une réverbération de 2,8 s (basses filtrées pour ne pas gêner l\'entrant), l\'entrant démarre à son tempo.'},
  'vocal-over':{label:'Voix de l\'entrant en avance',short:'Voix en avance',desc:'le sortant passe en instrumental, sa voix s\'éteignant en fin de phrase ; la voix de l\'entrant arrive seule par-dessus (sur l\'instrumental du sortant, ou sur sa seule batterie si les tonalités s\'opposent), puis tout l\'entrant tombe d\'un coup sur le temps fort. Ondes cale l\'entrée de l\'entrant pour que sa voix démarre dans le recouvrement (début de couplet).'},
  'stem-drop':{label:'Dépouillement et relance',short:'Relance',desc:'le sortant se dépouille peu à peu : ses mélodies partent, puis sa basse ; seules sa batterie et sa voix continuent pendant que l\'entrant s\'annonce, filtré et de plus en plus présent. Gros cut d\'un ou deux temps, puis l\'entrant est relancé en entier sur un temps fort, de préférence au début d\'une section plus forte (refrain, couplet). Choisie quand l\'entrant a un vrai départ.'},
  'foreshadow':{label:'Foreshadowing',short:'Annonce',desc:'un court aperçu filtré de l\'entrant (une mesure, passe-haut à 2,5 kHz, niveau réduit) est glissé sur la fin du sortant, puis l\'entrant arrive pour de bon avec l\'échange de basses.'}
};

/* ---------------- Worker ---------------- */
export function createEngine(url='engine-worker.js?v=2701010003'){
  let w=null,n=0;
  const pending=new Map();
  function reset(error){
    const old=w;w=null;
    if(old)old.terminate();
    for(const p of pending.values()){clearTimeout(p.timer);p.rej(error)}
    pending.clear();
  }
  function ensureWorker(){
    if(w)return w;
    const worker=new Worker(url,{type:'module'});
    w=worker;
    worker.onmessage=e=>{
      if(w!==worker)return;
      const data=e.data,p=pending.get(data?.id);
      if(!p)return;
      pending.delete(data.id);clearTimeout(p.timer);
      data.ok?p.res(data):p.rej(new Error(data.error||'worker'));
    };
    worker.onerror=e=>{if(w===worker)reset(new Error(e.message||'worker'))};
    worker.onmessageerror=()=>{if(w===worker)reset(new Error('Réponse du worker illisible'))};
    return worker;
  }
  return {
    call(msg,transfer=[]){return new Promise((res,rej)=>{
      const worker=ensureWorker(),id=++n;
      const timer=setTimeout(()=>{if(pending.has(id))reset(new Error('Délai de calcul audio dépassé'))},300000);
      pending.set(id,{res,rej,timer});
      try{worker.postMessage({...msg,id},transfer)}
      catch(error){clearTimeout(timer);pending.delete(id);rej(error)}
    })},
    terminate(){reset(new Error('Calcul audio interrompu'))}
  };
}
export async function analyseFile(engine,file,referenceBpm=null){
  const bytes=await file.arrayBuffer();
  const ctx=new OfflineAudioContext(2,22050,22050),buf=await ctx.decodeAudioData(bytes);
  // Bound the time spent copying long files on the UI thread.
  const L=new Float32Array(buf.length),R=new Float32Array(buf.length);
  let stamp=performance.now();
  for(let i=0;i<buf.length;i+=131072){
    buf.copyFromChannel(L.subarray(i,i+131072),0,i);
    buf.copyFromChannel(R.subarray(i,i+131072),Math.min(1,buf.numberOfChannels-1),i);
    if(performance.now()-stamp>=5){await new Promise(resolve=>setTimeout(resolve,0));stamp=performance.now()}
  }
  const r=await engine.call({op:'analyse',L,R,name:file.name,referenceBpm},[L.buffer,R.buffer]);
  return {analysis:r.analysis,peaks:r.peaks,duration:buf.duration};
}

/* ---------------- Utilitaires de grille ---------------- */
function barInfo(a){
  const db=a?.grid?.downbeats;if(!db||db.length<6||!a.grid.pulsesPerBar)return null;
  const d=[];for(let i=1;i<db.length;i++)d.push(db[i]-db[i-1]);
  if(!db.every(Number.isFinite)||!d.every(v=>Number.isFinite(v)&&v>0))return null;
  return {db,barDur:median(d)};
}
const barTime=(info,i)=>i<info.db.length?info.db[i]:info.db[info.db.length-1]+(i-info.db.length+1)*info.barDur;
// gain de normalisation : cible en LUFS, sans jamais porter la crête du titre au-dessus de −1 dBFS (0,891)
// titre déjà mis à niveau au décodage (gain + limiteur appliqués au son) : plus aucun gain à appliquer
export const normGain=(a,target=CONFIG.targetLUFS)=>{
  if(a?.preGain>0&&Number.isFinite(a.levelLUFS))return 1;
  const lu=a?.loudness?.integratedLUFS,g=Number.isFinite(lu)?clamp(10**((target-lu)/20),0.01,2):1;
  const peak=a?.truePeak??a?.peak;
  return Number.isFinite(peak)&&peak>0?Math.min(g,PEAK_CEILING/peak):g;
};
export function effectiveLUFS(a){
  if(a?.preGain>0&&Number.isFinite(a.levelLUFS))return a.levelLUFS;
  const lu=a?.loudness?.integratedLUFS;
  return Number.isFinite(lu)?lu+20*Math.log10(normGain(a)):null;
}

function tempoMatch(a,b,localA,localB,recovery=false,adaptive=false){
  const tA=localA??a.grid.beatBPM,tB=localB??b.grid.beatBPM;
  const best=tempoRelation(tA,tB,{adaptive});
  const g=Math.abs(best.gap),wide=Math.min(a.grid.confidence??0,b.grid.confidence??0)>=.8&&[a.grid,b.grid].every(g=>g.tempoStatus==='stable')&&Math.abs(Math.log(1+best.gap))<=.35;
  const mode=g<=CONFIG.gap.direct?'direct':g<=CONFIG.gap.ramp||wide||adaptive||(recovery&&Math.abs(Math.log(1+best.gap))<=.35)?'ramp':'echo';
  return {tA,tB,k:best.k,gap:best.gap,mode,rate:mode==='echo'?1:tA/(best.k*tB)};
}
// Mesure dans la fenêtre réellement entendue, et non le BPM médian du fichier.
export function localGridTempo(grid,start,count,fallback){
  const db=grid?.downbeats||[],end=Math.min(db.length-1,start+Math.max(0.5,count));
  const i=Math.floor(end),q=end-i,endT=q>1e-9?db[i]+q*(db[i+1]-db[i]):db[i];
  if(!Number.isInteger(start)||start<0||!Number.isFinite(endT)||!Number.isFinite(db[start]))return fallback;
  for(let j=start+1;j<=Math.ceil(end);j++){
    if(!Number.isFinite(db[j])||db[j]<=db[j-1])return fallback;
  }
  const span=endT-db[start],n=end-start;
  // Ignore a single misplaced boundary only when the rest is steady.
  if(n>=5&&Number.isInteger(start)&&span>0){
    const steps=[];
    for(let j=start;j<i;j++)steps.push(db[j+1]-db[j]);
    const period=median(steps);
    if(period>0&&steps.every(x=>x>0)&&steps.filter(x=>Math.abs(x/period-1)>.006).length<=1
       &&Math.abs(span/n/period-1)>.008)return 240/period;
  }
  return n>0&&Number.isFinite(span)&&span>0?240*n/span:fallback;
}

/* Harmonie : roue de Camelot. Tonalité estimée par chroma (voir analysis.js) ; sous le seuil de confiance on ne restreint rien. */
export function harmony(a,b){
  const ka=a?.key,kb=b?.key,MIN=0.4;
  if(![ka,kb].every(k=>k&&Number.isFinite(k.conf)&&k.conf>=MIN&&/^(?:[1-9]|1[0-2])[AB]$/.test(k.camelot)))return {known:false,tier:'unknown',score:0.5,text:'Tonalités peu fiables'+(ka&&kb?' ('+ka.camelot+' / '+kb.camelot+', confiance '+Math.round(Math.min(ka.conf,kb.conf)*100)+' %)':'')+' : aucune restriction harmonique appliquée.'};
  const na=parseInt(ka.camelot),nb=parseInt(kb.camelot),la=ka.camelot.slice(-1),lb=kb.camelot.slice(-1),d=Math.min((na-nb+12)%12,(nb-na+12)%12);
  let tier,score,txt;
  if(d===0&&la===lb){tier='identical';score=1;txt='identiques'}
  else if(d===0){tier='relative';score=0.9;txt='relatives (majeur / mineur)'}
  else if(d===1&&la===lb){tier='adjacent';score=0.85;txt='voisines sur la roue de Camelot'}
  else if(d===2&&la===lb){tier='energy';score=0.55;txt='à deux crans (montée d\'énergie possible)'}
  else if(d===1){tier='diagonal';score=0.5;txt='voisines en diagonale'}
  else{tier='clash';score=0.1;txt='éloignées : risque de dissonance'}
  return {known:true,tier,score,dist:d,text:'Tonalités '+ka.camelot+' → '+kb.camelot+' : '+txt+'.'};
}
/* Intensité automatique : règles explicites (pas d'apprentissage). La durée du recouvrement suit l'intro de B (ce qui jouera sous la fin de A)
   et la fin de A ; elle est raccourcie quand le tempo doit être beaucoup étiré ou que les tonalités se heurtent. */
/* Dosage des effets, séparément pour la sortie (A) et l'entrée (B), d'après l'énergie réelle des mesures qui se superposent
 (niveau de chaque mesure par rapport à la moyenne du titre), le tempo et l'harmonie. 1 = réglage d'origine de la technique ; 0,5 = léger ; 1,3 = marqué. */
export function fxAmounts(a,b,c,tm,H){
  const bl=(x,i0,n)=>{const v=(x.perBar?.barLUFS||[]).slice(i0,i0+Math.max(1,n)).filter(Number.isFinite);return v.length?v.reduce((s,y)=>s+y,0)/v.length-x.loudness.integratedLUFS:null};
  const relA=bl(a,c.e,c.N),relB=bl(b,c.f,Math.min(c.N,4)),out={v:1,why:[]},inn={v:1,why:[]},f=x=>(x>0?'+':'')+x.toFixed(0)+' dB';
  if(relA!=null){if(relA<=-6){out.v-=0.35;out.why.push('le sortant baisse déjà de lui-même ('+f(relA)+')')}else if(relA<=-3){out.v-=0.15;out.why.push('fin déjà allégée ('+f(relA)+')')}else if(relA>=-1.5){out.v+=0.15;out.why.push('le sortant est encore à pleine énergie')}}
  if(relB!=null){if(relB<=-6){inn.v-=0.35;inn.why.push('intro calme, l\'entrant arrive doucement de lui-même ('+f(relB)+')')}else if(relB<=-3){inn.v-=0.15;inn.why.push('début plus léger que le reste du titre ('+f(relB)+')')}else if(relB>=-1.5){inn.v+=0.15;inn.why.push('l\'entrant démarre à pleine énergie')}}
  if(relA!=null&&relB!=null){const d=relB-relA;if(d>=4){inn.v+=0.1;inn.why.push('nettement plus fort que la fin du sortant')}else if(d<=-4){out.v+=0.1;out.why.push('nettement plus fort que le début de l\'entrant')}}
  if(tm.mode==='echo'){out.v+=0.2;out.why.push('tempos trop éloignés pour un calage : la sortie masque la bascule')}
  if(H.tier==='clash'){out.v+=0.1;inn.v+=0.1;out.why.push('tonalités éloignées');inn.why.push('tonalités éloignées')}
  if(tm.mode!=='echo'&&Math.abs(tm.gap)>CONFIG.gap.direct){inn.v+=0.05;inn.why.push('étirement de '+(Math.abs(tm.gap)*100).toFixed(0)+' %')}
  out.v=clamp(out.v,0.5,1.3);inn.v=clamp(inn.v,0.5,1.3);return {out,in:inn,relA,relB};
}
function applyFx(automation,fx,floorHz,tech){
  const kO=clamp(0.5+0.5*fx.out.v,0.75,1.15),kI=clamp(0.5+0.5*fx.in.v,0.75,1.15),send=Math.max(tech==='echo-out'?0.7:0.3,fx.out.v);
  const map={
    'A.echoSend':v=>Math.min(1,v*send),'A.reverbSend':v=>Math.min(1,v*send),
    'A.lpfHz':v=>Math.max(120,20000*Math.pow(v/20000,kO)),'A.hpfHz':v=>Math.min(5000,20*Math.pow(Math.max(v,20)/20,kO)),
    'B.hpfHz':v=>v<=floorHz?v:Math.min(5000,floorHz*Math.pow(v/floorHz,kI)),'B.lpfHz':v=>Math.max(250,20000*Math.pow(v/20000,kI))};
  for(const o of automation){const m=map[o.target];if(m)o.points=o.points.map(p=>({...p,v:m(p.v)}))}
}
// Bonus borné : la grille, l'harmonie et la sécurité audio restent prioritaires.
// Ne pas démarrer un mix au milieu d'un refrain/drop fiable sans raison musicale.
export function structureMixBias(a,b,e,f,n,k=1){
  if(!Number.isFinite(k)||k<=0||!Number.isFinite(n)||n<=0)return 0;
  const at=(x,bar)=>{const s=structureSectionAt(x,bar);return s&&s.confidence>=0.65?s:null};
  const out=at(a,e),end=at(a,e+n),incoming=at(b,f),landing=at(b,f+n/k);
  let bias=0;
  if(out&&['outro','break'].includes(out.label))bias+=0.045*out.confidence;
  if(out&&['chorus','drop'].includes(out.label)&&e>out.startBar&&e+n<out.endBar)bias-=0.075*out.confidence;
  if(incoming&&['intro','break'].includes(incoming.label))bias+=0.045*incoming.confidence;
  if(incoming&&['chorus','verse','drop'].includes(incoming.label)&&f>incoming.startBar)bias-=0.065*incoming.confidence;
  if(landing&&['chorus','drop','verse'].includes(landing.label)&&Math.abs(f+n/k-landing.startBar)<0.01)bias+=0.05*landing.confidence;
  if(end&&end.startBar===e+n)bias+=0.025*end.confidence;
  bias+=0.035*(structureBoundary(a,e+n)+structureBoundary(b,f+n/k));
  return Math.max(-0.15,Math.min(0.16,bias));
}
// Les anciennes analyses ne possèdent pas roleConfidence. Leurs étiquettes
// restent utilisables avec une confiance modérée.
export function transitionSectionProfile(a,b){
  const section=(s,label,track,start,end)=>{
    if(!s||s.label!==label)return {seconds:0,confidence:0};
    const confidence=Number.isFinite(s.roleConfidence)?clamp(s.roleConfidence,0,1):0.55;
    if(confidence<0.55)return {seconds:0,confidence};
    const from=s.start??track.grid?.downbeats?.[s.startBar]??start;
    const to=s.end??track.grid?.downbeats?.[s.endBar]??end;
    return {seconds:Math.max(0,Math.min(end,to)-Math.max(start,from))||0,confidence};
  };
  const sa=a.sections||[],sb=b.sections||[];
  return {
    intro:section(sb[0],'intro?',b,b.audible?.start??0,b.audible?.end??b.durationSec),
    outro:section(sa.at(-1),'outro?',a,a.audible?.start??0,a.audible?.end??a.durationSec)
  };
}
// Écart symétrique après résolution des octaves ; un aller et un retour ont la même cible.
export function adaptiveMixRange(match){
  const ratio=1/(1+match.gap),gap=Math.max(ratio,1/ratio)-1;
  return gap>=.25?[28,30]:gap>=.15?[24,28]:gap>=.05?[18,24]:[10,18];
}
export function autoIntensity(a,b){
  const iA=barInfo(a),iB=barInfo(b);
  if(!iA||!iB)return {intensity:'equilibre',reason:'grille de mesures incomplète, réglage moyen'};
  const tm=tempoMatch(a,b,undefined,undefined,false,true),H=harmony(a,b),gap=(Math.max(1+tm.gap,1/(1+tm.gap))-1)*100,f=v=>v.toFixed(0);
  if(gap>=15)return {intensity:'long',reason:'Écart de tempo de '+f(gap)+' % : raccord progressif et zone de mix élargie'};
  if(tm.mode==='echo')return {intensity:'equilibre',reason:'tempos trop éloignés ('+f(gap)+' %) : sortie sans étirement de durée moyenne'};
  if(H.tier==='clash')return {intensity:'discret',reason:'tonalités éloignées ('+a.key.camelot+' → '+b.key.camelot+') : recouvrement court pour limiter la dissonance'};
  const profile=transitionSectionProfile(a,b);
  const intro=profile.intro.seconds;
  const outro=profile.outro.seconds||(a.fadeOut?Math.max(0,a.audible.end-a.fadeOut.start):0);
  const close=['identical','relative','adjacent'].includes(H.tier);
  if(tm.mode==='ramp'){
    if(gap>15)return {intensity:'long',reason:'écart de tempo de '+f(gap)+' % : raccord progressif'};
    return {intensity:'equilibre',reason:'écart de tempo de '+f(gap)+' % : étirement modéré, recouvrement moyen'};
  }
  if(intro>=28&&(outro>=8||close))return {intensity:'long',reason:'intro calme de '+f(intro)+' s sur l\'entrant'+(close?', tonalités compatibles':'')+' : elle peut passer entièrement sous la fin du sortant'};
  if(intro>=14)return {intensity:'dj',reason:'intro calme de '+f(intro)+' s sur l\'entrant : recouvrement long'};
  if(intro>0&&intro<8&&outro<8)return {intensity:'discret',reason:'intro courte ('+f(intro)+' s) : le cœur du titre entrant arrive vite, recouvrement court'};
  if(outro>=20&&close)return {intensity:'dj',reason:'fin calme de '+f(outro)+' s sur le sortant et tonalités compatibles'};
  return {intensity:'equilibre',reason:intro?'intro de '+f(intro)+' s sur l\'entrant':'pas d\'intro calme détectée sur l\'entrant : recouvrement moyen'};
}
/* Contexte d'une paire pour l'apprentissage local : relation de tempo et proximité des tonalités. */
export function pairContext(a,b){
  const valid=[a?.grid?.beatBPM,b?.grid?.beatBPM].every(v=>Number.isFinite(v)&&v>0);
  const tm=valid?tempoMatch(a,b,undefined,undefined,false,true):{mode:'echo'},H=harmony(a,b);
  const harm=H.tier==='unknown'?'inconnu':['identical','relative','adjacent'].includes(H.tier)?'proche':H.tier==='clash'?'eloigne':'moyen';
  return {mode:tm.mode,harm};
}
/* Compatibilité de deux titres (tempo, tonalité, niveau, fiabilité de la grille) : sert à l'ordre intelligent. 0 à 100. */
export function pairScore(a,b){
  if(!a?.grid?.pulsesPerBar||!b?.grid?.pulsesPerBar||![a.grid.beatBPM,b.grid.beatBPM].every(v=>Number.isFinite(v)&&v>0))return 20;
  const m=tempoMatch(a,b,undefined,undefined,false,true),tempoTerm=1-clamp(Math.abs(m.gap)/CONFIG.gap.ramp),conf=Math.min(...[a.grid.confidence,b.grid.confidence].map(v=>Number.isFinite(v)?clamp(v):0));
  const lvl=1-clamp(Math.abs((effectiveLUFS(a)??-14)-(effectiveLUFS(b)??-14))/8),h=harmony(a,b).score;
  const legacy=100*(0.45*tempoTerm+0.2*conf+0.15*lvl+0.2*h);
  const v3=mathematicalScore({rhythm:tempoTerm,harmony:h,energy:lvl,...acousticCompatibility(a,b)});
  return Math.round(v3.score==null?legacy:legacy*.85+v3.score*.15);
}

/* ---------------- Rampe de tempo de B ---------------- */
function rateMap(mode,r0,Lo,hold,ramp,barSec,T){
  if(mode==='echo')return [[0,1],[T+1,1]];
  const t1=Lo+hold*barSec,t2=t1+ramp*barSec,pts=[[0,r0],[t1,r0]];
  for(let i=1;i<=12;i++){const q=i/12,e=0.5-0.5*Math.cos(Math.PI*q);pts.push([t1+q*(t2-t1),r0+(1-r0)*e])}
  pts.push([T+1,1]);return pts;
}
// Les réglages de vitesse se partagent en logarithme : A × rA = B × k × rB.
export function adaptiveDeckRates(match,{masterTempo=false,keyA=0.5,keyB=0.5}={}){
  const R=match.rate;
  if(match.mode==='echo'||!Number.isFinite(R)||R<=0)return {w:0,rA:1,rB:1};
  const gap=Math.abs(Math.log(R));
  let w=masterTempo||gap<0.003?0:clamp((gap<0.03?0.25:0.5)+0.15*(keyB-keyA),0.15,0.65);
  const wide=!masterTempo&&gap>.13;
  if(wide)w=.5;
  let rA=clamp(Math.pow(R,-w),wide?Math.exp(-gap/2):.94,wide?Math.exp(gap/2):1.06);
  w=gap>1e-9?-Math.log(rA)/Math.log(R):0;
  return {w,rA,rB:R*rA};
}
// Correspondance des mesures : chaque segment de la courbe conserve exactement
// la distance source B requise. L'interpolation est continue aux frontières.
export function gridRatePoints(a,b,e,f,N,k,rA){
  const at=(grid,x)=>{const i=Math.floor(x),q=x-i;if(i<0||i>=grid.length)return NaN;if(q<1e-9)return grid[i];return i+1<grid.length?grid[i]+q*(grid[i+1]-grid[i]):NaN};
  // Les temps détectés servent de points d'ancrage si les deux grilles sont fiables.
  const beatPosition=(g,start,x)=>{
    const db=g?.downbeats||[],beats=g?.beats||[],whole=Math.floor(x),part=x-whole;
    if(part<1e-8)return db[start+whole]??NaN;
    const anchor=db[start+whole];if(!Number.isFinite(anchor)||beats.length<2)return NaN;
    let lo=0,hi=beats.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(beats[m]<anchor)lo=m;else hi=m}
    const i=Math.abs(beats[lo]-anchor)<Math.abs(beats[hi]-anchor)?lo:hi;
    const interval=(beats[Math.min(i+1,beats.length-1)]-beats[Math.max(i-1,0)])/2;
    if(!(interval>0)||Math.abs(beats[i]-anchor)>0.18*interval)return NaN;
    return at(beats,i+4*part);
  };
  const make=sub=>{
    const A=a?.downbeats||[],B=b?.downbeats||[],times=[],rates=[];
    const pos=(g,db,start,x)=>sub===1?at(db,start+x):beatPosition(g,start,x);
    for(let n=0;n<=N*sub;n++){
      const t=(pos(a,A,e,n/sub)-A[e])/rA,source=pos(b,B,f,n/(sub*k))-B[f];
      if(!Number.isFinite(t)||!Number.isFinite(source))return null;
      if(n){const dt=t-times[n-1],prev=pos(b,B,f,(n-1)/(sub*k))-B[f];if(dt<=0||source<=prev)return null;rates.push((source-prev)/dt)}
      times.push(t);
    }
    if(!rates.length)return null;
    // Même une dérive de 0,3 % représente 60 ms sur 20 s : conserver les ancrages exacts.
    const nominal=(pos(b,B,f,N/k)-B[f])/times.at(-1);
    if(!(nominal>0))return null;
    if(Math.max(...rates)-Math.min(...rates)<1e-8){const r=Math.abs(nominal-1)<1e-9?1:nominal;return [[0,r],[times.at(-1),r]];}
    const edge=[rates[0]];for(let i=1;i<rates.length;i++)edge.push((rates[i-1]+rates[i])/2);edge.push(rates.at(-1));
    const points=[[0,edge[0]]];
    for(let i=0;i<rates.length;i++){
      const mid=2*rates[i]-(edge[i]+edge[i+1])/2;
      points.push([(times[i]+times[i+1])/2,mid],[times[i+1],edge[i+1]]);
    }
    return points.every(([,r])=>Number.isFinite(r)&&r>=nominal*.76&&r<=nominal*1.30)?points:null;
  };
  if((a?.confidence??0)>=0.75&&(b?.confidence??0)>=0.75&&a?.beats?.length&&b?.beats?.length){
    const beats=make(4);if(beats)return beats;
  }
  return make(1);
}
function integrate(points,t){return rateIntegral(points,t)}

/* ---------------- Automation explicite par technique ---------------- */
const Pt=(t,v,curve='lin')=>({t,v,curve});
const SPEC={
  'bass-down':{sync:true,minN:2},
  'blend-eq':{sync:true,minN:2},
  'filter-sweep':{sync:true,minN:2},
  'loop':{sync:true,minN:4},
  'foreshadow':{sync:true,minN:4},
  'echo-out':{sync:false,delayed:true,minN:2},
  'cut':{sync:false,delayed:true,fixedN:[1,2],tailBars:2},
  'brake':{sync:false,delayed:true,fixedN:[1,2],tailBars:2},
  'long-blend':{sync:true,minN:8},
  'percussion-bridge':{sync:true,minN:2,maxN:4},
  'filter-blend':{sync:true,minN:2},
  'highpass-release':{sync:true,minN:2},
  'crossfade':{sync:false,minN:1,maxN:8,tailBars:1},
  'reverb-out':{sync:false,delayed:true,fixedN:[1,2],tailBars:2},
  'stem-drop':{sync:true,minN:4,maxN:8,prefSec:[14,30],drop:true},
  'vocal-over':{sync:true,minN:4,maxN:8,prefSec:[12,26],vocal:true}
};
export const BANDS_HZ=[250,2500];

// Cherche une frontière de phrase proche du milieu du recouvrement. Les indices
// de mesures restent dans les grilles sources, même en lecture à demi-tempo.
// Sans frontière ou phase répétée suffisamment étayée, conserver le placement usuel.
export function phraseBassSwap({bars,exitBar=0,entryBar=0,sectionsA=[],sectionsB=[],tempoFactor=1,preferred=.5}={}){
  if(!Number.isInteger(bars)||bars<8||!Number.isFinite(tempoFactor)||tempoFactor<=0)return null;
  const evidence=(sections,at)=>{
    const starts=(sections||[]).filter(s=>Number.isFinite(s.startBar)).sort((a,b)=>a.startBar-b.startBar);
    if(!starts.length)return 0;
    const exact=starts.find(s=>Math.abs(s.startBar-at)<1e-6);
    if(exact&&exact.startBar>0)return .55+.35*clamp(exact.boundaryStrength??.5);
    const before=starts.filter(s=>s.startBar<=at&&at-s.startBar<=32);
    let best=0;
    for(const s of before){
      const d=at-s.startBar;
      if(Math.abs(d-Math.round(d))>1e-6||d<4)continue;
      const cycle=[32,16,8,4].find(n=>Math.round(d)%n===0);
      if(!cycle)continue;
      // Une phase corroborée par une autre frontière vaut davantage qu'une
      // simple extrapolation depuis le premier temps du fichier.
      const support=starts.some(q=>q!==s&&Math.abs(q.startBar-s.startBar)>=4&&
        Math.abs(q.startBar-s.startBar)%4===0);
      if(support)best=Math.max(best,.18+.07*Math.log2(cycle/4));
    }
    return best;
  };
  let winner=null;
  for(let k=Math.max(2,Math.ceil(bars*.3));k<=Math.min(bars-2,Math.floor(bars*.7));k++){
    const a=evidence(sectionsA,exitBar+k),b=evidence(sectionsB,entryBar+k/tempoFactor);
    if(!a&&!b)continue;
    const score=Math.max(a,b)+.35*Math.min(a,b)-.8*Math.abs(k/bars-clamp(preferred));
    if(!winner||score>winner.score)winner={k,score};
  }
  return winner?.k??null;
}

// Boucles successives en mesures puis subdivisions. La durée totale ne dépasse
// jamais le recouvrement et le tampon source doit contenir la boucle la plus longue.
export function stagedLoopPlan(bars,barSec,preBars=0){
  if(!Number.isFinite(barSec)||barSec<=0||!Number.isInteger(bars)||bars<4)return null;
  const sizes=bars>=8&&(preBars>=4||bars>=12)?[4,2,1,.5,.25,.25]:[2,1,.5,.25,.25];
  const total=sizes.reduce((a,b)=>a+b,0),max=sizes[0];
  if(total>bars||preBars+bars-total<max)return null;
  const steps=[];
  for(const size of sizes){
    const last=steps.at(-1),len=+(size*barSec).toFixed(4);
    if(last&&last.len===len)last.repeats++;
    else steps.push({len,repeats:1});
  }
  return {len:steps[0].len,start:+((bars-total)*barSec).toFixed(4),
    repeats:sizes.length,steps};
}
function autoTech(tech,cfg,c){
  const Lo=c.Lo,bs=c.barSec,beat=bs/4,aOut=CONFIG.aOutBeats*beat,open=CONFIG.bOpenBeats*beat,fl=cfg.floorHz,f2=x=>+x.toFixed(2);
  // Pour les sorties filtrées, le sortant garde son spectre au début du recouvrement,
  // puis ses aigus descendent jusqu'à 1,5 kHz seulement ; l'entrant arrive par le haut à partir de 900 Hz (et non 5 kHz), sans ses basses jusqu'à la bascule.
  const aStart=Lo*0.45,aFloor=Math.max(fl,1500),bTop=Math.min(cfg.hpfStartHz,900);
  const bass={type:'bass',start:f2(Lo-aOut),end:f2(Lo+open)};
  const aGain=[Pt(0,1),Pt(Math.max(aStart,Lo-Math.max(aOut,Lo*0.38)),1),Pt(Lo,0,'cos')];
  const out=[],fx=[],extra={};
  const bassDown=()=>{
    out.push({target:'A.gain',points:aGain},{target:'A.lpfHz',points:[Pt(0,20000,'exp'),Pt(aStart,20000,'exp'),Pt(Lo-aOut,aFloor,'exp'),Pt(Lo,aFloor,'exp')]});
    out.push({target:'B.gain',points:[Pt(0,0),Pt(Lo*0.20,0.12,'smooth'),Pt(Lo,1,'smooth')]},{target:'B.hpfHz',points:[Pt(0,bTop,'exp'),Pt(0.4*Lo,fl,'exp'),Pt(Lo,fl,'exp'),Pt(Lo+open,25,'exp')]});
    fx.push({type:'lowpassOut',start:f2(aStart),end:f2(Lo),floorHz:aFloor},{type:'highpassIn',start:0,end:f2(Lo)},bass);
    if(cfg.echo>0)out.push({target:'A.echoSend',points:[Pt(0,0),Pt(Lo*0.55,0),Pt(Lo,cfg.echo)]}),fx.push({type:'echo',start:f2(Lo*0.55),end:f2(c.T)});
  };
  switch(tech){
    case 'bass-down':{
      bassDown();
      if(c.Lo>=18&&!c.clash&&!c.balanced){
        const sweep=continuousSpectralSweep(Lo,Lo*.82,beat);
        for(const curve of sweep){const existing=out.find(o=>o.target===curve.target);if(existing)existing.points=curve.points;else out.push(curve)}
      }
      break;
    }
    case 'loop':{
      bassDown();
      const R=c.N>=8?3:2;
      const loop=stagedLoopPlan(c.N,bs,c.aRate?.preBars??0)||
        {len:+bs.toFixed(4),repeats:R,start:+Math.max(0,Lo-R*bs).toFixed(4)};
      if(loop){extra.loop=loop;fx.push({type:'loop',start:f2(loop.start),end:f2(Lo)})}
      break}
    case 'foreshadow':{
      bassDown();
      const tt=bs*(c.N>=8?2:1),len=bs,lvl=0.32,fe=0.04,realStart=tt+len+0.5*bs;
      out.find(o=>o.target==='B.gain').points=[Pt(0,0),Pt(tt-fe,0),Pt(tt,lvl,'sin'),Pt(tt+len-fe,lvl),Pt(tt+len,0,'cos'),Pt(realStart,0),Pt(Math.max(realStart+bs,Lo*0.85),1,'sin')];
      out.find(o=>o.target==='B.hpfHz').points=[Pt(0,2500,'exp'),Pt(realStart,2500,'exp'),Pt(Lo-aOut,fl,'exp'),Pt(Lo,fl,'exp'),Pt(Lo+open,25,'exp')];
      extra.teaser={start:+tt.toFixed(3),len:+len.toFixed(3),gain:lvl,hpfHz:2500};
      fx.push({type:'teaser',start:f2(tt),end:f2(tt+len)});break}
    case 'blend-eq':{
      extra.bands=true;extra.bandsHz=BANDS_HZ;
      const softOut=(c.sectionProfile?.outro.seconds||0)>=8&&!c.clash;
      const clearIntro=(c.sectionProfile?.intro.seconds||0)>=8;
      const midIn=clearIntro?.18:.25,midFull=clearIntro?.78:.7;
      const midOut=softOut?.45:.35,midEnd=softOut?.96:.9;
      const swap=c.balanced?c.bassSwapTime:null;
      const half=Math.min(.24,beat*.28);
      const lowA=swap==null?aGain:[Pt(0,1),Pt(swap-half,1),Pt(swap+half,0,'cos')];
      const lowB=swap==null?[Pt(0,0),Pt(Lo-aOut,0),Pt(Lo+open,1,'sin')]:
        [Pt(0,0),Pt(swap-half,0),Pt(swap+half,1,'sin')];
      const bassEq=swap==null?bass:{type:'bass',start:f2(swap-half),end:f2(swap+half)};
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo,1)]},{target:'B.gain',points:[Pt(0,1),Pt(Lo,1)]},
        {target:'A.gHigh',points:[Pt(0,1),Pt(0.15*Lo,1),Pt(0.6*Lo,0,'cos')]},{target:'A.gMid',points:[Pt(0,1),Pt(midOut*Lo,1),Pt(midEnd*Lo,0,'cos')]},{target:'A.gLow',points:lowA},
        {target:'B.gHigh',points:[Pt(0,0),Pt(0.1*Lo,0),Pt(0.5*Lo,1,'sin')]},{target:'B.gMid',points:[Pt(0,0),Pt(midIn*Lo,0),Pt(midFull*Lo,1,'sin')]},{target:'B.gLow',points:lowB});
      fx.push({type:'eqHighIn',start:f2(0.1*Lo),end:f2(0.5*Lo)},{type:'eqHighOut',start:f2(0.15*Lo),end:f2(0.6*Lo)},{type:'eqMidIn',start:f2(midIn*Lo),end:f2(midFull*Lo)},{type:'eqMidOut',start:f2(midOut*Lo),end:f2(midEnd*Lo)},bassEq);break}
    case 'filter-sweep':{
      const bal=c.balanced&&!c.clash,tsw=bal?Lo/2:Math.max(beat,Math.round(0.3*Lo/beat)*beat),bassF={type:'bass',start:f2(0.3*Lo),end:f2(tsw+open)};
      const softOut=(c.sectionProfile?.outro.seconds||0)>=8&&!c.clash;
      const clearIntro=(c.sectionProfile?.intro.seconds||0)>=8;
      const hpEnd=softOut?850:1500,lpStart=clearIntro?4200:2500;
      out.push({target:'A.gain',points:bal?[Pt(0,1),Pt(Lo,0,'cos')]:[Pt(0,1),Pt(0.7*Lo,1),Pt(Lo,0,'cos')]},{target:'A.hpfHz',points:[Pt(0,20,'exp'),Pt(0.5*Lo,150,'exp'),Pt(0.9*Lo,hpEnd,'exp'),Pt(Lo,hpEnd,'exp')]},
        {target:'B.gain',points:bal?[Pt(0,0),Pt(Lo,1,'sin')]:[Pt(0,0),Pt(0.12*Lo,0),Pt(0.35*Lo,0.14,'smooth'),Pt(0.92*Lo,1,'smooth')]},{target:'B.hpfHz',points:[Pt(0,250,'exp'),Pt(tsw,250,'exp'),Pt(tsw+open,25,'exp')]},{target:'B.lpfHz',points:[Pt(0,lpStart,'exp'),Pt(0.4*Lo,lpStart,'exp'),Pt(0.9*Lo,20000,'exp'),Pt(Lo,20000,'exp')]});
      fx.push({type:'highpassOut',start:0,end:f2(0.9*Lo)},{type:'lowpassIn',start:f2(0.4*Lo),end:f2(0.9*Lo)},bassF);break}
    case 'echo-out':{
      const tb=Math.max(beat,Math.round(Lo*0.25/beat)*beat);extra.bDelay=+tb.toFixed(4);
      out.push({target:'A.gain',points:aGain},{target:'A.lpfHz',points:[Pt(0,20000,'exp'),Pt(aStart,20000,'exp'),Pt(Lo-aOut,aFloor,'exp'),Pt(Lo,aFloor,'exp')]},
        {target:'B.gain',points:[Pt(0,0),Pt(tb,0),Pt(tb+Lo*0.18,0.15,'smooth'),Pt(Lo*0.96,1,'smooth')]},{target:'B.hpfHz',points:[Pt(0,bTop,'exp'),Pt(tb,bTop,'exp'),Pt(Lo,fl,'exp'),Pt(Lo+open,25,'exp')]},
        {target:'A.echoSend',points:[Pt(0,0),Pt(Lo*0.55,0),Pt(Lo,0.6)]});
      fx.push({type:'lowpassOut',start:f2(aStart),end:f2(Lo),floorHz:aFloor},{type:'echo',start:f2(Lo*0.55),end:f2(c.T)},{type:'highpassIn',start:f2(tb),end:f2(Lo)},bass);break}
    case 'cut':{
      extra.bDelay=+Lo.toFixed(4);extra.echoBeats=0.75;
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo-0.012,1),Pt(Lo,0)]},{target:'B.gain',points:[Pt(0,0),Pt(Lo-0.001,0),Pt(Lo+0.006,1)]},
        {target:'A.echoSend',points:[Pt(0,0),Pt(Lo-beat,0),Pt(Lo-beat+0.01,0.9),Pt(Lo,0.9),Pt(Lo+0.02,0)]});
      fx.push({type:'cut',start:f2(Lo-0.012),end:f2(Lo+0.05)},{type:'echo',start:f2(Lo-beat),end:f2(c.T)});break}
    case 'long-blend':case 'percussion-bridge':case 'filter-blend':case 'highpass-release':{
      // égalisation par bandes à puissance constante (cos / sin) : seules des coupures, jamais d'amplification
      const swapAt=c.balanced?.5:({'percussion-bridge':0.6,'filter-blend':0.6}[tech]??0.5);
      const harm=c.harm??0.65,midW=c.balanced&&!c.clash&&tech!=='percussion-bridge'?1:tech==='long-blend'?1:tech==='percussion-bridge'?0.23:Math.min(1,Math.max(0.4,0.65+0.9*(harm-0.5)));
      const swapT=c.balanced?(c.bassSwapTime??Lo/2):Math.min(c.N-1,Math.max(1,Math.round(swapAt*c.N)))*bs,w=Math.min(0.22,Lo*0.25),m0=Lo*(1-midW)/2,m1=Lo*(1+midW)/2;
      extra.bands=true;extra.bandsHz=BANDS_HZ;
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo,1)]},{target:'B.gain',points:[Pt(0,1),Pt(Lo,1)]},
        {target:'A.gHigh',points:[Pt(0,1),Pt(Lo,0,'cos')]},{target:'B.gHigh',points:[Pt(0,0),Pt(Lo,1,'sin')]},
        {target:'A.gMid',points:[Pt(0,1),Pt(m0,1),Pt(m1,0,'cos')]},{target:'B.gMid',points:[Pt(0,0),Pt(m0,0),Pt(m1,1,'sin')]},
        {target:'A.gLow',points:[Pt(0,1),Pt(swapT-w/2,1),Pt(swapT+w/2,0,'cos')]},{target:'B.gLow',points:[Pt(0,0),Pt(swapT-w/2,0),Pt(swapT+w/2,1,'sin')]});
      if(c.balanced){
        const half=Math.min(.48,Math.max(w,beat*.55))/2,eq=.80;
        out.find(x=>x.target==='A.gLow').points=[Pt(0,1),Pt(.18*Lo,1),Pt(swapT-half,eq,'smooth'),Pt(swapT+half,0,'cos')];
        out.find(x=>x.target==='B.gLow').points=[Pt(0,0),Pt(swapT-half,0),Pt(swapT+half,eq,'sin'),Pt(.78*Lo,1,'smooth'),Pt(Lo,1)];
        fx.push({type:'bassEQ',start:f2(.18*Lo),end:f2(.78*Lo)});
      }
      const bassX={type:'bass',start:f2(swapT-(c.balanced?Math.min(.48,Math.max(w,beat*.55)):w)/2),end:f2(swapT+(c.balanced?Math.min(.48,Math.max(w,beat*.55)):w)/2)};
      if(tech==='percussion-bridge'){
        const wh=Math.min(Lo,4*beat);out.push({target:'A.hpfHz',points:[Pt(0,20,'exp'),Pt(Lo-wh,150,'exp'),Pt(Lo,1700,'exp')]});
        fx.push({type:'highpassOut',start:f2(Lo-wh),end:f2(Lo)},{type:'eqMidOut',start:f2(m0),end:f2(m1)},{type:'eqMidIn',start:f2(m0),end:f2(m1)});
      }else if(tech==='filter-blend'){
        const w8=Math.min(Lo,Math.max(8*beat,Lo*0.55)),wb=Math.min(w8,Lo*0.55);
        const softOut=(c.sectionProfile?.outro.seconds||0)>=8&&!c.clash;
        const clearIntro=(c.sectionProfile?.intro.seconds||0)>=8;
        const floor=softOut?700:310,midOut=softOut?9500:6500,beginIn=clearIntro?1600:800,midIn=clearIntro?9000:6500;
        out.push({target:'A.lpfHz',points:c.balanced?[Pt(0,20000,'exp'),Pt(Lo*.5,midOut,'exp'),Pt(Lo,floor,'exp')]:[Pt(0,20000,'exp'),Pt(Lo-w8,20000,'exp'),Pt(Lo,floor,'exp')]},{target:'B.lpfHz',points:c.balanced?[Pt(0,beginIn,'exp'),Pt(Lo*.5,midIn,'exp'),Pt(Lo,20000,'exp')]:[Pt(0,clearIntro?2000:1200,'exp'),Pt(wb,20000,'exp'),Pt(Lo,20000,'exp')]});
        fx.push({type:'lowpassOut',start:f2(c.balanced?0:Lo-w8),end:f2(Lo),floorHz:floor},{type:'lowpassIn',start:0,end:f2(c.balanced?Lo:wb)});
      }else if(tech==='highpass-release'){
        const wh=Math.min(Lo,Math.max(6*beat,Lo*0.5));out.push({target:'A.hpfHz',points:c.balanced?[Pt(0,20,'exp'),Pt(Lo*.5,160,'exp'),Pt(Lo,1700,'exp')]:[Pt(0,20,'exp'),Pt(Lo-wh,150,'exp'),Pt(Lo,1700,'exp')]});
        if(c.balanced){out.push({target:'B.lpfHz',points:[Pt(0,2000,'exp'),Pt(Lo*.5,9000,'exp'),Pt(Lo,20000,'exp')]});fx.push({type:'lowpassIn',start:0,end:f2(Lo)})}
        fx.push({type:'highpassOut',start:f2(c.balanced?0:Lo-wh),end:f2(Lo)});
      }
      fx.push(bassX);break}
    case 'crossfade':{
      extra.allowBassOverlap=true;
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo,0,'cos')]},{target:'B.gain',points:[Pt(0,0),Pt(Lo,1,'sin')]});
      fx.push({type:'crossfade',start:0,end:f2(Lo)});break}
    case 'reverb-out':{
      const r0=Math.max(0,Lo-2*beat);extra.bDelay=+Lo.toFixed(4);extra.reverb={sec:2.8,wet:1.0};
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo-0.012,1),Pt(Lo,0)]},{target:'B.gain',points:[Pt(0,0),Pt(Lo-0.001,0),Pt(Lo+0.006,1)]},
        {target:'A.reverbSend',points:[Pt(0,0),Pt(r0,0),Pt(r0+0.02,0.9),Pt(Lo,0.9),Pt(Lo+0.03,0)]});
      fx.push({type:'reverb',start:f2(r0),end:f2(Math.min(c.T,Lo+2.8))},{type:'cut',start:f2(Lo-0.012),end:f2(Lo+0.05)});break}
    case 'stem-drop':{
      // Dépouillement et relance. Recouvrement de N mesures : mesure ~N/4 → les mélodies du sortant partent (fondu d'une mesure) ;
      // mesure ~N/2 → sa basse est coupée sur le temps fort ; il ne garde que batterie et voix ; l'entrant s'annonce filtré, de plus en plus fort ;
      // dernier temps (deux si le tempo est rapide) : silence, avec l'écho du sortant ; temps fort suivant : l'entrant entier.
      const N=c.N,gB=beat>=0.55?1:2,tCut=Lo-gB*beat,cl=!!c.clash;
      // partie « batterie + voix » limitée (3 mesures sur 8, 2 sur 4) : mesuré sur un enregistrement, 11 s à −4/−5 dB faisaient retomber l'énergie
      const sO=Math.max(0,Math.round(0.25*N))*bs,sOe=Math.min(sO+bs,tCut-2*beat),sB=Math.min(Math.max(sOe,Math.floor(0.625*N+0.25)*bs),tCut-2*beat),t0r=cl?sO:0;
      const hp0=cl?2500:1500,hp1=cl?900:350;
      extra.bands=true;extra.bandsHz=BANDS_HZ;extra.echoBeats=0.75;extra.dynZone=[+(sO-0.3).toFixed(3),+(Lo+0.3).toFixed(3)];extra.refSwitch=+Lo.toFixed(4);
      out.push({target:'A.gain',points:[Pt(0,1),Pt(tCut-0.012,1),Pt(tCut,0)]},
        {target:'A.gLow',points:[Pt(0,1),Pt(sB-0.03,1),Pt(sB,0,'cos')]},{target:'A.gMid',points:[Pt(0,1),Pt(sO,1),Pt(sOe,0.55,'cos')]},{target:'A.gHigh',points:[Pt(0,1),Pt(Lo,1)]},
        {target:'A.echoSend',points:[Pt(0,0),Pt(tCut-beat,0),Pt(tCut-beat+0.01,0.5),Pt(tCut,0.5),Pt(tCut+0.02,0)]},
        {target:'B.gain',points:[Pt(0,0),Pt(t0r,0),Pt(sB,0.35,'sin'),Pt(tCut-0.012,0.7,'sin'),Pt(tCut,0),Pt(Lo-0.001,0),Pt(Lo+0.006,1)]},
        {target:'B.hpfHz',points:[Pt(0,hp0,'exp'),Pt(t0r,hp0,'exp'),Pt(tCut,hp1,'exp'),Pt(Lo-0.002,hp1,'exp'),Pt(Lo+0.004,25,'exp')]},
        {target:'B.gLow',points:[Pt(0,0),Pt(Lo-0.002,0),Pt(Lo+0.004,1)]},{target:'B.gMid',points:[Pt(0,1),Pt(Lo,1)]},{target:'B.gHigh',points:[Pt(0,1),Pt(Lo,1)]});
      fx.push({type:'runIn',start:f2(t0r),end:f2(tCut)},{type:'stripOut',start:f2(sO),end:f2(sOe)},{type:'bassOut',start:f2(sB-0.03),end:f2(sB)},
        {type:'keepPV',start:f2(sB),end:f2(tCut)},{type:'echo',start:f2(tCut-beat),end:f2(Math.min(c.T,Lo+2*beat))},{type:'dropCut',start:f2(tCut),end:f2(Lo)},{type:'drop',start:f2(Lo),end:f2(Lo+0.05)});
      extra.vox={script:'drop',sO:+sO.toFixed(4),sOe:+sOe.toFixed(4),sB:+sB.toFixed(4),tCut:+tCut.toFixed(4),Lo:+Lo.toFixed(4),tC:+tCut.toFixed(4),Tm:+tCut.toFixed(4),r:0,
        beat:+beat.toFixed(4),gapBeats:gB,keepVox:true,keepOther:0,bRun:cl?'drums':'other',clash:cl,duckDb:CONFIG.stemDuckDb};
      break}
    case 'vocal-over':{
      // Voix de l'entrant en avance. Mesure 1 du recouvrement : la voix de l'entrant entre (heure exacte réglée après séparation, sur
      // l'attaque réelle de sa voix) ; la voix du sortant s'est éteinte juste avant ; fin du recouvrement : l'entrant entier, le sortant s'arrête.
      // Sans pistes séparées (tonalités compatibles seulement) : les médiums de l'entrant (là où vit la voix) arrivent sur le sortant aux médiums baissés.
      const cl=!!c.clash,tVo=bs,tVa=tVo-beat;
      extra.bands=true;extra.bandsHz=BANDS_HZ;extra.dynZone=[+(tVa-0.6).toFixed(3),+(Lo+0.3).toFixed(3)];extra.refSwitch=+Lo.toFixed(4);
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo-0.012,1),Pt(Lo,0)]},
        {target:'A.gMid',points:[Pt(0,1),Pt(tVa-beat/2,1),Pt(tVo,0.55,'cos')]},{target:'A.gLow',points:[Pt(0,1),Pt(Lo,1)]},{target:'A.gHigh',points:[Pt(0,1),Pt(Lo,1)]},
        {target:'B.gain',points:[Pt(0,0),Pt(Math.max(0,tVo-beat),0),Pt(tVo+beat,0.85,'smooth'),Pt(Lo-0.012,0.85),Pt(Lo,1)]},
        {target:'B.hpfHz',points:[Pt(0,150,'exp'),Pt(Lo-0.002,150,'exp'),Pt(Lo+0.004,25,'exp')]},
        {target:'B.gLow',points:[Pt(0,0),Pt(Lo-0.002,0),Pt(Lo+0.004,1)]},{target:'B.gMid',points:[Pt(0,1),Pt(Lo,1)]},{target:'B.gHigh',points:[Pt(0,0.3),Pt(Lo-0.002,0.3),Pt(Lo+0.004,1)]});
      fx.push({type:'vocOut',start:f2(tVa-beat/2),end:f2(tVa)},{type:'vocIn',start:f2(tVo),end:f2(Lo)},...(cl?[{type:'vocMel',start:f2(tVo-0.03),end:f2(tVo)}]:[]),{type:'vocDrop',start:f2(Lo),end:f2(Lo+0.05)});
      extra.vox={script:'vocal',tVo:+tVo.toFixed(4),tVa:+tVa.toFixed(4),Lo:+Lo.toFixed(4),tC:+Lo.toFixed(4),Tm:+Lo.toFixed(4),r:0,beat:+beat.toFixed(4),
        clash:cl,bLead:'vocals',duckDb:CONFIG.stemDuckDb,winFrom:{A:+(tVo-2*bs).toFixed(4),B:0}};
      break}
    case 'brake':{
      const bk=Math.min(2*beat,1.6);extra.bDelay=+Lo.toFixed(4);extra.brake={start:+(Lo-bk).toFixed(3),dur:+bk.toFixed(3)};
      out.push({target:'A.gain',points:[Pt(0,1),Pt(Lo-0.01,1),Pt(Lo,0)]},{target:'A.lpfHz',points:[Pt(0,20000,'exp'),Pt(Lo-bk,20000,'exp'),Pt(Lo,350,'exp')]},{target:'B.gain',points:[Pt(0,0),Pt(Lo-0.001,0),Pt(Lo+0.006,1)]});
      fx.push({type:'brake',start:f2(Lo-bk),end:f2(Lo)},{type:'cut',start:f2(Lo),end:f2(Lo+0.05)});break}
  }
  return {automation:out,effects:fx,extra};
}

/* Sortie travaillée : courbes du sortant SEUL pendant la section qui précède le mélange (durée P, temps du clip, avant 0).
   Les effets démarrent au quart de cette section puis se prolongent sans saut dans le mélange : les courbes du mélange
   partent de la valeur atteinte (filtres : jamais moins appuyés ; bandes : gains multipliés). */
/* Coupes rythmiques : le volume d'un titre (ou des deux) coupé net sur la grille des temps, comme un DJ au fader.
   Elles passent par le volume de chaque titre : elles marchent avec ou sans pistes séparées, se voient sur le trait de volume des ondes
   et sont comptées par le vérificateur. Rampe de 6 ms à chaque bord (pas de clic). Choix varié d'une transition à l'autre.
   - relance : hachures (contretemps coupés) sur les 2 temps avant le gros cut ; annonce de l'entrant hachée (une croche sur deux) ;
     « et » du 4 coupé une mesure sur deux pendant la partie batterie + voix ;
   - autres techniques calées : coupure nette des deux titres sur le demi-temps qui précède l'échange des basses ; « et » du 4 du sortant
     coupé sur les deux mesures d'avant. */
function cutsFor(tech,c,extra,effects,seed){
  const bs=c.barSec,bt=bs/4,Lo=c.Lo,cuts=[],fx=[],rnd=k=>hash(seed+':coupes:'+tech+':'+c.e+':'+c.f+':'+k),f2=x=>+x.toFixed(2);
  const add=(side,t0,t1,d=1)=>{if(t1-t0>0.03&&t0>=0&&t1<=Lo+1e-6)cuts.push({side,t0:+t0.toFixed(4),t1:+t1.toFixed(4),d})};
  if(SPEC[tech]?.drop){
    const v=extra.vox;if(!v)return {cuts,fx};const r=rnd(1),chop=r<0.8,pulse=r>0.3;
    // hachures sur les 2 temps qui précèdent le dernier : ce dernier temps reste plein, puis le silence dure exactement le temps prévu
    if(chop&&v.tCut-3*bt>v.sB){for(const k of [3,2]){const b0=v.tCut-k*bt;add('A',b0+bt/2,b0+bt)}fx.push({type:'chop',start:f2(v.tCut-3*bt),end:f2(v.tCut-bt)})}
    if(pulse){const s=Math.max(v.sB,v.tCut-bs),e=v.tCut-(chop?3*bt:0);let n=0;for(let t=s;t+bt<=e+1e-6;t+=bt){add('B',t+bt/2,t+bt);n++}if(n)fx.push({type:'pulseB',start:f2(s),end:f2(e)})}
    if(rnd(2)<0.6){let n=0;const b0=Math.ceil(v.sB/bs-1e-6);for(let b=b0;(b+1)*bs<=v.tCut-bs+1e-6;b++)if((b-b0)%2===1){add('A',(b+1)*bs-bt/2,(b+1)*bs-0.01);n++}if(n)fx.push({type:'cutsA',start:f2(v.sB),end:f2(v.tCut-bs)})}
    return {cuts,fx};
  }
  if(SPEC[tech]?.vocal){const r=rnd(1);if(r<0.7){add('A',Lo-bt/2,Lo-0.01);fx.push({type:'cutsA',start:f2(Lo-bt/2),end:f2(Lo)})}return {cuts,fx}}
  const bf=effects.find(e=>e.type==='bass'),vx=extra.vox;let tS=vx&&vx.tC!=null?vx.tC:bf?bf.end:null;
  if(tS==null||tS<2*bt||tS>Lo-0.05)return {cuts,fx};
  const kb=Math.round(tS/bs);if(kb>=1&&Math.abs(kb*bs-tS)<0.35*bt)tS=kb*bs;
  const r=rnd(1),swap=r<0.8,acc=r>0.3;
  if(swap){add('A',tS-bt/2,tS);add('B',tS-bt/2,tS);fx.push({type:'cutSwap',start:f2(tS-bt/2),end:f2(tS)})}
  if(acc){let n=0;for(const k of [1,2]){const e=tS-k*bs;if(e-bt/2>=bt){add('A',e-bt/2,e-0.01);n++}}if(n)fx.push({type:'cutsA',start:f2(Math.max(0,tS-2*bs-bt/2)),end:f2(tS-bs)})}
  return {cuts,fx};
}
function curveAt(points,t){
  if(!points.length)return 1;if(t<=points[0].t)return points[0].v;
  for(let i=1;i<points.length;i++){const p0=points[i-1],p1=points[i];if(t>p1.t)continue;
    const q=clamp((t-p0.t)/Math.max(1e-9,p1.t-p0.t),0,1);
    if(p1.curve==='exp'&&p0.v>0&&p1.v>0)return p0.v*Math.pow(p1.v/p0.v,q);
    if(p1.curve==='smooth')return p0.v+(p1.v-p0.v)*q*q*(3-2*q);
    if(p1.curve==='sin')return p0.v+(p1.v-p0.v)*Math.sin(q*Math.PI/2);
    if(p1.curve==='cos')return p0.v+(p1.v-p0.v)*(1-Math.cos(q*Math.PI/2));
    return p0.v+(p1.v-p0.v)*q}
  return points[points.length-1].v;
}
// Enveloppes de dominance locales : atténuation uniquement, sans modifier la grille ni les stems.
export function adaptiveDominance(automation,Lo,swap,profile=0){
  if(!Number.isFinite(Lo)||Lo<10||Lo>30)return;
  const center=clamp(swap,Lo*.25,Lo*.75), width=Math.min(Lo*.5,Math.max(3,Lo*.48));
  const shape=[0.85,1.15,1.45][Math.abs(profile)%3]||1;
  for(const side of ['A','B']){
    const o=automation.find(x=>x.target===side+'.gain');if(!o)continue;
    const base=o.points, times=new Set(base.map(p=>p.t));
    for(let i=0;i<=Math.ceil(Lo*20);i++)times.add(Math.min(Lo,i/20));
    o.points=[...times].sort((a,b)=>a-b).map(t=>{
      const q=clamp((t-center+width/2)/width), u=q*q*(3-2*q);
      const cap=side==='A'?Math.cos(Math.PI/2*Math.pow(u,shape)):.18+.82*Math.sin(Math.PI/2*Math.pow(u,shape));
      const v=curveAt(base,t);
      return Pt(t,Math.min(v,cap));
    });
  }
}
// Contrôle local du masquage : activité et grave par mesure, harmonie globale.
// Les médiums sont un proxy vocal/mélodique, pas une détection de voix.
// Complementary equal-power band handoffs: highs first, bass on the beat-aligned swap.
export function adaptiveSpectralCrossfade(automation,Lo,swap,profile=0){
  if(!Number.isFinite(Lo)||Lo<10||Lo>30)return false;
  const center=clamp(swap,Lo*.35,Lo*.8);
  const spread=[.22,.28,.34][Math.abs(profile)%3]||.28;
  for(const [band,at,width] of [['gHigh',center-Lo*spread,Lo*.32],['gMid',center-Lo*.18,Lo*.48],['gLow',center,Math.min(2,Lo*.12)]]){
    const start=Math.max(0,at-width/2),end=Math.min(Lo,at+width/2);
    for(const side of ['A','B']){
      const target=side+'.'+band,o=automation.find(x=>x.target===target);
      const base=o?.points||[Pt(0,1),Pt(Lo,1)],times=new Set([0,Lo,start,end,at,...base.map(p=>p.t)]);
      for(let i=0;i<=Math.ceil(Lo*20);i++)times.add(Math.min(Lo,i/20));
      const points=[...times].sort((a,b)=>a-b).map(t=>{
        if(t>Lo)return Pt(t,side==='A'?0:curveAt(base,t));
        const q=clamp((t-start)/Math.max(.01,end-start)),u=q*q*(3-2*q);
        const cap=side==='A'?Math.cos(Math.PI*u/2):Math.sin(Math.PI*u/2);
        return Pt(t,Math.min(curveAt(base,t),cap));
      });
      if(o)o.points=points;else automation.push({target,points});
    }
  }
  return true;
}
export function compensationDb(previous,error,taper,protectedZone=false,recovery=false,entryRetry=false){
  if(![previous,error,taper].every(Number.isFinite))return 0;
  // Après une entrée DJ, la seconde mesure porte sur le résidu. Ne pas
  // annuler la première correction quand ce résidu est encore négatif.
  const w=clamp(taper),boost=protectedZone?0:recovery?6:entryRetry?3:Math.min(3,1.5+Math.max(0,-error-2)*.5);
  return clamp(previous-error*w,-CONFIG.loudnessComp.maxDb*w,boost*w);
}
export function measuredBandRisk(a,b,band){
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==24||b.length!==24||![...a,...b].every(v=>Number.isFinite(v)&&v>=0))return null;
  const [lo,hi]=band==='gLow'?[30,BANDS_HZ[0]]:band==='gMid'?[BANDS_HZ[0],BANDS_HZ[1]]:[BANDS_HZ[1],9000];
  const weights=a.map((_,i)=>{const l=30*300**(i/24),h=30*300**((i+1)/24);return Math.max(0,Math.log(Math.min(h,hi)/Math.max(l,lo)))/Math.log(h/l);});
  const x=a.map((v,i)=>v*weights[i]),y=b.map((v,i)=>v*weights[i]),sx=x.reduce((s,v)=>s+v,0),sy=y.reduce((s,v)=>s+v,0);
  if(!sx||!sy)return 0;
  return clamp(x.reduce((s,v,i)=>s+Math.min(v/sx,y[i]/sy),0)*Math.sqrt(sx*sy)*3);
}
export function spectralCollision(automation,Lo,swap,a,b,c,clash=false){
  if(!Number.isFinite(Lo)||Lo<10||Lo>30)return false;
  const center=clamp(swap,Lo*.25,Lo*.75), width=Math.min(2,Lo*.12);
  const read=(track,key,index)=>{const v=track.perBar?.[key]?.[index];return Number.isFinite(v)?clamp(v):.5};
  for(const side of ['A','B'])for(const [band,key,depth] of [['gLow','lowActivity',.85],['gMid','activity',clash?.85:.65],['gHigh','activity',.25]]){
    const target=side+'.'+band;let o=automation.find(x=>x.target===target);
    const base=o?.points||[Pt(0,1),Pt(Lo,1)],times=new Set(base.map(p=>p.t));
    for(let i=0;i<=Math.ceil(Lo*10);i++)times.add(Math.min(Lo,i/10));
    const points=[...times].sort((x,y)=>x-y).map(t=>{
      const q=clamp((t-center+width/2)/width),u=q*q*(3-2*q);
      const n=Math.max(0,Math.floor(t/Math.max(.1,c.barSec)));
      const ai=c.e+n,bi=c.f+Math.floor(n/(c.tempo?.k||1));
      const riskAt=(i,j)=>measuredBandRisk(a.perBar?.spectrum?.[i],b.perBar?.spectrum?.[j],band)??Math.sqrt(read(a,key,i)*read(b,key,j));
      const pos=Math.max(0,t/Math.max(.1,c.barSec)),frac=pos-n,blend=frac*frac*(3-2*frac);
      const risk=riskAt(ai,bi)*(1-blend)+riskAt(ai+1,c.f+Math.floor((n+1)/(c.tempo?.k||1)))*blend;
      const secondary=side==='A'?u:1-u;
      const amount=depth*(.35+.65*risk);
      const edge=side==='A'?Math.min(1,Math.max(0,(Lo-t)/.15)):Math.min(1,Math.max(0,t/.15));
      // B retrouve ses bandes à la fin ; A conserve ses courbes de sortie.
      const mul=t>=Lo?1:1-amount*secondary*(side==='A'?edge:1);
      return Pt(t,Math.min(curveAt(base,t),curveAt(base,t)*mul));
    });
    if(o)o.points=points;else automation.push({target,points});
  }
  return true;
}
// Bounded empirical ranking: neutral prior, recent profile penalty, deterministic tie break.
export function chooseDominanceProfile(tech,seed,stats={},recent=[]){
  const first=Math.floor(hash(seed+':dominance:'+tech)*3);
  const score=p=>{const x=stats[tech+'|'+p]||{},rawN=Number(x.n),rawOk=Number(x.ok),n=Number.isFinite(rawN)?Math.max(0,rawN):0,ok=Number.isFinite(rawOk)?clamp(rawOk,0,n):0;
    const effective=Math.min(n,80),success=n>0?ok/n*effective:0;
    return (success+2)/(effective+4)-.12*recent.slice(-4).filter(v=>v===tech+'|'+p).length;};
  return [first,(first+1)%3,(first+2)%3].sort((a,b)=>score(b)-score(a))[0];
}
export const CUT_RAMP=0.006;
export function cutMul(cuts,side,t){let m=1;for(const x of cuts||[]){if(x.side!==side||t<=x.t0||t>=x.t1)continue;const w=Math.min(1,(t-x.t0)/CUT_RAMP,(x.t1-t)/CUT_RAMP);m*=1-x.d*w}return m}
function applyCuts(automation,cuts,T){
  for(const side of ['A','B']){
    const cs=cuts.filter(x=>x.side===side);if(!cs.length)continue;
    const tgt=side+'.gain';let o=automation.find(x=>x.target===tgt);if(!o){o={target:tgt,points:[Pt(0,1),Pt(T,1)]};automation.push(o)}
    const P=o.points,ts=new Set(P.map(p=>p.t)),add=[];
    for(const x of cs)for(const t of [x.t0,x.t0+CUT_RAMP,x.t1-CUT_RAMP,x.t1])add.push(+t.toFixed(4));
    // dans les segments d'origine qui contiennent une coupe : points rapprochés (50 ms) pour garder la forme de la courbe (sin, cos, exp)
    for(let i=1;i<P.length;i++){const a=P[i-1].t,b=P[i].t;if(!add.some(t=>t>a&&t<b))continue;for(let t=a+0.05;t<b-0.02;t+=0.05)add.push(+t.toFixed(4))}
    for(const t of add)ts.add(t);
    o.points=[...ts].sort((x,y)=>x-y).map(t=>Pt(t,+(curveAt(P,t)*cutMul(cs,side,t)).toFixed(5)));
  }
}
function exitLead(tech,automation,effects,P,extra){
  if(!(P>=2)||tech==='stem-drop')return null; // dépouillement : le sortant se transforme pendant le recouvrement lui-même (mélodies, basse, puis cut)
  const fam=['percussion-bridge','highpass-release','filter-sweep'].includes(tech)?'hpf':['bass-down','loop','foreshadow','filter-blend'].includes(tech)?'lpf':extra.bands?'bands':null;
  if(!fam)return null;
  const t0=+(0.25*P).toFixed(3),Pr=+P.toFixed(3),curves=[],get=t=>automation.find(o=>o.target===t);
  const merge=(target,end,mode)=>{const o=get(target);if(!o){automation.push({target,points:[Pt(0,end),Pt(1,end)]});return}
    o.points=o.points.map(q=>({...q,v:mode==='max'?Math.max(q.v,end):mode==='min'?Math.min(q.v,end):+(q.v*end).toFixed(4)}))};
  let text;
  if(fam==='hpf'){const end=CONFIG.exitLead.hpfHz;curves.push({target:'A.hpfHz',points:[Pt(0,20,'exp'),Pt(t0,20,'exp'),Pt(Pr,end,'exp')]});merge('A.hpfHz',end,'max');
    text='Sortie travaillée : pendant les '+Pr.toFixed(1).replace('.',',')+' s qui précèdent le mélange, le sortant joue seul et un passe-haut monte doucement (20 → '+end+' Hz) ; il continue dans le mélange.'}
  else if(fam==='lpf'){const end=CONFIG.exitLead.lpfHz;curves.push({target:'A.lpfHz',points:[Pt(0,20000,'exp'),Pt(t0,20000,'exp'),Pt(Pr,end,'exp')]});merge('A.lpfHz',end,'min');
    text='Sortie travaillée : pendant les '+Pr.toFixed(1).replace('.',',')+' s qui précèdent le mélange, le sortant joue seul et un passe-bas se referme doucement (20 kHz → '+(end/1000).toLocaleString('fr-FR')+' kHz) ; il continue dans le mélange.'}
  else{const gl=CONFIG.exitLead.lowGain,gh=CONFIG.exitLead.highGain;
    curves.push({target:'A.gLow',points:[Pt(0,1),Pt(t0,1),Pt(Pr,gl,'sin')]},{target:'A.gHigh',points:[Pt(0,1),Pt(t0,1),Pt(Pr,gh,'sin')]});merge('A.gLow',gl,'mul');merge('A.gHigh',gh,'mul');
    text='Sortie travaillée : pendant les '+Pr.toFixed(1).replace('.',',')+' s qui précèdent le mélange, le sortant joue seul et perd peu à peu '+Math.round(-20*Math.log10(gl))+' dB de graves et '+Math.round(-20*Math.log10(gh))+' dB d\'aigus (mesuré sur l\'AutoMix d\'Apple) ; le mélange repart de là.'}
  effects.unshift({type:'exitPrep',start:+(-Pr+t0).toFixed(2),end:0,fam});
  return {P:Pr,curves,text};
}

/* ---------------- Planificateur ---------------- */
const PHR=x=>x%8===0?1:x%4===0?0.65:x%2===0?0.3:0.12;
const phraseWord=x=>x%8===0?'début de phrase de 8 mesures':x%4===0?'début de phrase de 4 mesures':'début de mesure';
/* Ce que l'analyse des deux titres dit de la paire, pour choisir la technique :
   - drop : l'entrant a-t-il un vrai départ (début de section 4 à 16 mesures après son début, nettement plus fort que ce qui précède) ?
   - calmB / calmA : intro de l'entrant ou fin du sortant plus calmes que le reste du titre (bonnes pour un long mélange) ;
   - fadeA : le sortant finit en fondu (mieux vaut un filtre ou un écho qu'un dépouillement). */
export function pairFeatures(a,b){
  const iB=barInfo(b),lb=b.perBar?.barLUFS||[],la=a.perBar?.barLUFS||[],IB=b.loudness?.integratedLUFS??-14,IA=a.loudness?.integratedLUFS??-14;
  const avg=x=>{const y=x.filter(v=>v!=null&&isFinite(v));return y.length?y.reduce((s,v)=>s+v,0)/y.length:null};
  const f0=iB?Math.max(0,iB.db.findIndex(t=>t>=b.audible.start-0.1)):0;
  let drop=0,dropBar=null,dropRise=0;
  for(const q of (b.sections||[])){const r=q.startBar,k=r-f0;if(k<4||k>16||lb[r]==null)continue;const pre=avg(lb.slice(Math.max(f0,r-8),r));if(pre==null)continue;
    const rise=lb[r]-pre,sc=clamp(rise/6)*(0.7+0.3*clamp((q.boundaryStrength||0)*2));if(sc>drop){drop=sc;dropBar=r;dropRise=rise}}
  const mB=avg(lb.slice(f0,f0+8)),iA=barInfo(a);let eA=la.length;if(iA){const k=iA.db.findIndex(t=>t>=a.audible.end-0.1);if(k>0)eA=k}
  const mA=avg(la.slice(Math.max(0,eA-8),eA));
  const hasVerse=(b.sections||[]).some(q=>q.startBar-f0>=1&&q.startBar-f0<=24)?1:0;
  return {drop:+drop.toFixed(3),dropBar,dropRise:+dropRise.toFixed(1),hasVerse,calmB:mB==null?0:+clamp((IB-mB)/6).toFixed(3),calmA:mA==null?0:+clamp((IA-mA)/6).toFixed(3),fadeA:!!a.fadeOut};
}
function suitability(t,F,H){
  const clash=H.tier==='clash',harm=H.known?H.score-0.5:0;
  switch(t){
    case 'vocal-over':return 0.36+0.12*F.hasVerse+(clash?0.1:0)+0.15*harm;
    case 'stem-drop':return 0.32+0.55*F.drop+(clash?0.35:0)-0.05*F.calmA; // la sortie choisie évite déjà une fin qui s'éteint (énergie du sortant dans le score) // tonalités éloignées : aucune mélodie superposée, et plus long qu'un passage rythmique
    case 'blend-eq':case 'long-blend':return 0.42+0.25*F.calmB+0.1*F.calmA+0.3*harm-(clash?0.3:0);
    case 'bass-down':return 0.44+0.15*F.calmB;
    case 'filter-sweep':return 0.42+0.12*(F.fadeA?1:0)+0.05*F.calmA;
    case 'filter-blend':return 0.42+0.15*F.calmA;
    case 'foreshadow':return 0.38+0.25*F.drop;
    case 'loop':return 0.40+0.12*(1-F.calmA)-(F.fadeA?0.1:0);
    case 'highpass-release':return 0.40+(clash?0.1:0);
    case 'percussion-bridge':return 0.40+(clash?0.15:0);
    default:return 0.35;
  }
}
// Un simple échange de bandes ou un passe-haut statique sur la voix n'est pas un balayage DJ.
const FILTERED_TECHNIQUES=new Set(['bass-down','filter-sweep','filter-blend','highpass-release','percussion-bridge','loop','foreshadow','echo-out','brake','stem-drop']);
function techniqueOrder(a,b,tm,H,intensity,seed,opts){
  const far=tm.mode==='echo',note=[];
  let list;
  if(opts.technique){
    if(far&&SPEC[opts.technique]?.sync){note.push('« '+TECHNIQUES[opts.technique].label+' » demande un calage de tempo : écart de '+(Math.abs(tm.gap)*100).toFixed(0)+' %, trop grand pour étirer. Technique remplacée par la sortie par écho.');list=['echo-out','cut']}
    else list=[opts.technique,far?'echo-out':'bass-down'];
  }else if(far)list=intensity==='discret'?['echo-out','cut','reverb-out']:intensity==='dj'?['echo-out','reverb-out','brake','cut']:['echo-out','reverb-out','cut'];
  else{
    // ordre choisi selon l'analyse de la paire (départ de l'entrant, intro / fin calmes, fondu, tonalités), avec un peu de variété
    const F=pairFeatures(a,b),pool=H.tier==='clash'?['stem-drop',...(opts.stemsLikely?['vocal-over']:[]),'percussion-bridge','filter-sweep','highpass-release','cut']:({discret:['bass-down','filter-sweep','highpass-release','cut'],equilibre:['vocal-over','stem-drop','bass-down','filter-blend','blend-eq','highpass-release','filter-sweep','loop'],dj:['vocal-over','stem-drop','blend-eq','loop','foreshadow','filter-blend','filter-sweep','highpass-release','bass-down'],long:['vocal-over','stem-drop','long-blend','blend-eq','bass-down','foreshadow','filter-blend','highpass-release']}[intensity]||['bass-down']);
    // pistes séparées attendues : le dépouillement et relance passe en tête (c'est là qu'il est le plus réussi), sauf juste après une relance,
    // pour garder de la variété (environ une transition sur deux quand le tempo le permet)
    // pistes séparées attendues : relance et voix en avance passent en tête (c'est là qu'elles sont le plus réussies), en alternance :
    // celle qui vient d'être jouée laisse la place à l'autre (le passage rythmique « percussions seules » devient plus rare)
    const last=(opts.recentTechniques||[]).slice(-1)[0],boost=t=>['cut','brake','stem-drop'].includes(t)?-0.45:t==='vocal-over'?(opts.stemsLikely?0.04:-0.12):['filter-blend','bass-down','long-blend'].includes(t)?0.22:0;
    const sc=t=>suitability(t,F,H)+(opts.fixedAutoMix?0:0.12*hash(seed+':'+t))+boost(t);
    list=pool.slice().sort((x,y)=>sc(y)-sc(x));
    if(!list.includes('bass-down')&&H.tier!=='clash')list.push('bass-down');
    return {list:[...new Set(list)],note,features:F};
  }
  return {list:[...new Set(list)],note};
}
// Le temps total comprend le retour au tempo natif de B ; la préparation de A est séparée.
export const AUTO_MIX_MIN_SEC=19,AUTO_MIX_MAX_SEC=30;
export function autoMixTargetDuration(ratio,intensity='equilibre'){
  const gap=Number.isFinite(ratio)&&ratio>0?Math.max(ratio,1/ratio)-1:0;
  const bias=intensity==='long'?.5:intensity==='discret'?-.35:0;
  return clamp(19.5+10*clamp(gap/.25,0,1)+bias,19.5,29.8);
}
export function fixedAutoMixTiming(span,bars,ratio,baseRate,preferred=autoMixTargetDuration(ratio)){
  if(![span,bars,ratio,baseRate].every(x=>Number.isFinite(x)&&x>0))return null;
  let best=null;
  preferred=clamp(preferred,AUTO_MIX_MIN_SEC,AUTO_MIX_MAX_SEC);
  for(let i=0;i<=14;i++){
    const tail=.65+i*.25;
    const natural=clamp(span/baseRate+tail,AUTO_MIX_MIN_SEC,AUTO_MIX_MAX_SEC);
    for(const T of new Set([19.05,19.5,19.95,preferred,natural,29.95])){
      const rA=span/(T-tail),rB=rA*ratio;
      const minTail=Math.min(4,.65+8*Math.abs(Math.log(rB)));
      if(tail+.015<minTail)continue;
      const cost=Math.abs(Math.log(rA/baseRate));
      if(cost>.20)continue;
      const score=cost+.03*(tail-.65)+.018*Math.abs(T-preferred);
      if(!best||score<best.score)best={T,tail,rA,cost,score};
    }
  }
  return best;
}
// Une seule famille d'enveloppes pilote les deux platines. Les anciens
// gains à paliers et la bascule des graves de 0,2 s sont remplacés, y
// compris dans les variantes de secours et les rendus avec pistes IA.
// Profils audibles indépendants du nom historique de la technique.
// Tous partagent le même point de séparation ; aucune famille n'ajoute un cut.
// Les valeurs sont bornées autour des courbes validées pour garder le niveau.
export const SWEEP_PROFILES=Object.freeze([
  {name:'Équilibré',prep:3.2,high:.24,mid:.48,pivot:.63,a:1.55,b:.80},
  {name:'Entrée aérienne',prep:3.8,high:.19,mid:.43,pivot:.60,a:1.65,b:.72},
  {name:'Relais tardif',prep:2.6,high:.28,mid:.50,pivot:.67,a:1.82,b:.84},
  {name:'Ouverture progressive',prep:3.5,high:.22,mid:.46,pivot:.61,a:1.42,b:.91},
  {name:'Passage médiums prolongé',prep:3.0,high:.20,mid:.51,pivot:.65,a:1.72,b:.76},
  {name:'Montée rythmique',prep:2.8,high:.26,mid:.43,pivot:.59,a:1.46,b:.70}
]);
export function chooseSweepProfile(tech,seed,stats={},recent=[],context={}){
  const last=recent.slice(-6).map(k=>Number(String(k).split('|').at(-1)));
  const rank=i=>{
    const f=last.filter(v=>v===i).length,idx=last.lastIndexOf(i);
    const x=stats['sweep|'+tech+'|'+i]||stats[tech+'|'+i%3]||{},raw=Number(x.n)||0,n=clamp(raw,0,40),ok=clamp(Number(x.ok)||0,0,Math.max(0,raw));
    const learn=(2+(raw>0?ok/raw*n:0))/(4+n);
    const musical=(context.clash&&[1,5].includes(i)?-.25:0)+(context.calmB&&[2,4].includes(i)?-.16:0);
    return 3*f+(idx===last.length-1&&idx>=0?5:0)+(idx>=0?1.6*(idx+1)/last.length:0)-.5*learn+musical;
  };
  return SWEEP_PROFILES.map((_,i)=>i).sort((a,b)=>rank(a)-rank(b))[0];
}
// Caler les passages de bande sur des mesures communes, y compris si B est
// compté à moitié ou au double du tempo. Une mesure de A ne suffit pas si
// l’étirement de B ne l’amène pas réellement sur son propre premier temps.
function sweepLandmarks(a,b,c,shape){
  if(c.N<6||![a,b].every(t=>t.grid.confidence>=.7&&t.grid.tempoStatus!=='unknown'))return null;
  const boundary=(x,i)=>Math.max(structureBoundary(x,i),clamp(x.perBar?.phraseStrength?.[i]||0));
  const begins=(x,i,labels)=>{
    const s=structureSectionAt(x,i);
    return s?.startBar===i&&s.confidence>=.7&&labels.includes(s.label);
  };
  const cues={};
  let bassScore=-Infinity,midScore=-Infinity;
  for(let n=1;n<c.N;n++){
    const i=c.e+n,j=c.f+n/c.tempo.k;
    if(!Number.isInteger(j))continue;
    const time=(a.grid.downbeats[i]-c.t0)/(c.aRate?.rA??1);
    const target=b.grid.downbeats[j]-b.grid.downbeats[c.f],q=time/c.Lo;
    if(!(q>=.34&&q<=.83&&target>0&&Math.abs(integrate(c.rm,time)-target)<=.04))continue;
    const phraseA=boundary(a,i),phraseB=boundary(b,j);
    // Une section reste un indice, pas une détection de paroles. Réduire
    // le temps passé dans les médiums si un couplet ou un refrain commence.
    if(q<=.47&&(begins(b,j,['verse','chorus'])||begins(a,i,['break','outro']))){
      const score=phraseA+phraseB-Math.abs(q-shape.mid);
      if(score>midScore){midScore=score;cues.mid=time}
    }
    if(q<.66)continue;
    const lowA=a.perBar?.lowActivity,lowB=b.perBar?.lowActivity;
    const before=lowA?.[i-1],after=lowB?.[j];
    if(after<.12||b.perBar?.barLUFS?.[j]<-48)continue;
    // Favoriser le retour du grave de B ou la fin de celui de A. La
    // proximité du profil tempère les changements quand les indices manquent.
    const fall=clamp((before??0)-(lowA?.[i]??before??0));
    const rise=clamp((after??0)-(lowB?.[j-1]??after??0));
    const score=.40*phraseB+.32*phraseA+.28*rise+.20*fall+.20*(after??.5)
      -2.2*Math.abs(q-(shape.pivot+.1));
    if(score>bassScore){bassScore=score;cues.bass=time}
  }
  return cues.bass||cues.mid?cues:null;
}
export function applyFixedSweep(automation,effects,L,tech,profile=0,soft=false,beat=.5,{preSec=3,dropTime=null,preferredSwap=null,cues=null}={}){
  const shape=SWEEP_PROFILES[Math.abs(profile)%SWEEP_PROFILES.length]||SWEEP_PROFILES[0];
  const smooth=q=>{q=clamp(q,0,1);return q*q*(3-2*q)};
  const P=Math.max(0,preSec),prep=Math.min(P,shape.prep),startHz=9000;
  // Une fréquence commune, une seule division spectrale. Les faders
  // ouvrent B tôt et terminent A tard : ils ne refont pas le partage EQ.
  const bass=cues?.bass>0?clamp(cues.bass/L,.66,.83):null;
  const mid=cues?.mid>0?clamp(cues.mid/L,.34,.47):null;
  // Le pivot classique à 150 Hz précède le vrai relais du grave. Ancrer
  // 70 Hz sur l’attaque et garder la même courbe continue pour A et B.
  const pivot=bass?clamp(bass-.10,.55,.72):clamp((preferredSwap??dropTime??L*shape.pivot)/L,.55,.72);
  const high=mid?mid-clamp(4*beat/L,.10,.16):shape.high;
  // Sur deux phrases compatibles, rendre les hauts médiums de B audibles
  // plus tôt et conserver les bas médiums de A jusqu'à l'approche du grave.
  // Une seule fréquence de partage évolue, y compris entre les deux repères.
  const blend=bass&&cues.blend,center=mid||Math.min(shape.mid,pivot-.08);
  const anchors=blend
    ?[[0,startHz],[shape.high*.5,2600],[shape.high*.5+.055,1100],[center,650],[pivot-.04,350],[pivot,150]]
    :[[0,startHz],[high,2600],[center,650],[pivot,150]];
  if(bass)anchors.push([bass,70],[bass+.05,55]);
  else anchors.push([Math.min(.87,pivot+.15),55]);
  anchors.push([1,25]);
  const hz=q=>{let i=1;while(i<anchors.length-1&&q>anchors[i][0])i++;
    const [a,x]=anchors[i-1],[b,y]=anchors[i],v=clamp((q-a)/(b-a),0,1);
    // Monotone cubic in log Hz. Adjacent bands share a slope at each anchor.
    const slope=j=>Math.log(anchors[j][1]/anchors[j-1][1])/(anchors[j][0]-anchors[j-1][0]);
    const tangent=j=>j===0||j===anchors.length-1?0:2/(1/slope(j)+1/slope(j+1));
    const bend=(b-a)*v*(1-v)*((1-v)*tangent(i-1)-v*tangent(i));
    return x*Math.exp(Math.log(y/x)*smooth(v)+bend)};
  const pts=fn=>Array.from({length:401},(_,i)=>Pt(L*i/400,fn(i/400)));
  const cutoff=pts(hz),aShape=soft?Math.max(1.9,shape.a):shape.a,bShape=soft?Math.min(.62,shape.b):shape.b;
  const curves=[
    {target:'A.gain',points:pts(q=>Math.cos(Math.PI/2*Math.pow(smooth(blend?q*(.45+.55*q):q),aShape)))},
    {target:'B.gain',points:pts(q=>Math.sin(Math.PI/2*Math.pow(smooth(blend?q*(2-q):q),blend?Math.max(.54,bShape*.8):bShape)))},
    {target:'A.lpfHz',points:cutoff.map(p=>({...p}))},
    {target:'B.hpfHz',points:cutoff.map(p=>({...p}))}
  ];
  const replaced=/^(A|B)\.(gain|hpfHz|lpfHz|gLow|gMid|gHigh|gMidBase|echoSend|reverbSend)$/;
  automation.splice(0,automation.length,...automation.filter(o=>!replaced.test(o.target)),...curves);
  const old=new Set(['lowpassOut','lowpassIn','highpassOut','highpassIn','filter','bass','bassEQ','eqHighOut','eqHighIn','eqMidOut','eqMidIn','midSwap','echo','reverb','cutsA','chop','exitPrep','cut','spectralSweep']);
  effects.splice(0,effects.length,...effects.filter(e=>!old.has(e.type)),
    {type:'exitPrep',start:-prep,end:0,fam:'lpf',startHz:20000,floorHz:startHz},
    {type:'spectralSweep',start:0,end:L,startHz,floorHz:25});
  const leadPoints=Array.from({length:65},(_,i)=>{const t=P*i/64,q=prep>0?smooth((t-(P-prep))/prep):1;return Pt(t,20000*Math.pow(startHz/20000,q))});
  return {P,curves:[{target:'A.lpfHz',points:leadPoints}]};
}

export function autoMixContractViolations(p){
  const errors=[];
  if(!p?.align||!Number.isFinite(p.T)||p.T<AUTO_MIX_MIN_SEC||p.T>AUTO_MIX_MAX_SEC)errors.push('AutoMix : durée de 19 à 30 s et calage requis');
  if(['clean-blend','bass-swap'].includes(p.technique))errors.push('AutoMix : technique supprimée');
  const curve=t=>p.automation?.find(o=>o.target===t)?.points;
  const a=curve('A.lpfHz'),b=curve('B.hpfHz'),pre=p.lead?.curves?.find(o=>o.target==='A.lpfHz')?.points;
  if(!p.spectralSweep||p.bands||p.vox||p.automation?.some(o=>/\.g(Low|Mid|High|MidBase)$/.test(o.target)))errors.push('AutoMix : partage spectral unique requis');
  if(!a||!b||a.length<8||a.length!==b.length||a[0].v!==9000||a.at(-1).v>35||
    Math.abs(a.at(-1).t-p.Lo)>.02||a.some((v,i)=>!Number.isFinite(v.v)||i&&v.v>a[i-1].v+.01||v.v!==b[i].v||v.t!==b[i].t))
    errors.push('AutoMix : balayage commun non continu');
  if(!pre||!(p.preSec>0)||Math.abs(p.lead.P-p.preSec)>.001||pre[0].v!==20000||Math.abs(pre.at(-1).v-(a?.[0]?.v??0))>.01||
    pre.some((v,i)=>!Number.isFinite(v.v)||i&&v.v>pre[i-1].v+.01))
    errors.push('AutoMix : préparation des aigus manquante ou discontinue');
  for(const side of ['A','B']){
    const g=curve(side+'.gain');
    if(!g){errors.push('AutoMix : courbe de volume manquante '+side);continue}
    const vol=viewCurve(p,side,p.T,20),dir=side==='A'?-1:1;
    const maxDelta=Math.max(...vol.slice(1).map((v,i)=>Math.abs(v-vol[i])));
    if(vol.some((v,i)=>!Number.isFinite(v)||i&&dir*(v-vol[i-1])<-.002)||
       Math.abs(vol[0]-(side==='A'?1:0))>.002||Math.abs(vol.at(-1)-(side==='A'?0:1))>.002||
       maxDelta>.025)errors.push('AutoMix : enveloppe de volume trop brutale '+side);
  }
  const seq=p.djSequence||[];
  if(p.vocalOnly){
    if(seq.length||p.djEntry||p.djFx||p.loop||p.brake||p.cuts?.length||
       p.effects?.some(e=>['djGesture','djEntry','cut','loop','scratch','scratchAction'].includes(e.type)))
      errors.push('AutoMix : les gestes DJ nécessitent la voix isolée du titre entrant');
    return errors;
  }
  if(seq.length!==2||seq[0].type===seq[1].type||seq.some(g=>!['gater','cut','roll','scratch','spinback','brake','double-drop'].includes(g.type)||g.type==='double-drop'&&(!p.doubleDrop||g.side!=='AB')||g.type!=='double-drop'&&g.side!=='A'||!Number.isFinite(g.start)||!Number.isFinite(g.duration)||g.start<0||g.duration<=0||g.start+g.duration>p.Lo+.001)||seq.length===2&&seq[0].start+seq[0].duration>seq[1].start+.001)
    errors.push('AutoMix : deux gestes DJ distincts sans chevauchement requis');
  return errors;
}

function autoMixIntro(entry){
  if(entry?.family==='drumSwap')return 'Drum Swap · remplacement local des percussions estimées sur une mesure, puis relais AutoMix.';
  if(!entry)return 'Les aigus de A diminuent avant le mélange. Le point de séparation descend de 9 kHz à 25 Hz. A garde les fréquences inférieures, B reçoit les supérieures.';
  const intro=entry.distantKey?'Cuts brefs sur les attaques aiguës de B':entry.family==='cuts'?'Cuts alternés entre les platines':
    entry.family==='loop'?'Boucle de plus en plus courte':'Cuts alternés puis boucle de plus en plus courte';
  return intro+' sur les premiers temps. A conserve les graves avant le relais spectral.';
}

export function planTransition(a,b,intensity='equilibre',opts={}){
  // Le lecteur applique le contrat strict ; les outils de diagnostic conservent
  // leurs tests de plans historiques hors AutoMix.
  const fixed=opts.fixedAutoMix===true;
  if(fixed)opts={...opts,adaptive:true,technique:null};
  else if(opts.technique&&!TECHNIQUES[opts.technique])opts={...opts,technique:'filter-blend'};
  // Les choix manuels conservent leurs courbes. Le lecteur active la sélection adaptative.
  const base=CONFIG.intensities[intensity]||CONFIG.intensities.equilibre,lenCfg=CONFIG.intensities[opts.length]||null;
  const cfg=lenCfg?{...base,sec:lenCfg.sec}:base,minStart=opts.minStart??0;
  const iA=barInfo(a),iB=barInfo(b);
  const adaptive=opts.adaptive&&!opts.technique;
  if(adaptive&&(!iA||!iB||![a.grid.beatBPM,b.grid.beatBPM].every(x=>Number.isFinite(x)&&x>0)))
    return {ok:false,code:'GRILLE_INDISPONIBLE',reason:'Raccord BPM impossible sans grille mesurable : aucun fondu non synchronisé.'};
  if(!iA||!iB)return {ok:false,code:'GRILLE_INDISPONIBLE',reason:'Grille de mesures indisponible sur '+(!iA?'le titre sortant':'le titre entrant')+' : lecture sans mélange.'};
  const tm=tempoMatch(a,b,undefined,undefined,false,adaptive),H=harmony(a,b),barA=iA.barDur,nBarsA=iA.db.length;
  const Ea=a.audible.end,Eb=b.audible.end,seed=hash(a.id+'|'+b.id+'|'+intensity);
  const mixRange=adaptive?adaptiveMixRange(tm):cfg.sec;
  const wideMix=adaptive&&mixRange[0]>=24;
  const preferred=autoMixTargetDuration(tm.rate,intensity);
  const targetSec=fixed?[Math.max(AUTO_MIX_MIN_SEC,preferred-2),Math.min(AUTO_MIX_MAX_SEC,preferred+2)]:wideMix?mixRange:cfg.sec,center=fixed?preferred:(targetSec[0]+targetSec[1])/2;
  const noveltyA=a.novelty||[],nvA=Math.max(1e-6,...noveltyA),noveltyB=b.novelty||[],nvB=Math.max(1e-6,...noveltyB);
  const barLA=a.perBar?.barLUFS||[],barLB=b.perBar?.barLUFS||[];
  // Phrases calées sur la musique : le découpage en blocs de 8 mesures suit les débuts de sections détectés (couplet, refrain…),
  // et non le premier temps du fichier (une intro de longueur irrégulière décalait toutes les fins de phrase visées).
  const phaseOf=x=>{const ss=(x.sections||[]).slice(1);if(ss.length<2)return 0;const w=new Array(8).fill(0);for(const q of ss)w[((q.startBar%8)+8)%8]+=1+(q.boundaryStrength||0);let k0=0;for(let k=1;k<8;k++)if(w[k]>w[k0])k0=k;return w[k0]>=2?k0:0};
  const phA=phaseOf(a),phB=phaseOf(b),PHA=x=>PHR(((x-phA)%8+8)%8),PHB=x=>PHR(((x-phB)%8+8)%8);
  const secA=new Set((a.sections||[]).slice(1).map(q=>q.startBar)),secB=new Set((b.sections||[]).map(q=>q.startBar));
  const estimatedRate=wideMix?adaptiveDeckRates(tm,{masterTempo:opts.masterTempo,keyA:a.key?.conf??.5,keyB:b.key?.conf??.5}).rA:1;
  const baseNs=(fixed?Array.from({length:31},(_,i)=>i+2):wideMix?Array.from({length:16},(_,i)=>2*(i+1)):CONFIG.barChoices).filter(n=>fixed||n*barA/estimatedRate>=CONFIG.minTransitionSec-0.01).sort((x,y)=>{
    const tx=x*barA/estimatedRate,ty=y*barA/estimatedRate;
    const dx=Math.max(0,targetSec[0]-tx,tx-targetSec[1]),dy=Math.max(0,targetSec[0]-ty,ty-targetSec[1]);
    return dx-dy||Math.abs(tx-center)-Math.abs(ty-center)||y-x});
  const ordered=techniqueOrder(a,b,tm,H,intensity,seed,opts);
  const recent=opts.recentTechniques||[],forced=!!opts.technique;
  const baseRoute=opts.adaptive&&!forced?musicalRoute(a,b,tm,H):null;
  // La dissonance conserve les techniques filtrées ; la durée est décidée par le rendu mesuré.
  const route=wideMix&&baseRoute&&baseRoute.kind!=='blocked'?{...baseRoute,maxBars:32,
    reason:baseRoute.kind==='separate'?'Tonalités éloignées : relais filtré et raccord tempo progressif':'Écart de tempo important : raccord progressif, recouvrement étendu et vérifié'}:baseRoute;
  const sectionProfile=transitionSectionProfile(a,b);
  const wantDouble=(!opts.vocalOnly&&!forced&&(!fixed||!(opts.recentGesturePairs||[]).slice(-3).some(k=>k.includes('double-drop')))&&(opts.djFxMode==='double-drop'||(intensity==='dj'&&(!opts.djFxMode||opts.djFxMode==='auto')))&&
    (!route||route.kind==='natural')&&['identical','relative','adjacent'].includes(H.tier));
  const dropsA=wantDouble?dropBarSet(a):new Set(),dropsB=wantDouble?dropBarSet(b):new Set();
  if(route?.kind==='blocked')return {ok:false,code:'GRILLE_INDISPONIBLE',reason:route.reason};
  if(route){
    const choices={
      release:['echo-out','reverb-out'],
      separate:['filter-sweep','highpass-release','percussion-bridge','filter-blend'],
      guarded:['filter-blend','highpass-release','percussion-bridge'],
      natural:['filter-blend','highpass-release','percussion-bridge','filter-sweep','bass-down','blend-eq']
    };
    ordered.list=choices[route.kind];
    if(fixed&&route.kind==='natural')ordered.list=['filter-blend','highpass-release','percussion-bridge','filter-sweep','bass-down','blend-eq','long-blend'];
    if(fixed&&route.kind==='guarded')ordered.list=['filter-blend','highpass-release','percussion-bridge','filter-sweep','bass-down','blend-eq'];
    if(route.kind==='natural'&&recent.length){const last=recent.at(-1);const alternatives=ordered.list.filter(t=>t!==last);if(alternatives.length)ordered.list=[...alternatives,last];}
  }
  // Les effets avec coupure restent disponibles sur demande explicite.
  if(!forced){
    const abrupt=new Set(['stem-drop','cut','brake','vocal-over','foreshadow']);
    ordered.list=ordered.list.filter(t=>!abrupt.has(t));
    if(!ordered.list.length)ordered.list=['crossfade'];
  }
  // anti-répétition : seulement pour le choix automatique (une technique choisie à la main est toujours respectée)
  const repeated=!forced&&recent.length>=2&&recent[recent.length-1]===recent[recent.length-2]?recent[recent.length-1]:null;
  const list=ordered.list.filter(t=>t!==repeated);
  if(!list.length)list.push(...ordered.list);
  // Ne pas perdre le seul repli filtré quand la paire n'admet pas d'autre technique à filtre (ex. tempos éloignés).
  if(!forced&&!list.some(t=>FILTERED_TECHNIQUES.has(t))&&ordered.list.some(t=>FILTERED_TECHNIQUES.has(t)))
    list.unshift(...ordered.list.filter(t=>FILTERED_TECHNIQUES.has(t)&&!list.includes(t)));
  // apprentissage local (avis et mesures sur cet appareil) : ne fait que réordonner les techniques déjà admises pour cette paire
  if(!forced&&(opts.learnBias||recent.length)){
    const lb=t=>clamp(Number(opts.learnBias?.[t])||0,-2,2),base=new Map(list.map((t,i)=>[t,i]));
    const rank=t=>{const metrics=contextualCompatibility(t,recent,opts.learningObservations);if(metrics.learning===undefined&&Number.isFinite(opts.learnBias?.[t]))metrics.learning=(lb(t)+2)/4;const match=tempoMatch(a,b,undefined,undefined,false,true),level=1-clamp(Math.abs((effectiveLUFS(a)??-14)-(effectiveLUFS(b)??-14))/8);const v=mathematicalScore({rhythm:1-clamp(Math.abs(match.gap)/CONFIG.gap.ramp),harmony:harmony(a,b).score,energy:level,...acousticCompatibility(a,b),...metrics});return (v.score??50)/100*v.coverage;};
    // Les préférences ajustent l'ordre des techniques admissibles avec une influence bornée.
    const tier=t=>lb(t)>=1?-1:lb(t)<=-1?1:0;
    list.sort((x,y)=>tier(x)-tier(y)||(tier(x)!==0?lb(y)-lb(x):0)||
      (base.get(x)-1.5*lb(x)-rank(x))-(base.get(y)-1.5*lb(y)-rank(y)));
  }
  // Préférence automatique : garder l'ordre musical/appris dans chaque famille, mais essayer les balayages
  // avant les mixes épurés. Ceux-ci restent disponibles si les filtres ne passent pas le vérificateur.
  if(!forced){
    const filtered=list.filter(t=>FILTERED_TECHNIQUES.has(t)),other=list.filter(t=>!FILTERED_TECHNIQUES.has(t));
    list.splice(0,list.length,...filtered,...other);
  }
  if(route&&['natural','guarded','separate'].includes(route.kind)){
    const last=recent.at(-1),frequency=t=>recent.slice(-3).filter(x=>x===t).length;
    const preferred=list.filter(t=>FILTERED_TECHNIQUES.has(t)&&t!==last).sort((a,b)=>frequency(a)-frequency(b));
    if(preferred.length){const rest=list.filter(t=>!preferred.includes(t));list.splice(0,list.length,...preferred,...rest)}
  }
  // Une introduction ou une conclusion reconnue oriente le choix des filtres.
  // Les techniques restent soumises aux mêmes contrôles de rendu.
  if(route&&['natural','guarded','separate'].includes(route.kind)&&
      (sectionProfile.intro.seconds>0||sectionProfile.outro.seconds>0)){
    const preference=route.kind==='separate'?['filter-sweep','highpass-release']:
      route.kind==='natural'&&sectionProfile.intro.confidence>=0.7&&sectionProfile.intro.seconds>=8&&sectionProfile.outro.seconds<8?
        ['blend-eq','filter-blend','filter-sweep']:
      sectionProfile.intro.seconds>=8||sectionProfile.outro.seconds>=8?
        ['filter-blend','filter-sweep','highpass-release']:['filter-sweep','filter-blend','highpass-release'];
    const chosen=preference.filter(t=>list.includes(t)&&t!==repeated);
    list.splice(0,list.length,...chosen,...list.filter(t=>!chosen.includes(t)));
  }
  if(fixed){
    // Diversifier la technique après l'éligibilité musicale et l'apprentissage,
    // plutôt que réimposer un filtre identique à chaque introduction.
    const recent6=recent.slice(-6),rank=new Map(list.map((t,i)=>[t,i]));
    list.sort((a,b)=>(recent6.filter(t=>t===a).length-recent6.filter(t=>t===b).length)||
      Number(a===recent6.at(-1))-Number(b===recent6.at(-1))||rank.get(a)-rank.get(b));
  }
  if(dropsA.size&&dropsB.size&&list.includes('blend-eq')&&(!fixed||recent.at(-1)!=='blend-eq')){
    list.splice(list.indexOf('blend-eq'),1);list.unshift('blend-eq');
  }
  const note=ordered.note;
  const fFirst=Math.max(0,iB.db.findIndex(t=>t>=b.audible.start-0.1));
  const entryMode=opts.entryMode==='dj'?'dj':'debut';
  // « debut » : B démarre sur son premier temps fort audible (rien n'est sauté) ; « dj » : l'intro peut être sautée (jusqu'à 32 mesures)
  const s0B=(b.sections||[])[0],introEnd=entryMode!=='dj'||!s0B?b.audible.start:sectionProfile.intro.seconds>0?s0B.end:Math.min(s0B.end,b.audible.start+16*iB.barDur);
  const entriesAll=entryMode==='dj'&&route?.kind!=='free'&&route?.kind!=='release'
    ?[...new Set([fFirst,2,4,8,12,16,24,32,...(route?(b.sections||[]).map(x=>x.startBar).filter(i=>i>fFirst&&i<=32):[])])].sort((a,b)=>a-b):[fFirst];
  // Le partage est calculé par candidat, à partir des tempos dans les zones jouées.
  const gen=tech=>{
    const spec=SPEC[tech],sync=spec.sync,mode=sync?tm.mode:'echo';
    
    let Ns=spec.fixedN?spec.fixedN.slice():baseNs.filter(n=>n>=(spec.minN||1)&&n<=(spec.maxN||64));
    if(spec.prefSec){const [p0,p1]=spec.prefSec,cen=(p0+p1)/2,d=n=>Math.max(0,p0-n*barA,n*barA-p1); // séparation dans le cloud : 40 s d'extrait au plus
      Ns=CONFIG.barChoices.filter(n=>n>=(spec.minN||1)&&n<=(spec.maxN||64)&&n*barA<=34).sort((x,y)=>d(x)-d(y)||Math.abs(x*barA-cen)-Math.abs(y*barA-cen))}
    if(!fixed&&!wideMix&&H.tier==='clash'&&sync&&!spec.drop&&!spec.vocal){const cap=Ns.filter(n=>n<=4);if(cap.length)Ns=cap}
    if(fixed){
      // Une mesure entière quel que soit le BPM. L'étirement commun absorbe
      // le petit écart de durée, sans obliger à couper au milieu d'un temps.
      Ns=baseNs.filter(n=>n>=(tech==='long-blend'?6:2)&&n<=32);
    }else if(route&&route.kind!=='release')Ns=Ns.filter(n=>n<=route.maxBars);
    // A short preferred transition can make an eight-bar GrandMix impossible
    // when B starts at its first beat. Examine the longer durations too.
    if(!fixed&&typeof opts.grandMixFeasible==='function'&&sync&&!forced&&!spec.fixedN){
      const long=Ns.filter(n=>n>=8);
      Ns=[...long,...Ns.filter(n=>n<8)];
    }
    let cands=[];const byN=[];
    for(const N of Ns){
      cands=[];
      for(let e=0;e<nBarsA;e++){
        const t0=iA.db[e];if(t0<minStart||t0<a.audible.start+6)continue;
        if(t0<CONFIG.minPlayedFrac*a.durationSec&&!opts.allowEarly)continue;
        const t1=barTime(iA,e+N);if(t1>Ea+0.3*barA)continue;
        if(t1<Ea-CONFIG.earlyOutroSec)continue;
        const phrase=Math.min(1,0.6*PHA(e+N)+0.4*PHA(e)+(secA.has(e+N)?0.3:0)+(secA.has(e)?0.2:0)),endAlign=clamp(1-Math.abs(t1-Ea)/(3*barA));
        const sect=(noveltyA[e+N]||noveltyA[e]||0)/nvA,inFade=a.fadeOut&&t0>=a.fadeOut.start-0.5;
        const outroDistance=Ea-t1;
        const outroFit=outroDistance>=0&&outroDistance<=CONFIG.preferredOutroSec?1:
          outroDistance<0?0.25:Math.max(0,1-(outroDistance-CONFIG.preferredOutroSec)/18);
        const sExit=0.30*phrase+0.17*sect+0.16*endAlign+0.17*(inFade?0.3:1)+0.20*outroFit;
        for(const f of entriesAll){
          if(f>=iB.db.length)break;
          const tf=iB.db[f];if(tf<b.audible.start-0.1)continue;
          if(f>fFirst&&tf>introEnd+0.3)continue; // style DJ : on peut sauter l'intro, jamais le premier couplet ni le refrain
          const tLocalA=e+N<iA.db.length?localGridTempo(a.grid,e,N,240*N/(t1-t0)):240*N/(t1-t0),tLocalB=localGridTempo(b.grid,f,Math.max(0.5,N/tm.k),tm.tB);
          const local0=sync?tempoMatch(a,b,tLocalA,tLocalB,!!route?.recovery,adaptive):tm;
          // Grille peu sûre : un écart local mal mesuré ne doit pas disqualifier le point.
          let local=sync&&Math.min(a.grid.confidence??0,b.grid.confidence??0)<.75&&
            (local0.mode==='echo'&&tm.mode!=='echo'||adaptive&&(local0.k!==tm.k||Math.abs(Math.log(local0.rate/tm.rate))>.12))?tm:local0;
          if(sync&&adaptive){
            // Le rapport doit utiliser les mesures réellement traversées avec
            // l'octave choisie, même lorsque le BPM global est peu fiable.
            const localB=localGridTempo(b.grid,f,N/local.k,local.tB);
            if(Number.isFinite(localB)&&localB>0){
              const gap=localB*local.k/tLocalA-1;
              local={...local,tA:tLocalA,tB:localB,gap,rate:1/(1+gap),mode:Math.abs(gap)<=CONFIG.gap.direct?'direct':'ramp'};
            }
          }
          if(sync&&(route||mode!=='echo')&&local.mode==='echo')continue;
          const localMode=sync?local.mode:'echo';
          const progressive=sync&&!!route&&!forced&&localMode!=='echo'&&Math.abs(Math.log(local.rate))<=.13&&!opts.masterTempo;
          const baseRates=progressive?{w:1,rA:1/local.rate,rB:1}:adaptiveDeckRates(local,{masterTempo:opts.masterTempo,keyA:a.key?.conf??0.5,keyB:b.key?.conf??0.5});
          let sh=sync&&localMode!=='echo'?baseRates:null,fixedTiming=null;
          if(fixed&&sh){
            fixedTiming=fixedAutoMixTiming(t1-t0,N,local.rate,sh.rA,autoMixTargetDuration(local.rate,intensity));
            if(!fixedTiming)continue;
            sh={...sh,rA:fixedTiming.rA,rB:local.rate*fixedTiming.rA,
              w:Math.abs(Math.log(local.rate))>.001?-Math.log(fixedTiming.rA)/Math.log(local.rate):0};
          }
          const rA=sh?sh.rA:1;
          const leadBars=clamp(Math.round(CONFIG.exitLeadSec/barA),2,6),preBars=Math.max(leadBars,2,Math.min(8,Math.ceil(Math.abs(Math.log(rA))*100/1.5)));
          const preSrc=sh?preBars*barA:0;
          if(sh&&t0-preSrc<Math.max(minStart,a.audible.start+1))continue;
          const LoReal=(t1-t0)/rA,bs=LoReal/N;
          if(!Number.isFinite(LoReal)||LoReal<CONFIG.minTransitionSec||LoReal>CONFIG.maxTransitionSec)continue;
          let gridPts=sh?gridRatePoints(a.grid,b.grid,e,f,N,local.k,rA):null;
          if(route&&sh){
            // Des microvariations de grille peuvent produire une modulation audible.
            // Revenir aux ancrages de mesure si les vitesses oscillent trop.
            if(gridPts?.some(([,v],i,l)=>i&&Math.abs(v-l[i-1][1])>.045))
              gridPts=gridRatePoints({...a.grid,beats:null},{...b.grid,beats:null},e,f,N,local.k,rA);
            // Grille peu sûre : tolérance élargie plutôt qu'un refus sec.
            const gmConf=Math.min(a.grid.confidence??0,b.grid.confidence??0);
            // Le tempo commun est prioritaire : aucune limite fixe ne rejette le taux de base.
            const wideLimit=Math.abs(Math.log(fixed?sh.rB:baseRates.rB))+(!opts.masterTempo&&(route.recovery||gmConf<.75)?.12:.10);
            if(gridPts?.some(([,v])=>Math.abs(Math.log(v))>wideLimit+1e-8)){
              const flat=gridRatePoints({...a.grid,beats:null},{...b.grid,beats:null},e,f,N,local.k,rA);
              gridPts=flat&&flat.every(([,v])=>Math.abs(Math.log(v))<=wideLimit+1e-8)?flat:null;
            }
          }
          const rTail=gridPts?gridPts.at(-1)[1]:local.rate*rA;
          // Pas de longue attente au tempo commun : une courte stabilisation suffit
          // quand B est déjà presque à son tempo natif. Préserver une rampe pour le trim mesuré.
          const hold=0,delta=Math.abs(Math.log(rTail));
          const rampN=fixedTiming?Math.max(.05,(fixedTiming.tail-.12)/bs):sync&&localMode!=='echo'?Math.max(.25,Math.min(cfg.rampBars,delta<.003?.25:delta<.015?.5:delta<.045?1:delta<.09?2:wideMix?2:3)):0;
          const T=fixedTiming?fixedTiming.T:LoReal+(sync?Math.max(.65,CONFIG.bOpenBeats*bs/4+.12,rampN*bs+.12):(spec.tailBars||2)*bs) ;
          if(!Number.isFinite(T)||T>CONFIG.maxTransitionSec||fixed&&(T<AUTO_MIX_MIN_SEC||T>AUTO_MIX_MAX_SEC))continue;
          const tail=rateMap(localMode,rTail,LoReal,hold,rampN,bs,T);
          const rm=gridPts?[...gridPts,...tail.slice(1).filter(([t])=>t>LoReal+1e-6)]:tail,span=integrate(rm,T);
          if(tf+span+1.5>Eb)continue;
          const sEntry=0.45*(f===fFirst?0.9:secB.has(f)?0.85:PHB(f)>=1?0.75:0.5)+0.25*((noveltyB[f]||0)/nvB)+0.3*(1-clamp(f/32));
          const relA=(barLA[e]??a.loudness.integratedLUFS)-a.loudness.integratedLUFS,relB=(barLB[f]??b.loudness.integratedLUFS)-b.loudness.integratedLUFS;
          const lvl=1-clamp(Math.abs(relA-relB)/8);
          // Éviter les fenêtres où les deux titres perdent simultanément leur énergie.
          let energyPenalty=0;
          if(route)for(let j=0;j<N;j++){
            const q=(j+.5)/N,x=barLA[e+j],y=barLB[f+Math.floor(j/local.k)];
            if(Number.isFinite(x)&&Number.isFinite(y)){
              const db=10*Math.log10((1-q)*10**((x-a.loudness.integratedLUFS)/10)+q*10**((y-b.loudness.integratedLUFS)/10));
              energyPenalty+=clamp(-db/10)/N;
            }
          }
          const jitter=fixed?0:0.004*hash(seed+':'+tech+':'+e+':'+f+':'+N);
          // relance : l'entrant repart en entier sur sa mesure f+N ; idéalement un début de section, nettement plus fort que ce qui précède
          let sDrop=null,dropRise=0;
          let aLive=1;
          if(spec.drop){const r=f+N,pre=barLB.slice(f,r).filter(x=>x!=null);dropRise=barLB[r]!=null&&pre.length?barLB[r]-pre.reduce((s,x)=>s+x,0)/pre.length:0;
            sDrop=0.55*(secB.has(r)?1:PHB(r))+0.45*clamp(dropRise/6);
            // le sortant doit encore avoir de l'énergie à dépouiller : pas dans une fin qui s'éteint
            const ov=barLA.slice(e,e+N).filter(x=>x!=null);aLive=ov.length?clamp(1-(a.loudness.integratedLUFS-ov.reduce((s,x)=>s+x,0)/ov.length)/8):1}
          // voix en avance : l'entrant doit commencer un couplet 1 ou 2 mesures après son entrée (sa voix démarre dans le recouvrement)
          const sVoc=spec.vocal?(secB.has(f+1)?1:secB.has(f+2)?0.8:0.5*PHB(f+1)):null;
          const score=spec.vocal?0.38*sExit+0.15*sEntry+0.37*sVoc+0.1*lvl+jitter:spec.drop?0.3*sExit+0.12*sEntry+0.33*sDrop+0.17*aLive+0.08*lvl+jitter:0.5*sExit+0.3*sEntry+0.2*lvl+jitter;
          const evidence=route?localEvidence(a,b,e,f,N,local.k):null;
          const phraseHarmony=localPhraseHarmony(a,b,e,f,N,local.k);
          // Une annonce ne doit pas faire sauter un couplet. Seule une intro détectée est admissible.
          if(route&&f>fFirst&&(!sectionProfile.intro.seconds||f-fFirst>8||tf-b.audible.start>24))continue;
          const preview=route&&opts.grandMix&&['natural','guarded','separate'].includes(route.kind)&&f>fFirst&&tf-b.audible.start>=1.9*iB.barDur/local.k ? .105:0;
          const outroSection=sectionProfile.outro.seconds>0?a.sections?.at(-1):null;
          const introSection=sectionProfile.intro.seconds>0?b.sections?.[0]:null;
          const roleBonus=(outroSection&&t0>=outroSection.start-0.1?0.035*sectionProfile.outro.confidence:0)+
            (introSection&&tf<=introSection.end+0.1?0.035*sectionProfile.intro.confidence:0);
          const structureBias=structureMixBias(a,b,e,f,N,local.k);
          const doubleHint=tech==='blend-eq'&&[...dropsA].some(d=>d-e>=2&&d-e<=N-2&&
            dropsB.has(f+(d-e)/local.k))?0.25:0;
          cands.push({N,e,f,t0,t1,Lo:LoReal,barSec:bs,T,span,evidence,phraseHarmony,score:score+(evidence?.bonus||0)+(phraseHarmony?(phraseHarmony.score-.5)*phraseHarmony.coverage*.12:0)+preview+roleBonus+structureBias+doubleHint-.22*energyPenalty-(fixedTiming?.score||0)*.9,sExit,sEntry,lvl,sDrop,dropRise,inFade:!!inFade,rm,hold,ramp:rampN,mode:localMode,tempo:local,gridAdaptive:!!gridPts&&gridPts.length>2,aRate:sh?{w:sh.w,rA,preBars,preSrc,P:2*preSrc/(1+rA)}:null});
        }
      }
      if(cands.length){cands.sort((x,y)=>y.score-x.score);byN.push({N,cands});if(byN.length>=(fixed?8:typeof opts.grandMixFeasible==='function'&&sync?8:4))break}
    }
    // durée la plus proche de la cible, plus un repli plus court (moins de dérive à tenir) si le contrôle échoue
    if(!byN.length)return [];
    if(route){
      const merit=g=>g.cands[0].score-(fixed?0:wideMix?.045*Math.max(0,center-g.cands[0].Lo):.06*Math.abs(Math.log2(g.N/byN[0].N)));
      const ranked=byN.map(g=>[g,merit(g)]).sort((a,b)=>b[1]-a[1]);
      byN.splice(0,byN.length,...ranked.map(([g])=>g));
    }
    if(spec.drop||spec.vocal)byN.sort((x,y)=>y.cands[0].score-x.cands[0].score); // relance : la meilleure mesure de départ de l'entrant décide de la durée
    const first=byN[0],short=byN.slice(1).filter(x=>x.N<first.N).sort((x,y)=>y.N-x.N)[0];
    const sel=[first.cands[0]];
    const distinct=first.cands.find(c=>Math.abs(c.e-sel[0].e)>=2||Math.abs(c.f-sel[0].f)>=2);if(distinct)sel.push(distinct);else if(first.cands[1])sel.push(first.cands[1]);
    for(const group of byN.slice(1,3))if(group.cands[0])sel.push(group.cands[0]);
    if(short&&!sel.some(c=>c===short.cands[0]))sel.push(short.cands[0]);
    const normal=sel.map(c=>mk(tech,c));
    if(typeof opts.grandMixFeasible!=='function'||forced||!sync)return normal;
    // Search distinct musical anchors before the normal candidate shortlist discards them.
    const seen=new Set(sel.map(c=>[c.e,c.f,c.N].join('|'))),joint=[];
    for(const group of byN){
      let checked=0,shortGM=null;
      for(const c of group.cands){
        const key=[c.e,c.f,c.N].join('|');if(seen.has(key))continue;seen.add(key);
        if(++checked>48)break;
        const p=mk(tech,c);
        const priority=p.align&&p.policy?.grandMix!==false?grandMixPriority(opts.grandMixFeasible(p)):0;
        if(priority===2){joint.push(p);shortGM=null;break}
        if(priority===1&&!shortGM)shortGM=p;
      }
      if(shortGM)joint.push(shortGM);
    }
    return preferGrandMixWindows([...normal,...joint],opts.grandMixFeasible).slice(0,5);
  };
  const globalTempo=tm;
  const mk=(tech,c)=>{
    const tm=c.tempo||globalTempo;
    const spec=SPEC[tech],sync=spec.sync,beat=c.barSec/4,hb=c.hold*c.barSec,rb=c.ramp*c.barSec;
    const bassSwapBar=sync&&c.mode!=='echo'?phraseBassSwap({bars:c.N,exitBar:c.e,entryBar:c.f,
      sectionsA:a.sections,sectionsB:b.sections,tempoFactor:c.tempo?.k??1}):null;
    const sourceSwap=bassSwapBar==null?null:iA.db[c.e+bassSwapBar];
    const timedSwap=sourceSwap==null?null:(sourceSwap-c.t0)/(c.aRate?.rA??1);
    const bassSwapTime=Number.isFinite(timedSwap)&&timedSwap>0.1&&timedSwap<c.Lo-0.1?timedSwap:null;
    const {automation,effects,extra}=autoTech(tech,cfg,{...c,bassSwapTime,sectionProfile:route?sectionProfile:null,harm:H.known?H.score:undefined,clash:H.tier==='clash',balanced:!!route&&sync&&c.mode!=='echo'});
    // Même les raccords EQ de secours reçoivent un balayage doux, sans séparation.
    if(route&&sync&&['blend-eq'].includes(tech)){
      const Lo=c.Lo, start=Lo*0.55, end=Lo*0.55;
      automation.push({target:'A.lpfHz',points:[Pt(0,20000,'exp'),Pt(start,20000,'exp'),Pt(Lo,900,'exp')]},{target:'B.lpfHz',points:[Pt(0,1800,'exp'),Pt(end,20000,'exp'),Pt(Lo,20000,'exp')]});
      effects.push({type:'lowpassOut',start,end:Lo,floorHz:900},{type:'lowpassIn',start:0,end});
    }
    const fx=fxAmounts(a,b,c,{...tm,mode:sync?tm.mode:'echo'},H);applyFx(automation,fx,cfg.floorHz,tech);
    // Voix une à la fois : pendant le recouvrement, une seule des deux pistes garde ses médiums (250 Hz – 3,5 kHz, la zone des voix) au premier plan.
    // L'entrant arrive médiums baissés de 15 dB ; sur une barre de mesure vers 55 % du mélange, ses médiums montent pendant que ceux du sortant s'effacent.
    // Sinon, deux voix au même niveau se masquent et les paroles deviennent incompréhensibles (mesuré : bande des voix constante à ±1 dB pendant tout le mélange).
    const policy=route?enhancementPolicy(route,tech,sync&&c.mode!=='echo',c.evidence,c.rm):null;
    let midSwap=null;
    {const bD=extra.bDelay??(SPEC[tech]?.bDelay||0),Lo=c.Lo,bs=c.barSec;
     const k=sync?clamp(Math.round(0.55*c.N),1,Math.max(1,c.N-1)):null,Tm=sync?k*bs:0.55*Lo,r=Math.min((sync&&c.N>=4?2:1)*bs/4,Tm*0.5);
     if((!route||route.kind==='separate'&&sync)&&Lo>=3&&c.N>=2&&Tm>bD+r&&!spec.drop&&!spec.vocal){
       const low=0.18,sw=(t,side)=>{const q=t<=Tm-r?0:t>=Tm?1:0.5-0.5*Math.cos(Math.PI*(t-(Tm-r))/r);return side==='B'?low+(1-low)*q:1-(1-low)*q};
       for(const side of ['A','B']){ // le passage des voix s'ajoute aux réglages de bandes que la technique avait déjà
         const tgt=side+'.gMid',o=automation.find(x=>x.target===tgt),base=o?sampleCurve(o.points,c.T,10):null,n=Math.ceil(c.T*10),pts=[];
         if(o)automation.push({target:side+'.gMidBase',points:o.points.map(q=>({...q}))}); // médiums sans le passage des voix : servent aux instruments quand la voix est séparée
         for(let i=0;i<=n;i++){const t=Math.min(c.T,i/10);pts.push(Pt(+t.toFixed(2),+(((base?base[Math.min(i,base.length-1)]:1))*sw(t,side)).toFixed(4)))}
         if(o)o.points=pts;else automation.push({target:tgt,points:pts});
       }
       effects.push({type:'midSwap',start:+(Tm-r).toFixed(2),end:+Tm.toFixed(2)});
       if(!extra.bands){extra.bands=true;extra.bandsHz=[250,3500]}
       midSwap={bar:sync?k:null,t:Tm};extra.vox={Tm:+Tm.toFixed(4),r:+r.toFixed(4),clash:H.tier==='clash'};
     }}
    if(sync&&c.mode!=='echo'&&Math.abs(c.rm.filter(([t])=>t<=c.Lo+1e-6).at(-1)?.[1]-1)>=.003)effects.push({type:'tempoBack',start:+(c.Lo+hb).toFixed(2),end:+(c.Lo+hb+rb).toFixed(2)});
    if(extra.vox&&!extra.vox.script){const bf=effects.find(e=>e.type==='bass'),bandFam=['long-blend','percussion-bridge','filter-blend','highpass-release'].includes(tech);
      const v=extra.vox,bsC=c.barSec,bt=bsC/4,P=c.aRate?c.aRate.P:0;
      v.tC=+(bf&&bandFam?(bf.start+bf.end)/2:bf&&tech==='filter-sweep'?bf.start:c.Lo).toFixed(4); // coupe de la rythmique du sortant : sur l'échange des basses (fin du fondu pour les techniques à fondu)
      v.beat=+bt.toFixed(4);v.duckDb=CONFIG.stemDuckDb; // égaliseur dynamique contre la voix résiduelle
      // sortant instrumental : sa voix part une mesure avant l'arrivée de l'entrant (si le sortant joue seul assez longtemps), sinon tôt dans le mélange
      v.tVa=+(P>=2*bsC?-bsC:Math.min(v.Tm,bsC)).toFixed(4);
      // percussions seules (tonalités éloignées) : la mesure qui précède la coupe, si le mélange la laisse
      v.tP=v.clash&&v.tC-bsC>=Math.max(0.25*c.Lo,v.tVa+bt)?+(v.tC-bsC).toFixed(4):v.clash&&v.tC-2*bt>=Math.max(0.2*c.Lo,v.tVa+bt)?+(v.tC-2*bt).toFixed(4):null;
      // voix de l'entrant : seulement quand l'entrant a pris la main
      v.tVb=+(v.clash?Math.max(v.tC,v.Tm):Math.min(v.Tm,v.tC)).toFixed(4)} // tonalités compatibles : voix de l'entrant sur l'instrumental du sortant ; sinon après la coupe
    if(route&&sync&&c.mode!=='echo'&&!forced&&['filter-blend','highpass-release','filter-sweep','bass-down','long-blend','blend-eq'].includes(tech)){
      const bf=effects.find(e=>e.type==='bass');
      const swap=bassSwapTime??(bf?(bf.start+bf.end)/2:c.Lo*.55);
      extra.dominanceProfile=chooseDominanceProfile(tech,seed,opts.profileStats,opts.recentProfiles);
      const spectral=['long-blend','blend-eq','bass-down'].includes(tech);
      if(spectral&&tech==='bass-down'&&c.Lo>=18&&H.tier!=='clash'&&route.kind==='natural'&&!midSwap&&!extra.vox&&Math.abs(Math.log(c.tempo.rate))<=.04)progressiveGainEnvelope(automation,c.Lo);
      if(spectral){adaptiveSpectralCrossfade(automation,c.Lo,swap,extra.dominanceProfile);if(a.perBar?.spectrum?.length&&b.perBar?.spectrum?.length)spectralCollision(automation,c.Lo,swap,a,b,c,H.tier==='clash');extra.bands=true;extra.bandsHz=extra.bandsHz||BANDS_HZ;}
      else {adaptiveDominance(automation,c.Lo,swap,extra.dominanceProfile);
      if(spectralCollision(automation,c.Lo,swap,a,b,c,H.tier==='clash')){extra.bands=true;extra.bandsHz=extra.bandsHz||BANDS_HZ;}}
    }
    // coupes rythmiques sur les techniques calées (pas sur le passage rythmique, qui a déjà ses coupes)
    if(forced&&sync&&c.mode!=='echo'&&tech!=='percussion-bridge'&&c.N>=2&&!opts.vocalOnly&&!opts.noCuts){const k=cutsFor(tech,c,extra,effects,seed);if(k.cuts.length){applyCuts(automation,k.cuts,c.T);extra.cuts=k.cuts;effects.push(...k.fx)}}
    let lead=c.aRate&&!route?exitLead(tech,automation,effects,c.aRate.P,extra):null;
    const ex=[];
    const why={
      'bass-down':'Le titre sortant garde tout son spectre pendant 60 % du mélange, puis perd ses aigus (filtre passe-bas de 20 kHz à 1,5 kHz) pendant que le suivant arrive par le haut (passe-haut qui s\'ouvre).',
      'blend-eq':'Blend à 3 bandes : les aigus du sortant sont retirés en premier, puis les médiums, pendant que ceux de l\'entrant montent dans le même ordre. Aucune bande n\'est augmentée : on soustrait, on ne booste pas.',
      'filter-sweep':'Le sortant est vidé de ses graves puis de sa matière par un filtre passe-haut qui monte ; l\'entrant arrive voilé (passe-bas qui s\'ouvre) une fois la basse du sortant partie.',
      'echo-out':'Sortie par écho et filtre : le sortant se referme dans un écho calé sur le tempo, l\'entrant démarre sur son propre premier temps sans étirement.',
      'cut':'Cut propre : le sortant s\'arrête net sur le premier temps de la mesure '+(c.e+c.N)+' (une queue d\'écho sur son dernier temps), l\'entrant démarre à sa mesure '+c.f+' à son propre tempo.',
      'brake':'Frein : le sortant ralentit et s\'assombrit sur les dernières '+(extra.brake?extra.brake.dur.toFixed(1):'')+' s, puis l\'entrant tombe sur le premier temps de la mesure '+(c.e+c.N)+' à son propre tempo.',
      'loop':'Boucle : '+(extra.loop?.steps?'des fragments de plus en plus courts sont répétés':'la dernière mesure du sortant est répétée')+' pendant que le filtre se referme ; l\'entrant s\'installe puis prend la basse.',
      'long-blend':'Mix prolongé : les médiums des deux titres se croisent sur toute la durée, les graves s\'échangent au milieu.',
      'percussion-bridge':'Passage rythmique : '+(H.tier==='clash'?'tonalités éloignées, ':'')+'seuls les aigus et la rythmique se superposent, les médiums se croisent sur une fenêtre courte et le sortant finit par un passe-haut (150 Hz → 1,7 kHz).',
      'filter-blend':'Transition filtrée : le sortant s\'assombrit tandis que l\'entrant ouvre son filtre ; en mode automatique, l\'échange des graves se fait au milieu.',
      'highpass-release':'Sortie passe-haut : le sortant se vide de ses graves (passe-haut de 150 Hz à 1,7 kHz) avant l\'arrivée complète de l\'entrant.',
      'crossfade':'Fondu à puissance constante : les faders se croisent (cos / sin) sans égalisation ni calage de tempo ; les basses des deux titres se superposent pendant le fondu.',
      'reverb-out':'Sortie par réverbération : le sortant est coupé net sur le premier temps de la mesure '+(c.e+c.N)+' après avoir envoyé ses deux derniers temps dans une réverbération de 2,8 s ; l\'entrant démarre à son tempo.',
      'vocal-over':'Voix de l\'entrant en avance : le sortant passe en instrumental, puis la voix de l\'entrant arrive seule par-dessus'+(H.tier==='clash'?' (sur la seule batterie du sortant : tonalités éloignées, mélodies et basse du sortant coupées à ce moment)':' (sur l\'instrumental du sortant)')+' ; à la mesure '+(c.f+c.N)+' de l\'entrant, tout l\'entrant tombe d\'un coup et le sortant s\'arrête'+(secB.has(c.f+1)||secB.has(c.f+2)?' ; l\'entrée est calée pour que sa voix démarre en début de couplet':'')+'.',
      'stem-drop':'Dépouillement et relance : à partir de la mesure '+(c.e+Math.round(0.25*c.N))+' les mélodies du sortant s\'effacent, puis sa basse est coupée'+(H.tier==='clash'?'':' ; il ne garde que sa batterie et sa voix')+' pendant que l\'entrant s\'annonce filtré (passe-haut), de plus en plus fort. Gros cut sur '+((extra.vox&&extra.vox.gapBeats)===2?'les deux derniers temps':'le dernier temps')+' (écho du sortant), puis l\'entrant repart en entier sur sa mesure '+(c.f+c.N)+(secB.has(c.f+c.N)?', début d\'une section':'')+(c.dropRise>=1?', '+c.dropRise.toFixed(1).replace('.',',')+' LU plus fort que son approche':'')+'.',
      'foreshadow':'Foreshadowing : un aperçu filtré de l\'entrant (une mesure, passe-haut à 2,5 kHz, niveau réduit) est glissé sur la fin du sortant, avant son arrivée pour de bon.'
    };
    ex.push(why[tech]);
    if(extra.cuts&&extra.cuts.length){const ty=new Set(effects.map(e=>e.type)),parts=[];
      if(ty.has('cutSwap'))parts.push('les deux titres coupés net sur le demi-temps qui précède l\'échange des basses');
      if(ty.has('cutsA'))parts.push('le sortant coupé sur le « et » du 4 de quelques mesures');
      if(ty.has('chop'))parts.push('hachures sur les deux temps avant le gros cut');
      if(ty.has('pulseB'))parts.push('annonce de l\'entrant hachée (une croche sur deux)');
      if(parts.length)ex.push('Coupes de volume calées sur les temps : '+parts.join(' ; ')+'.')}
    if(lead)ex.push(lead.text);
    if(route)ex.unshift(route.reason+'.');
    if(opts.autoReason&&!route){const LL={discret:'courte',equilibre:'moyenne',dj:'longue',long:'très longue'},ln=opts.length&&CONFIG.intensities[opts.length];ex.push('Style DJ ; durée choisie par Ondes : '+(ln?LL[opts.length]+' ('+ln.sec[0]+' à '+ln.sec[1]+' s)':'standard')+' — '+opts.autoReason+'.')}
    const bfx=effects.find(e=>e.type==='bass');
    if(tech==='filter-sweep')ex.push('Une seule basse à la fois : le passe-haut retire les graves du sortant à partir de '+(bfx?bfx.start.toFixed(1):'')+' s du clip, avant que l\'entrant ne devienne audible ; l\'entrant prend alors la basse sur un temps.');
    else if(['long-blend','percussion-bridge','filter-blend','highpass-release'].includes(tech))ex.push('Une seule basse à la fois : les graves s\'échangent en '+(bfx?(bfx.end-bfx.start).toFixed(2):'')+' s, à '+(bfx?bfx.start.toFixed(1):'')+' s du clip, sur un temps fort.');
    else if(tech==='crossfade')ex.push('Fondu simple : les basses des deux titres se superposent pendant le fondu (aucun échange de basses).');
    else if(tech==='vocal-over')ex.push('Une seule basse à la fois : celle du sortant '+(H.tier==='clash'?'part quand la voix de l\'entrant arrive':'joue jusqu\'au bout du recouvrement')+', celle de l\'entrant seulement quand il tombe en entier.');
    else if(tech==='stem-drop')ex.push('Une seule basse à la fois : la basse du sortant part au milieu du recouvrement, celle de l\'entrant revient seulement à la relance, après le cut.');
    else if(tech==='reverb-out')ex.push('Une seule basse à la fois : la queue de réverbération est filtrée sous 250 Hz, seule la basse de l\'entrant reste.');
    else if(tech!=='cut'&&tech!=='brake')ex.push('Une seule basse à la fois : échange des graves sur le premier temps de la mesure '+(c.e+c.N)+', le sortant est coupé sur le dernier quart de temps.');
    else ex.push('Une seule basse à la fois : la basse du sortant s\'arrête exactement quand celle de l\'entrant démarre.');
    if(sync&&c.aRate){const ar=c.aRate,tM=tm.tA*ar.rA,tBp=tM/tm.k,f1=x=>x.toFixed(1).replace('.',',');
      if(fixed)ex.push('Tempo commun : les deux platines suivent la même grille pendant '+c.N+' mesures, puis B retrouve son tempo natif dans la durée imposée.');
      else if(ar.w>=0.999)ex.push('Tempo : seul le sortant change de vitesse. Il passe en douceur de '+f1(tm.tA)+' à '+f1(tM)+' BPM sur les '+ar.preBars+' mesures qui précèdent le mélange ; l\'entrant garde son tempo d\'origine ('+f1(tm.tB)+' BPM), sans aucun traitement.');
      else ex.push('Tempo partagé (écart de '+(Math.abs(tm.gap)*100).toFixed(1).replace('.',',')+' %'+(tm.k===1?'':', octave ×'+tm.k)+') : le sortant passe en douceur de '+f1(tm.tA)+' à '+f1(tM)+' BPM sur les '+ar.preBars+' mesures qui précèdent le mélange et porte '+Math.round(ar.w*100)+' % du changement ; l\'entrant est joué à '+f1(tBp)+' BPM au lieu de '+f1(tm.tB)+' pendant le recouvrement, puis retrouve son tempo d\'origine après la sortie complète du sortant ('+c.hold+' mesure(s) au tempo commun, puis rampe de '+c.ramp+' mesures).');
    }
    else ex.push('Écart de tempo de '+(Math.abs(tm.gap)*100).toFixed(1)+' % : l\'entrant n\'est pas étiré, il garde son tempo d\'origine ('+tm.tB.toFixed(1)+' BPM) ; aucun calage kick/clap n\'est possible, la bascule se fait sur un temps fort.');
    if(c.gridAdaptive)ex.push('Tempo variable : la vitesse de l’entrant suit les mesures réelles, avec une courbe continue et sans saut.');
    ex.push('Phrasé : sortie au début de la mesure '+c.e+', bascule sur la mesure '+(c.e+c.N)+' ('+phraseWord(c.e+c.N)+'), entrée sur la mesure '+c.f+' de l\'entrant ('+phraseWord(c.f)+').');
    ex.push(H.text+(H.tier==='clash'&&sync?' Recouvrement limité à '+c.N+' mesures.':''));
    {const lab=v=>v<0.8?'légers':v>1.1?'marqués':'moyens';
     ex.push('Effets dosés pour cette paire : en sortie '+lab(fx.out.v)+(fx.out.why.length?' ('+fx.out.why.join(', ')+')':'')+' ; en entrée '+lab(fx.in.v)+(fx.in.why.length?' ('+fx.in.why.join(', ')+')':'')+'.')}
    if(midSwap)ex.push('Voix une à la fois : les médiums de l\'entrant (zone des voix) restent 15 dB plus bas jusqu\'à '+(midSwap.bar?'la mesure '+midSwap.bar:midSwap.t.toFixed(1).replace('.',',')+' s')+' du mélange, puis passent au premier plan pendant que ceux du sortant s\'effacent ; les basses basculent ensuite à la fin du mélange.');
    const F=ordered.features;
    if(F&&tech==='stem-drop'&&F.dropBar!=null)ex.push('Choix selon l\'analyse : l\'entrant a un vrai départ (mesure '+F.dropBar+', '+(F.dropRise>0?'+':'')+F.dropRise.toFixed(1).replace('.',',')+' LU par rapport à ce qui précède), d\'où une relance après un cut.');
    else if(F&&['blend-eq','long-blend','bass-down'].includes(tech)&&F.calmB>0.3)ex.push('Choix selon l\'analyse : l\'intro de l\'entrant est calme, elle se prête à un long mélange.');
    for(const n of note)ex.push(n);
    if(!forced&&opts.learnBias){const v=opts.learnBias[tech]||0;
      if(v>=1)ex.push('Apprentissage : technique mise en avant par les avis et les mesures dans ce contexte, les tiens et ceux du modèle commun (score '+v.toFixed(1).replace('.',',')+').');
      else if(v<=-1)ex.push('Apprentissage : technique habituellement écartée dans ce contexte, utilisée faute de mieux.')}
    let doubleDrop=null;
    if(wantDouble&&tech==='blend-eq'&&sync&&c.mode!=='echo'&&dropsA.size&&dropsB.size){
      const d=detectDoubleDrop(a,b,{exitBar:c.e,entryBar:c.f,bars:c.N,tempoFactor:c.tempo.k});
      if(d){
        const t=(iA.db[d.barA]-c.t0)/(c.aRate?.rA??1);
        const bElapsed=iB.db[d.barB]-iB.db[c.f];
        const curves=Math.abs(integrate(c.rm,t)-bElapsed)<=.06?doubleDropCurves(t,c.Lo,c.barSec):null;
        if(curves){
          doubleDrop={...d,time:t};
          automation.splice(0,automation.length,...curves);
          effects.splice(0,effects.length,{type:'bass',start:t-.015,end:t+.015},{type:'doubleDrop',start:t,end:t+c.barSec});
          extra.bands=true;extra.bandsHz=BANDS_HZ;
          delete extra.vox;delete extra.cuts;delete extra.allowBassOverlap;delete extra.dominanceProfile;lead=null;
          if(policy){policy.grandMix=false;policy.reason='Double relance préparée sur les deux titres'}
          ex.splice(0,ex.length,'Double relance : les deux sections montent ensemble, les graves passent sur l’attaque.',H.text);
        }
      }
    }
    const sourceRate=c.aRate?.rA??1;
    const clipGrid=times=>[0,...times.filter(t=>t>c.t0+1e-4&&t<=c.t1+1e-4).map(t=>(t-c.t0)/sourceRate)];
    const beatTimes=clipGrid(a.grid.beats||[]);
    if(fixed){
      extra.sweepProfile=chooseSweepProfile(tech,seed,opts.profileStats,opts.recentProfiles,{clash:H.tier==='clash',calmB:!!F&&F.calmB>.3});extra.dominanceProfile=extra.sweepProfile%3;
      extra.sweepProfileName=SWEEP_PROFILES[extra.sweepProfile].name;
      if(opts.vocalOnly&&sync&&c.mode!=='echo'){
        const cues=sweepLandmarks(a,b,c,SWEEP_PROFILES[extra.sweepProfile]);
        // La mesure locale prime sur la tonalité globale. Une grille
        // fragile ou une dissonance conserve le relais filtré habituel.
        if(cues?.bass&&route?.kind==='natural'&&(c.phraseHarmony?.score??H.score)>=.60)cues.blend=true;
        if(cues)extra.sweepCues=cues;
      }
      lead=applyFixedSweep(automation,effects,c.Lo,tech,extra.sweepProfile,false,beat,{preSec:c.aRate?.P??0,dropTime:doubleDrop?.time,cues:extra.sweepCues});
      extra.bands=false;extra.spectralSweep=true;
      delete extra.vox;delete extra.dynZone;delete extra.refSwitch;delete extra.allowBassOverlap;delete extra.cuts;
    }
    const dropGesture=doubleDrop?{start:doubleDrop.time,duration:c.barSec}:null;
    // Une seule entrée, sur les temps mesurés de A après étirement. GrandMix
    // et UltraMix disposent de leur propre annonce sur une autre horloge.
    const aligned=sync&&c.mode!=='echo',entrySeed=a.id+'|'+b.id+'|'+tech;
    let entryTimes=beatTimes;
    if(fixed&&!opts.vocalOnly&&aligned&&!opts.grandMix&&!opts.grandMixLongRelay&&!opts.ultraMix&&
       (!opts.djFxMode||opts.djFxMode==='auto')&&!doubleDrop&&!extra.loop&&!extra.brake&&
       !route?.recovery&&['natural','guarded','separate'].includes(route?.kind)&&
       (H.tier!=='clash'||Math.abs(tm.gap)<=CONFIG.gap.direct)){
      // À mi-tempo, les croches mesurées portent les gestes. Le tempo du
      // raccord et les positions de lecture des deux titres ne changent pas.
      const grid=entryGrid(a.grid);
      if(grid!==a.grid.beats)entryTimes=clipGrid(grid);
      extra.djEntry=chooseDjEntry({mode:'auto',a,b,exitBar:c.e,entryBar:c.f,aligned,distantKey:H.tier==='clash',
        seed:entrySeed,recentEntries:opts.recentEntries,recentEntryVariant:opts.recentEntryVariant,
        beatTimes:entryTimes.slice(0,9).filter(t=>t<=c.Lo*.36)});
      // AutoMix ne demande aucune piste cloud. L'essai remplace une entrée
      // existante seulement si le worker valide les deux batteries locales.
      if(extra.djEntry&&!extra.djEntry.distantKey&&
         !(opts.recentEntries||[]).slice(-2).includes('drumSwap')&&Math.abs(tm.gap)<.14&&
         [a,b].every(t=>t.grid.confidence>=.75&&(!t.grid.tempoStatus||t.grid.tempoStatus==='stable'))&&
         a.perBar?.activity?.[c.e]>=.52&&b.perBar?.activity?.[c.f]>=.56)
      {
        extra.djEntry.tryDrums=true;
        // B est déjà rendu sur l'horloge de A. Chercher aussi les deux
        // mesures suivantes si la première ne porte aucune batterie.
        if(tm.k===1&&entryTimes===beatTimes&&a.grid.pulsesPerBar===4&&b.grid.pulsesPerBar===4)
          extra.djEntry.drumGrid=beatTimes.slice(0,13);
      }
    }
    // Espacer l'entrée et les deux gestes suivants avant le relais des graves.
    const sequence=entry=>{
      const beatSec=entry&&entryTimes!==beatTimes?beat/2:beat;
      return planDjSequence({after:entry?entry.end+beatSec*.75:0,beatTimes:entry?entryTimes:beatTimes,required:fixed,
        mode:opts.djFxMode||'auto',intensity,technique:tech,align:aligned,Lo:c.Lo,beatSec,effects,seed:entrySeed,
        source:a,sourceTime:c.t0,sourceRate,exitBar:c.e,
        route,recentPairs:opts.recentGesturePairs,sweepProfile:extra.sweepProfile,harmonicClash:H.tier==='clash',doubleDrop:dropGesture});
    };
    if(opts.vocalOnly){delete extra.djEntry;delete extra.loop;delete extra.brake;delete extra.cuts}
    let djSequence=opts.vocalOnly||(!fixed&&doubleDrop)?[]:sequence(extra.djEntry);
    if(extra.djEntry&&djSequence.length!==2){extra.djEntry=null;djSequence=sequence(null)}
    if(fixed)ex.splice(0,ex.length,autoMixIntro(extra.djEntry),H.text,'AutoMix · '+extra.sweepProfileName+' · durée adaptative de 19 à 30 secondes.');
    const djFx=djSequence.at(-1)||null;
    for(const djFx of djSequence){if(djFx.type==='double-drop')continue;effects.push({type:'djGesture',start:djFx.start,end:djFx.start+djFx.duration,gesture:djFx.type,mode:djFx.mode});ex.push('Geste DJ sur le sortant : '+(djFx.mode==='highpass'?'passe-haut, ':'')+djFx.type+'.')}
    return {ok:true,fixedAutoMix:fixed,vocalOnly:!!opts.vocalOnly,grandMixRequested:!!opts.grandMixLongRelay,...(route?{route,policy,evidence:c.evidence}:{}),djFx,djSequence,doubleDrop,intensity,intensityAuto:!!opts.autoReason,length:opts.length||null,entryMode,technique:tech,tempo:{...tm,tA:tm.tA,tB:tm.tB,gapPct:+(tm.gap*100).toFixed(2)},harmony:H,
      exit:{bar:c.e,time:+c.t0.toFixed(3)},clipStart:c.aRate?+(c.t0-c.aRate.preSrc).toFixed(4):null,preSec:c.aRate?+c.aRate.P.toFixed(4):0,
      aRate:c.aRate?{w:+c.aRate.w.toFixed(2),rA:+c.aRate.rA.toFixed(5),preBars:c.aRate.preBars,preSrc:+c.aRate.preSrc.toFixed(4),tempo:+(tm.tA*c.aRate.rA).toFixed(2)}:null,entry:{bar:c.f,time:+iB.db[c.f].toFixed(3)},overlapBars:c.N,Lo:+c.Lo.toFixed(3),barSec:+c.barSec.toFixed(4),beatSec:+beat.toFixed(4),
      holdBars:c.hold,rampBars:sync&&c.mode!=='echo'?c.ramp:0,T:+c.T.toFixed(3),inputSpan:+c.span.toFixed(3),rate:{points:c.rm,overlap:c.rm[0][1],gridAdaptive:c.gridAdaptive},
      align:sync&&c.mode!=='echo',bDelay:0,...extra,loop:extra.loop||null,lead:lead?{P:lead.P,curves:lead.curves}:null,
      automation,effects,fx:{out:+fx.out.v.toFixed(2),in:+fx.in.v.toFixed(2)},gains:{A:normGain(a),B:normGain(b)},scores:{total:+c.score.toFixed(3),exit:+c.sExit.toFixed(3),entry:+c.sEntry.toFixed(3),level:+c.lvl.toFixed(3),...(c.sDrop!=null?{drop:+c.sDrop.toFixed(3),dropRise:+c.dropRise.toFixed(1)}:{})},
      explanation:ex,names:{a:a.id,b:b.id}};
  };
  const plans=[];
  const groups=list.map(t=>gen(t));
  if(forced&&groups[0]&&groups[0].length){
    // technique choisie à la main : tous ses candidats d'abord, la technique de secours ensuite
    plans.push(...groups[0]);for(const g of groups.slice(1))plans.push(...g.slice(0,2));
  }else{
    for(let round=0;round<3;round++){
      for(const group of groups){if(group[round])plans.push(group[round]);if(plans.length>=12)break}
      if(plans.length>=12)break;
    }
  }
  // AutoMix ne propose jamais de fondu sans raccord BPM. Les choix explicites
  // hors mode adaptatif restent disponibles pour les outils de diagnostic.
  if(route){
    const aligned=plans.filter(p=>p.align&&(!fixed||!autoMixContractViolations(p).length));
    if(!aligned.length)return {ok:false,code:'AUCUN_RACCORD',reason:'Aucun raccord BPM réalisable dans les limites audio.'};
    // Un même point décliné en plusieurs techniques ne constitue pas un
    // nouvel essai rythmique. Réserver en particulier un passage plus court.
    const all=groups.flat().filter(p=>p.align&&(!fixed||!autoMixContractViolations(p).length)),key=p=>[p.exit.bar,p.entry.bar,p.overlapBars].join('|');
    const seen=new Set(),distinct=[];
    for(const p of [...aligned,...all])if(!seen.has(key(p))){seen.add(key(p));distinct.push(p)}
    const shortest=distinct.slice(1).sort((a,b)=>a.Lo-b.Lo)[0];
    const ordered=[distinct[0],...(shortest?[shortest]:[]),...distinct.filter(p=>p!==distinct[0]&&p!==shortest)];
    return {ok:true,plans:[...ordered,...aligned.filter(p=>!ordered.includes(p))].slice(0,14)};
  }
  const noAlignedPoint=!plans.some(p=>p.align);
  if(!noAlignedPoint||!plans.length||(!forced&&!plans.some(p=>FILTERED_TECHNIQUES.has(p.technique)))){
    for(const t of forced||noAlignedPoint?['echo-out','cut']:['crossfade']){if(plans.some(p=>p.technique===t))continue;const g=gen(t)[0];if(g){
      g.fallback=!noAlignedPoint;
      g.explanation.unshift(noAlignedPoint?'Repli : aucun point de mix calé disponible dans le temps restant ; transition sans étirement.':'Repli : les mix calés n\'ont pas passé la vérification de calage sur ce titre ; transition sans étirement à la place.');
      if(noAlignedPoint&&t==='echo-out'&&!forced)plans.unshift(g);else plans.push(g)
    }}
  }
  if(!plans.length)return {ok:false,code:'AUCUN_POINT',reason:'Aucun point de transition valide pour cette paire avec ces réglages.'};
  return {ok:true,plans:plans.slice(0,14)};
}

/* ---------------- Rendu hors ligne ---------------- */
function sampleCurve(points,T,hz=200){
  const n=Math.max(2,Math.ceil(T*hz)+1),out=new Float32Array(n);let seg=1;
  for(let i=0;i<n;i++){
    const t=i/hz;while(seg<points.length-1&&t>points[seg].t)seg++;
    const p0=points[seg-1],p1=points[Math.min(seg,points.length-1)];
    if(t<=p0.t||p1===p0){out[i]=t>=points[points.length-1].t?points[points.length-1].v:p0.v;continue}
    const q=clamp((t-p0.t)/Math.max(1e-9,p1.t-p0.t),0,1);
    if(p1.curve==='exp'&&p0.v>0&&p1.v>0)out[i]=p0.v*Math.pow(p1.v/p0.v,q);
    else if(p1.curve==='smooth')out[i]=p0.v+(p1.v-p0.v)*q*q*(3-2*q);
    else if(p1.curve==='sin')out[i]=p0.v+(p1.v-p0.v)*Math.sin(q*Math.PI/2);
    else if(p1.curve==='cos')out[i]=p0.v+(p1.v-p0.v)*(1-Math.cos(q*Math.PI/2));
    else out[i]=p0.v+(p1.v-p0.v)*q;
  }
  return out;
}
const autoOf=(plan,target)=>plan.automation.find(x=>x.target===target)?.points;
// Platines du clip (lecture de A avec boucle/frein, balayages de filtres, 3 bandes, gains) calculées dans le worker (dsp.js) :
// aucun BiquadFilterNode automatisé, donc un rendu identique sur Safari/iPhone et sur Chrome. Calculées une fois par essai, réutilisées par tous les rendus.
export function phraseVox(vx,stA,stB,offA,wA,wB,sr,T){
  const envOf=(st,off)=>{const hop=Math.max(1,Math.round(0.02*sr)),L=st.vocals.L,R=st.vocals.R,m=Math.floor(L.length/hop),e=new Float32Array(m);
    for(let k=0;k<m;k++){let s=0;for(let i=k*hop;i<(k+1)*hop;i+=2)s+=L[i]*L[i]+R[i]*R[i];e[k]=Math.sqrt(s/hop)}
    const srt=Array.from(e).filter(v=>v>1e-5).sort((a,b)=>a-b);return {t0:-off/sr,hop:hop/sr,e,ref:srt.length?srt[Math.floor(0.95*(srt.length-1))]:0}};
  const mean=(E,a,b)=>{const k0=Math.max(0,Math.floor((a-E.t0)/E.hop)),k1=Math.min(E.e.length,Math.ceil((b-E.t0)/E.hop));if(k1<=k0||!E.ref)return 0;let s=0;for(let k=k0;k<k1;k++)s+=E.e[k];return s/(k1-k0)/E.ref};
  const EA=envOf(stA,offA),EB=envOf(stB,0),bt=vx.beat||0.5,out={...vx};
  const a0=(wA[0]-offA)/sr+0.25,a1=(wA[1]-offA)/sr-0.25,b0=wB[0]/sr+0.25,b1=Math.min(T,wB[1]/sr-0.25);
  // sortant : la voix s'efface sur [t − 1 temps, t] ; on cherche le passage le plus calme de sa piste voix
  const tA=vx.tVa??vx.Tm,maxA=Math.min(vx.Tm,vx.tP!=null?vx.tP-bt:Infinity,vx.tVb??Infinity,a1);
  let bestA=null;
  if(EA.ref>1e-4)for(let k=-4;k<=2;k++){const t=tA+k*bt;if(t-bt<a0||t>maxA+1e-6)continue;const sc=mean(EA,t-bt,t+0.25*bt)+0.04*Math.abs(k);if(!bestA||sc<bestA.sc)bestA={k,t,sc}}
  const scA0=EA.ref>1e-4&&tA-bt>=a0&&tA<=maxA+1e-6?mean(EA,tA-bt,tA+0.25*bt):null;
  if(bestA&&bestA.k&&(scA0==null||bestA.sc<0.75*scA0)){out.tVa=+bestA.t.toFixed(4);out.phraseA=bestA.k}
  // entrant : la voix monte sur [t, t + 1 temps] dans un silence, et sa phrase commence juste après
  const tB=vx.tVb??vx.Tm,minB=Math.max(out.tVa??-Infinity,vx.clash?vx.tC:-Infinity,b0);
  let bestB=null;
  const scoreB=t=>mean(EB,t,t+bt)-0.5*mean(EB,t+bt,t+3*bt);
  if(EB.ref>1e-4)for(let k=-2;k<=4;k++){const t=tB+k*bt;if(t<minB-1e-6||t+bt>b1)continue;const sc=scoreB(t)+0.04*Math.abs(k);if(!bestB||sc<bestB.sc)bestB={k,t,sc}}
  const scB0=EB.ref>1e-4&&tB>=minB-1e-6&&tB+bt<=b1?scoreB(tB):null;
  if(bestB&&bestB.k&&(scB0==null||bestB.sc<scB0-0.15)){out.tVb=+bestB.t.toFixed(4);out.phraseB=bestB.k}
  return out;
}
/* Voix en avance : heure d'arrivée de la voix de l'entrant (attaque réelle sur sa piste voix, un peu avant pour la consonne),
   fin de phrase du sortant juste avant, et piste d'appel de repli si l'entrant n'a pas de voix dans le recouvrement. */
export function vocalVox(vx,stA,stB,offA,wA,wB,sr){
  const bt=vx.beat,bs=4*bt,out={...vx},hop=Math.max(1,Math.round(0.02*sr));
  const env=(st,k,off)=>{const L=st[k].L,R=st[k].R,m=Math.floor(L.length/hop),e=new Float32Array(m);for(let j=0;j<m;j++){let s=0;for(let i=j*hop;i<(j+1)*hop;i+=2)s+=L[i]*L[i]+R[i]*R[i];e[j]=Math.sqrt(2*s/hop)}return {t0:-off/sr,e}};
  const at=(E,a,b)=>{const k0=Math.max(0,Math.floor((a-E.t0)*sr/hop)),k1=Math.min(E.e.length,Math.ceil((b-E.t0)*sr/hop));if(k1<=k0)return 0;let s=0;for(let k=k0;k<k1;k++)s+=E.e[k];return s/(k1-k0)};
  const BV=env(stB,'vocals',0),BO=env(stB,'other',0),BD=env(stB,'drums',0),AV=env(stA,'vocals',offA);
  const b0=Math.max(0.5*bt,wB?wB[0]/sr+0.25:0),b1=vx.Lo-bs;
  const pv=[];for(let t=0;t<vx.Lo;t+=0.1)pv.push(at(BV,t,t+0.1));pv.sort((x,y)=>x-y);const p90=pv.length?pv[Math.floor(0.9*(pv.length-1))]:0;
  let tx=null;
  // d'abord un vrai début de phrase (un silence de la voix, puis la voix tenue) ; sinon la première voix tenue (entrée en cours de phrase, fondu court)
  const voiced=t=>{const v=at(BV,t,t+0.4),o=at(BO,t,t+0.4)+at(BD,t,t+0.4);return v>=0.35*p90&&v>=0.3*o};
  if(p90>1e-4){for(let t=Math.max(b0,0.3);t<=b1;t+=0.02)if(at(BV,t-0.3,t)<0.15*p90&&voiced(t)){tx=t;break}
    if(tx==null)for(let t=b0;t<=b1;t+=0.02)if(voiced(t)){tx=t;out.midPhrase=true;break}}
  if(tx!=null){out.tVo=+Math.max(b0,tx-0.08).toFixed(4);out.bLead='vocals'}
  else{const o=at(BO,b0,vx.Lo),d=at(BD,b0,vx.Lo);out.bLead=vx.clash?(d>1e-4?'drums':'other'):(o>=0.7*d?'other':'drums')}
  // sortant : sa voix s'éteint au plus calme de sa piste voix, dans les 2 mesures qui précèdent (de préférence tard)
  const a0=Math.max(wA?(wA[0]-offA)/sr+0.3:-Infinity,out.tVo-2*bs),aEnd=out.tVo-0.05,refA=(()=>{const x=[];for(let t=a0;t<aEnd;t+=0.1)x.push(at(AV,t,t+0.1));x.sort((p,q)=>p-q);return x.length?x[Math.floor(0.9*(x.length-1))]:0})();
  if(refA>1e-4){let best=null;for(let t=aEnd;t>=a0+bt/2;t-=bt/2){const sc=at(AV,t-bt/2,t)/refA+0.03*(aEnd-t)/bt;if(!best||sc<best.sc)best={t,sc}}if(best)out.tVa=+best.t.toFixed(4)}
  else out.tVa=+(out.tVo-0.05).toFixed(4);
  if(out.tVa>out.tVo-0.05)out.tVa=+(out.tVo-0.05).toFixed(4);
  out.adapt={voixEntrant:tx!=null,debutDePhrase:tx!=null&&!out.midPhrase,tVo:out.tVo,tVa:out.tVa,piste:out.bLead};
  return out;
}
/* Dépouillement : ce que le sortant garde et la piste d'appel de l'entrant, choisis d'après les pistes séparées.
   - si le sortant n'a presque pas de voix dans sa partie « batterie + voix », une moitié de ses mélodies reste (sinon il ne resterait que la batterie) ;
   - l'entrant s'annonce par ses mélodies (tonalités compatibles) ou sa batterie (tonalités éloignées, ou intro sans mélodies). */
export function dropVox(vx,stA,stB,offA,sr){
  const ms=(st,k,off,a,b)=>{const L=st[k].L,R=st[k].R,i0=Math.max(0,Math.round(off+a*sr)),i1=Math.min(L.length,Math.round(off+b*sr));if(i1-i0<sr*0.2)return 0;let s=0,c=0;for(let i=i0;i<i1;i+=4){s+=L[i]*L[i]+R[i]*R[i];c++}return s/c};
  const share=(st,k,off,a,b)=>{let t=0;for(const q of ['vocals','other','drums','bass'])t+=ms(st,q,off,a,b);return t>0?ms(st,k,off,a,b)/t:0};
  const out={...vx},aV=share(stA,'vocals',offA,vx.sB,vx.tCut);
  if(aV<0.05){out.keepVox=false;out.keepOther=0.5}
  // Partie « batterie + voix » trop maigre (mesuré sur le banc : jusqu'à 8 dB de creux pendant 3 à 6 s quand la basse et les mélodies
  // portent presque toute l'énergie du sortant) : on garde juste assez de ses mélodies pour rester à environ −6,5 dB du titre complet.
  {const P=k=>ms(stA,k,offA,vx.sB,vx.tCut),V=P('vocals'),O=P('other'),D=P('drums'),T=V+O+D+P('bass'),kv=out.keepVox===false?0:1;let ko=out.keepOther||0;
   if(T>0&&O>0&&(V*kv+D+O*ko*ko)<0.22*T)ko=Math.min(0.75,Math.max(ko,Math.sqrt(Math.max(0,0.22*T-V*kv-D)/O)));
   out.keepOther=+ko.toFixed(3);out.keptDb=T>0?+(10*Math.log10(Math.max(1e-9,(V*kv+D+O*ko*ko)/T))).toFixed(1):0}
  const t0=vx.clash?vx.sO:0,bO=share(stB,'other',0,t0,vx.tCut),bD=share(stB,'drums',0,t0,vx.tCut);
  out.bRun=vx.clash?(bD>=0.05?'drums':'other'):(bO>=0.12||bO>=bD?'other':'drums');
  out.adapt={aVoxShare:+aV.toFixed(3),garde:out.keepOther,resteDb:out.keptDb,bOtherShare:+bO.toFixed(3),bDrumsShare:+bD.toFixed(3)};
  return out;
}
async function makeDecks(ctx,engine,A,plan,Bclip,Aprep=null,sep=null){
  const sr=ctx.sampleRate,T=plan.T,n=Math.ceil(T*sr),hz=200,cv=side=>{const o={};for(const k of ['gain','hpfHz','lpfHz','gLow','gMid','gHigh','gMidBase']){const pts=autoOf(plan,side+'.'+k);if(pts)o[k]=sampleCurve(pts,T,hz)}return o};
  const a0=Math.round(plan.exit.time*sr),pre=Math.round(((plan.loop?plan.loop.len:0)+0.06)*sr),s0=Math.max(0,a0-pre),s1=Math.min(A.buffer.length,a0+Math.ceil((plan.Lo+0.15)*sr));
  const aL=Aprep?Aprep.L.slice():A.buffer.getChannelData(0).slice(s0,s1),aR=Aprep?Aprep.R.slice():A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1)).slice(s0,s1);
  const bL=Bclip.getChannelData(0).slice(),bR=Bclip.getChannelData(1).slice();
  const wantPre=!!(autoOf(plan,'A.echoSend')||(autoOf(plan,'A.reverbSend')&&plan.reverb));
  // séparation IA (expérimental) : seulement si le plan règle les médiums ou les bandes, c'est-à-dire si les deux titres se superposent
  let stemsA=null,stemsB=null,stemTr=[],vox=plan.vox||null;
  let view=null;
  if(sep&&(autoOf(plan,'A.gMid')||autoOf(plan,'B.gMid'))){
    // On ne sépare que le passage où les pistes sont réglées différemment (plus une marge de 2 s de contexte pour le modèle) :
    // ailleurs, les 4 pistes ont le même volume, le rendu vaut alors exactement le son d'origine et la séparation ne sert à rien.
    // Environ deux fois moins de calcul (et de chaleur) par transition.
    const vx=plan.vox,M=CONFIG.stemMarginSec,offA=Aprep?Aprep.off:a0-s0;
    const winOf=(side,len,off,tEnd)=>{if(!vx)return [0,len];let f=null,l=null;const t1=Math.min(tEnd,(len-off)/sr);
      for(let t=-off/sr;t<=t1;t+=0.01){const g=stemGains(vx,side,t),mx=Math.max(g.vocals,g.other,g.drums,g.bass),mn=Math.min(g.vocals,g.other,g.drums,g.bass);if(mx-mn>1e-3){if(f==null)f=t;l=t}}
      const wf=vx.winFrom&&vx.winFrom[side];if(wf!=null&&f!=null)f=Math.max(-off/sr,Math.min(f,wf)); // voix en avance : marge pour caler les voix après séparation
      return f==null?null:[Math.max(0,off+Math.floor((f-M)*sr)),Math.min(len,off+Math.ceil((l+M)*sr))]};
    const sepWin=async(L,R,w)=>{const z=()=>({L:new Float32Array(L.length),R:new Float32Array(L.length)}),o={vocals:z(),other:z(),drums:z(),bass:z()};
      if(!w||w[1]-w[0]<sr)return o;const s=await sep(L.slice(w[0],w[1]),R.slice(w[0],w[1]),sr);
      for(const k in o){o[k].L.set(s[k].L.subarray(0,w[1]-w[0]),w[0]);o[k].R.set(s[k].R.subarray(0,w[1]-w[0]),w[0])}return o};
    const wA=winOf('A',aL.length,offA,plan.Lo+0.2),wB=winOf('B',bL.length,0,T);
    stemsA=await sepWin(aL,aR,wA);stemsB=await sepWin(bL,bR,wB);
    // Coupe de voix calée sur les phrases : la voix du sortant s'efface sur un silence de sa piste voix (fin de phrase),
    // celle de l'entrant monte dans un silence, juste avant le début d'une phrase. Candidats sur les temps autour du moment prévu.
    if(vx&&!vx.smoothMix&&wA&&wB)vox=vx.script==='drop'?dropVox(vx,stemsA,stemsB,offA,sr):vx.script==='vocal'?vocalVox(vx,stemsA,stemsB,offA,wA,wB,sr):phraseVox(vx,stemsA,stemsB,offA,wA,wB,sr,T);
    // aperçu des 4 pistes pour l'affichage dans les ondes A et B (calculé avant l'envoi au module de rendu)
    const bins=240,peaksOf=(st,w)=>Object.fromEntries(['vocals','other','drums','bass'].map(k=>{const L=st[k].L,R=st[k].R,len=L.length,o=new Array(bins);
      for(let b=0;b<bins;b++){const c=(b+0.5)*len/bins;if(!w||c<w[0]||c>=w[1]){o[b]=-1;continue} // hors du passage séparé : le titre joue tel quel
        let m=0;const i1=Math.floor((b+1)*len/bins);for(let i=Math.floor(b*len/bins);i<i1;i+=3){const v=Math.abs(L[i])+Math.abs(R[i]);if(v>m)m=v}o[b]=+(m/2).toFixed(4)}return [k,o]}));
    const aT0=-(Aprep?Aprep.off:a0-s0)/sr;
    view={A:{t0:+aT0.toFixed(4),t1:+(aT0+aL.length/sr).toFixed(4),peaks:peaksOf(stemsA,wA)},B:{t0:0,t1:+(bL.length/sr).toFixed(4),peaks:peaksOf(stemsB,wB)},
      sepSec:{A:wA?+((wA[1]-wA[0])/sr).toFixed(1):0,B:wB?+((wB[1]-wB[0])/sr).toFixed(1):0,fullA:+(aL.length/sr).toFixed(1),fullB:+(bL.length/sr).toFixed(1)}};
    // énergie de chaque piste sur la grille du vérificateur (fenêtres de 400 ms tous les 0,1 s, comme la mesure « momentary »)
    // Volume pondéré de chaque piste (même mesure que le vérificateur : pondération K, fenêtres de 400 ms tous les 0,1 s),
    // plus les médiums de « autres » que baisse l'égaliseur dynamique. Une simple énergie sous-estimait l'effet des médiums.
    const kEn=async(st,off)=>{const o={},sl=(x,a)=>{const y=new Float32Array(n);y.set(x.subarray(Math.max(0,a),Math.min(x.length,a+n)),Math.max(0,-a));return y};
      const ml=async(L,R)=>Float32Array.from((await engine.call({op:'loudness',sr,L,R},[L.buffer,R.buffer])).momentary,v=>isFinite(v)?10**(v/10):0);
      for(const k of ['vocals','other','drums','bass'])o[k]=await ml(sl(st[k].L,off),sl(st[k].R,off));
      const bp=x=>zpf(zpf(sl(x,off),'highpass',300,sr,1),'lowpass',3500,sr,1);o.otherMid=await ml(bp(st.other.L),bp(st.other.R));
      const vs=Array.from(o.vocals).filter(e=>e>1e-9).sort((a,b)=>a-b);o.vocRef=vs.length?vs[Math.floor(0.95*(vs.length-1))]:0;return o};
    view.energy={A:await kEn(stemsA,Aprep?Aprep.off:a0-s0),B:await kEn(stemsB,0)};
    for(const st of [stemsA,stemsB])for(const v of Object.values(st))stemTr.push(v.L.buffer,v.R.buffer)}
  // sortie travaillée : la section « sortant seul » (devant le clip) passe dans la même platine que le mélange, avec des courbes
  // prolongées vers l'avant ; un seul traitement continu, donc aucun saut de filtre au début du mélange
  const lead=plan.lead&&Aprep&&Aprep.off>0?Aprep.off:0;
  let cvA=cv('A');
  if(lead){const nl=Math.round(lead/sr*hz),Pl=plan.lead.P,out={};
    const keys=new Set([...Object.keys(cvA),...plan.lead.curves.map(c=>c.target.slice(2))]);
    for(const k of keys){const lc=plan.lead.curves.find(c=>c.target==='A.'+k),la=lc?sampleCurve(lc.points,Pl,hz):null,ca=cvA[k];
      const head=new Float32Array(nl);for(let i=0;i<nl;i++){const t=i/hz*(Pl/(nl/hz||1));head[i]=la?la[Math.min(la.length-1,Math.round(t*hz))]:(ca?ca[0]:(k==='lpfHz'?20000:k==='hpfHz'?20:1))}
      const tail=ca||new Float32Array(Math.ceil(T*hz)+1).fill(la?la[la.length-1]:1);
      const arr=new Float32Array(nl+tail.length);arr.set(head,0);arr.set(tail,nl);out[k]=arr}
    for(const [tg,key] of [['A.gLow','leadLow'],['A.gHigh','leadHigh']]){const lc=plan.lead.curves.find(c=>c.target===tg);if(!lc)continue;
      const la=sampleCurve(lc.points,Pl,hz),arr=new Float32Array(nl+Math.ceil(T*hz)+1).fill(la[la.length-1]);for(let i=0;i<nl;i++)arr[i]=la[Math.min(la.length-1,Math.round(i/hz*hz))];out[key]=arr}
    cvA=out}
  const cvB=cv('B');
  // Pour le fondu simple, mesurer les sources alignées avant de transférer
  // leurs tampons au worker. Les autres techniques gardent leurs courbes.
  if(plan.technique==='crossfade'&&!plan.bDelay&&!plan.loop&&!plan.brake&&!lead){
    const comp=crossfadeCompensation({aL,aR,aOffset:Aprep?Aprep.off:a0-s0,
      bL,bR,sr,seconds:plan.Lo,gainA:plan.gains.A,gainB:plan.gains.B,
      curveA:cvA.gain,curveB:cvB.gain,hz});
    if(comp.applied){
      for(const curves of [cvA,cvB])for(let i=0;i<curves.gain.length;i++)curves.gain[i]*=comp.curve[i];
    }
  }
  const r=await engine.call({op:'decks',sr,n,hz,wantPre,A:{L:aL,R:aR,off:Aprep?Aprep.off:a0-s0,lead},B:{L:bL,R:bR},cvA,cvB,
    stemsA,stemsB,vox,p:{Lo:plan.Lo,spectralSweep:!!plan.spectralSweep,djEntry:plan.djEntry||null,djFx:plan.djFx||null,djSequence:plan.djSequence||[],loop:plan.loop||null,brake:plan.brake||null,bands:!!plan.bands,bandsHz:plan.bandsHz||BANDS_HZ,gainA:plan.gains.A,gainB:plan.gains.B}},[aL.buffer,aR.buffer,bL.buffer,bR.buffer,...stemTr]);
  const buf=x=>{if(!x)return null;const b=ctx.createBuffer(2,x.L.length,sr);b.getChannelData(0).set(x.L);b.getChannelData(1).set(x.R);return b};
  return {A:buf(r.A),Apre:buf(r.Apre),B:buf(r.B),Alead:r.Alead||null,djEntry:r.djEntry||null,stems:!!stemsA,view,vox};
}
async function renderGraph({sr,plan,decks,solo=null,master=null}){
  const T=plan.T,len=Math.ceil(T*sr),off=new OfflineAudioContext(2,len,sr),BUT=-3.0103;
  const cur=t=>sampleCurve(autoOf(plan,t),T),has=t=>!!autoOf(plan,t);
  const mix=off.createGain(),mst=off.createGain();mix.connect(mst);mst.connect(off.destination);
  if(master){mst.gain.setValueCurveAtTime(master.curve,0,master.dur)}
  const play=b=>{const s=off.createBufferSource();s.buffer=b;s.start(0);return s};
  if(solo!=='B'&&decks.A){
    play(decks.A).connect(mix);
    const pre=decks.Apre?play(decks.Apre):null;
    if(pre&&has('A.echoSend')){ // écho : retard et filtre fixes (aucune automatisation de fréquence)
      const send=off.createGain();send.gain.setValueCurveAtTime(cur('A.echoSend').map(v=>v*plan.gains.A),0,T);pre.connect(send);
      const d=off.createDelay(4);d.delayTime.value=plan.beatSec*(plan.echoBeats||1);const fb=off.createGain();fb.gain.value=0.42;const hp=off.createBiquadFilter();hp.type='highpass';hp.frequency.value=500;hp.Q.value=BUT;
      send.connect(d);d.connect(hp);hp.connect(fb);fb.connect(d);const wet=off.createGain();wet.gain.value=0.8;hp.connect(wet);wet.connect(mix);
    }
    if(pre&&has('A.reverbSend')&&plan.reverb){ // réverbération : réponse impulsionnelle synthétique (bruit décroissant, graines fixes), retour filtré sous 250 Hz
      const send=off.createGain();send.gain.setValueCurveAtTime(cur('A.reverbSend').map(v=>v*plan.gains.A),0,T);pre.connect(send);
      const conv=off.createConvolver(),n=Math.round(plan.reverb.sec*sr),ir=off.createBuffer(2,n,sr);
      for(let ch=0;ch<2;ch++){const d=ir.getChannelData(ch);let x=(0x9e3779b9^(ch*7919))>>>0,lp=0;for(let i=0;i<n;i++){x=(Math.imul(x,1664525)+1013904223)>>>0;const r=x/2147483648-1;lp+=0.55*(r-lp);d[i]=lp*Math.exp(-5*i/n)*(i<0.02*sr?i/(0.02*sr):1)}}
      conv.buffer=ir;const hp=off.createBiquadFilter();hp.type='highpass';hp.frequency.value=250;hp.Q.value=BUT;const wet=off.createGain();wet.gain.value=plan.reverb.wet;
      send.connect(conv);conv.connect(hp);hp.connect(wet);wet.connect(mix);
    }
  }
  if(solo!=='A'&&decks.B)play(decks.B).connect(mix);
  return off.startRendering();
}
const arrays=buf=>({L:buf.getChannelData(0).slice(),R:buf.getChannelData(Math.min(1,buf.numberOfChannels-1)).slice()});

// Mesure BPM indépendante de l'octave détectée. Un rapport 3:2 n'est
// pas un raccord de phase à la noire et ne doit pas compter comme identique.
export function octaveTempoError(measured,target){
  if(!(Number.isFinite(measured)&&measured>0&&Number.isFinite(target)&&target>0))return null;
  const octave=Math.round(Math.log2(target/measured));
  return Math.min(...[octave-1,octave,octave+1].map(k=>Math.abs(measured*2**k/target-1)))*100;
}
export function rhythmicResidual(align){
  // Les petites zones très peu percussives ne donnent pas de phase fiable ;
  // exploiter les zones mesurables sans inventer des valeurs dans le silence.
  const values=[align?.afterMs,align?.afterFirstMs??align?.firstHalfMs,align?.afterSecondMs??align?.secondHalfMs,
    ...phaseEvidence((align?.windows||[]).filter(w=>Number.isFinite(w.r)&&w.r>=.35).sort((a,b)=>a.t-b.t)).map(w=>w.ms)].filter(Number.isFinite);
  return values.length?Math.max(...values.map(Math.abs)):0;
}

// Corriger une dérive non linéaire par une seule retouche locale des
// vitesses, sans déplacer le point d'entrée natif ni post-étirer le mix.
// Chaque triangle intègre exactement la correction source demandée ; les
// vitesses restent continues et la rampe de sortie initiale reste intacte.
export function phaseCorrectionPoints(base,windows,overlap,{strength=1,maxRateDelta=.08,advance=0}={}){
  if(!Array.isArray(base)||base.length<2||!(overlap>0))return null;
  const evidence=phaseEvidence((windows||[]).map(w=>({...w,t:w.t+advance})).filter(w=>Number.isFinite(w.t)&&w.t>0&&w.t<overlap&&Number.isFinite(w.ms)&&Math.abs(w.ms)<=150&&w.r>=.35).sort((a,b)=>a.t-b.t));
  if(evidence.length<3||Math.max(...evidence.map(w=>w.ms))-Math.min(...evidence.map(w=>w.ms))<3)return null;
  const at=(points,t)=>{
    if(t<=points[0][0])return points[0][1];
    for(let i=1;i<points.length;i++)if(t<=points[i][0]){
      const [a,x]=points[i-1],[b,y]=points[i];return b>a?x+(y-x)*(t-a)/(b-a):y;
    }
    return points.at(-1)[1];
  };
  const origin=evidence[0].ms,knots=[[0,0],...evidence.map(w=>[w.t,strength*(w.ms-origin)*at(base,w.t)/1000])];
  knots.push([overlap,knots.at(-1)[1]]);
  const delta=[[0,0]];
  for(let i=1;i<knots.length;i++){
    const [a,x]=knots[i-1],[b,y]=knots[i],dt=b-a;
    if(!(dt>0))return null;
    const slope=2*(y-x)/dt,mid=(a+b)/2;
    if(Math.abs(slope)>maxRateDelta*at(base,mid))return null;
    delta.push([mid,slope],[b,0]);
  }
  const times=[...new Set([...base.map(p=>p[0]),...delta.map(p=>p[0])])].sort((a,b)=>a-b);
  return times.map(t=>[t,at(base,t)+at(delta,t)]);
}

/* ---------------- Construction et vérification d'une transition ---------------- */
export async function buildTransition(ctx,engine,A,B,plan,opts={}){
  const check=opts.check||(()=>{});check();
  if(plan.fixedAutoMix&&autoMixContractViolations(plan).length)throw Error(autoMixContractViolations(plan).join(' ; '));
  const sr=ctx.sampleRate,T=plan.T,outLen=Math.round(T*sr),t0=performance.now();
  const bd=Math.round((plan.bDelay||0)*sr);
  const segStart=Math.max(0,plan.entry.time-0.15),segEnd=Math.min(B.buffer.duration,plan.entry.time+Math.max(plan.inputSpan,integrate(plan.rate.points,plan.T))+1.5);
  const i0=Math.floor(segStart*sr),i1=Math.floor(segEnd*sr),a0=Math.round(plan.exit.time*sr),a1=Math.min(A.buffer.length,Math.round((plan.exit.time+plan.Lo)*sr));
  const t1=plan.Lo+plan.holdBars*plan.barSec,t2=t1+plan.rampBars*plan.barSec;
  const pointsFor=eps=>plan.rate.points.map(([t,r])=>{const c=t<=t1?1:t>=t2?0:0.5+0.5*Math.cos(Math.PI*(t-t1)/Math.max(1e-9,t2-t1));return [t,plan.technique==='echo-out'?r:r*(1+eps*c)]});
  // A : rampe de tempo avant le recouvrement puis tempo commun. Une seule passe d'étirement (raccord continu entre la rampe et le mélange) ;
  // la partie « rampe » est placée devant le clip, la suite sert de titre A pour le calage, les platines et la référence de volume.
  const aKey=plan.aRate?[plan.clipStart,plan.preSec,plan.aRate.rA,plan.Lo].join('|'):'';
  let Aprep=plan.aRate?(opts.prepCache&&opts.prepCache.get('A|'+aKey)):null;
  if(plan.aRate&&!Aprep){
    const rA=plan.aRate.rA,P=plan.preSec,s0=Math.round(plan.clipStart*sr),s1=Math.min(A.buffer.length,s0+Math.round((plan.aRate.preSrc+(plan.Lo+0.6)*rA+0.5)*sr));
    const pts=leadRatePoints(P,rA);pts.push([P+plan.T+2,rA]);
    const L=A.buffer.getChannelData(0).slice(s0,s1),R=A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1)).slice(s0,s1);
    const r=await engine.call({op:'stretchTest',sr,L,R,startIn:0,n:Math.round((P+plan.Lo+0.4)*sr),rate:pts},[L.buffer,R.buffer]);
    Aprep={L:r.L,R:r.R,off:Math.round(P*sr)};if(opts.prepCache)opts.prepCache.set('A|'+aKey,Aprep);
  }
  const prepare=(eps,override)=>{
    const bL=B.buffer.getChannelData(0).slice(i0,i1),bR=B.buffer.getChannelData(Math.min(1,B.buffer.numberOfChannels-1)).slice(i0,i1);
    const nA=a1-a0,aL=Aprep?Aprep.L.slice(Aprep.off,Aprep.off+Math.round(plan.Lo*sr)):A.buffer.getChannelData(0).slice(a0,a1),aR=Aprep?Aprep.R.slice(Aprep.off,Aprep.off+Math.round(plan.Lo*sr)):A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1)).slice(a0,a1);
    return engine.call({op:'prepare',sr,B:{L:bL,R:bR},startIn:Math.round((plan.entry.time-segStart)*sr),outLen:outLen-bd,rate:override||pointsFor(eps),Lo:plan.Lo,
      A:{L:aL,R:aR},fixedAdvance:opts.lockClock?plan.advanceSec:undefined,align:!!plan.align,maxShiftMs:CONFIG.maxAlignShiftMs,xfSec:0.03},[bL.buffer,bR.buffer,aL.buffer,aR.buffer]);
  };
  const driftOf=p=>((p.align.afterSecondMs??p.align.secondHalfMs)-(p.align.afterFirstMs??p.align.firstHalfMs));
  const phaseOf=p=>rhythmicResidual(p.align);
  // la préparation (étirement + calage) ne dépend que du point de mix et de la courbe de tempo, pas de la technique : elle est partagée entre les essais
  const prepKey=[plan.exit.bar,plan.entry.bar,plan.overlapBars,plan.T,plan.bDelay||0,plan.align?1:0,plan.technique==='echo-out'?1:0,opts.lockClock?plan.advanceSec??0:'free',JSON.stringify(plan.rate.points),aKey].join('|');
  const cached=opts.prepCache&&opts.prepCache.get(prepKey);
  let prep,trim=0,trims=0,effectivePoints=null;
  if(cached){prep=cached.prep;trim=cached.trim;trims=cached.trims;effectivePoints=cached.effectivePoints||null}
  else{
    prep=await prepare(0);
    // dérive de calage entre les deux moitiés : correction du tempo de B. Mesuré sur nos titres : une correction « pleine » dépasse la cible d'un facteur 1,5 à 2,
    // donc premier pas amorti (×0,6), puis méthode de la sécante sur les deux derniers essais ; on garde la version la plus précise.
    if(!opts.lockClock&&prep.align.ok&&plan.align&&Math.abs(driftOf(prep))>CONFIG.driftTrimMs){
      const tries=[[0,driftOf(prep),prep]];let eps=0.6*driftOf(prep)/1000/(plan.Lo/2);
      for(let k=0;k<3;k++){
        if(!isFinite(eps)||Math.abs(eps)>0.02)break;
        const p2=await prepare(eps);trims++;if(!p2.align.ok)break;
        tries.push([eps,driftOf(p2),p2]);
        if(Math.abs(driftOf(p2))<=CONFIG.driftTrimMs)break;
        const [e0,d0]=tries[tries.length-2],[e1,d1]=tries[tries.length-1];
        if(Math.abs(d1-d0)<0.05)break;
        eps=e1-d1*(e1-e0)/(d1-d0);
      }
      const best=tries.reduce((x,y)=>phaseOf(y[2])+Math.abs(y[1])*.25<phaseOf(x[2])+Math.abs(x[1])*.25?y:x);prep=best[2];trim=best[0];
    }
    effectivePoints=pointsFor(trim);
    if(!opts.lockClock&&plan.align&&prep.align.ok&&phaseOf(prep)>CONFIG.verify.maxAlignMs){
      // Boucle de correction sur le rendu réel, pas une simple tolérance.
      // Les fenêtres sont mesurées après le décalage global : les réindexer sur
      // l'horloge de l'étirement avant de corriger les vitesses.
      const quality=p=>phaseOf(p)+.25*Math.abs(driftOf(p));
      for(let pass=0;pass<3&&phaseOf(prep)>CONFIG.verify.maxAlignMs;pass++){
        let improved=false;
        for(const strength of [1,.5]){
          const adjusted=phaseCorrectionPoints(effectivePoints,prep.align.windows,plan.Lo,
            {strength,advance:(prep.advSamples||0)/sr});
          if(!adjusted)continue;
          // Limite cumulée autour de la courbe initiale : préserver le timbre.
          const original=pointsFor(trim);
          const rateAt=(pts,t)=>{const j=pts.findIndex(p=>p[0]>=t);if(j<=0)return j===0?pts[0][1]:pts.at(-1)[1];
            const [a,x]=pts[j-1],[b,y]=pts[j];return x+(y-x)*(t-a)/(b-a)};
          if(adjusted.some(([t,r])=>Math.abs(r/rateAt(original,t)-1)>.12))continue;
          check();const candidate=await prepare(trim,adjusted);trims++;
          if(candidate.align.ok&&phaseOf(candidate)<phaseOf(prep)&&quality(candidate)<quality(prep)){
            prep=candidate;effectivePoints=adjusted;improved=true;break;
          }
        }
        if(!improved)break;
      }
    }
    if(opts.prepCache)opts.prepCache.set(prepKey,{prep,trim,trims,effectivePoints});
  }
  effectivePoints=effectivePoints||pointsFor(trim);
  // Impossible qu'un changement d'EQ corrige un décalage entre les deux
  // signaux bruts. Passer au prochain point avant les rendus Web Audio,
  // analyses de niveau et séparation IA coûteux.
  if(opts.fastRejectPhase&&plan.align&&(!prep.align.ok||phaseOf(prep)>CONFIG.verify.maxAlignMs)){
    const e=new Error('Calage rythmique à reprendre');
    e.phaseViolations=[prep.align.ok?'Calage résiduel '+phaseOf(prep).toFixed(1)+' ms après '+trims+' corrections.':'Calage du raccord non mesurable'];
    e.phaseResidualMs=prep.align.ok?phaseOf(prep):Infinity;
    throw e;
  }
  // Une réserve de phase est tolérée pour la continuité, jamais pour les cuts.
  const requestedEntry=plan.djEntry;
  if(requestedEntry&&(!plan.align||!prep.align.ok||phaseOf(prep)>CONFIG.verify.maxAlignMs))
    plan={...plan,djEntry:null};
  const Bclip=ctx.createBuffer(2,outLen,sr);Bclip.getChannelData(0).set(prep.L,bd);Bclip.getChannelData(1).set(prep.R,bd);
  const resume=(i0+prep.resume)/sr; // position exacte (en échantillons entiers) du titre B natif où reprend la lecture
  // Mesurer les deux signaux déjà étirés : le repli adapte son échange à leur énergie réelle.
  if(plan.energyRecovery&&!opts.lockClock){
    const l=Aprep?Aprep.L:A.buffer.getChannelData(0),rr=Aprep?Aprep.R:A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1));
    const off=Aprep?Aprep.off:a0;
    plan=adaptRecoveryEnergy(plan,l,rr,off,Bclip.getChannelData(0),Bclip.getChannelData(1),sr);
  }
  check();const tSep=performance.now(),decks=await makeDecks(ctx,engine,A,plan,Bclip,Aprep,opts.stems||null),sepMs=Math.round(performance.now()-tSep);
  if(requestedEntry){
    // Publier uniquement ce que le worker a réellement joué.
    const entry=decks.djEntry,effects=plan.effects.filter(e=>e.type!=='djEntry');
    if(entry){
      const {family,start,end}=entry;
      effects.push({type:'djEntry',family,start,end});
      effects.sort((a,b)=>a.start-b.start);
    }
    plan={...plan,djEntry:entry,effects,explanation:[autoMixIntro(entry),...plan.explanation.slice(1)]};
  }
  if(decks.vox&&decks.vox!==plan.vox)plan={...plan,vox:decks.vox}; // moments de voix recalés sur les phrases
  const rend=async master=>{check();const b=await renderGraph({sr,plan,decks,master});check();return b};
  let mixBuf=await rend(null),viol=[],limitedDb=0;
  // volume : référence = niveau de A au début, niveau de B à la fin ; correction mesurée puis ré-rendu
  const ml=async buf=>{const x=arrays(buf);return engine.call({op:'loudness',sr,L:x.L,R:x.R},[x.L.buffer,x.R.buffer])};
  const smoothDb=(a,w)=>a.map((_,i)=>{let s=0,c=0;for(let k=i-w;k<=i+w;k++)if(k>=0&&k<a.length){s+=10**(a[k]/10);c++}return 10*Math.log10(s/c)});
  const hop=0.1,W=15; // lissage 3 s : le « momentary » de 400 ms oscille de plusieurs LU entre deux coups de caisse claire
  let l0=await ml(mixBuf);const nn=l0.momentary.length,sm=smoothDb(l0.momentary,W);
  const Lstart=sm[Math.min(nn-1,W)],Lend=sm[Math.max(0,nn-W-2)];
  const span=Math.max(0.1,plan.Lo+plan.holdBars*plan.barSec);
  // Référence de volume. Mix superposé : passage « naturel » entre les deux titres tels qu'ils sonnent réellement (A natif → B étiré, sans filtres),
  // pondéré sur le recouvrement. Une intro calme de B ou l'arrivée de son beat ne sont donc pas des fautes ; un trou (les deux titres baissés en même temps)
  // ou une bosse (les deux à plein niveau) en restent. Sorties décalées (cut, écho, frein, réverbération) : rampe linéaire entre début et fin, comme avant.
  // zone de creux voulus (dépouillement puis cut) : seule une bosse (deux titres trop forts ensemble) y est une faute, la correction n'y fait que baisser
  const dz=plan.dynZone?[plan.dynZone[0]-W*hop,plan.dynZone[1]+W*hop]:null,inZ=i=>!!dz&&i*hop>=dz[0]&&i*hop<=dz[1];
  let refArr=null,stemBreakLU=0,natArr=null;
  if(!(plan.bDelay>0)){
    const n=outLen,aL=new Float32Array(n),aR=new Float32Array(n),bL=new Float32Array(n),bR=new Float32Array(n);
    const A0=Aprep?Aprep.L:A.buffer.getChannelData(0),A1=Aprep?Aprep.R:A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1)),aBase=Aprep?Aprep.off:a0,gA=plan.gains.A,gB=plan.gains.B;
    for(let i=0;i<n;i++){const k=aBase+i;if(k<A0.length){aL[i]=A0[k]*gA;aR[i]=A1[k]*gA}}
    const B0=Bclip.getChannelData(0),B1=Bclip.getChannelData(1);for(let i=0;i<n;i++){bL[i]=B0[i]*gB;bR[i]=B1[i]*gB}
    const la=(await engine.call({op:'loudness',sr,L:aL,R:aR},[aL.buffer,aR.buffer])).momentary,lb=(await engine.call({op:'loudness',sr,L:bL,R:bR},[bL.buffer,bR.buffer])).momentary;
    const m=Math.min(la.length,lb.length),mix=new Array(m);
    // pistes séparées : la référence suit ce que le plan retire volontairement (voix du sortant, percussions seules…),
    // chaque piste pesant son énergie réelle ; le vérificateur juge donc l'écart au plan, et la profondeur des pauses à part
    const en=decks.view&&decks.view.energy&&plan.vox?decks.view.energy:null,keep=(side,i)=>{if(!en)return 1;const E=en[side];let a=0,b=0;
      const ii=Math.min(i,E.vocals.length-1),depth=1-Math.pow(10,-(plan.vox.duckDb||0)/20),envF=E.vocRef>0?Math.min(1,Math.sqrt(E.vocals[ii]/E.vocRef)/0.5):0;
      for(const k of ['vocals','other','drums','bass']){const e=E[k][ii];if(!e)continue;let g2=0;
        for(let q=0;q<4;q++){const g=stemGains(plan.vox,side,i*hop+0.05+q*0.1);let gk=g[k]*g[k];
          if(k==='other'&&depth>0&&E.otherMid){const dk=depth*(1-g.vocals)*envF,m=Math.min(e,E.otherMid[ii]);gk*=(e-m+m*(1-dk)*(1-dk))/e} // égaliseur dynamique
          g2+=gk}
        a+=e*g2/4;b+=e}
      if(b>0)return a/b;const g=stemGains(plan.vox,side,i*hop+0.2);return g.vocals*g.vocals}; // hors du passage séparé : les 4 pistes ont le même volume
    const mixPlan=new Array(m);
    // dépouillement : référence = volumes prévus par le plan (sortant entier jusqu'au cut, annonce de l'entrant à son niveau, silence, relance),
    // et non un fondu linéaire ; dans la zone des creux voulus, seule une bosse au-dessus de ce plan est une faute
    const gAc=plan.refSwitch!=null?sampleCurve(autoOf(plan,'A.gain'),T,10):null,gBc=plan.refSwitch!=null?sampleCurve(autoOf(plan,'B.gain'),T,10):null,at=(c,i)=>c[Math.min(i,c.length-1)];
    const cutE=(side,i)=>{if(gAc||!plan.cuts||!plan.cuts.length)return 1;let s=0;for(let q=0;q<8;q++){const v=cutMul(plan.cuts,side,(i+(q+0.5)/8)*hop);s+=v*v}return s/8};
    for(let i=0;i<m;i++){const w=clamp(i*hop/Math.max(0.1,plan.Lo)),wa=(gAc?at(gAc,i)**2:1-w)*cutE('A',i),wb=(gBc?at(gBc,i)**2:w)*cutE('B',i),ea=isFinite(la[i])?10**(la[i]/10):0,eb=isFinite(lb[i])?10**(lb[i]/10):0;mix[i]=10*Math.log10(wa*ea+wb*eb+1e-12);
      mixPlan[i]=en?10*Math.log10(wa*ea*(i*hop<=plan.Lo+0.05?keep('A',i):1)+wb*eb*keep('B',i)+1e-12):mix[i]}
    refArr=smoothDb(mixPlan,W);natArr=smoothDb(mix,W);
    if(en){const full=smoothDb(mix,W);stemBreakLU=Math.max(0,...full.map((v,i)=>inZ(i)?0:v-refArr[i]).slice(W,full.length-W-1))}
  }
  const ref=i=>refArr?refArr[Math.min(i,refArr.length-1)]:Lstart+(Lend-Lstart)*clamp((i*hop)/span,0,1);
  // dans la zone des creux voulus : bosse au-dessus du plan, et seulement si le passage n'est pas déjà très en dessous du niveau du mélange
  const loudTop=Math.max(Lstart,Lend)-12;
  const devOf=s=>s.map((v,i)=>{const d=v-ref(i);return inZ(i)?Math.max(0,v-Math.max(ref(i),loudTop)):d}),range=a=>a.slice(W,nn-W-1);
  let dev=devOf(sm),maxDev=Math.max(...range(dev).map(Math.abs)),maxDevAfter=maxDev,devCurve=null;
  const recoveryFloor=plan.energyRecovery?Math.min(Lstart,Lend)-3:-Infinity;
  const correctionOf=levels=>devOf(levels).map((d,i)=>i*hop<plan.Lo?Math.min(d,levels[i]-recoveryFloor):d);
  if(maxDev>CONFIG.loudnessComp.thresholdLU||plan.energyRecovery&&range(sm).some(x=>x<recoveryFloor)){
    const nC=Math.ceil(T*50)+1,curve=new Float32Array(nC).fill(1);
    // Correction progressive et cumulative, bornée, en gardant uniquement les rendus améliorés.
    for(let pass=0,levels=sm;pass<(plan.energyRecovery?3:2);pass++){
      const correction=correctionOf(levels),candidate=new Float32Array(nC);
      for(let i=0;i<nC;i++){
        const t=i/50,j=clamp(t/hop,0,nn-1),k=Math.floor(j),q=j-k;
        const d=correction[k]*(1-q)+correction[Math.min(k+1,nn-1)]*q;
        const taper=clamp(Math.min(t/1,(T-t)/1.5));
        const total=compensationDb(20*Math.log10(curve[i]),d,taper,inZ(k)||inZ(Math.min(k+1,nn-1)),!!plan.energyRecovery,pass===1&&!!plan.djEntry);
        candidate[i]=10**(total/20);
      }
      const trial=await rend({curve:candidate,dur:T});
      const l1=await ml(trial),levels1=smoothDb(l1.momentary,W),dev1=devOf(levels1),err=Math.max(...range(dev1).map(Math.abs));
      const deficit=x=>plan.energyRecovery?Math.max(0,...range(x).map(v=>recoveryFloor-v)):0;
      if(!Number.isFinite(err)||err+deficit(levels1)>=maxDevAfter+deficit(levels))break;
      mixBuf=trial;curve.set(candidate);dev=dev1;levels=levels1;maxDevAfter=err;devCurve=dev1.filter((_,i)=>i%10===0).map(v=>+v.toFixed(1));
      if(err<=CONFIG.loudnessComp.thresholdLU&&deficit(levels)<=1)break;
    }
  }
  // limiteur : plafond −1 dBFS, puis mesure du pic réel
  {const x=arrays(mixBuf),r=await engine.call({op:'limit',sr,L:x.L,R:x.R,ceil:0.891},[x.L.buffer,x.R.buffer]);
   const nb=ctx.createBuffer(2,r.L.length,sr);nb.getChannelData(0).set(r.L);nb.getChannelData(1).set(r.R);mixBuf=nb;limitedDb=r.maxReductionDb}
  // creux d'énergie : le mélange final (lissé sur 3 s) ne doit pas rester plus de 2 s à plus de 6 dB sous le plus faible des deux niveaux
  // de référence : le sortant au début du clip et l'entrant à la fin. Les coupes et le gros cut voulus (avec la marge du lissage) ne comptent pas.
  // Mesuré sur un enregistrement de l'iPhone : un trou de 8 à 13 dB pendant 5 s faisait retomber toute l'énergie au milieu d'une transition ;
  // la relance (−4 à −5 dB pendant la partie batterie + voix) reste sous ce seuil.
  let holeDb=0,holeSec=0,holeAt=0;
  if(natArr){const lf=await ml(mixBuf),sf=smoothDb(lf.momentary,W);maxDevAfter=Math.max(...range(devOf(sf)).map(Math.abs));const n2=sf.length,base=Math.min(sf[Math.min(n2-1,W)],sf[Math.max(0,n2-W-2)]),lim=Math.min(n2-W-1,Math.ceil((plan.Lo+1.5)/hop));
    const vw=[...(plan.cuts||[]).map(x=>[x.t0,x.t1]),...(plan.vox&&plan.vox.script==='drop'?[[plan.vox.tCut,plan.vox.Lo]]:[])].map(([a,b])=>[a-W*hop-0.1,b+W*hop+0.1]);
    let run=0;
    for(let i=W;i<lim;i++){const t=i*hop;if(vw.some(([a,b])=>t>=a&&t<=b)){run=0;continue}const d=base-sf[i];if(d>CONFIG.verify.maxHoleDb){run++;holeDb=Math.max(holeDb,d);if(run*hop>holeSec){holeSec=run*hop;holeAt=t-holeSec}}else run=0}}
  // mesures sur les pistes isolées : une seule basse, descente du spectre
  check();const soloA=await renderGraph({sr,plan,decks,solo:'A'});check();const soloB=await renderGraph({sr,plan,decks,solo:'B'});check();
  const sa=arrays(soloA),sb=arrays(soloB);
  const stems=(await engine.call({op:'stems',A:sa,B:sb,sr,Lo:plan.Lo},[sa.L.buffer,sa.R.buffer,sb.L.buffer,sb.R.buffer])).report;
  // tempo de B dans le recouvrement (mesuré sur le signal étiré)
  let tempoMeasured=null;
  const spanSec=plan.Lo+plan.holdBars*plan.barSec;
  if(plan.align&&spanSec>=8){
    const n=Math.round(spanSec*sr),sl=Bclip.getChannelData(0).slice(0,n),sr2=Bclip.getChannelData(1).slice(0,n);
    const r=await engine.call({op:'tempo',sr,L:sl,R:sr2},[sl.buffer,sr2.buffer]);tempoMeasured={beatBPM:r.beatBPM,pulseBPM:r.pulseBPM,conf:r.conf};
  }
  const al=prep.align,tgt=plan.align&&plan.overlapBars>0&&plan.Lo>0?240*plan.overlapBars/plan.Lo:(plan.aRate?plan.aRate.tempo:plan.tempo.tA); // tempo commun réellement joué pendant le recouvrement
  const reErrPct=tempoMeasured?octaveTempoError(tempoMeasured.beatBPM,tgt):null; // Seules les octaves rythmiques sont équivalentes ; jamais un 3:2.
  // erreur de tempo « par dérive » : écart de calage kick/clap entre les deux moitiés du recouvrement, rapporté à sa durée (A est à son tempo natif)
  const driftErrPct=(al.ok&&plan.align)?Math.abs(((al.afterSecondMs??al.secondHalfMs)-(al.afterFirstMs??al.firstHalfMs))/1000)/(plan.Lo/2)*100:null;
  const tempoErrPct=driftErrPct!=null?driftErrPct:reErrPct;
  const v={durationSec:+T.toFixed(2),
    align:{trimPpm:Math.round(trim*1e6),measured:!!al.ok,beforeMs:+al.beforeMs.toFixed(1),afterMs:+al.afterMs.toFixed(1),firstHalfMs:+(al.afterFirstMs??al.firstHalfMs).toFixed(1),secondHalfMs:+(al.afterSecondMs??al.secondHalfMs).toFixed(1),corr:+al.r.toFixed(2),joinCorr:al.joinCorr??null,phaseWindows:al.windows||[],maxResidualMs:+rhythmicResidual(al).toFixed(1)},
    tempo:{targetBPM:+tgt.toFixed(2),measuredBPM:tempoMeasured?+tempoMeasured.beatBPM.toFixed(2):null,errPct:tempoErrPct==null?null:+tempoErrPct.toFixed(3),errReanalysisPct:reErrPct==null?null:+reErrPct.toFixed(2),nativeBPM:+plan.tempo.tB.toFixed(2)},
    stems,loudness:{startLU:+Lstart.toFixed(1),endLU:+Lend.toFixed(1),maxDevBeforeLU:+maxDev.toFixed(2),maxDevAfterLU:+maxDevAfter.toFixed(2),devCurve,stemBreakLU:+stemBreakLU.toFixed(1)},truePeakDb:null,limiterMaxReductionDb:limitedDb,buildMs:Math.round(performance.now()-t0)};
  const V=CONFIG.verify;
  if(plan.fixedAutoMix)viol.push(...autoMixContractViolations(plan));
  const maxAutoGain=Math.max(...plan.automation.filter(x=>/\.(gain|gLow|gMid|gHigh)$/.test(x.target)).flatMap(x=>x.points.map(q=>q.v)));
  v.maxEqGain=+maxAutoGain.toFixed(3);v.energyHole={db:+holeDb.toFixed(1),sec:+holeSec.toFixed(1),at:+holeAt.toFixed(1)};
  if(maxAutoGain>1.0001)viol.push('Un gain d\'égalisation dépasse 1 (boost) : '+maxAutoGain.toFixed(2));
  if(T>CONFIG.maxTransitionSec+.01)viol.push('Durée au-dessus de '+CONFIG.maxTransitionSec+' s');
  if(T<CONFIG.minTransitionSec)viol.push('Durée sous '+CONFIG.minTransitionSec+' s');
  if((opts.requireMeasuredAlign||plan.route?.kind==='guarded')&&plan.align&&!v.align.measured)viol.push('Calage du raccord non mesurable');
  if(v.align.measured&&![v.align.afterMs,v.align.firstHalfMs,v.align.secondHalfMs,v.align.corr].every(Number.isFinite))viol.push('Calage non fini');
  if(v.align.measured&&rhythmicResidual(al)>V.maxAlignMs)viol.push('Calage '+v.align.firstHalfMs+' / '+v.align.secondHalfMs+' ms (écart max '+v.align.maxResidualMs+' ms > '+V.maxAlignMs+' ms)');
  if(stems.bassOverlapSec>V.maxBassOverlapSec&&!plan.allowBassOverlap)viol.push('Deux basses simultanées pendant '+stems.bassOverlapSec+' s');
  const maxDevLU=decks.stems?V.maxLoudnessDevLUStems:V.maxLoudnessDevLU; // pistes : écart au plan (estimation de l'énergie des pistes, d'où un peu plus de marge)
  if(holeSec>=V.maxHoleSec)viol.push('Creux d\'énergie de '+holeDb.toFixed(1)+' dB pendant '+holeSec.toFixed(1)+' s (à '+holeAt.toFixed(1)+' s)');
  if(stemBreakLU>V.maxStemBreakLU)viol.push('Pause des pistes trop creuse ('+stemBreakLU.toFixed(1)+' LU)');
  if(maxDevAfter>maxDevLU)viol.push('Variation de volume de '+maxDevAfter.toFixed(1)+' LU');
  if(tempoErrPct!=null&&!Number.isFinite(tempoErrPct))viol.push('Tempo non fini');
  if(tempoErrPct!=null&&tempoErrPct>V.maxTempoErrPct)viol.push('Tempo de B mesuré à '+tempoErrPct.toFixed(2)+' % de la cible');
  if(reErrPct!=null&&spanSec>=18&&reErrPct>1.5&&(!al.ok||!Number.isFinite(driftErrPct)||driftErrPct>V.maxTempoErrPct||!(tempoMeasured.conf<.55)))viol.push('Réanalyse du tempo de B : '+reErrPct.toFixed(2)+' % d’écart');
  v.violations=viol;
  // rampe du sortant placée devant le clip vérifié (A seul, même gain que sa lecture native)
  if(Aprep&&Aprep.off>0){
    const off=Aprep.off,gA=plan.gains.A,pL=new Float32Array(off),pR=new Float32Array(off);
    if(decks.Alead&&decks.Alead.L.length===off){pL.set(decks.Alead.L);pR.set(decks.Alead.R)} // sortie travaillée (gain déjà appliqué par la platine)
    else for(let i=0;i<off;i++){pL[i]=Aprep.L[i]*gA;pR[i]=Aprep.R[i]*gA}
    const lr=await engine.call({op:'limit',sr,L:pL,R:pR,ceil:0.891},[pL.buffer,pR.buffer]);
    const full=ctx.createBuffer(2,off+mixBuf.length,sr);full.getChannelData(0).set(lr.L);full.getChannelData(1).set(lr.R);full.getChannelData(0).set(mixBuf.getChannelData(0),off);full.getChannelData(1).set(mixBuf.getChannelData(1),off);
    mixBuf=full;
  }
  // Raccord d'entrée exact : la rampe et le limiteur peuvent modifier le
  // début du clip. Restaurer l'attaque native avec un fondu court.
  {const X=Math.min(mixBuf.length,Math.round(.03*sr)),r=Math.round((plan.clipStart??plan.exit.time)*sr),gA=plan.gains.A;
   for(let c=0;c<2;c++){const y=mixBuf.getChannelData(c),x=A.buffer.getChannelData(Math.min(c,A.buffer.numberOfChannels-1));
     for(let j=0;j<X;j++){const k=r+j;if(k<0||k>=x.length)continue;const w=.5-.5*Math.cos(Math.PI*j/Math.max(1,X-1));y[j]=x[k]*gA*(1-w)+y[j]*w}}}
  // raccord de sortie exact : les 30 dernières ms du clip glissent vers le titre B natif tel que la lecture le reprendra (même échantillon, même gain),
  // quelles que soient les petites différences laissées par l'étirement, les effets ou le limiteur
  {const X=Math.round(0.03*sr),r=Math.round(resume*sr),gB=plan.gains.B,N=mixBuf.length;
   for(let c=0;c<2;c++){const y=mixBuf.getChannelData(c),x=B.buffer.getChannelData(Math.min(c,B.buffer.numberOfChannels-1));
     for(let j=0;j<X;j++){const i=N-X+j,k=r-X+j;if(i<0||k<0||k>=x.length)continue;const w=0.5-0.5*Math.cos(Math.PI*(j+1)/X);y[i]=y[i]*(1-w)+x[k]*gB*w}}}
  // Le clip réellement livré inclut la rampe et les 30 ms de raccord natif.
  // Une crête ou un NaN ajouté après le limiteur invalide également le rendu.
  let finalPeak=0;
  // Only transfer disposable copies. Playback buffers must stay attached.
  for(let ch=0;ch<mixBuf.numberOfChannels;ch++){
    const data=mixBuf.getChannelData(ch).slice();
    const result=await engine.call({op:'peak',data},[data.buffer]);
    finalPeak=Math.max(finalPeak,result.peak);
  }
  v.truePeakDb=Number.isFinite(finalPeak)?+(20*Math.log10(Math.max(finalPeak,1e-9))).toFixed(2):null;
  if(!Number.isFinite(finalPeak))viol.push('Signal audio non fini');
  else if(finalPeak>PEAK_CEILING*10**(.05/20))viol.push('Crête inter-échantillons au-dessus du plafond : '+v.truePeakDb+' dBTP estimés');
  if(![maxDevAfter,holeDb,holeSec,stemBreakLU].every(Number.isFinite))viol.push('Mesures audio non finies');
  v.passed=!viol.length;
  const vx=plan.vox,f2=x=>+x.toFixed(2);
  const effects=decks.stems&&vx&&(vx.script||vx.smoothMix)?plan.effects:decks.stems&&vx?[...(plan.effects||[]).filter(e=>e.type!=='midSwap'),
    {type:'voxOut',start:f2((vx.tVa??vx.Tm)-(vx.beat||0.5)),end:f2(vx.tVa??vx.Tm)},
    ...(vx.tP!=null?[{type:'percBreak',start:f2(vx.tP),end:f2(vx.tC)}]:vx.clash?[{type:'melCut',start:f2(vx.Tm),end:f2(vx.Tm+0.03)}]:[{type:'melX',start:f2(vx.Tm-vx.r),end:f2(vx.Tm+vx.r)}]),
    {type:'stemCut',start:f2(vx.tC),end:f2(vx.tC+0.02)},
    {type:'voxIn',start:f2(vx.tVb??vx.Tm),end:f2((vx.tVb??vx.Tm)+(vx.beat||0.5))}].sort((a,b)=>a.start-b.start):plan.effects;
  return {buffer:mixBuf,resume,plan:{...plan,advanceSec:(prep.advSamples||0)/sr,inputSpan:integrate(effectivePoints,plan.T),rate:{...plan.rate,points:effectivePoints,overlap:effectivePoints[0][1]},effects,verifier:v,stemsUsed:decks.stems,stemsMs:decks.stems?sepMs:null,stemView:decks.view||null},T};
}
/* Essaie les plans dans l'ordre et joue le premier qui passe la vérification.
   - un échec de calage ou de tempo tient au point de mix (même étirement pour toutes les techniques) : les autres plans au même point sont sautés ;
   - au-delà du budget de calcul, seuls les plans sans étirement (écho, cut…) sont encore essayés ;
   - si aucun rendu ne passe, conserver le meilleur raccord mesuré avec seules réserves de niveau ; sinon aucune transition n'est jouée (l'appelant enchaîne sans mélange). */
function stemNote(P){
  const v=P.vox,f=x=>(x/1000).toFixed(1).replace('.',','),head='Séparation IA (expérimental) : voix, batterie, basse et autres instruments séparés en '+f(P.stemsMs)+' s ; ';
  if(v?.smoothMix)return head+'fondu des voix et balayage progressif, sans couper net les graves.';
  if(v&&v.script==='vocal')return head+'voix de l\'entrant en avance : le sortant passe en instrumental (sa voix s\'éteint en fin de phrase), puis '+(v.bLead==='vocals'?'la voix de l\'entrant arrive seule sur l\'attaque réelle de sa phrase, ':'faute de voix à cet endroit, '+(v.bLead==='drums'?'sa batterie':'ses mélodies')+' s\'annoncent seules, ')+(v.clash?'par-dessus la seule batterie du sortant (mélodies et basse coupées, tonalités éloignées)':'par-dessus l\'instrumental du sortant')+' ; tout l\'entrant tombe sur le temps fort. Voix résiduelle atténuée par un égaliseur dynamique.';
  if(v&&v.script==='drop')return head+'dépouillement par pistes : les mélodies du sortant partent, puis sa basse ; '+(v.keepVox===false?'il garde sa batterie et une partie de ses mélodies (presque pas de voix à cet endroit)':v.keepOther>0.05?'il garde sa batterie, sa voix et un peu de ses mélodies pour ne pas creuser l\'énergie':'il ne garde que sa batterie et sa voix')+
    ' ; l\'entrant s\'annonce par '+(v.bRun==='drums'?'sa batterie seule':'ses mélodies seules')+' (filtrées), sans voix ni basse ; cut, puis ses 4 pistes repartent ensemble sur le temps fort. Voix résiduelle de l\'entrant atténuée par un égaliseur dynamique.';
  return head+'transition par pistes : le sortant passe en instrumental (sa voix part avant l\'arrivée de l\'entrant) ; la batterie de l\'entrant arrive en avance, sans le grave du kick ; '+(v&&v.tP!=null?'puis percussions seules pendant '+((v.tC-v.tP)/P.barSec>0.99?'une mesure':'deux temps')+' (mélodies et basses coupées, tonalités éloignées) ; batterie et basse du sortant coupées net, l\'entrant prend la main avec sa voix':'la voix de l\'entrant arrive au milieu, sur l\'instrumental du sortant, les mélodies se croisent ; batterie et basse du sortant coupées net sur l\'échange')+' ; filtres et sortie travaillée conservés.'+(v&&(v.phraseA||v.phraseB)?' Voix coupée en fin de phrase et voix de l\'entrant lancée en début de phrase (repérées sur la piste voix).':'')+' Voix résiduelle atténuée par un égaliseur dynamique (médiums baissés là où la voix a été retirée).';
}
async function buildStems(ctx,engine,A,B,p,opts){
  let r2=await buildTransition(ctx,engine,A,B,p,opts);
  const loudOnly=x=>x.plan.stemsUsed&&!x.plan.verifier.passed&&x.plan.verifier.violations.every(m=>/^(Pause des pistes|Variation de volume)/.test(m));
  if(loudOnly(r2)&&p.vox&&p.vox.tP!=null){const first=r2.plan.verifier.violations.join(' ; ');
    const r3=await buildTransition(ctx,engine,A,B,{...p,vox:{...p.vox,tP:null,tVb:+Math.max(p.vox.tC,p.vox.Tm).toFixed(4)}},opts);
    r3.plan.stemsRetry='sans percussions seules ('+first+')';if(r3.plan.verifier.passed||!r3.plan.stemsUsed)return r3}
  return r2;
}
// Try the moving crossover as a separate verified rendering, retaining the original plan as recovery.
export function crossedSweepVariant(p){
  if(p.fixedAutoMix||!p.align||p.fallback||!['natural','guarded'].includes(p.route?.kind)||p.harmony?.tier==='clash'||p.Lo<18||p.Lo>30||p.vox||p.loop||p.doubleDrop||!['bass-down','filter-blend','blend-eq','long-blend'].includes(p.technique))return null;
  const swap=Math.round(p.Lo*.8/p.beatSec)*p.beatSec;
  const curves=continuousSpectralSweep(p.Lo,swap,p.beatSec);
  const automation=p.automation.filter(o=>! /^(A|B)\.(gain|hpfHz|lpfHz|gLow|gMid|gHigh|gMidBase|echoSend)$/.test(o.target)).concat(curves);
  const effects=p.effects.filter(e=>['tempoBack'].includes(e.type)).concat([{type:'lowpassOut',start:0,end:p.Lo,floorHz:25},{type:'highpassIn',start:0,end:p.Lo},{type:'bass',start:swap-p.beatSec*.25,end:swap+p.beatSec*.25}]);
  const allowed=new Set(['gater','cut','roll','scratch','spinback','brake']);
  const djSequence=(p.djSequence||[]).filter(g=>allowed.has(g.type)&&g.start>=0&&g.start+g.duration<=swap-p.beatSec*.25);
  for(const g of djSequence)effects.push({type:'djGesture',start:g.start,end:g.start+g.duration,gesture:g.type});
  return {...p,crossedSweep:true,automation,effects,bands:false,lead:null,djFx:djSequence.at(-1)||null,djSequence,cuts:[],explanation:['Balayage croisé synchronisé : passe-bas sortant et passe-haut entrant de 20 kHz vers 25 Hz.', 'Les graves entrent en dernier, après le raccord rythmique.']};
}
// Repli musical : même grille et même étirement, sans empilement de filtres ni coupes.
export function energyRecoveryVariant(p){
  if(!p.align||p.energyRecovery||p.fallback||!p.route||p.route.kind==='separate'||p.harmony?.tier==='clash'||p.loop||p.vox||p.doubleDrop||p.bDelay)return null;
  const L=p.Lo,beat=p.beatSec;
  if(!(L>=10&&beat>0))return null;
  const swap=clamp(Math.round(L/2/beat)*beat,beat,L-beat),half=Math.min(.10,beat/4);
  const automation=[];
  for(const side of ['A','B']){
    const a=side==='A';
    automation.push({target:side+'.gain',points:[Pt(0,1),Pt(L-.02,1),Pt(L,a?0:1)]});
    for(const band of ['gMid','gHigh']){
      const points=Array.from({length:101},(_,i)=>Pt(L*i/100,Math.sqrt(a?1-i/100:i/100)));
      automation.push({target:side+'.'+band,points});
    }
    automation.push({target:side+'.gLow',points:[Pt(0,a?1:0),Pt(swap-half,a?1:0),Pt(swap+half,a?0:1),Pt(L,a?0:1)]});
  }
  const effects=[...p.effects.filter(e=>e.type==='tempoBack'),{type:'bass',start:swap-half,end:swap+half}];
  let lead=null;
  if(p.fixedAutoMix){
    lead=applyFixedSweep(automation,effects,L,p.technique,p.sweepProfile??0,true,beat,{preSec:p.preSec,cues:p.sweepCues});
    for(const g of p.djSequence)effects.push({type:'djGesture',start:g.start,end:g.start+g.duration,gesture:g.type});
  }
  return {...p,energyRecovery:true,djEntry:null,crossedSweep:false,technique:p.technique||'filter-blend',automation,bands:!p.fixedAutoMix,bandsHz:BANDS_HZ,
    effects,
    lead,djFx:p.fixedAutoMix?p.djFx:null,djSequence:p.fixedAutoMix?p.djSequence:[],cuts:[],dynZone:null,refSwitch:null,allowBassOverlap:false,
    explanation:[p.fixedAutoMix?'Raccord BPM conservé : balayage complet et transfert progressif du volume et des graves.':'Raccord BPM conservé : échange des graves sur un temps et fondu des autres fréquences à puissance constante, sans filtres cumulés.']};
}
// L'énergie est mesurée sur les extraits effectivement calés, avant les filtres.
export function adaptRecoveryEnergy(p,aL,aR,offset,bL,bR,sr){
  const L=p.Lo,beat=p.beatSec,n=100;
  const power=(l,r,start,t,gain)=>{
    const from=Math.max(0,start+Math.floor((t-.75)*sr)),to=Math.min(l.length,r.length,start+Math.ceil((t+.75)*sr));
    let sum=0,count=0;
    for(let i=from;i<to;i+=16){sum+=l[i]*l[i]+r[i]*r[i];count++}
    return Math.max(1e-12,count?sum/count*.5*gain*gain:0);
  };
  const weights=Array.from({length:n+1},(_,i)=>{
    const q=i/n,t=L*q,a=power(aL,aR,offset,t,p.gains?.A??1),b=power(bL,bR,0,t,p.gains?.B??1);
    return clamp(q+clamp(10*Math.log10(b/a)/18,-.32,.32)*4*q*(1-q));
  });
  // Un seul mouvement de fader : pas de pompage sur les silences entre deux temps.
  for(let i=1;i<=n;i++)weights[i]=Math.max(weights[i-1],weights[i]);
  weights[0]=0;weights[n]=1;
  const j=weights.findIndex(x=>x>=.5),swap=clamp(Math.round(L*j/n/beat)*beat,beat,L-beat),half=Math.min(.10,beat/4);
  const automation=p.automation.map(o=>{
    if(!/^[AB]\.g(Low|Mid|High)$/.test(o.target))return o;
    const a=o.target.startsWith('A');
    if(o.target.endsWith('gLow'))return {...o,points:[Pt(0,a?1:0),Pt(swap-half,a?1:0),Pt(swap+half,a?0:1),Pt(L,a?0:1)]};
    return {...o,points:weights.map((q,i)=>Pt(L*i/n,Math.sqrt(a?1-q:q)))};
  });
  const effects=p.effects.map(e=>e.type==='bass'?{...e,start:swap-half,end:swap+half}:e);
  // Un creux mesuré après calage prime sur les indices de l’analyse.
  const preferredSwap=clamp(swap+L*.06,L*.55,L*.72);
  const conflict=p.sweepCues?.bass!=null&&Math.abs(p.sweepCues.bass-(preferredSwap+L*.10))>L*.10;
  const cues=conflict?(p.sweepCues.mid?{mid:p.sweepCues.mid}:null):p.sweepCues;
  const lead=p.fixedAutoMix?applyFixedSweep(automation,effects,L,p.technique,p.sweepProfile??0,true,beat,{preSec:p.preSec,preferredSwap,cues}):p.lead;
  return {...p,automation,effects,lead,...(p.sweepCues?{sweepCues:cues}:{}),
    explanation:[...p.explanation,'Le transfert des fréquences suit le niveau mesuré sur les deux titres calés.']};
}
// Un défaut de qualité de niveau n'annule pas un calage réellement vérifié.
// Ne jamais retenir un problème de tempo, de basses simultanées, de crête ou de signal invalide.
export function synchronizedReserveScore(p){
  const v=p?.verifier;
  if(p?.fixedAutoMix&&autoMixContractViolations(p).length||!p?.align||v?.passed||!v?.align?.measured||!v.violations?.length||
    !v.violations.every(x=>/^(Creux d'énergie|Variation de volume)/.test(x))||
    ![v.align.afterMs,v.align.firstHalfMs,v.align.secondHalfMs].every(x=>Number.isFinite(x)&&Math.abs(x)<=CONFIG.verify.maxAlignMs)||
    (Number.isFinite(v.align.maxResidualMs)&&v.align.maxResidualMs>CONFIG.verify.maxAlignMs)||
    !Number.isFinite(v.tempo?.errPct)||v.tempo.errPct>CONFIG.verify.maxTempoErrPct||
    !Number.isFinite(v.truePeakDb)||v.truePeakDb>-.95||
    !Number.isFinite(v.stems?.bassOverlapSec)||v.stems.bassOverlapSec>CONFIG.verify.maxBassOverlapSec||
    !Number.isFinite(v.loudness?.maxDevAfterLU)||!Number.isFinite(v.energyHole?.sec)||!Number.isFinite(v.energyHole?.db))return Infinity;
  return v.loudness.maxDevAfterLU+v.energyHole.sec*2+Math.max(0,v.energyHole.db-CONFIG.verify.maxHoleDb);
}
// Un écart de phase modéré peut rester audible, mais ne justifie pas une coupure.
// Ne jamais assimiler cette réserve à une validation du calage à 10 ms.
export function continuityReserveScore(p){
  const v=p?.verifier,a=v?.align,ms=Math.max(...[a?.afterMs,a?.firstHalfMs,a?.secondHalfMs,a?.maxResidualMs].map(Math.abs));
  const tolerance=Math.min(50,(p?.beatSec||.5)*120);
  if(!p?.align||!a?.measured||!Number.isFinite(ms)||ms>tolerance||
     !Number.isFinite(v.tempo?.errPct)||v.tempo.errPct>CONFIG.verify.maxTempoErrPct||
     !Number.isFinite(v.truePeakDb)||v.truePeakDb>-.95||
     !Number.isFinite(v.stems?.bassOverlapSec)||v.stems.bassOverlapSec>CONFIG.verify.maxBassOverlapSec||
     !Number.isFinite(v.loudness?.maxDevAfterLU)||!Number.isFinite(v.energyHole?.sec)||!Number.isFinite(v.energyHole?.db)||
     !v.violations?.every(x=>/^(Calage -?\d|Creux d'énergie|Variation de volume)/.test(x))||
     (p.fixedAutoMix&&autoMixContractViolations(p).length))return Infinity;
  return ms+v.loudness.maxDevAfterLU+v.energyHole.sec*2;
}

// Secours musical local lorsque la grille ou le rendu synchronisé est indisponible.
// Le panneau indique explicitement que les tempos natifs sont conservés.
export function buildContinuityMix(ctx,A,B,opts={}){
  const check=opts.check||(()=>{});check();
  const sr=ctx.sampleRate,t0=performance.now(),a=A.analysis||{},b=B.analysis||{};
  if(A.buffer.sampleRate!==sr||B.buffer.sampleRate!==sr)throw Error('Fréquences audio incompatibles');
  const minStart=Math.max(0,opts.minStart||0);
  const endA=Math.min(A.buffer.duration,a.audible?.end>minStart+.25?a.audible.end:A.buffer.duration);
  const endB=Math.min(B.buffer.duration,b.audible?.end>0?b.audible.end:B.buffer.duration);
  let entry=Math.max(0,Math.min(b.audible?.start||0,endB-.35));
  // Vérifier le silence numérique si les métadonnées sont incomplètes.
  // Garder 20 ms de marge pour ne jamais rogner l'attaque initiale.
  const left=B.buffer.getChannelData(0),right=B.buffer.getChannelData(Math.min(1,B.buffer.numberOfChannels-1));
  const start=Math.round(entry*sr),stop=Math.min(left.length,Math.floor(endB*sr));
  let first=start;
  while(first<stop&&Math.abs(left[first])<1/65536&&Math.abs(right[first])<1/65536)first++;
  if(first-start>.1*sr&&first<stop-.35*sr)entry=(first-Math.round(.02*sr))/sr;
  const available=Math.min(endA-minStart,endB-entry-.1);
  if(available<.25)throw Error('Recouvrement audio insuffisant');
  const bpmA=a.grid?.beatBPM,bpmB=b.grid?.beatBPM,beat=Number.isFinite(bpmA)&&bpmA>0?60/bpmA:.5;
  const ratio=Number.isFinite(bpmA)&&bpmA>0&&Number.isFinite(bpmB)&&bpmB>0?bpmA/bpmB:1;
  // Un tempo double ou moitié ne justifie pas un fondu natif plus long.
  const equivalent=ratio/2**Math.round(Math.log2(ratio));
  const P=Math.min(2.5,Math.max(0,(available-.25)*.15)),L=Math.min(autoMixTargetDuration(equivalent,opts.intensity),available-P);
  const clipStart=Math.floor((endA-L-P)*sr)/sr,offset=Math.round(clipStart*sr),leadN=Math.round(P*sr),n=Math.floor(L*sr),T=n/sr,preSec=leadN/sr,exit=clipStart+preSec,entryN=Math.round(entry*sr);
  const seed=(A.name||'A')+'|'+(B.name||'B');
  const sweepProfile=chooseSweepProfile('filter-blend',seed,{},opts.recentProfiles,{clash:harmony(a,b).tier==='clash'});
  const automation=[],effects=[],lead=applyFixedSweep(automation,effects,T,'filter-blend',sweepProfile,true,beat,{preSec});
  const beatTimes=Array.from((a.grid?.beats||[]).filter(t=>t>=exit&&t<=exit+T),t=>t-exit);
  // Le raccord natif peut commencer entre deux temps. L’indice zéro marque
  // le début du clip, les gestes utilisent les temps mesurés à partir de l’indice 1.
  if(beatTimes.length>=4&&beatTimes[0]>0)beatTimes.unshift(0);
  const djSequence=opts.vocalOnly?[]:planDjSequence({required:true,align:true,source:a,sourceTime:exit,Lo:T,beatSec:beat,beatTimes:beatTimes.length>=4?beatTimes:undefined,seed,recentPairs:opts.recentGesturePairs,mode:opts.djFxMode||'auto'});
  for(const g of djSequence)effects.push({type:'djGesture',start:g.start,end:g.start+g.duration,gesture:g.type,mode:g.mode});
  const gains={A:normGain(a),B:normGain(b)},hz=200,full=preSec+T;
  const cv=(side,target)=>sampleCurve(automation.find(x=>x.target===side+'.'+target).points,T,hz);
  const joint=(target,first)=>sampleCurve([...first,...automation.find(x=>x.target==='A.'+target).points.map(p=>({...p,t:p.t+preSec}))],full,hz);
  const src=(buf,c,from,len)=>buf.getChannelData(Math.min(c,buf.numberOfChannels-1)).slice(from,from+len);
  let raw={L:src(A.buffer,0,offset,leadN+n),R:src(A.buffer,1,offset,leadN+n)};
  for(const g of djSequence)raw=applyDjEffect(raw.L,raw.R,sr,{...g,start:g.start+preSec});
  const Aout=spectralDeck(raw.L,raw.R,sr,{lpfHz:joint('lpfHz',lead.curves[0].points),gain:joint('gain',[Pt(0,1),Pt(preSec,1)])},hz,gains.A,'A',leadN);
  const Bout=spectralDeck(src(B.buffer,0,entryN,n),src(B.buffer,1,entryN,n),sr,{hpfHz:cv('B','hpfHz'),gain:cv('B','gain')},hz,gains.B,'B');
  check();
  for(let i=0;i<n;i++){Aout.L[leadN+i]+=Bout.L[i];Aout.R[leadN+i]+=Bout.R[i]}
  const reduction=limit(Aout.L,Aout.R,sr,PEAK_CEILING),buffer=ctx.createBuffer(2,leadN+n,sr);
  const resume=(entryN+n)/sr,edge=Math.min(Math.round(.03*sr),Math.floor((leadN+n)/2));
  for(let c=0;c<2;c++){
    const y=c?Aout.R:Aout.L,x=A.buffer.getChannelData(Math.min(c,A.buffer.numberOfChannels-1)),z=B.buffer.getChannelData(Math.min(c,B.buffer.numberOfChannels-1));
    for(let i=0;i<edge;i++){const w=.5-.5*Math.cos(Math.PI*i/Math.max(1,edge-1)),j=y.length-edge+i;
      y[i]=x[offset+i]*gains.A*(1-w)+y[i]*w;
      y[j]=y[j]*(1-w)+z[entryN+n-edge+i]*gains.B*w;
    }
    buffer.getChannelData(c).set(y);
  }
  let peak=bufferTruePeak(buffer);
  if(!Number.isFinite(peak))throw Error('Raccord de secours : signal non fini');
  if(peak>PEAK_CEILING*10**(.05/20)){limit(buffer.getChannelData(0),buffer.getChannelData(1),sr,PEAK_CEILING);peak=bufferTruePeak(buffer)}
  if(!Number.isFinite(peak)||peak>PEAK_CEILING*10**(.05/20))throw Error('Raccord de secours : crête audio non sûre');
  const verifier={passed:false,acceptedWithWarnings:true,align:{measured:false,beforeMs:null},tempo:{errPct:null},stems:{bassOverlapSec:null},loudness:{maxDevAfterLU:null,maxDevBeforeLU:null},truePeakDb:20*Math.log10(Math.max(peak,1e-9)),limiterMaxReductionDb:-20*Math.log10(Math.max(reduction,1e-9)),buildMs:Math.round(performance.now()-t0),violations:['Calage BPM non confirmé ; tempos natifs conservés.']};
  const plan={ok:true,continuity:'native',vocalOnly:!!opts.vocalOnly,fixedAutoMix:false,technique:'filter-blend',sweepProfile,sweepProfileName:SWEEP_PROFILES[sweepProfile].name,intensity:opts.intensity||'equilibre',align:false,tempo:{tA:bpmA||0,tB:bpmB||0,k:1,gapPct:0},harmony:harmony(a,b),exit:{time:exit,bar:0},entry:{time:entryN/sr,bar:0},clipStart,preSec,aRate:{rA:1,tempo:bpmA||0,preSrc:preSec},T,Lo:T,beatSec:beat,barSec:beat*4,overlapBars:0,holdBars:0,rampBars:0,inputSpan:T,rate:{points:[[0,1],[T,1]],overlap:1},advanceSec:0,bDelay:0,automation,effects,lead,gains,spectralSweep:true,bands:false,djSequence,djFx:djSequence.at(-1)||null,verifier,explanation:['AutoMix de secours : mélange progressif et balayage spectral, sans calage BPM confirmé.'],scores:{total:0}};
  return {buffer,resume,plan,T};
}

export function prioritizeMixAttempts(plans){
  const normal=plans.filter(p=>!p.fallback),fallback=plans.filter(p=>p.fallback);
  const aligned=normal.filter(p=>p.align),other=normal.filter(p=>!p.align);
  // Preserve the preferred technique first, then explore distinct rhythmic anchors before duplicates.
  const seen=new Set(),first=[],repeat=[];
  for(const p of aligned){const key=[p.exit.bar,p.entry.bar,p.overlapBars].join('|');(seen.has(key)?repeat:first).push(p);seen.add(key)}
  return [...first,...repeat,...other,...fallback];
}
// Stable priority: only verified rhythmic candidates with a feasible GrandMix window move forward.
export function grandMixGrid(track,at,plan,preview=false){
  const g=track?.grid,b=g?.beats;
  if(!g||(g.confidence??1)>=.5||!plan?.align||plan.continuity||!Number.isFinite(at)||!b?.length)return track;
  if(!preview&&!((plan.verifier?.passed||plan.verifier?.acceptedWithWarnings)&&plan.verifier.align?.measured))return track;
  // Confiance locale réservée à l'annonce. Ne jamais modifier l'analyse enregistrée.
  const beat=60/g.beatBPM;
  if(!Number.isFinite(beat)||beat<=0)return track;
  const i=b.findIndex(x=>x>=at-beat*.1);
  if(i<0||Math.abs(b[i]-at)>beat*.25)return track;
  const start=Math.max(0,i-16),end=Math.min(b.length-1,i+16);
  if(end-start<16)return track;
  const mean=(b[end]-b[start])/(end-start);
  if(!(Math.abs(mean/beat-1)<=.06))return track;
  let variance=0;
  for(let j=start;j<end;j++){
    const d=(b[j+1]-b[j])/mean-1;
    if(!Number.isFinite(d)||Math.abs(d)>.18)return track;
    variance+=d*d;
  }
  if(Math.sqrt(variance/(end-start))>.065)return track;
  return {...track,grid:{...g,confidence:.5}};
}
export function grandMixPriority(window){return window===true?1:window?.ok?(window.nb>=8?2:1):0}
export function preferGrandMixWindows(plans,feasible){
  if(typeof feasible!=='function')return plans;
  const buckets=[[],[],[]];
  for(const p of plans)buckets[p.align&&!p.fallback&&p.policy?.grandMix!==false?grandMixPriority(feasible(p)):0].push(p);
  return [...buckets[2],...buckets[1],...buckets[0]];
}
export async function buildBest(ctx,engine,A,B,plans,opts={}){
  const check=opts.check||(()=>{});check();
  const t0=performance.now(),budget=opts.budgetMs??CONFIG.buildBudgetMs,prepCache=new Map(),badPoints=new Set(),log=[];
  const cacheSet=prepCache.set.bind(prepCache);prepCache.set=(k,v)=>{cacheSet(k,v);while(prepCache.size>2)prepCache.delete(prepCache.keys().next().value);return prepCache};
  const pointOf=p=>[p.exit.bar,p.entry.bar,p.overlapBars,p.align?1:0,p.aRate?.rA,JSON.stringify(p.rate?.points)].join('|');
  const ordered=prioritizeMixAttempts((opts.requireAligned?plans.filter(p=>p.align):plans).filter(p=>!p.fixedAutoMix||!autoMixContractViolations(p).length));
  const variants=ordered.map(crossedSweepVariant).filter(Boolean).slice(0,3);
  const order=preferGrandMixWindows([...variants,...ordered],opts.grandMixFeasible);
  const recovered=new Set(),triedPoints=new Set();let reserve=null,reserveScore=Infinity,phaseReserve=null,phaseScore=Infinity;const phaseCandidates=[];
  for(let i=0;i<order.length;i++){
    const p=order[i];
    check();if(opts.allowContinuity&&opts.shouldYield?.())break;
    if(p.align&&badPoints.has(pointOf(p))){log.push({technique:p.technique,skipped:'même point de mix que le calage refusé'});continue}
    const elapsed=performance.now()-t0;
    if(p.align&&!p.energyRecovery&&log.length&&elapsed>budget&&(triedPoints.size>=4||elapsed>2*budget)){log.push({technique:p.technique,skipped:'budget de calcul écoulé'});continue}
    if(p.align)triedPoints.add(pointOf(p));
    let r;
    try{r=await buildTransition(ctx,engine,A,B,p,{...opts,prepCache,fastRejectPhase:!!opts.requireMeasuredAlign});check()}
    catch(e){check();
      if(e.phaseViolations){if(opts.allowContinuity&&Number.isFinite(e.phaseResidualMs))phaseCandidates.push({p,ms:e.phaseResidualMs});badPoints.add(pointOf(p));log.push({technique:p.technique,N:p.overlapBars,exitBar:p.exit.bar,entryBar:p.entry.bar,passed:false,violations:e.phaseViolations});}
      else log.push({technique:p.technique,exitBar:p.exit.bar,entryBar:p.entry.bar,passed:false,skipped:'Rendu indisponible : '+String(e?.message||e).slice(0,160)});
      continue
    }
    const v=r.plan.verifier;
    log.push({technique:p.technique,dominanceProfile:p.dominanceProfile,sweepProfile:p.sweepProfile,N:p.overlapBars,exitBar:p.exit.bar,entryBar:p.entry.bar,passed:v.passed,violations:v.violations});
    if(v.passed){if(p.fallback)r.plan.explanation=[...(r.plan.explanation||[]),'Repli après essais : '+log.slice(0,-1).map(x=>x.skipped||x.violations?.join(', ')).filter(Boolean).slice(0,4).join(' ; ')];r.plan.attempts=log.filter(x=>!x.skipped).length;r.plan.buildTotalMs=Math.round(performance.now()-t0);r.plan.attemptLog=log;
      // séparation IA (expérimental, administrateur) : même plan, rendu refait avec les 4 pistes ; en cas d'échec, la transition normale est gardée
      if(p.fixedAutoMix||p.spectralSweep||p.policy&&!p.policy.separate)return r;
      if(opts.separate&&opts.deferStems){
        // version avec séparation calculée APRÈS coup : la transition normale est programmée tout de suite, l'application
        // la remplace par la version séparée si celle-ci est prête à temps et passe la vérification
        const base=r;
        r.upgrade=async()=>{
          check();const r2=await buildStems(ctx,engine,A,B,base.plan,{...opts,lockClock:true,prepCache,stems:opts.separate});
          if(r2.plan.stemsUsed&&r2.plan.verifier.passed){Object.assign(r2.plan,{attempts:base.plan.attempts,attemptLog:log,buildTotalMs:base.plan.buildTotalMs});
            r2.plan.explanation=[...(r2.plan.explanation||[]),stemNote(r2.plan)];if(r2.plan.stemsRetry)r2.plan.explanation.push('Pistes IA : version '+r2.plan.stemsRetry+'.');return r2}
          base.plan.explanation=[...(base.plan.explanation||[]),r2.plan.stemsUsed?'Séparation IA non retenue : le rendu avec pistes séparées n\'a pas passé la vérification ('+(r2.plan.verifier.violations||[]).join(' ; ')+').':'Séparation IA non utilisée : les deux titres ne se superposent pas dans cette technique.'];
          return null};
        return r}
      if(opts.separate){
        try{const r2=await buildStems(ctx,engine,A,B,r.plan,{...opts,lockClock:true,prepCache,stems:opts.separate});
          if(r2.plan.stemsUsed&&r2.plan.verifier.passed){Object.assign(r2.plan,{attempts:r.plan.attempts,attemptLog:log,buildTotalMs:Math.round(performance.now()-t0)});
            r2.plan.explanation=[...(r2.plan.explanation||[]),stemNote(r2.plan)];if(r2.plan.stemsRetry)r2.plan.explanation.push('Pistes IA : version '+r2.plan.stemsRetry+'.');return r2}
          r.plan.explanation=[...(r.plan.explanation||[]),r2.plan.stemsUsed?'Séparation IA non retenue : le rendu avec pistes séparées n\'a pas passé la vérification ('+(r2.plan.verifier.violations||[]).join(' ; ')+').':'Séparation IA non utilisée : les deux titres ne se superposent pas dans cette technique.'];
        }catch(e){check();r.plan.explanation=[...(r.plan.explanation||[]),'Séparation IA indisponible : '+String(e&&e.message||e).slice(0,160)]}
      }
      return r}
    const score=synchronizedReserveScore(r.plan);
    if(score<reserveScore){
      let safe=true;
      for(let c=0;c<r.buffer.numberOfChannels&&safe;c++){
        const samples=r.buffer.getChannelData(c);
        for(let j=0;j<samples.length;j++)if(!Number.isFinite(samples[j])||Math.abs(samples[j])>1){safe=false;break}
      }
      if(safe){reserve=r;reserveScore=score;}
    }
    if(opts.allowContinuity){const s=continuityReserveScore(r.plan);if(s<phaseScore){phaseReserve=r;phaseScore=s}}
    if(v.violations.some(x=>/^Calage|^Tempo|^Réanalyse/.test(x)))badPoints.add(pointOf(p));
    else if(recovered.size<2&&!recovered.has(pointOf(p))&&v.violations.some(x=>/^(Creux d'énergie|Variation de volume|Deux basses)/.test(x))){
      const retry=energyRecoveryVariant(p);
      if(retry){recovered.add(pointOf(p));order.splice(i+1,0,retry);}
    }
  }
  if(reserve){
    const p=reserve.plan;
    p.verifier.acceptedWithWarnings=true;
    p.attempts=log.filter(x=>!x.skipped).length;p.buildTotalMs=Math.round(performance.now()-t0);p.attemptLog=log;
    p.explanation=[...(p.explanation||[]),'Raccord BPM vérifié et conservé : meilleur mélange disponible après correction. Réserve de niveau : '+p.verifier.violations.join(' ; ')+'.'];
    return reserve;
  }
  if(opts.allowContinuity){
    for(const {p,ms} of phaseCandidates.sort((a,b)=>a.ms-b.ms).slice(0,2)){
      if(opts.shouldYield?.())break;
      if(ms>Math.min(50,(p.beatSec||.5)*120)||ms>=phaseScore)continue;
      try{check();const r=await buildTransition(ctx,engine,A,B,p,{...opts,prepCache,fastRejectPhase:false});check();
        const s=r.plan.verifier.passed?0:continuityReserveScore(r.plan);
        if(s<phaseScore){phaseReserve=r;phaseScore=s}
      }catch(e){check()}
    }
    if(phaseReserve){
      const p=phaseReserve.plan;p.attemptLog=log;p.attempts=log.filter(x=>!x.skipped).length;p.buildTotalMs=Math.round(performance.now()-t0);
      if(!p.verifier.passed){p.continuity='phase-reserve';p.verifier.acceptedWithWarnings=true;p.explanation=[...p.explanation,'AutoMix conservé : tempo raccordé avec réserve de phase mesurée (objectif 10 ms).']}
      return phaseReserve;
    }
  }
  const e=new Error('Aucune des '+log.filter(x=>!x.skipped).length+' transitions essayées n\'a passé la vérification audio.');e.attemptLog=log;throw e;
}

export function viewCurve(plan,side,T,hz=100){
  // gain × bandes (une bande sans courbe compte pour 1 : le passage des voix ne règle que les médiums)
  const n=Math.ceil(T*hz)+1,gp=autoOf(plan,side+'.gain'),g=gp?sampleCurve(gp,T,hz):null;
  if(!plan.bands)return g||new Float32Array(n).fill(1);
  const w={gLow:0.5,gMid:0.3,gHigh:0.2},out=new Float32Array(n);
  for(const [k,wt] of Object.entries(w)){const pts=autoOf(plan,side+'.'+k),c=pts?sampleCurve(pts,T,hz):null;for(let i=0;i<n;i++)out[i]+=wt*(c?c[Math.min(i,c.length-1)]:1)}
  if(g)for(let i=0;i<n;i++)out[i]*=g[Math.min(i,g.length-1)];
  return out;
}
export {sampleCurve,integrate,autoOf};




// Complementary moving crossover, with a final beat-aligned low-frequency handoff.
export function continuousSpectralSweep(Lo,swap,beat){
 const pivot=clamp(swap,Lo*.55,Lo*.88),half=Math.min(beat*.25,Lo*.025);
 const cut=[Pt(0,20000,'exp'),Pt(Lo*.22,5000,'exp'),Pt(Lo*.5,900,'exp'),Pt(pivot-half,250,'exp'),Pt(pivot+half,100,'exp'),Pt(Lo,25,'exp')];
 return [{target:'A.lpfHz',points:cut.map(p=>({...p}))},{target:'B.hpfHz',points:cut.map(p=>({...p}))},
 {target:'A.gain',points:[Pt(0,1),Pt(Lo*.18,1),Pt(Lo*.65,.78,'smooth'),Pt(Lo,0,'cos')]},
 {target:'B.gain',points:[Pt(0,0),Pt(Lo*.18,.25,'sin'),Pt(Lo*.65,.85,'smooth'),Pt(Lo,1,'sin')]}];
}

// Smooth master envelopes preserve the spectral handoff without a second abrupt volume swap.
export function progressiveGainEnvelope(automation,Lo){
 if(!Number.isFinite(Lo)||Lo<10||Lo>30)return;
 for(const side of ['A','B']){
  const o=automation.find(x=>x.target===side+'.gain');if(!o)continue;
  const tail=o.points.filter(p=>p.t>Lo);
  const points=[];
  for(let i=0;i<=100;i++){const q=i/100,u=q*q*(3-2*q);points.push(Pt(Lo*q,side==='A'?Math.cos(Math.PI*u/2):Math.sin(Math.PI*u/2)));}
  o.points=[...points,...tail];
 }
}

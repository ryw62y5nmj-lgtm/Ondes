/* Entrée sur les deux platines. Les temps sont ceux de la sortie après
 * synchronisation : aucun second calcul de BPM et aucune horloge murale. */
import {zpf} from './dsp.js?v=2612292400';
import {structureSectionAt} from './music-structure.js?v=2612292400';

const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(x,hi));
function hash(s){
  let h=2166136261;
  for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);
  return h>>>0;
}
function usable(times){
  if(!Array.isArray(times)||times.length<5||!Number.isFinite(times[0])||times[0]<0)return false;
  const period=(times.at(-1)-times[0])/(times.length-1);
  return times.every((t,i)=>!i||Number.isFinite(t)&&t-times[i-1]>=.19&&t-times[i-1]<=1.6&&
    Math.abs(t-times[i-1]-period)<=.22*period);
}
function profile(track,bar){
  const at=k=>track?.perBar?.[k]?.[bar],section=structureSectionAt(track,bar);
  const label=section?.confidence>=.65?section.label:null;
  return {pace:clamp(at('activity')??.55),bass:clamp(at('lowActivity')??.5),
    hook:label==='verse'||label==='chorus',drums:label==='intro'||label==='break'||label==='drop'};
}

// Un morceau à 70 pulsations/min est parfois compté à 35 temps/min.
// Garder les attaques mesurées, sans inventer des doubles croches.
export function entryGrid(grid){
  if(grid?.beatBPM<58&&grid.pulsesPerBar===8&&Array.isArray(grid.pulses)&&grid.pulses.length>=5&&
     Math.abs(grid.pulseBPM/(grid.beatBPM*2)-1)<.06)return grid.pulses;
  return grid?.beats||[];
}
function reliablePulse(g){
  if(!(g?.confidence>=.75))return false;
  return !g.tempoStatus||g.tempoStatus==='stable'||(g.tempoStatus==='uncertain'&&g.pulsesPerBar===8&&
    g.hitRate>=.9&&g.stabilityCV<.01&&entryGrid(g)===g.pulses);
}

// Le plan est sérialisable pour le worker. Le dernier repère ferme la mesure.
export function chooseDjEntry({a,b,exitBar=0,entryBar=0,aligned,beatTimes,recentEntries=[],recentEntryVariant,
                               mode='auto',seed='',distantKey=false}={}){
  if(!aligned||!Array.isArray(beatTimes)||!usable(beatTimes.slice(0,5)))return null;
  if([a,b].some(t=>t?.grid?.tempoStatus==='unknown'||(t?.grid?.confidence??1)<.4))return null;
  const A=profile(a,exitBar),B=profile(b,entryBar);
  const history=Array.isArray(recentEntries)?recentEntries.slice(-5):[];
  const key=[mode,seed,a?.id,b?.id,exitBar,entryBar,history.join('/')].join('|');
  // Une combinaison reprend les deux motifs. Éviter la même réponse que
  // le passage précédent, y compris si seules les coupures sont possibles.
  const previous=history.at(-1);
  const variation=(family,v)=>v===recentEntryVariant&&
    (previous===family||family==='combo'||previous==='combo')?(v+1)%3:v;
  // Sur des tonalités éloignées, n'exposer que l'attaque du titre entrant.
  // GrandMix fournit déjà une piste de batterie ou des frappes isolées.
  if(distantKey&&mode==='auto'){
    if(!reliablePulse(a?.grid)||!reliablePulse(b?.grid))return null;
    const variant=previous==='cuts'&&Number.isInteger(recentEntryVariant)&&CUTS[recentEntryVariant]?
      (recentEntryVariant+1)%3:variation('cuts',(hash([a.id,b.id].join('|'))+history.filter(x=>x==='cuts').length)%3);
    return {family:'cuts',variant,beatTimes:beatTimes.slice(0,5),start:beatTimes[0],end:beatTimes[4],
      loopStart:null,distantKey:true};
  }
  // Réponses courtes pour les phrases chantées, répétition sur un départ
  // percussif, enchaînement des deux quand les deux mesures portent le rythme.
  const scores={
    cuts:.65+Math.abs(A.pace-B.pace)+.55*B.hook,
    loop:.17+.68*B.pace+.25*B.bass+.4*B.drums,
    combo:.12+1.15*Math.min(A.pace,B.pace)+.18*(mode==='grand')
  };
  if(beatTimes.length<9||!usable(beatTimes.slice(0,9)))delete scores.combo;
  for(const name of Object.keys(scores)){
    scores[name]+=.62*hash(key+name)/4294967296;
    history.forEach((prev,i)=>{if(prev===name)scores[name]-=i===history.length-1?6:.13*(i+1)});
  }
  const choices=Object.keys(scores).sort((x,y)=>scores[y]-scores[x]);
  const family=choices.find(f=>!history.slice(-2).includes(f))??
    choices.find(f=>f!==previous)??choices[0];
  const grid=beatTimes.slice(0,family==='combo'?9:5);
  return {family,variant:variation(family,hash(key+family+'-pattern')%3),beatTimes:grid,start:grid[0],end:grid.at(-1),
    loopStart:family==='cuts'?null:grid[family==='combo'?4:0]};
}

// Les vides rendent la main à A. Chaque doublet décrit la place de B en temps.
// Toutes les reprises de la boucle repartent du même échantillon, à hauteur
// native, avec des silences de plus en plus courts avant le retour de la phrase.
const CUTS=[
  [[1,.5],[2,.75],[3.5,.25]],
  [[.5,.5],[1.75,.25],[2.5,1]],
  [[.75,.25],[1.5,.75],[3,.5]]
];
const LOOPS=[
  [[0,1],[1,7/8],[2,7/16],[2.5,3/8],[3.5,7/32],[3.75,3/16]],
  [[0,7/8],[1,1],[2.5,7/16],[3,3/8],[3.5,3/16],[3.75,7/32]],
  [[0,1],[1,7/8],[2,3/8],[2.5,7/16],[3,3/16],[3.25,7/32]]
];

function rms(x,start,n){
  let e=0;
  for(let i=start;i<start+n;i++)e+=x.L[i]*x.L[i]+x.R[i]*x.R[i];
  return Math.sqrt(e/(2*n));
}
function smooth(x){x=clamp(x);return x*x*(3-2*x)}

// Deux bus avant sommation (AutoMix) ou bus stéréo commun (GrandMix).
// Valider les prises AVANT toute écriture : en cas de silence, le passage
// initial reste strictement intact. A et B sont les PCM synchronisés secs.
export function renderDjEntry({entry,a,b,A=a,B=b,outA,outB,mix,sr,offsetS=0,gainA=1,gainB=1,answerGain=1,timeline=null,pulse=entry?.beatTimes}={}){
  const times=entry?.beatTimes,family=entry?.family,v=entry?.variant??0;
  if(!['cuts','loop','combo'].includes(family)||!Number.isInteger(v)||!CUTS[v]||!usable(times)||
     times.length!==(family==='combo'?9:5)||!(answerGain>0&&answerGain<=1)||![sr,gainA,gainB,offsetS].every(Number.isFinite)||
     sr<1000||gainA<=0||gainB<=0||pulse?.length!==times.length||!pulse.every(Number.isFinite))return false;
  const from=Math.round((offsetS+times[0])*sr),to=Math.round((offsetS+times.at(-1))*sr),n=to-from;
  const outs=mix?[mix]:[outA,outB];
  if(from<0||[A,B,...outs].some(x=>!(x?.L?.length>=to&&x?.R?.length>=to)))return false;
  // Sur deux bus, soustraire la même bande à A laisse son grave sur sa
  // grille d'origine. Le contrôle de double basse reste applicable.
  const band=x=>Object.fromEntries(['L','R'].map(c=>{
    const pcm=x[c].subarray(from,to);
    return [c,mix?pcm:zpf(pcm,'highpass',entry.distantKey?850:225,sr)];
  }));
  const lead=band(A),donor=band(B),ref=rms(lead,0,n)*gainA;
  if(!(ref>1e-5)||!Number.isFinite(ref))return false;
  const sample=q=>{
    // Au bord d'AutoMix, couper la prise à la limite du préambule sans
    // accélérer les dernières subdivisions pour les faire tenir.
    const i=Math.floor(q),phase=pulse[i]+(q-i)*((pulse[i+1]??pulse[i])-pulse[i]);
    const t=clamp(phase,times[i],times[i+1]??times[i]);
    return Math.round((offsetS+t)*sr)-from;
  };
  // Un fragment de boucle doit rester audible à la division la plus brève.
  const beats=times.slice(0,-1).map((_,i)=>{
    const start=sample(i),len=sample(i+1)-start;
    const hit=rms(donor,start,Math.round(Math.min(len/6,sr*.055)))*gainB;
    return {start,len,hit,score:.7*hit+.3*rms(donor,start,len)*gainB};
  });
  const cues=beats.filter(p=>p.hit>=Math.max(1e-5,ref*.04));
  if(!cues.length||!beats.every(p=>Number.isFinite(p.score)))return false;
  const cue=cues.reduce((best,p)=>p.score>best.score?p:best);
  const events=[];
  function insert(q,d,loop){
    const start=sample(q),length=Math.min(sample(q+d)-start,entry.distantKey?Math.round(.11*sr):n);
    // Un cut suit le morceau B à cet instant. Si la réponse tombe dans
    // un blanc (piste de batterie isolée), rappeler l'attaque détectée.
    const attack=rms(donor,start,Math.min(length,Math.round(sr*.04)))*gainB;
    // Pour un échange local de masters, même un cut à contretemps prend
    // le début d'une frappe entière. La durée reste celle du geste sur A.
    const strike=beats[Math.floor(q)];
    const src=loop?cue.start:timeline?(strike.hit>=cue.hit*.13?strike.start:cue.start):attack<cue.hit*.13?cue.start:start;
    // Si B est plus rapide, faire le fondu de sortie avant la fin de sa
    // prise. Le code de détection des blancs fonctionne par blocs de 12 ms.
    const count=Math.min(length,n-src,src===cue.start?cue.len:length,B.available?.get(src)??length);
    if(count<Math.round(.012*sr))return;
    // Garder A entre deux frappes lorsque le donneur ne fournit qu'un hit.
    // Ne pas confondre l'énergie d'une deuxième attaque avec une tenue.
    const block=Math.round(sr*.012);
    let used=count;
    for(let i=block*2;i+block<=count;i+=block){
      if(rms(donor,src+i,block)*gainB<cue.hit*.035){used=i;break}
    }
    const level=rms(donor,src,used)*gainB;
    if(level>1e-5)events.push({start,src,used,level,loop});
  }
  if(family!=='loop')for(const [q,d] of CUTS[v])insert(q,d,false);
  if(family!=='cuts')for(const [q,d] of LOOPS[v])insert(q+(family==='combo'?4:0),d,true);
  if(events.length<2)return false;
  // Mesurer la prise sur le motif entier. La même attaque doit garder
  // son niveau quand on passe d'un temps à un quart de temps : son énergie
  // est alors concentrée sur une durée plus courte.
  const repeats=events.filter(e=>e.loop);
  const loopLevel=repeats.length?Math.sqrt(repeats.reduce((s,e)=>s+e.level**2*e.used,0)/
    repeats.reduce((s,e)=>s+e.used,0)):0;
  for(const e of events)e.gain=answerGain*gainB*clamp(ref/(e.loop?loopLevel:e.level),.56,1.58);
  if(timeline)for(const e of events)timeline.push({start:(from+e.start)/sr,end:(from+e.start+e.used)/sr});
  // En local, le fond est exactement A. Une seconde rampe de 18 ms
  // effacerait la première frappe. Ouvrir vite, relâcher plus lentement.
  const edge=Math.round(sr*.005),attack=timeline?Math.round(sr*.002):edge,seam=Math.round(sr*.018);
  for(const c of ['L','R']){
    const dry=(mix||outA)[c],second=outB?.[c];
    let j=0;
    for(let i=0;i<n;i++){
      if(j<events.length&&i>=events[j].start+events[j].used)j++;
      const e=events[j],k=e?i-e.start:-1;
      const take=k<0?0:smooth(Math.min(k/attack,(e.used-1-k)/edge));
      const alpha=timeline?1:smooth(Math.min(i,n-1-i)/seam);
      const base=gainA*(A[c][from+i]-take*lead[c][i]);
      const answer=take?take*donor[c][e.src+k]*e.gain:0;
      const p=from+i;
      dry[p]+=alpha*(base+(mix?answer:0)-dry[p]);
      if(!mix)second[p]+=alpha*(answer-second[p]);
    }
  }
  return true;
}

// Choix automatique du raccord court. La grille de A commande tous les gestes.
// Après le dernier scratch, B démarre à sa vitesse native, sans balayage AutoMix.
import {estimatedTruePeak,PEAK_CEILING} from './dsp.js?v=2612292400';
import {tempoRelation,localPhraseHarmony} from './intelligence-v4.js';
import {structureBoundary} from './music-structure.js?v=2612292400';
import {harmony} from './engine.js?v=2612312400';
import {entryGrid} from './dj-entry.js?v=2612312300';

export function finishState(saved){
  const [count,variant]=String(saved??'').split(',').map(Number);
  return {regular:[0,1,2].includes(count)&&saved?count:null,variant:[0,1,2].includes(variant)?variant:-1};
}

// Une préparation, une suppression ou un déplacement ne valent pas une écoute.
export function heardFinish(state,sc,now){
  if(!state||!sc?.res||sc.kind!=='mix'||!sc.plan||sc.plan.ultra||sc.res.finishHeard)return false;
  const first=sc.plan.scratch?sc.plan.effects[0].end:Math.min(1,sc.plan.T);
  if(!(now>=sc.tClip+first))return false;
  sc.res.finishHeard=true;
  if(sc.plan.scratch){state.regular=0;state.variant=sc.plan.variant}
  else state.regular=Math.min(2,(state.regular??0)+1);
  return true;
}

function endOfMusic(a){
  const end=Math.min(a.durationSec,a.audible?.end??Infinity);
  const levels=a.loudness?.momentary,hop=a.loudness?.hopSec,ref=a.loudness?.integratedLUFS;
  // Ne pas placer le dernier scratch dans les dernières secondes d'un long
  // fondu naturel. Les mesures de niveau sont déjà calculées à l'import.
  if(a.fadeOut&&levels?.length&&hop>0&&Number.isFinite(ref)){
    const min=Math.max(end-12,a.fadeOut.start);
    for(let i=Math.min(levels.length-1,Math.floor(end/hop));i*hop>=min&&i>=0;i--)
      if(levels[i]>=ref-11)return Math.min(end,(i+1)*hop);
    return min;
  }
  return end;
}

// Mesurer le début de B, sans confondre la pulsation locale avec le BPM
// global du fichier, ni 96 avec 192. Une grille lacunaire reste inutilisable.
function incomingPulse(grid,entry){
  const beats=entryGrid(grid);
  if(!Array.isArray(beats))return null;
  const first=beats.findIndex(t=>t>=entry-.08);
  if(first<0)return null;
  const anchors=beats.slice(first,first+6);
  if(anchors.length<4||anchors.some(t=>!Number.isFinite(t)))return null;
  const period=(anchors.at(-1)-anchors[0])/(anchors.length-1);
  if(!(period>=.19&&period<=1.6)||anchors.some((t,i)=>i&&Math.abs((t-anchors[i-1])/period-1)>.13))return null;
  return {period,anchors};
}

export function scratchProposal(a,b,state,{minStart=0,ultra=false,grand=false,wordCues}={}){
  if(!a||!b||!state||state.regular===0||ultra||a.profile?.speech||b.profile?.speech)return null;
  const g=a.grid,entry=b.audible?.start??0;
  if(!(g?.confidence>=.56)||g.tempoStatus==='unknown'||b.fadeIn?.end-entry>2||
     !(b.durationSec-entry>=3)||!(b.grid?.confidence>=.4)||b.grid.tempoStatus==='unknown')return null;
  const end=endOfMusic(a),beats=entryGrid(g);
  if(!Array.isArray(beats)||beats.length<5||!(end>minStart))return null;
  const pulse=incomingPulse(b.grid,entry);
  if(!pulse)return null;
  const db=g.downbeats||[],key=harmony(a,b);
  const intro=Math.max(0,b.grid.downbeats?.findLastIndex(t=>t<=entry+.08)??0);
  // Dernière mesure encore jouée. Aucun tempo moyen reconstitué si des
  // temps manquent. Préférer quatre temps stables à huit temps irréguliers.
  let choice=null,top=-Infinity;
  for(let k=beats.length-1;k>=4;k--){
    const t=beats[k];
    if(t>end)continue;
    if(t<end-4.8||t<minStart)break;
    const bar=db.findLastIndex(d=>Math.abs(d-t)<.025);
    if(bar<0)continue;
    for(const n of [8,4]){
      if(k<n)continue;
      const slice=beats.slice(k-n,k+1),start=slice[0],step=(t-start)/n;
      if(!(start>=Math.max(minStart,a.audible?.start??0)&&step>=.245&&step<=.92)||
          end-t>step*5||slice.some((v,i)=>!Number.isFinite(v)||i&&Math.abs(v-slice[i-1]-step)>.14*step))continue;
      const relation=tempoRelation(60/step,60/pulse.period);
      // Une variation plus large appelle le raccord long et sa rampe de tempo.
      if(!relation||Math.abs(relation.gap)>.12)continue;
      const bBeat=pulse.period/relation.k;
      const activity=a.perBar?.activity?.[Math.max(0,bar-1)]??.5;
      const attack=b.perBar?.activity?.[intro]??.5;
      const bass=b.perBar?.lowActivity?.[intro]??.5;
      if(activity<.12||Math.max(attack,bass)<.16)continue;
      const bars=n===8&&beats===g.beats?2:1;
      const local=bars===2?localPhraseHarmony(a,b,bar-bars,intro,bars,relation.k):null;
      // Sur les réponses dissonantes, raccourcir la partie tenue du son.
      // L'absence de chroma exploitable n'est pas assimilée à un conflit.
      const percussive=key.tier==='clash'||(local!=null&&local.score<.60);
      // Ne pas faire naître une sortie DJ uniquement parce que deux fondus
      // ont déjà été entendus. Une relance à l'intérieur du motif serait
      // masquée : préférer alors la seule mesure après cette relance.
      const boundary=i=>Math.max(a.perBar?.phraseStrength?.[i]??0,structureBoundary(a,i));
      const begins=boundary(bar-bars),ends=boundary(bar);
      const interrupted=bars===2&&boundary(bar-1)>.48;
      const score=.35*activity+.35*attack+.15*bass+.15*g.confidence+
        (grand?.04:0)-.5*Math.abs(relation.gap);
      if(!(score>=.60)||interrupted)continue;
      // Une frontière plus forte une mesure avant la fin ne suffit pas
      // à sacrifier la dernière mesure lorsqu'elle reste exploitable.
      const rank=score+.18*ends+.12*begins+.09*(n===8)-.06*(end-t)/step;
      if(rank<=top)continue;
      top=rank;
      const variant=state.variant<0?(attack>.68?1:0):(state.variant+1)%3;
      choice={start,end:t,beats:slice,entry,variant,bBeat,anchors:pulse.anchors,
        percussive,minStart:Math.max(minStart,a.audible?.start??0),maxEnd:end};
    }
  }
  // Les balises synchronisées sont facultatives. Ne fournir au rendu que
  // les bornes locales exploitables, jamais de texte ou d'identifiant.
  if(choice&&Array.isArray(wordCues)){
    choice.words=wordCues.filter(w=>w.at<choice.end+.05&&w.end>choice.start-.05&&
      w.end-w.at>.065&&w.end-w.at<.9).map(w=>[w.at,w.end]);
  }
  return choice;
}

function channel(buf,k){return buf.getChannelData(Math.min(k,buf.numberOfChannels-1))}
function excerpt(buf,k,i,j,gain){
  const x=channel(buf,k).slice(i,j);
  if(gain!==1)for(let p=0;p<x.length;p++)x[p]*=gain;
  return x;
}

// Enveloppe stéréo à pas de 2 ms. Ne pas annuler un son en opposition de phase.
function envelope(buf,from,to,hop){
  const L=channel(buf,0),R=channel(buf,1),levels=[];
  for(let i=from;i+hop<=to;i+=hop){
    let energy=0;
    for(let k=i;k<i+hop;k++)energy+=L[k]*L[k]+R[k]*R[k];
    levels.push(Math.sqrt(energy/(2*hop)));
  }
  return levels;
}

// Une grille peut suivre le pic des coups de batterie et non leur attaque.
// N'appliquer qu'un décalage commun que plusieurs frappes indépendantes
// confirment. Garder les intervalles réels (y compris les variations de jeu).
function phaseOffset(buf,p,sr){
  const hop=Math.round(.002*sr),offsets=[];
  for(const beat of p.beats.slice(0,-1)){
    const middle=Math.round(beat*sr),from=middle-30*hop,to=middle+30*hop;
    if(from<0||to>buf.length)continue;
    const env=envelope(buf,from,to,hop),peak=Math.max(...env);
    if(!(peak>.004))continue;
    let best=.38*peak,at=-1;
    for(let i=6;i<env.length-6;i++){
      const before=(env[i-5]+env[i-4]+env[i-3]+env[i-2])/4;
      const after=(env[i]+env[i+1]+env[i+2])/3;
      if(after-before>best&&after>2.2*before){best=after-before;at=i}
    }
    if(at>=0)offsets.push((at-30)*hop);
  }
  const median=offsets.sort((a,b)=>a-b)[offsets.length>>1];
  if(!(Math.abs(median)>.005*sr&&Math.abs(median)<.045*sr)||
    offsets.filter(t=>Math.abs(t-median)<=.008*sr).length<Math.max(3,Math.ceil(offsets.length*.65)))return 0;
  if(p.start+median/sr<(p.minStart??0)||p.end+median/sr>(p.maxEnd??buf.length/sr))return 0;
  return median;
}

// Une entrée peut comporter un léger souffle avant la première note. Distinguer
// cette note d'un clic isolé, sans supprimer une levée chantée ou une syllabe.
function findEntry(buf,p,sr){
  const hop=Math.round(.002*sr),from=Math.max(0,Math.floor((p.entry-.15)*sr));
  const env=envelope(buf,from,Math.min(buf.length,Math.floor((p.entry+1.5)*sr)),hop);
  const levels=env.map((_,i)=>((env[i-1]||0)+env[i]+(env[i+1]||0))/3);
  const ref=Math.max(...levels);
  if(!(ref>.001))return null;
  const first=levels.findIndex((v,i)=>v>=.18*ref&&
    levels.slice(i,i+10).filter(x=>x>=.13*ref).length>=5);
  if(first<0)return null;
  let index=env[first]<.10*ref?first+1:first;
  while(index>0&&first-index<8&&env[index-1]>.10*ref)index--;
  const at=from+index*hop,anchors=p.anchors??[];
  const tolerance=Math.min(.085,(p.bBeat??.5)*.15);
  const onGrid=anchors.some(t=>Math.abs(t-at/sr)<tolerance);
  // Si une vraie levée précède une frappe plus marquée, garder toute l'intro
  // dans le raccord classique plutôt que couper le premier mot sur le temps.
  if(!onGrid&&anchors.some(t=>{
    const distance=t-at/sr;
    if(distance<=tolerance||distance>(p.bBeat??.5))return false;
    const k=Math.round((t*sr-from)/hop);
    const attack=Math.max(...levels.slice(Math.max(0,k-18),k+18));
    return attack>1.8*Math.max(...levels.slice(first,first+25));
  }))return null;
  return {off:Math.max(from,at-hop),locked:true};
}

// Mesurer le niveau du relais sans jamais envoyer le mix de B au moteur de gestes.
function arrivalGain(A,B,tail,end,off,stop,bBeat,gainA,gainB){
  function level(buf,i,j,gain){
    let sum=0;
    for(let c=0;c<2;c++){
      const data=channel(buf,c);
      for(let k=i;k<j;k++)sum+=data[k]*data[k];
    }
    return gain*Math.sqrt(sum/(2*(j-i)));
  }
  const a=level(A,tail,end,gainA),b=level(B,off,Math.min(stop,off+Math.round(bBeat*B.sampleRate)),gainB);
  if(!(a>.001&&b>.001))return 1;
  const delta=20*Math.log10(a/b);
  if(Math.abs(delta)<4)return 1;
  const gain=10**(Math.max(-3,Math.min(3,delta))/20);
  if(gain<=1)return gain;
  const peak=gainB*estimatedTruePeak(channel(B,0).subarray(off,stop),channel(B,1).subarray(off,stop));
  return Math.max(1,Math.min(gain,PEAK_CEILING/peak));
}

export async function buildScratchTransition(ctx,worker,A,B,proposal,gainA,gainB,voice){
  if(!voice?.L?.length||voice.L.length!==voice.R?.length||!Number.isFinite(voice.offset)||voice.offset<0)return null;
  const sr=ctx.sampleRate;
  if(!proposal||A.sampleRate!==sr||B.sampleRate!==sr)return null;
  const cue=findEntry(B,proposal,sr);
  if(!cue)return null;
  const offset=phaseOffset(A,proposal,sr);
  const start=Math.round(proposal.start*sr)+offset,end=Math.round(proposal.end*sr)+offset;
  const off=cue.off,stop=off+2*sr;
  if(off<0||stop>=B.length||start<0||end>A.length||end<=start)return null;
  const times=proposal.beats.map(t=>(Math.round(t*sr)+offset-start)/sr);
  const L=excerpt(A,0,start,end,gainA),R=excerpt(A,1,start,end,gainA);
  const vL=voice.L.slice(),vR=voice.R.slice();
  const bBeat=proposal.bBeat??times.at(-1)/(times.length-1);
  const result=await worker.call({op:'scratchOut',sr,times,variant:proposal.variant,L,R,vL,vR,
    bBeat,percussive:proposal.percussive,
    words:proposal.words?.map(([a,b])=>[a-start/sr,b-start/sr])},
    [L.buffer,R.buffer,vL.buffer,vR.buffer]);
  if(!result.rendered||!result.events?.length||
    result.events.some(e=>e.source!=='B'||e.stem!=='vocals')||result.L.length!==end-start||result.R.length!==end-start)return null;
  // Le WAV et le lecteur emploient exactement le même raccord, y compris
  // deux secondes de B. La lecture native reprend sur l'échantillon suivant.
  const length=end-start,buffer=ctx.createBuffer(2,length+stop-off,sr);
  const release=Math.min(2*sr-1,Math.round(2*bBeat*sr));
  const entryGain=arrivalGain(A,B,start+Math.round(times.at(-5)*sr),end,off,stop,bBeat,gainA,gainB);
  for(let c=0;c<2;c++){
    const dest=channel(buffer,c),src=channel(B,c);
    dest.set(c?result.R:result.L);
    for(let j=off;j<stop;j++){
      const t=Math.min(1,(j-off)/release),gain=entryGain+(1-entryGain)*t*t*(3-2*t);
      dest[length+j-off]=src[j]*gainB*gain*Math.min(1,(j-off)/(.0015*sr));
    }
  }
  const plan={scratch:true,vocalOnly:true,vocalOffset:voice.offset,entryGain,technique:'scratch-out',clipStart:start/sr,exit:{time:start/sr},entry:{time:off/sr},
    T:buffer.length/sr,Lo:length/sr,inputSpan:(stop-off)/sr,beatSec:times.at(-1)/(times.length-1),
    beats:times.length-1,bBeat,percussive:!!proposal.percussive,phaseShift:offset/sr,variant:result.variant,effects:result.events.map(e=>({...e,type:'scratchAction'}))};
  return {plan,buffer,resume:stop/sr};
}

export function scratchPosition(plan,dt){
  if(dt>=plan.Lo)return {va:0,vb:1,bPos:plan.entry.time+dt-plan.Lo,phase:'Entrée directe'};
  const e=plan.effects.find(x=>x.start<=dt&&dt<x.end),b=e?.source==='B';
  return {va:1,vb:b?1:0,bPos:(b?plan.vocalOffset:plan.entry.time)+(b?(e.src??0)+(e.kind==='scratch'?0:dt-e.start):0),
    phase:e?scratchLabel(e):'Cuts · Boucle · Scratch'};
}
const vocalLabels={'punch-in':'Punch-in',transformer:'Cut transformer',chirp:'Chirp scratch',
  'one-click flare':'Flare scratch','double flare':'Double flare',roll:'Boucle resserrée'};
export const scratchLabel=e=>vocalLabels[e.technique]||'Voix';

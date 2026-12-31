// Choix automatique du raccord court. La grille de A commande tous les gestes.
// Après le dernier scratch, B démarre à sa vitesse native, sans balayage AutoMix.
import {entryGrid} from './dj-entry.js?v=2612312000';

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

export function scratchProposal(a,b,state,{minStart=0,ultra=false,grand=false}={}){
  if(!a||!b||!state||state.regular===0||ultra||a.profile?.speech||b.profile?.speech)return null;
  const g=a.grid,entry=b.audible?.start??0;
  if(!(g?.confidence>=.56)||g.tempoStatus==='unknown'||b.fadeIn?.end-entry>2||
     !(b.durationSec-entry>=3)||!(b.grid?.confidence>=.4)||b.grid.tempoStatus==='unknown')return null;
  const end=endOfMusic(a),beats=entryGrid(g);
  if(!Array.isArray(beats)||beats.length<5||!(end>minStart))return null;
  const db=g.downbeats||[];
  // Dernière mesure encore jouée. Aucun tempo moyen reconstitué si des
  // temps manquent. Préférer quatre temps stables à huit temps irréguliers.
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
      const activity=a.perBar?.activity?.[Math.max(0,bar-1)]??.5;
      const attack=b.perBar?.activity?.[0]??.5;
      const bass=b.perBar?.lowActivity?.[0]??.5;
      if(activity<.12||Math.max(attack,bass)<.16)continue;
      // Sur les entrées douces, garder le fondu. Un changement de tempo
      // marqué et une attaque de B bien présente favorisent la sortie DJ.
      const gap=Math.abs((b.grid.beatBPM||g.beatBPM)/g.beatBPM-1);
      const score=.35*activity+.35*attack+.15*bass+.15*g.confidence+
        (gap>.055?.12:0)+(grand?.06:0)+.10*(state.regular??0);
      if(!(score>=.61))return null;
      const variant=state.variant<0?(attack>.68?1:0):(state.variant+1)%3;
      return {start,end:t,beats:slice,entry,variant};
    }
  }
  return null;
}

function channel(buf,k){return buf.getChannelData(Math.min(k,buf.numberOfChannels-1))}
function excerpt(buf,k,i,j,gain){
  const x=channel(buf,k).slice(i,j);
  if(gain!==1)for(let p=0;p<x.length;p++)x[p]*=gain;
  return x;
}

// L'analyse à 100 ms près donne une zone. Repérer l'attaque à l'échantillon
// dans cette zone afin de garder la levée, sans insérer de silence après A.
function firstSound(buf,start,sr){
  const L=channel(buf,0),R=channel(buf,1);
  // Les fenêtres de niveau et leur maintien peuvent devancer la première frappe de 1,1 s.
  const from=Math.max(0,Math.floor((start-.15)*sr)),to=Math.min(buf.length,Math.floor((start+1.5)*sr));
  let peak=0;
  for(let i=from;i<to;i++)peak=Math.max(peak,Math.abs(L[i]),Math.abs(R[i]));
  if(!(peak>.003))return -1;
  for(let i=from;i<to;i++)if(Math.max(Math.abs(L[i]),Math.abs(R[i]))>=peak*.028)
    return Math.max(from,i-Math.round(.002*sr));
  return -1;
}

export async function buildScratchTransition(ctx,worker,A,B,proposal,gainA,gainB){
  const sr=ctx.sampleRate;
  if(!proposal||A.sampleRate!==sr||B.sampleRate!==sr)return null;
  const start=Math.round(proposal.start*sr),end=Math.round(proposal.end*sr);
  const off=firstSound(B,proposal.entry,sr),stop=off+2*sr;
  if(off<0||stop>=B.length||start<0||end>A.length||end<=start)return null;
  const times=proposal.beats.map(t=>(Math.round(t*sr)-start)/sr);
  const L=excerpt(A,0,start,end,gainA),R=excerpt(A,1,start,end,gainA);
  const bL=excerpt(B,0,off,stop,gainB),bR=excerpt(B,1,off,stop,gainB);
  const result=await worker.call({op:'scratchOut',sr,times,variant:proposal.variant,L,R,bL,bR},
    [L.buffer,R.buffer,bL.buffer,bR.buffer]);
  if(!result.rendered||!result.events?.length||result.L.length!==end-start||result.R.length!==end-start)return null;
  // Le WAV et le lecteur emploient exactement le même raccord, y compris
  // deux secondes de B. La lecture native reprend sur l'échantillon suivant.
  const length=end-start,buffer=ctx.createBuffer(2,length+stop-off,sr);
  for(let c=0;c<2;c++){
    const dest=channel(buffer,c),src=channel(B,c);
    dest.set(c?result.R:result.L);
    for(let j=off;j<stop;j++)dest[length+j-off]=src[j]*gainB*Math.min(1,(j-off)/(.0015*sr));
  }
  const plan={scratch:true,technique:'scratch-out',clipStart:start/sr,exit:{time:start/sr},entry:{time:off/sr},
    T:buffer.length/sr,Lo:length/sr,inputSpan:(stop-off)/sr,beatSec:times.at(-1)/(times.length-1),
    beats:times.length-1,variant:result.variant,effects:result.events.map(e=>({...e,type:'scratchAction'}))};
  return {plan,buffer,resume:stop/sr};
}

export function scratchPosition(plan,dt){
  if(dt>=plan.Lo)return {va:0,vb:1,bPos:plan.entry.time+dt-plan.Lo,phase:'Entrée directe'};
  const e=plan.effects.find(x=>x.start<=dt&&dt<x.end),b=e?.source==='B';
  return {va:b?0:1,vb:b?1:0,bPos:plan.entry.time+(b?(e.src??0)+(e.kind==='scratch'?0:dt-e.start):0),
    phase:e?scratchLabel(e):'Cuts · Boucle · Scratch'};
}
export const scratchLabel=e=>e.kind==='scratch'?'Scratch':e.kind==='loop'?'Boucle resserrée':'Cuts A/B';

import {guardUltraGroove} from './ultra-groove.js?v=2612291900';
import {playToneReply} from './ultra-toneplay.js?v=2612312401';
import {ultraHarmonyOk,guardUltraStems} from './ultra-harmony.js?v=2612312401';
import {playDeckMove} from './ultra-deck.js?v=2612292500';
import {melodicReplies,placeUltraCue,rememberDrum,playDrumMove,ultraDuck} from './ultra-performance.js?v=2612312300';
import {localAccents,localPattern} from './ultra-local.js?v=2612292500';
import {tempoRelation,evidenceRank} from './intelligence-v4.js';
/* UltraMix is a bounded insert in the native A clock. B is an excluded
   identity, never an audio input. All separated material comes from local files. */
import {stretch,strongOnsets,estimatedTruePeak,limit,clickRate,PEAK_CEILING} from './dsp.js?v=2612292400';
import {barChroma,harmScore,precomputeGrandMixChroma,mixSectionAt} from './grandmix.js?v=2612312401';
import {mathematicalScore,spectralOverlap} from './mathematical-intelligence.js';
import {planUltraGestures,ULTRA_MOVES,ULTRA_FX,ultraSignature} from './dj-fx-plan.js?v=2612312300';
import {scoreArrangement,ultraCues} from './ultra-arrangement.js?v=2612312300';
import {applyDjEffect} from './effects.js?v=2612270400';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
const ROLES=['drums','bass','other'];

export const ULTRA=Object.freeze({minSec:60,maxSec:90,shortMinSec:40,protectedStretch:1.45,maxRequestSec:30,maxCloudSec:120,maxCalls:5,pad:.65,overlap:.045,maxStretch:1.28,minListen:30,margin:2,maxEndGap:12,maxCandidates:5,maxBankSec:28.5,maxSamples:4.8e6});
const nearest=(a,t)=>{let l=0,r=a.length-1;while(r-l>1){let m=(l+r)>>1;if(a[m]<t)l=m;else r=m}return Math.abs(a[l]-t)<=Math.abs(a[r]-t)?l:r};
function grid(a,provisional=false){
 const g=a?.grid,b=g?.beats,d=g?.downbeats;
 if(!g||(!provisional&&g.source==='ultra-local')||!(g.confidence>=(provisional?.42:.55))||![4,8].includes(g.pulsesPerBar)||!b||!d||b.length<17||d.length<5||!(g.beatBPM>=40&&g.beatBPM<=240))return null;
 const bs=Array.from(b),db=Array.from(d).map(t=>nearest(bs,t)).filter((i,k,l)=>Math.abs(bs[i]-d[k])<.018&&(!k||i>l[k-1]));
 if(db.length<5||bs.some((t,i)=>!Number.isFinite(t)||(i&&t<=bs[i-1])))return null;
 return {beats:bs,db,bpm:g.beatBPM};
}
const validBeats=(b,i,j)=>i>=0&&j<b.length&&Array.from({length:j-i},(_,k)=>b[i+k+1]-b[i+k]).every(x=>Number.isFinite(x)&&x>.19&&x<1.6);
const fourBars=(g,i,n)=>g.db.includes(i)&&Array.from({length:n+1},(_,k)=>g.db.includes(i+4*k)).every(Boolean);
// Penalize abrupt rate changes between beats, independently of octave.
export function warpPenalty(out,source){
 let previous=0,total=0;
 for(let i=1;i<out.length;i++){
  const rate=(source[i]-source[i-1])/(out[i]-out[i-1]);
  if(previous)total+=Math.abs(Math.log(rate/previous));
  previous=rate;
 }
 return Math.min(12,150*total/Math.max(1,out.length-2));
}
function compatibleRates(a,b,max=ULTRA.maxStretch){
 return a.slice(1).every((x,i)=>{const r=(b[i+1]-b[i])/(x-a[i]);return r>=1/max&&r<=max});
}
const bad=why=>({ok:false,why});
// A true four-bar output phrase can match 2, 4 or 8 native donor bars.
// Fractional anchors describe subdivisions, never invented source downbeats.
function donorBlock(b,start,factor){
 const native=b.beats.slice(start,start+16*factor+1);
 if(native.length!==16*factor+1)return null;
 const source=Array.from({length:17},(_,i)=>{
  const j=i*factor,k=Math.floor(j),f=j-k;
  return f?native[k]+f*(native[k+1]-native[k]):native[k];
 });
 // Include the actual extra beats of a double-time donor in the warp map.
 return {source,native,factor};
}
function warpAnchors(out,donor){
 if(donor.factor===2)return {warpOut:Array.from({length:33},(_,j)=>j%2?(out[(j-1)/2]+out[(j+1)/2])/2:out[j/2]),warpSource:donor.native};
 if(donor.factor===.5)return {warpOut:out.filter((_,j)=>j%2===0),warpSource:donor.native};
 return {warpOut:out,warpSource:donor.source};
}
function phraseChroma(fr,t){return [0,4,8,12].map(i=>barChroma(fr,t[i],t[i+4]));}
function makeChunks(times,start,T){
 const chunks=[];let first=0;
 while(first<times.length){
  let last=first+1;
  // Pack whole cells while retaining at least 480 ms of context per edge.
  // Leave 10 ms for rounding to native sample boundaries.
  while(last<times.length&&times[last].at(-1)-times[first][0]+.96+2*ULTRA.overlap<ULTRA.maxRequestSec-.01)last++;
  chunks.push({from:Math.max(0,times[first][0]-start-(first?ULTRA.overlap:0)),to:Math.min(T,times[last-1].at(-1)-start+(last<times.length?ULTRA.overlap:0)),coreFrom:times[first][0]-start,coreTo:times[last-1].at(-1)-start});
  const chunk=chunks.at(-1);
  chunk.pad=Math.min(ULTRA.pad,(ULTRA.maxRequestSec-.01-(chunk.to-chunk.from))/2);
  first=last;
 }
 return chunks;
}
function interp(x,y,t){
 if(t<=x[0])return y[0]+(t-x[0])*(y[1]-y[0])/(x[1]-x[0]);
 for(let i=1;i<x.length;i++)if(t<=x[i])return y[i-1]+(y[i]-y[i-1])*(t-x[i-1])/(x[i]-x[i-1]);
 const j=x.length-1;return y[j]+(t-x[j])*(y[j]-y[j-1])/(x[j]-x[j-1]);
}
const rms=(x,r,lo=0,hi=x.length)=>{let s=0,n=0;for(let i=lo;i<hi;i+=8){s+=x[i]**2+r[i]**2;n+=2}return Math.sqrt(s/Math.max(1,n))};
const nativeRange=(b,start,end)=>{const sr=b.sampleRate,i=Math.max(0,Math.round(start*sr)),j=Math.min(b.length,Math.round(end*sr));return {L:b.getChannelData(0).slice(i,j),R:b.getChannelData(Math.min(1,b.numberOfChannels-1)).slice(i,j),offset:i/sr}};
const ALL_ROLES=['vocals',...ROLES];
function validStems(s,n){return Number.isSafeInteger(n)&&n>0&&ALL_ROLES.every(k=>s?.[k]?.L instanceof Float32Array&&s[k].R instanceof Float32Array&&s[k].L.length===n&&s[k].R.length===n)}
// WebKit: do not rely on nested typed-array views surviving a transferable
// structured clone. Use explicit, exact-size buffers and a sample count.
// For Safari the bounded input windows are cloned, not detached.
const pcmBuffer=x=>x.byteOffset===0&&x.byteLength===x.buffer.byteLength?x.buffer:x.slice().buffer;
function packStems(stems,roles){return roles.flatMap(k=>[pcmBuffer(stems[k].L),pcmBuffer(stems[k].R)])}
function unpackStems(pcm,n,roles,label){
 if(!Number.isSafeInteger(n)||n<=0||!Array.isArray(pcm)||pcm.length!==roles.length*2)throw Error(label+' : format PCM invalide');
 const bytes=n*Float32Array.BYTES_PER_ELEMENT;
 return Object.fromEntries(roles.map((k,i)=>{
  const l=pcm[2*i],r=pcm[2*i+1];
  if(!(l instanceof ArrayBuffer)||!(r instanceof ArrayBuffer)||l.byteLength!==bytes||r.byteLength!==bytes)throw Error(label+' : '+k+' incomplet ('+String(l?.byteLength??0)+' / '+String(r?.byteLength??0)+' octets, attendu '+bytes+')');
  return [k,{L:new Float32Array(l),R:new Float32Array(r)}];
 }));
}
const safariTransport=()=>typeof navigator!=='undefined'&&/AppleWebKit/i.test(navigator.userAgent||'')&&(!/Chrome|Chromium|Edg|OPR/i.test(navigator.userAgent||'')||/iPhone|iPad|iPod/i.test(navigator.userAgent||''));
// Replay the same WSOLA windows on all stems, so bass, drums and
// instruments cannot drift independently. Mapping is anchored every beat.
function replay(x,trace,n,sr){
 const N=2*Math.round(.07*sr/2),out=new Float32Array(n),ws=new Float32Array(n),win=Float32Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*(i+.5)/N));
 for(const [pos,o] of trace)for(let i=0;i<N&&o+i<n;i++){
  const k=pos+i;if(k<0||k>=x.length)continue;const w=win[i];out[o+i]+=x[k]*w;ws[o+i]+=w;
 }
 for(let i=0;i<n;i++)if(ws[i]>1e-12)out[i]/=ws[i];
 return out;
}
function warpBank(bank,sr,out,source,roles=ROLES){
 const o0=out[0],o=out.map(t=>t-o0),s=source.map(t=>t-bank.offset),n=Math.round(o.at(-1)*sr);
 const rate=t=>{let i=1;while(i<o.length-1&&t>o[i])i++;return (s[i]-s[i-1])/(o[i]-o[i-1])};
 if(roles.length===ROLES.length){
  const lo=clamp(Math.round(s[0]*sr),0,bank.ref.L.length),hi=clamp(Math.round(s.at(-1)*sr),lo,bank.ref.L.length);
  for(const k of ROLES)if(k==='drums'&&rms(bank.stems[k].L,bank.stems[k].R,lo,hi)<.0025)throw Error('Batterie de la banque inaudible');
 }
 // A translation needs no stretching. In drum rests, an arbitrary WSOLA
 // lag would otherwise modulate the pitched stems even at identical speed.
 const begin=Math.round(s[0]*sr);
 if(begin>=0&&begin+n<=bank.ref.L.length&&s.every((t,i)=>Math.abs(t-s[0]-o[i])*sr<.5)){
  const result={};
  for(const k of roles){
   const stem=bank.stems[k];
   result[k]={L:stem.L.slice(begin,begin+n),R:stem.R.slice(begin,begin+n)};
  }
  return result;
 }
 // Repeated cells and overlap margins can have identical time maps. Keep
 // only WSOLA window positions for this bank. A change to even one native
 // attack changes the cache key. No rendered stems survive in this cache.
 const key=JSON.stringify([sr,n,o,s]);
 let trace=bank.traces.get(key),drums;
 if(!trace){
  trace=[];
  const positionAt=t=>sr*interp(o,s,t);
  const ref=stretch(bank.ref.L,bank.ref.R,sr,Math.round(s[0]*sr),n,rate,bank.onsets,{trace,positionAt,maxShiftSec:.007});
  if(trace.some(([pos,t])=>Math.abs(pos-positionAt(t/sr))>Math.max(8,.020*sr)))throw Error('Dérive du réarrangement hors tolérance');
  if(bank.traces.size>=16)bank.traces.delete(bank.traces.keys().next().value);
  bank.traces.set(key,trace);
  drums={L:ref.L,R:ref.R};
 }
 const result={};
 for(const k of roles)result[k]=k==='drums'&&drums?drums:{L:replay(bank.stems[k].L,trace,n,sr),R:replay(bank.stems[k].R,trace,n,sr)};
 return result;
}

const mean=v=>{const a=(v||[]).filter(Number.isFinite);return a.length?a.reduce((s,x)=>s+x,0)/a.length:undefined};
const metric=(a,b,scale)=>Number.isFinite(a)&&Number.isFinite(b)?clamp(1-Math.abs(a-b)/scale,0,1):undefined;
const keyScore=(a,b)=>{
 const x=a?.key,y=b?.key;
 if(!(x?.conf>=.4&&y?.conf>=.4&&/^\d+[AB]$/.test(x.camelot)&&/^\d+[AB]$/.test(y.camelot)))return undefined;
 const d=Math.abs(parseInt(x.camelot)-parseInt(y.camelot)),gap=Math.min(d,12-d);
 const base=gap===0?(x.camelot===y.camelot?1:.9):gap===1?.8:gap===2?.55:.12;
 const cents=Number.isFinite(x.tuningCents)&&Number.isFinite(y.tuningCents)?1200*Math.abs(Math.log2(2**(x.tuningCents/1200)/2**(y.tuningCents/1200))):0;
 return base*clamp(1-cents/120,.5,1);
};
const stats=(a,first=0,last=Infinity)=>{
 const p=a.perBar||{},slice=k=>p[k]?.slice(first,last);
 return {activity:mean(slice('activity')),low:mean(slice('lowActivity')),lufs:mean(slice('barLUFS')),spectrum:slice('spectrum'),phrase:mean(slice('phraseStrength'))};
};
export function ultraMetrics(a,b,{factor,history=[],key,fromA=0,toA=Infinity,fromB=0,toB=Infinity,harmony}={}){
 const x=stats(a,fromA,toA),y=stats(b,fromB,toB),ratio=b.grid.beatBPM/a.grid.beatBPM/(factor||1);
 const spec=spectralOverlap(x.spectrum,y.spectrum);
 return {rhythm:clamp(1-Math.abs(Math.log2(ratio))/.36,0,1),harmony:harmony??keyScore(a,b),
  // Activity/low activity are proxies, not vocal separation evidence. Rendering
  // never enables donor vocals and uses an exclusive bass envelope.
  collision:Number.isFinite(x.activity*y.activity*x.low*y.low)?1-(x.activity*y.activity+x.low*y.low)/2:undefined,
  // Compatibility is not loudness. Use the actual section of A for gestures.
  intensity:Number.isFinite(x.lufs)?clamp((x.lufs+34)/26,0,1):x.activity,
  energy:metric(x.lufs,y.lufs,20)??metric(x.activity,y.activity,1),
  spectrum:spec===null?undefined:1-spec,diversity:1-history.filter(v=>v===key).length/Math.max(1,history.length)};
}
const identity=t=>t?.key;
function bestFactor(a,b){
 const fit=tempoRelation(a.bpm,b.bpm,{factors:[1,.5,2]});return {factor:1/fit.k,error:fit.error};
}
export function rankUltraDonors(A,B,candidates,{recent=[],log=()=>{},rhythmOnly=false,ratings={}}={}){
 const a=grid(A.analysis,rhythmOnly),seen=new Set([identity(A),identity(B)]),ranked=[];
 for(const t of candidates||[]){
  const id=identity(t),name=t.name||id||'?';let why;
  if(!id||seen.has(id))why='identité A/B ou doublon';
  else if(t.noMix)why='lecture sans mix';
  const b=why?null:grid(t.analysis,rhythmOnly);
  if(!why&&(!a||!b))why='grille insuffisante';
  const fit=a&&b?bestFactor(a,b):null;
  if(!why&&fit.error>Math.log2(rhythmOnly?ULTRA.protectedStretch:ULTRA.maxStretch))why='tempo incompatible';
  if(!why&&!rhythmOnly&&keyScore(A.analysis,t.analysis)<.5)why='tonalité éloignée';
  if(why){log('UltraMix · refus '+name+' : '+why);continue}
  seen.add(id);
  const metrics=ultraMetrics(A.analysis,t.analysis,{factor:fit.factor,history:recent,key:id});
  const score=mathematicalScore(metrics);
  ranked.push({track:t,factor:fit.factor,metrics,rhythmOnly,...score});
  log('UltraMix · candidat '+name+' : '+score.score.toFixed(1)+' / 100 · couverture '+Math.round(score.coverage*100)+' % · '+JSON.stringify(metrics));
 }
 // A vote can separate near ties but can never permit an ineligible track.
 const merit=r=>evidenceRank(r.score,r.coverage)+3*Math.tanh((Number(ratings[r.track.key])||0)/3);
 ranked.sort((x,y)=>merit(y)-merit(x));
 for(const x of ranked.slice(ULTRA.maxCandidates))log('UltraMix · refus '+(x.track.name||x.track.key)+' : hors présélection bornée');
 return ranked.slice(0,ULTRA.maxCandidates);
}
function placements(A,{earliest,exitLimit,sr,minSec=ULTRA.shortMinSec,minBlocks=2}){
 const a=grid(A.analysis,true),out=[];
 if(!a||!Number.isFinite(exitLimit))return out;
 const begin=Math.max((A.analysis.audible?.start??0)+ULTRA.minListen,earliest);
 const endLimit=Math.min(A.analysis.audible?.end??A.analysis.durationSec,exitLimit-ULTRA.margin);
 for(let e=0;e<a.db.length;e+=1){
  const end=a.db[e],endSec=a.beats[end];
  if(endSec>endLimit)break;
  // Any measured downbeat can end a four-bar arrangement. This avoids
  // a needless gap of up to four bars before the scheduled AutoMix.
  const phraseEnd=e%4===0||A.analysis.sections?.some(s=>s.endBar===e)||mixSectionAt(A.analysis,e)?.startBar===e;
  for(let n=minBlocks;n<=16;n++){
   const start=end-16*n;if(start<0||!fourBars(a,start,n*4)||!validBeats(a.beats,start,end))continue;
   const startSec=a.beats[start],T=endSec-startSec;
   if(startSec<begin||T<minSec||T>ULTRA.maxSec||T*sr>ULTRA.maxSamples)continue;
   const times=Array.from({length:n},(_,i)=>a.beats.slice(start+16*i,start+16*i+17));
   if(times.some(t=>t.at(-1)-t[0]+2*ULTRA.pad+2*ULTRA.overlap>ULTRA.maxRequestSec))continue;
   const chunks=makeChunks(times,startSec,T);
   const requestSec=chunks.reduce((n,c)=>n+c.to-c.from+2*c.pad,0);
   const phrase=A.analysis.perBar?.phraseStrength?.[e]??.5;
   const score=mathematicalScore({rhythm:1,energy:clamp(1-Math.abs(T-60)/60,0,1),diversity:phrase}).score;
   const startBar=a.db.indexOf(start);
   out.push({start:startSec,end:endSec,T,span:T,resume:endSec,times,chunks,requestSec,cloudCalls:chunks.length,barCount:4*n,score:score+(phraseEnd?1:0)-(T<ULTRA.minSec?20:0),endGap:exitLimit-ULTRA.margin-endSec,phraseEnd,startBar,tempoA:a.bpm,provisionalMeter:A.analysis.grid.source==='ultra-local'&&!A.analysis.grid.meterVerified});
  }
 }
 return out.sort((a,b)=>(a.endGap+(a.phraseEnd?0:1.2))-(b.endGap+(b.phraseEnd?0:1.2))||Math.abs(a.T-60)-Math.abs(b.T-60)||b.score-a.score||b.start-a.start);
}
function bankOptions(A,w,row,aChroma,bChroma,fixed=null){
 const B=row.track,b=grid(B.analysis,row.rhythmOnly),factor=row.factor,opts=[];
 const rhythmOnly=!!row.rhythmOnly;
 if(!rhythmOnly&&(!aChroma?.length||!bChroma?.length))return opts;
 const baseChroma=rhythmOnly?null:w.times.map(t=>phraseChroma(aChroma,t));
 for(let j=0;j<b.db.length;j+=1){
  if(!rhythmOnly&&j%4!==0&&!B.analysis.sections?.some(s=>s.startBar===j)&&mixSectionAt(B.analysis,j)?.startBar!==j)continue;
  const i=b.db[j];
  if(fixed&&Math.abs(b.beats[i]-fixed.from)>1e-7)continue;
  for(const count of fixed?[fixed.variantCount]:[2,1]){
   const end=i+count*16*factor;
   if(!validBeats(b.beats,i,end)||!fourBars(b,i,count*4*factor))continue;
   const variants=Array.from({length:count},(_,v)=>donorBlock(b,i+v*16*factor,factor));
   if(variants.some(v=>!v))continue;
   const from=variants[0].native[0],to=variants.at(-1).native.at(-1),cost=to-from+2*ULTRA.pad;
   if(fixed&&(Math.abs(from-fixed.from)>1e-7||Math.abs(to-fixed.to)>1e-7))continue;
   if(from<(B.analysis.audible?.start??0)+ULTRA.pad||to>(B.analysis.audible?.end??B.analysis.durationSec)-ULTRA.pad||cost>ULTRA.maxBankSec)continue;
   const donorChroma=rhythmOnly?null:variants.map(d=>phraseChroma(bChroma,d.source));let last=-1;
   // A bank can run at half or double tempo. Its own bar count determines
   // whether a four-bar output cell crosses a section boundary.
   const sectionScores=variants.map((_,v)=>{
    const bar=j+v*4*factor,s=mixSectionAt(B.analysis,bar);
    if(!s)return 0;
    if(s.endBar<bar+4*factor)return -5;
    if(['intro','outro','break'].includes(s.label))return -3;
    return s.startBar===bar?4:1;
   });
   const blocks=w.times.map((t,k)=>{
    const choices=variants.map((d,v)=>{
     const m=warpAnchors(t.map(x=>x-w.start),d),h=rhythmOnly?null:harmScore(baseChroma[k],donorChroma[v],0);
     if(!compatibleRates(m.warpOut,m.warpSource,rhythmOnly?ULTRA.protectedStretch:ULTRA.maxStretch))return null;
     const drumsOnly=rhythmOnly||!ultraHarmonyOk(h);
     const metrics=ultraMetrics(A.analysis,B.analysis,{factor,key:B.key,fromA:w.startBar+4*k,toA:w.startBar+4*k+4,fromB:j+v*4*factor,toB:j+(v+1)*4*factor,harmony:h?.score});
     return {...m,score:mathematicalScore(metrics).score-warpPenalty(m.warpOut,m.warpSource)+sectionScores[v],metrics,variant:v,rhythmOnly:drumsOnly};
    }).filter(Boolean).sort((a,b)=>Number(a.rhythmOnly)-Number(b.rhythmOnly)||(b.score-(b.variant===last?5:0))-(a.score-(a.variant===last?5:0)));
    if(!choices.length)return null;last=choices[0].variant;return choices[0];
   });
   // A bad chord in one cell should not exclude every compatible cell
   // of the same bank. Resort to the explicit rhythmic route when none fit.
   const good=blocks.filter(Boolean);
   const melodic=good.filter(x=>!x.rhythmOnly).length;
   if(!good.length||!rhythmOnly&&!melodic)continue;
   const coverage=melodic/good.length;
   opts.push({key:B.key,name:B.name||B.key,from,to,cost,factor,variantCount:count,rhythmOnly,blocks,
    score:mean(good.map(x=>x.score))+coverage*16+(new Set(good.map(x=>x.variant)).size>1?2:0)});
  }
 }
 // Keep both compact/repeated and longer varied banks so a strict budget
 // cannot accidentally discard the only affordable option.
 opts.sort((a,b)=>b.score-a.score);
 if(fixed)return opts; // never discard the bank already paid for
 return [...opts.filter(b=>b.variantCount===2).slice(0,4),...opts.filter(b=>b.variantCount===1).slice(0,4)].sort((a,b)=>b.score-a.score);
}
// Each phrase has a rhythmic lead. A compatible second bank can provide
// its pitched instruments. Both must validate against A independently.
export function arrange(w,banks,recent,prefs={}){
 const n=w.times.length,blocks=[],used=new Set();let run=0;
 for(let i=0;i<n;i++){
  const out=w.times[i].map(x=>x-w.start);
  const previous=blocks.at(-1)?.donor,missing=banks.length-used.size;
  // Hold a coherent groove for at least eight measures when possible;
  // do not alternate donors merely because a new four-bar cell begins.
  const score=b=>b.blocks[i].score+(b.key===previous?(run<2?24:-14):0)
    -(previous===b.key&&blocks.at(-1).variant===b.blocks[i].variant?9:0);
  // A donor may only fit the current phrase. Keep at least one future
  // opportunity for every unused donor (at most two banks).
  const choices=banks.filter(b=>b.blocks[i]&&(n-i>missing||!used.has(b.key))&&
    banks.every(d=>d===b||used.has(d.key)||d.blocks.slice(i+1).some(Boolean))).sort((a,b)=>score(b)-score(a));
  const picked=choices[0];
  if(!picked)return null;
  run=picked.key===previous?run+1:1;used.add(picked.key);
  blocks.push({out,donor:picked.key,...picked.blocks[i],rhythmOnly:picked.rhythmOnly||picked.blocks[i].rhythmOnly});
 }
 if(used.size!==banks.length)return null;
 // Read the boundaries only for the chosen plan. Large track analyses
 // stay in the worker and are never attached to the outgoing plan.
 const info=prefs.barInfo;
 for(const [i,b] of blocks.entries())b.landings=Array.from({length:5},(_,k)=>{
  const bar=w.startBar+4*i+k,lift=info?.barLUFS?.[bar]-info?.barLUFS?.[bar-1];
  const s=mixSectionAt(prefs.master,bar),boundary=s?.startBar===bar;
  if(k===0&&s&&s.endBar>=bar+4){b.section=s.label;b.sectionStart=boundary}
  const strength=info?.phraseStrength?.[bar]||0;
  const landing={strength:boundary?Math.max(strength,s.confidence):strength,lift:Number.isFinite(lift)?clamp(lift/6,-1,1):0};
  if(s?.confidence>=.65){
   landing.section=s.label;
   landing.sectionStart=boundary;
  }
  return landing;
 });
 const style=scoreArrangement(blocks,banks,prefs);
 // Structural phrases group 1, 2 or 4 consecutive four-bar cells.
 const phrases=[];
 for(let i=0;i<blocks.length;){
  let run=1;while(i+run<blocks.length&&blocks[i+run].scene===blocks[i].scene)run++;
  const count=run>=4?4:run>=2?2:1;
  phrases.push({scene:blocks[i].scene,barCount:4*count,start:blocks[i].out[0],end:blocks[i+count-1].out.at(-1)});
  i+=count;
 }
 const p={...w,ok:true,mode:'recomposition',style,adaptive:prefs.style==='auto',donors:banks.map(({blocks,...b})=>b),blocks,phrases};
 p.cloudCalls+=banks.length;p.requestSec+=banks.reduce((s,b)=>s+b.cost,0);
 p.version=5;
 p.performance={performanceVersion:5,trackKey:prefs.trackKey,excluded:(prefs.excluded||[]).filter(t=>ULTRA_FX.includes(t)),
  memory:(prefs.memory||[]).slice(-3),moveRatings:prefs.moveRatings||{}};
 p.gestures=ultraCues(p,recent);
 return p;
}
// In automatic mode prefer a full minute over a shorter duet. Explicit
// mashup requests may use the normal 40–59 s slot if that keeps both banks.
export function chooseUltraPlan(plan,donors,style){
 const duo=donors>=2?plan(2):null;
 if(duo?.ok&&(duo.T>=ULTRA.minSec||(style==='mashup'&&duo.style==='mashup'&&duo.T>=ULTRA.shortMinSec)))return duo;
 const solo=plan(1);
 if(duo?.ok&&(!solo.ok||solo.T<ULTRA.minSec))return duo;
 return solo;
}
export function planUltraMix(A,B,ranked,{earliest=0,exitLimit,sr=48000,aChroma,chromas=new Map(),recent=[],budget={calls:ULTRA.maxCalls,sec:ULTRA.maxCloudSec},count=2,onlyKeys=null,short=false,prefs={},maxEndGap=Infinity}={}){
 if(ranked.length<count)return bad('pas assez de donneurs compatibles');
 const all=placements(A,{earliest,exitLimit,sr,...(short?{minSec:0,minBlocks:1}:{})});
 const eligible=all.filter(w=>w.endGap<=maxEndGap&&w.cloudCalls+count<=budget.calls&&w.requestSec<budget.sec);
 // Prefer 60 s or more when the end stays within one musical bar of the best slot.
 const gap=eligible[0]?.endGap??0,bar=240/(A.analysis.grid.beatBPM||120);
 const priority=w=>w.T>=ULTRA.minSec&&w.endGap<=gap+bar?0:1;
 // Among full-length slots within a bar of the latest valid return, favour
 // handing A back for the first beat of its chorus/drop. Keep shorter
 // recovery slots and the existing deadlines unchanged.
 const preferred=w=>{
  if(priority(w)||!A.analysis.structure)return 0;
  const end=w.startBar+w.barCount,s=mixSectionAt(A.analysis,end);
  return (s?.startBar===end?(['chorus','drop'].includes(s.label)?3:2):0)
   +Number(mixSectionAt(A.analysis,w.startBar)?.startBar===w.startBar);
 };
 const opts=eligible.sort((a,b)=>priority(a)-priority(b)||preferred(b)-preferred(a)).slice(0,short?48:24);
 for(const w of opts){
  if(w.cloudCalls+count>budget.calls)continue;
  const rows=ranked.filter(r=>r.track.key!==A.key&&r.track.key!==B.key&&!r.track.noMix&&(!onlyKeys||onlyKeys.includes(r.track.key))).map(r=>bankOptions(A,w,r,aChroma,chromas.get(r.track.key))).filter(x=>x.length);
  for(let i=0;i<rows.length;i++)for(const c of rows[i]){
   const choices=count===1?[[c]]:rows.slice(i+1).flatMap(row=>row.map(d=>[c,d]));
   for(const banks of choices){
    if(w.requestSec+banks.reduce((s,b)=>s+b.cost,0)>budget.sec)continue;
    const p=arrange(w,banks,recent,{...prefs,trackKey:A.key,barInfo:A.analysis.perBar,master:A.analysis});if(p)return p;
   }
  }
 }
 return bad('aucune phrase compatible avant AutoMix dans le budget restant');
}
// A failed second bank must never cause us to buy the first bank again.
 // Re-evaluate the exact retained source range, not a truncated ranked list.
 // Search complete/native phrase boundaries, longest useful durations first.
export function recoveryUltraPlans(A,ranked,retained,original,{earliest,exitLimit,sr,aChroma,chromas,recent=[],prefs={},budget,maxEndGap=Infinity}){
 const row=ranked.find(r=>r.track.key===retained.key);
 if(!row||!budget||budget.calls<=0||budget.sec<=0)return {plans:[],why:'budget de séparation épuisé'};
 const all=placements(A,{earliest,exitLimit,sr,minSec:0,minBlocks:1});
 const affordable=all.filter(w=>w.endGap<=maxEndGap&&w.cloudCalls<=budget.calls&&w.requestSec<=budget.sec);
 if(!affordable.length)return {plans:[],why:all.length?'budget restant insuffisant pour une phrase':'aucune fin de phrase disponible avant AutoMix'};
 // Favor the original slot, then the longest affordable phrase; shorter
 // alternatives are useful when the surviving donor only matches locally.
 affordable.sort((a,b)=>Number(b.start===original.start&&b.end===original.end)-Number(a.start===original.start&&a.end===original.end)||a.endGap-b.endGap||Math.min(60,b.T)-Math.min(60,a.T)||b.score-a.score);
 const plans=[],lengths=new Set();
 for(const w of affordable){
  const cells=w.times.length;if(lengths.has(cells))continue;
  const fixed=bankOptions(A,w,row,aChroma,chromas.get(row.track.key),retained)[0];
  const p=fixed&&arrange(w,[fixed],recent,{...prefs,trackKey:A.key,barInfo:A.analysis.perBar,master:A.analysis});
  if(!p)continue;
  // arrange includes a new donor call, but this bank is already in RAM.
  p.cloudCalls=w.cloudCalls;p.requestSec=w.requestSec;
  p.recovery=true;plans.push(p);lengths.add(cells);
 }
 return {plans,why:plans.length?'':'harmonie ou tempo incompatibles sur les phrases restantes'};
}
// A role is introduced once per continuous run, not once per four-bar cell.
// The arrangement can change donor/phrase without returning to native A.
function roleCurve(p,b,role){
 if(!b?.roles.includes(role))return ()=>0;
 if(role==='other'&&b.replies){
  // Start and end inside the rest, also keeping overlap samples native.
  const ranges=b.replies;let index=0;
  return t=>{
   while(index<ranges.length&&ranges[index].end<=t)index++;
   const r=ranges[index];
   if(!r||t<=r.start)return 0;
   const edge=Math.min(.18,(r.end-r.start)*.25);
   return smooth((Math.min(t-r.start,r.end-t)-.05)/edge);
  };
 }
 const i=p.blocks.indexOf(b);let first=i,last=i;
 while(first>0&&p.blocks[first-1].roles.includes(role))first--;
 while(last+1<p.blocks.length&&p.blocks[last+1].roles.includes(role))last++;
 const start=p.blocks[first].out[0],end=p.blocks[last].out.at(-1);
 // A long exclusive fade creates a hole in both bass parts. Switch in
 // 12 ms at the bar line, keeping the voices and the drum clock intact.
 const edge=role==='bass'?.012:Math.min((end-start)/2,Math.max(.35,Math.min(2,(b.out[4]-b.out[0]))));
 return t=>Math.min(smooth((t-start)/edge),smooth((end-t)/edge));
}
function roleGains(p,b,role,t){
 const v=roleCurve(p,b,role)(t);
 return role==='bass'?{a:1-smooth(v*2),d:smooth(v*2-1)}:{a:1-v,d:v};
}
// The break lives on the measured four-bar grid. Thin the rhythm over
// bar three, then restore its full level just before the next downbeat.
// Leave both the original voice and pitched accompaniment untouched.
function breakCurve(p,b){
 if(p.style!=='drop'||p.provisionalMeter||b?.scene!=='respiration'||!b.roles.includes('drums'))return null;
 const start=b.out[8],hold=b.out[12],end=b.out[16];
 const release=Math.min(.045,(end-b.out[15])*.2);
 return t=>Math.min(smooth((t-start)/(hold-start)),smooth((end-t)/release));
}
export function ultraGains(p,t){
 const b=p.blocks.find(b=>t>=b.out[0]&&t<b.out.at(-1)),a={vocals:1,drums:1,bass:1,other:1},d={vocals:0,drums:0,bass:0,other:0};
 if(b)for(const role of b.roles){const g=roleGains(p,b,role,t);a[role]=g.a;d[role]=g.d}
 const active=p.gestures?.find(g=>t>=g.start&&t<g.end&&['a-cappella','false-drop','double-drop'].includes(g.type));
 const duck=ultraDuck(active,t),depth=breakCurve(p,b)?.(t)||0;
 if(duck)for(const mix of [a,d]){
  mix.bass*=1-duck*(active.type==='double-drop'?.88:1);
  if(active.type==='a-cappella'){mix.drums*=1-duck;mix.other*=1-duck}
  else if(active.type==='false-drop'){mix.drums*=1-.905*duck;mix.other*=1-.52*duck}
  else mix.other*=1-.72*duck;
 }
 for(const mix of [a,d]){mix.drums*=1-.76*depth;mix.bass*=1-.65*depth}
 return {a,d};
}
export function ultraSourceAt(p,t){return clamp(p.start+t,p.start,p.end)}

const median=v=>{const x=[...v].sort((a,b)=>a-b);return x.length?x[Math.floor(x.length/2)]:NaN};
// Signed errors in ms. A beat cannot borrow an onset from the adjacent
// pulse, even at double tempo. Missing evidence is distinct from zero.
function attackOffsets(onsets,beats,sr,inspect=false){
 return beats.map((t,i)=>{
  if(t<.035||!onsets.length)return NaN;
  const dt=onsets[nearest(onsets,t*sr)]/sr-t;
  const interval=dt>0?beats[i+1]-t:t-beats[i-1];
  // Inspect right up to the offbeat for a contradiction, never use that
  // broad window to move an attack.
  const period=interval||beats[1]-beats[0];
  const radius=inspect?.5*period:Math.min(.1,.45*period);
  return Math.abs(dt)<=radius?dt*1000:NaN;
 });
}
// Independent measured drum attacks versus the declared beat clock.
// A syncopated/missing quarter is inconclusive, not a phase error;
// repeated reliable offsets or insufficient evidence reject the donor.
export function ultraPhaseEvidence(onsets,beats,sr){
 const windows=[],offsets=attackOffsets(onsets,beats,sr);
 for(let q=0;q<4;q++){
  const errors=offsets.slice(Math.floor(q*(beats.length-1)/4),Math.floor((q+1)*(beats.length-1)/4)).filter(Number.isFinite);
  const center=median(errors),support=errors.filter(x=>Math.abs(x-center)<=22).length;
  windows.push({ms:center,support,ok:support>=2});
 }
 const reliable=windows.filter(w=>w.ok),bad=reliable.filter(w=>Math.abs(w.ms)>35);
 const center=median(reliable.map(w=>w.ms)),drift=reliable.filter(w=>Math.abs(w.ms-center)>35);
 return {windows,center,valid:reliable.length>=3&&Math.abs(center)<=30&&bad.length<=1&&drift.length<=1};
}
// Robust phase model from real attacks, allowing one different rhythmic
// motif. Fit a small linear drift only if three windows agree.
export function ultraAttackClock(onsets,beats,sr){
 const ev=ultraPhaseEvidence(onsets,beats,sr);
 const points=ev.windows.map((w,i)=>({...w,t:(beats[Math.floor(i*(beats.length-1)/4)]+beats[Math.floor((i+1)*(beats.length-1)/4)])/2})).filter(w=>w.ok);
 if(points.length<3)return null;
 const slopes=[0,...points.flatMap((a,i)=>points.slice(i+1).map(b=>(b.ms-a.ms)/(b.t-a.t)))].filter(s=>Math.abs(s)<=8);
 const origin=points[0].t;
 const models=slopes.map(slope=>{
  const center=median(points.map(w=>w.ms-slope*(w.t-origin))),at=t=>center+slope*(t-origin);
  const errors=points.map(w=>Math.abs(w.ms-at(w.t))),inliers=errors.filter(e=>e<=22);
  return {at,center,slope,support:inliers.length,loss:inliers.reduce((a,b)=>a+b,0)+Math.abs(slope)*.3};
 }).filter(x=>x.support>=3&&beats.every(t=>Math.abs(x.at(t))<=95)).sort((a,b)=>b.support-a.support||a.loss-b.loss);
 const model=models[0];if(!model)return null;
 // Preserve the robust line for a lone fill or a missing kick. A sequence
 // of corroborating hits can depart from it for a whole bar, or less.
 // A repeated pulse outside the correction range is not a silent bar.
 // Do not infer the beat from the three remaining bars in this case.
 const observed=attackOffsets(onsets,beats,sr,true);
 if(observed.some((ms,i)=>Math.abs(ms)>100&&
    [i+1,i+2].every(j=>Math.abs(observed[j])>100&&Math.abs(Math.abs(observed[j])-Math.abs(ms))<=22)))return null;
 const raw=attackOffsets(onsets,beats,sr);
 const floorMs=Math.max(3,32000/sr);
 const offsets=raw.map((ms,i)=>{
  const predicted=model.at(beats[i]);
  const agrees=j=>Math.abs(raw[j]-ms)<=20;
  const backed=agrees(i-1)||agrees(i+1)||
   raw.filter((_,j)=>j%4===i%4&&agrees(j)).length>=3;
  // Shared downbeats must resolve identically from either side. Each
  // window has padded audio at the edge, but only one sees the next beat.
  const boundary=(i===0||i===raw.length-1)&&Number.isFinite(ms);
  const phase=backed||boundary?ms:predicted;
  return Math.abs(phase)<=floorMs?0:phase;
 });
 // Use the very same beat corrections for the primary and secondary
 // banks, including interpolated subdivisions and local percussive hits.
 return {...model,beatAt:t=>interp(beats,offsets,t)};
}
// Local recovery uses the displayed tempo only as a hypothesis. The
// audio must independently support a full four-bar cell. No global
// analysis, BPM or AutoMix plan is overwritten.
export function recoverUltraClock(onsets,sr,{offset=0,duration,bpm,priorDownbeats=[],meterKnown=false,preferLate=false}={}){
 if(!(bpm>=40&&bpm<=240&&duration>0)||onsets.length<12)return null;
 const hits=Array.from(onsets,x=>x/sr).filter(t=>t>=0&&t<duration);
 if(hits.length<12)return null;
 let best=null;
 const search=(start,end,hint,radius=12)=>{
  const segment=hits.filter(t=>t>=start&&t<end);
  if(segment.length<12)return;
  for(let k=-radius;k<=radius;k++){
   const period=60/(hint*(1+k*.0025)),bins=Math.max(24,Math.round(period/.009)),hist=new Float64Array(bins);
   for(const t of segment){const q=Math.round(((t-start)%period)/period*bins)%bins;hist[q]++}
   const peaks=Array.from({length:bins},(_,i)=>i).sort((a,b)=>
    (hist[(b+bins-1)%bins]+hist[b]+hist[(b+1)%bins])-(hist[(a+bins-1)%bins]+hist[a]+hist[(a+1)%bins])).slice(0,3);
   for(const q of peaks){
    const first=start+q/bins*period;
    const obs=[],all=[];
    for(let n=0,t=first;t<end;n++,t=first+n*period){
     if(t<start+.08||t>end-.08)continue;
     const h=segment[nearest(segment,t)],e=h-t;
     all.push(t);if(Math.abs(e)<=.052)obs.push({n,t:h,e});
    }
    if(all.length<17||obs.length<Math.max(12,all.length*.57))continue;
    const shift=median(obs.map(x=>x.e)),err=median(obs.map(x=>Math.abs(x.e-shift)));
    if(err>.025)continue;
    // Locate a continuous run of independently verified four-bar cells.
    const beats=all.map(t=>t+shift);let downbeatResidue=null,meterVerified=false;
    const votes=[0,0,0,0];
    for(const d of priorDownbeats){const t=d-offset;if(t<beats[0]||t>beats.at(-1))continue;const i=nearest(beats,t);if(Math.abs(beats[i]-t)<.065)votes[i%4]++}
    const order=[0,1,2,3].sort((a,b)=>votes[b]-votes[a]);
    if(votes[order[0]]>=3&&votes[order[0]]>=votes[order[1]]*2){downbeatResidue=order[0];meterVerified=!!meterKnown}
    const phases=downbeatResidue!==null?[downbeatResidue]:[0,1,2,3];
    for(const phase of phases){
     let run=null;
     const save=()=>{
      if(!run)return;
      const count=run.end-run.start,score=(preferLate?Math.min(count,60/period)-Math.max(0,duration-beats[run.end])*1.5:count)+(obs.length/all.length)*.8-err*8-Math.abs(k)*.01;
      if(!best||score>best.score){
       const local=beats.slice(run.start,run.end+1).map(t=>t+offset);
       best={score,grid:{source:'ultra-local',confidence:clamp(obs.length/all.length*.55,.42,.54),pulsesPerBar:4,beatBPM:60/period,beats:local,downbeats:local.filter((_,i)=>i%4===0),meterVerified,tempoStatus:'uncertain',measuredPulseRate:obs.length/all.length,verifiedCells:count/16}};
      }
     };
     for(let i=phase;i+16<beats.length;i+=16){
      const cell=beats.slice(i,i+17);
      const ev=ultraPhaseEvidence(onsets,cell,sr);
      if(ev.valid){if(!run)run={start:i,end:i+16};else run.end=i+16}
      else{save();run=null}
     }
     save();
    }
   }
  }
 };
 // Prefer the reported tempo; only try octave alternatives if no cell
 // can be proved. Short local windows handle changing tempo / breakdowns.
 const scan=(hint,radius=12)=>{
  search(0,duration,hint,radius);
  if(!best||best.grid.verifiedCells<2)for(let start=0;start+16*60/hint<duration;start+=18)search(start,Math.min(duration,start+36),hint,radius);
 };
 scan(bpm);
 if(!best)scan(bpm,24);
 if(!best)for(const factor of [.5,2])if(bpm*factor>=40&&bpm*factor<=240){scan(bpm*factor);if(best)break}
 return best?.grid??null;
}
function recoverGridPCM(m){
 const mono=new Float32Array(m.pcm);
 return {grid:recoverUltraClock(strongOnsets(mono,mono,m.sr),m.sr,{offset:m.offset,duration:mono.length/m.sr,bpm:m.bpm,priorDownbeats:m.priorDownbeats,meterKnown:m.meterKnown,preferLate:m.preferLate})};
}
function donorAnchors(bank,b,sr,native=null){
 const source=b.warpSource.map(t=>t-bank.offset),clock=ultraAttackClock(bank.onsets,source,sr);
 if(!clock)throw Error('attaques donneur insuffisamment stables');
 // Map measured attacks to measured attacks. The audio buffer boundaries
 // are fixed on A's native clock, independently of the beat correction.
 const hits=b.warpSource.map((t,i)=>t+clock.beatAt(source[i])/1000);
 const goals=b.warpOut.map(t=>t+(native?native.at(t)/1000:0));
 if(!compatibleRates(goals,hits,ULTRA.protectedStretch))throw Error('étirement local hors limites');
 const start=b.warpOut[0],end=b.warpOut.at(-1);
 const out=goals.slice(),input=hits.slice();
 out[0]=start;out[out.length-1]=end;
 input[0]=interp(goals,hits,start);input[input.length-1]=interp(goals,hits,end);
 return {out,input,targets:goals.map(t=>t-start)};
}
// Check the rendered drums against A, before intentional cuts. A median
// can hide one displaced bar, or alternate early and late beats.
function checkRenderedClock(hits,targets,sr){
 const evidence=ultraPhaseEvidence(hits,targets,sr);
 const errors=attackOffsets(hits,targets,sr).slice(0,-1).map(Math.abs);
 const offBeat=errors.filter(x=>x>20);
 const repeated=errors.some((x,i)=>x>20&&errors[i-1]>20);
 const valid=evidence.valid&&Math.abs(evidence.center)<=18&&!repeated&&offBeat.length<=2&&
  evidence.windows.every(w=>!w.ok||Math.abs(w.ms)<=22);
 return {valid,measured:errors.filter(Number.isFinite).length,over20ms:offBeat.length,
  maxMs:Math.max(0,...errors.filter(Number.isFinite))};
}
function stemBank(m){
 const {sampleCount,sr,offset,gain}=m;
 const stems=unpackStems(m.stemPCM,sampleCount,ROLES,'Pistes donneur');
 if(rms(stems.drums.L,stems.drums.R)<.003)throw Error('batterie donneur inaudible');
 // Only instrumental roles survive the worker call; no donor vocals or raw PCM.
 const ref={L:stems.drums.L,R:stems.drums.R};
 return {stems:Object.fromEntries(ROLES.map(k=>[k,stems[k]])),ref,offset,gain,traces:new Map(),onsets:strongOnsets(ref.L,ref.R,sr)};
}
function gestureBus(L,R,sr,g){
 if(g.type!=='echo')return applyDjEffect(L,R,sr,g);
 const a=Math.round(g.start*sr),n=Math.round(g.duration*sr),delay=Math.max(1,Math.round(g.beat*.5*sr)),l=L.slice(),r=R.slice();
 for(let i=0;i<n&&a+i<L.length;i++){
  const k=a+i,j=k-delay,w=g.depth*.55*Math.sin(Math.PI*i/Math.max(1,n-1))**2;
  if(j>=0){l[k]=L[k]+w*L[j];r[k]=R[k]+w*R[j]}
 }
 return {L:l,R:r};
}
// A quiet optional stem must never force its original counterpart out.
 // The donor's drums remain compulsory: phase evidence cannot be invented.
const ROLE_FLOOR=.0025;
function audibleRole(stem,gain,sr){
 const all=rms(stem.L,stem.R)*gain;
 if(!Number.isFinite(all)||all<ROLE_FLOOR)return false;
 // A long breakdown is not a suitable replacement. Allow normal musical
 // rests, but require measurable content in at least half the phrase.
 const step=Math.max(1,Math.round(sr*1.5));let heard=0,total=0;
 for(let i=0;i<stem.L.length;i+=step){const end=Math.min(stem.L.length,i+step);if(end-i<step*.3&&total)continue;total++;if(rms(stem.L,stem.R,i,end)*gain>=ROLE_FLOOR)heard++}
 return heard>=Math.ceil(total/2);
}
function availableRoles(block,warped,bank,sr){
 if(!audibleRole(warped.drums,bank.gain,sr))throw Error('batterie donneur inaudible');
 return block.roles.filter(role=>role==='drums'||audibleRole(warped[role],bank.gain,sr));
}
// Keep separation context on both sides, but play each sample from its
// phase-checked owner exactly once. Smooth only a discontinuity at the cut,
// without shifting time, overwriting an attack or summing a second kick.
function joinCore(dst,src,at,sr){
 const length=Math.min(src.length,dst.length-at);
 dst.set(src.subarray(0,length),at);
 const n=Math.min(at,length,Math.round(.003*sr));
 if(n<2)return;
 const step=dst[at]-dst[at-1];
 const neighbour=Math.max(Math.abs(dst[at-1]-dst[at-2]),Math.abs(dst[at+1]-dst[at]));
 if(Math.abs(step)<=Math.max(.0005,neighbour*2))return;
 for(let i=0;i<n;i++){
  const delta=.5*step*(1-smooth(i/(n-1)));
  dst[at-1-i]+=delta;dst[at+i]-=delta;
 }
}
function renderChunk(m,banks){
 const {sr,plan,from,to,offset,gainA,sampleCount}=m,n=Math.round(to*sr)-Math.round(from*sr);
 const A=unpackStems(m.stemPCM,sampleCount,ALL_ROLES,'Pistes A');
 const original=unpackStems(m.originalPCM,sampleCount,['native'],'Signal original').native;
 const p={...plan,blocks:plan.blocks.map(b=>({...b,roles:b.roles.slice()}))};
 const L=new Float32Array(n),R=new Float32Array(n),BL=new Float32Array(n),BR=new Float32Array(n),clip0=Math.round(from*sr),base=Math.round(p.start*sr)-Math.round(offset*sr)+clip0;
 // Resolve optional roles for every complete phrase in this chunk before
 // computing envelopes, so neighbouring gains agree on the same boundary.
 for(const b of p.blocks){
  const bs=Math.round(b.out[0]*sr),be=Math.round(b.out.at(-1)*sr);
  if(bs<clip0||be>clip0+n)continue;
  const lo=base+bs-clip0,hi=lo+be-bs;
  b.roles=b.roles.filter(role=>role==='drums'||!Number.isFinite(b.roleRms?.[role])||b.roleRms[role]*10**.2>=rms(A[role].L,A[role].R,lo,hi)*gainA*.25);
 }
 const used=new Set(m.usedGestures||[]),history=m.gestureHistory||[],appliedGestures=[],ordinary=[],limit=m.gestureLimit??2;
 const policy=p.performance||{},reserved=p.gestures.map(g=>g.type);
 const memory=banks.get(p.donors[0]?.key);
 const aOns=strongOnsets(A.drums.L,A.drums.R,sr),phase=[],resolved=[],nativeClocks=new Map();let originalOns;
 // Detect unreliable native phrases before changing any adjacent envelopes.
 for(const b of p.blocks){
  const bs=Math.round(b.out[0]*sr),be=Math.round(b.out.at(-1)*sr);
  if(!b.roles.length||bs<clip0||be>clip0+n)continue;
  const beats=b.out.map(t=>p.start+t-offset);let reference=aOns,model=ultraAttackClock(reference,beats,sr);
  if(!model){originalOns??=strongOnsets(original.L,original.R,sr);reference=originalOns;model=ultraAttackClock(reference,beats,sr)}
  if(!model){b.roles=[];b.reason='grille de A non confirmée';continue}
  nativeClocks.set(b,{reference,model});
 }
 for(const b of p.blocks){
  const bs=Math.round(b.out[0]*sr),be=Math.round(b.out.at(-1)*sr);
  if(bs<clip0||be>clip0+n)continue;
  const keepNative=reason=>{
   b.roles=[];resolved.push({start:b.out[0],donor:b.donor,roles:[],reason});
   for(let i=Math.max(0,bs-clip0);i<Math.min(n,be-clip0);i++){
    const k=base+i;
    // At the end the protected original voice/bass are added back once.
    L[i]=(original.L[k]-A.vocals.L[k]-A.bass.L[k])*gainA;
    R[i]=(original.R[k]-A.vocals.R[k]-A.bass.R[k])*gainA;
    BL[i]=A.bass.L[k]*gainA;BR[i]=A.bass.R[k]*gainA;
   }
  };
  if(!b.roles.length){keepNative(b.reason||'phrase non calée');continue}
  try{
  const bank=banks.get(b.donor);if(!bank)throw Error('banque absente');
  const {reference=aOns,model:nativeModel=null}=nativeClocks.get(b)||{};
  if(!nativeModel)throw Error('grille de A non confirmée');
  const nativeClock={at:t=>nativeModel.beatAt(p.start+t-offset)};
  // Every source uses its own measured attacks against the same A clock.
  // The secondary drums are analysed for alignment but never summed.
  const prepare=(source,owner,requested)=>{
   const anchors=donorAnchors(owner,source,sr,nativeClock);
   const audio=warpBank(owner,sr,anchors.out,anchors.input,requested);
   const valid=availableRoles({roles:requested},audio,owner,sr);
   const hits=strongOnsets(audio.drums.L,audio.drums.R,sr);
   const common=source.warpOut.filter(t=>b.out.some(x=>Math.abs(x-t)<1e-6));
   const native=ultraPhaseEvidence(reference,common.map(t=>p.start+t-offset),sr);
   const donor=ultraPhaseEvidence(hits,common.map(t=>t-source.warpOut[0]),sr);
   const alignment=checkRenderedClock(hits,anchors.targets,sr);
   if(!alignment.valid)throw Error('calage de phrase non confirmé : '+source.donor);
   const proof={start:b.out[0],donor:source.donor,native,warped:donor,alignment};
   return {audio,valid,proof,hits};
  };
  let secondDrums,secondHits;
  const split=b.layer&&b.roles.length>1;
  const {audio:warped,valid:roles,proof,hits}=prepare(b,bank,split?['drums']:b.roles);
  const gains={drums:bank.gain,bass:bank.gain,other:bank.gain};
  if(split){
   const secondary=banks.get(b.layer.donor);
   if(!secondary)throw Error('banque secondaire absente');
   try{
    const tonal=prepare(b.layer,secondary,b.roles);
    for(const role of tonal.valid)if(role!=='drums'){
     warped[role]=tonal.audio[role];gains[role]=secondary.gain;roles.push(role);
    }
    if(roles.length>1){proof.layer=tonal.proof;secondDrums=tonal.audio.drums;secondHits=tonal.hits}
   }catch(e){
    if(!musicalFailure(e))throw e;
    proof.heldReason=e.message;
   }
  }
  phase.push(proof);
  // All edits (including stored motifs) use A's actual interior beats.
  // Preserve the first/last sample for the native joins and chunk lookup.
  b.out=b.out.map((t,i)=>i===0||i===b.out.length-1?t:t+nativeClock.at(t)/1000);
  const lo=clamp(base+bs-clip0,0,A.drums.L.length),hi=clamp(lo+be-bs,lo,A.drums.L.length);
  const cue=p.gestures.find(g=>g.start>=b.out[0]&&g.end<=b.out.at(-1));
  if(roles.includes('other')){
   b.replies=melodicReplies({b,voice:A.vocals,native:original,other:warped.other,offset:lo,sr});
   // Leave the lead room for one answer, with priority for a planned
   // vocal quotation. Never add a melodic riff on top of it.
   if(cue?.type==='vocal-chop')b.replies=b.replies.filter(r=>r.end<=cue.start||r.start>=cue.end);
   if(p.adaptive&&b.replies.length){
    const r=b.replies.sort((a,z)=>(z.end-z.start)-(a.end-a.start))[0];
    const end=b.out.find(t=>t>=r.start+3.5*(b.out[16]-b.out[0])/16);
    b.replies=[{start:r.start,end:Math.min(r.end,end??r.end)}];
   }
   if(!b.replies.length)roles.splice(roles.indexOf('other'),1);
  }
  proof.harmony=guardUltraStems({b,roles,A,warped,offset:lo,sr});
  const levels={};
  for(const role of roles){
   const a=rms(A[role].L,A[role].R,lo,hi)*gainA,d=rms(warped[role].L,warped[role].R)*gains[role];
   levels[role]=gains[role]*10**(clamp(20*Math.log10(Math.max(.003,a)/d),-4,4)/20);
  }
  proof.groove=guardUltraGroove({b,A,warped,roles,offset:lo,sr,gainA,levels});
  if(proof.groove.opposed)throw Error('calage de caisse claire opposé');
  const idx=p.blocks.indexOf(b),prev=p.blocks[idx-1],next=p.blocks[idx+1];
  // The left cell may have been mixed expecting a continuous donor bass.
  // If the right stem fails late, hand the last 12 ms back to A before
  // this boundary. Across chunks joinCore smooths the submitted output.
  if(b.roles.includes('bass')&&!roles.includes('bass')&&prev?.roles.includes('bass')&&bs>clip0){
   const end=bs-clip0,edge=Math.min(end,Math.round(.012*sr));
   for(let j=0;j<edge;j++){
    const i=end-edge+j,v=smooth(1-j/(edge-1)),a=1-smooth(v*2),d=smooth(v*2-1);
    BL[i]=BL[i]*d+A.bass.L[base+i]*gainA*a;
    BR[i]=BR[i]*d+A.bass.R[base+i]*gainA*a;
   }
  }
  b.roles=roles;
  const held=proof.harmony.rejected.length?'conflit harmonique':proof.groove.weakBass.length?'grave irrégulier':null;
  resolved.push({start:b.out[0],donor:b.donor,roles,out:b.out,replies:b.replies,held});
  // Follow each actual source across a change in instrumentation.
  b.allowExit=!!next?.roles.length&&Math.abs(nativeClock.at(b.out[16]))<=5;
  const source=(cell,role)=>role!=='drums'&&cell.layer?cell.layer:cell;
  const continuous=(a,z)=>a.donor===z.donor&&Math.abs(a.warpSource.at(-1)-z.warpSource[0])<.001;
  const seams=Object.fromEntries(roles.map(role=>{
   const here=source(b,role);
   return [role,{left:prev?.roles.includes(role)&&!continuous(source(prev,role),here),
    right:next?.roles.includes(role)&&!continuous(here,source(next,role))}];
  }));
  const splice=(role,t)=>{
   const seam=seams[role];
   return Math.min(seam?.left?smooth((t-b.out[0])/.009):1,seam?.right?smooth((b.out.at(-1)-t)/.009):1);
  };
  // Keep a single drum quotation across chunk boundaries.
  let action=null;
  if(limit>appliedGestures.length){
   const motif=memory?.motif&&idx-memory.motif.index>=2?memory.motif:null;
   if(memory&&!memory.motif)memory.motif=rememberDrum(b,warped.drums,sr,idx);
   // Resolve toneplay only inside a planned texture slot, after phase, stem
   // harmony and groove checks, using the separated audio already in RAM.
   let tone;
   if(p.version>=5&&p.adaptive&&!p.provisionalMeter&&roles.includes('other')&&
      !used.has('toneplay')&&history.at(-1)!=='toneplay'&&!policy.excluded?.includes('toneplay')){
    tone=playToneReply({b,cue,voice:A.vocals,nativeOther:A.other,other:warped.other,
     bass:roles.includes('bass')?{stem:warped.bass,offset:0}:{stem:A.bass,offset:lo},offset:lo,sr});
   }
   if(tone){appliedGestures.push(tone);used.add(tone.type)}
   else action=placeUltraCue({cue,b,sr,voice:A.vocals,native:original,offset:lo,
    drums:warped.drums,bass:warped.bass,hits,second:secondDrums,motif,policy,used:[...used,history.at(-1)],reserved});
   // The V5 turntable plays the isolated percussion deck. Keep the low
   // end, main instrumental and lead vocal running on their own buses.
   const drumDeck=action?.performanceVersion===5&&['scratch','cut'].includes(action.type);
   if(drumDeck){
    const deckCue={...action,grid:b.out.map(t=>t-b.out[0])};
    if(playDeckMove({cue:deckCue,bus:warped.drums,hits,sr})){
     action.technique=deckCue.technique;appliedGestures.push(action);used.add(action.type);
    }else action=null;
   }
   if(action&&ULTRA_MOVES.includes(action.type)){
    if(action.type==='a-cappella'||playDrumMove({cue:action,b,drums:warped.drums,second:secondDrums,hits,secondHits,motif,sr})){
     appliedGestures.push(action);used.add(action.type);
    }else action=null;
   }
   if(action&&!drumDeck&&!ULTRA_MOVES.includes(action.type)){
    ordinary.push(action);
    // Reserve replacements too. A fallback in this chunk cannot displace
    // a later gesture or be picked as a substitute twice.
    reserved.push(action.type);
   }
  }
  const thin=breakCurve(p,b);
  const exposed=action?.type==='a-cappella',delayed=action?.type==='false-drop',drop=action?.type==='double-drop';
  const curves=Object.fromEntries(ROLES.map(role=>[role,roles.includes(role)?roleCurve(p,b,role):()=>0]));
  for(let i=Math.max(0,bs-clip0);i<Math.min(n,be-clip0);i++){
   const k=base+i,t=(clip0+i)/sr,j=clip0+i-bs;
   const vd=curves.drums(t)*splice('drums',t),vo=curves.other(t)*splice('other',t),vb=curves.bass(t);
   const db=smooth(vb*2-1)*splice('bass',t),ab=1-smooth(vb*2),ad=1-vd,ao=1-vo,wet=Math.max(vd,1-ab,vo);
   const d=A.drums,o=A.other,bassA=A.bass,voice=A.vocals;
   const lift=drop?ultraDuck(action,t):0,melody=1-.72*lift;
   const depth=thin?thin(t):0,beatLevel=1-.76*depth,lowLevel=1-.65*depth;
   const residualL=original.L[k]-voice.L[k]-d.L[k]-o.L[k]-bassA.L[k],residualR=original.R[k]-voice.R[k]-d.R[k]-o.R[k]-bassA.R[k];
   L[i]=(residualL*(1-wet)+beatLevel*ad*d.L[k]+ao*o.L[k]*melody)*gainA;
   R[i]=(residualR*(1-wet)+beatLevel*ad*d.R[k]+ao*o.R[k]*melody)*gainA;
   BL[i]=lowLevel*ab*bassA.L[k]*gainA;BR[i]=lowLevel*ab*bassA.R[k]*gainA;
   for(const role of roles){
    const g=(role==='bass'?lowLevel*db:role==='drums'?beatLevel*vd:vo*melody)*levels[role];
    const l=g*(warped[role].L[j]||0),r=g*(warped[role].R[j]||0);
    if(role==='bass'){BL[i]+=l;BR[i]+=r}
    else {L[i]+=l;R[i]+=r}
   }
   if(lift){BL[i]*=1-.88*lift;BR[i]*=1-.88*lift}
   if(exposed||delayed){
    const duck=ultraDuck(action,t);
    const bed=1-duck*(exposed?1:.52);
    L[i]*=bed;R[i]*=bed;BL[i]*=1-duck;BR[i]*=1-duck;
   }
  }
  }catch(e){if(!musicalFailure(e))throw e;const i=phase.findIndex(x=>x.start===b.out[0]);if(i>=0)phase.splice(i,1);keepNative(e.message)}
 }
 const bus={L,R};
 const validBlocks=p.blocks.filter(b=>b.roles.length&&phase.some(x=>x.start===b.out[0]));
 const fits=g=>validBlocks.some(b=>g.start>=b.out[0]&&g.end<=b.out.at(-1));
 const selected=ordinary.filter(g=>fits(g)&&!used.has(g.type)&&g.type!==history.at(-1));
 // Late phrase rejection must not silently erase the whole DJ performance.
 // One replacement on a verified cell is allowed, under the same global cap.
 const chunkCues=p.gestures.filter(g=>g.start>=from&&g.end<=to);
 if(limit>0&&!selected.length&&!appliedGestures.length&&validBlocks.length&&chunkCues.length&&!chunkCues.some(g=>g.phraseRole)){
  const backup=planUltraGestures({blocks:validBlocks,history,seed:p.donors?.map(d=>d.key).join('|')||'ultra',...policy,performanceVersion:p.version,safeOnly:true,excluded:[...used,...(policy.excluded||[]),...reserved]});
  if(backup.length)selected.push(backup[0]);
 }
 for(const g of selected.slice(0,Math.max(0,limit-appliedGestures.length))){
  if(used.has(g.type)||g.type===(appliedGestures.at(-1)?.type||history.at(-1)))continue;
  if(['cut','scratch','spinback','brake','vocal-chop','echo'].includes(g.type)&&!p.provisionalMeter){
   const b=validBlocks.find(b=>g.start>=b.out[0]&&g.end<=b.out[16]);
   if(!b)continue;
   const left=Math.round(b.out[0]*sr)-clip0,right=Math.round(b.out[16]*sr)-clip0;
   const cell={L:L.subarray(left,right),R:R.subarray(left,right)};
   const cue={...g,grid:b.out.map(t=>t-b.out[0])};
   if(['cut','spinback','scratch','brake'].includes(g.type)){
    // Include the bass only on the cue and the source beat(s) it reads.
    const a=left+Math.round(cue.grid[Math.max(0,g.first-2)]*sr);
    const z=Math.min(right,left+Math.round(cue.grid[g.last]*sr));
    for(let i=a;i<z;i++){L[i]+=BL[i];R[i]+=BR[i];BL[i]=0;BR[i]=0}
   }
   if(g.type!=='brake'){
    const perform=cue=>playDeckMove({cue,bus:cell,voice:A.vocals,offset:base+left,sr,wordCues:m.wordCues,sourceTime:p.start+b.out[0]});
    let played=perform(cue);
    if(!played&&g.type==='vocal-chop'&&!reserved.includes('echo')&&!used.has('echo')&&
       history.at(-1)!=='echo'&&!policy.excluded?.includes('echo')){
     const echo={...cue,type:'echo'};
     if(!policy.memory?.flat().includes(ultraSignature(echo))&&perform(echo)){
      g.type='echo';cue.technique=echo.technique;played=true;
     }
    }
    if(played){
     g.technique=cue.technique;
     appliedGestures.push(g);used.add(g.type);
    }
    continue;
   }
  }
  // Process only the gesture and its source beat, not a whole 30 s chunk.
  const lo=Math.max(0,Math.floor((g.start-from-g.beat*1.1)*sr)),hi=Math.min(n,Math.ceil((g.end-from)*sr)+1);
  const fx=gestureBus(bus.L.subarray(lo,hi),bus.R.subarray(lo,hi),sr,{...g,start:g.start-from-lo/sr});
  if(!fx.L.some((x,i)=>Math.abs(x-bus.L[lo+i])>1e-6||Math.abs(fx.R[i]-bus.R[lo+i])>1e-6))continue;
  bus.L.set(fx.L,lo);bus.R.set(fx.R,lo);appliedGestures.push(g);used.add(g.type);
 }
 for(let i=0;i<n;i++){bus.L[i]+=A.vocals.L[base+i]*gainA+BL[i];bus.R[i]+=A.vocals.R[base+i]*gainA+BR[i]}
 appliedGestures.sort((a,b)=>a.start-b.start);
 return {...bus,phase,resolved,appliedGestures,nativeClicks:clickRate(original.L,original.R,sr),transfer:[bus.L.buffer,bus.R.buffer]};
}
const activeBanks=new Map();
const musicalFailure=e=>/calage|attaques donneur|grille de A|étirement local|dérive du réarrangement|batterie.*inaudible/i.test(e.message||'');
function verifyBankBlocks(bank,blocks,sr){
 // Identical source, timing and roles share preflight measurements only.
 // Never reuse rendered PCM or live phase evidence against a different A.
 const roles=[],checked=new Map();
 for(const b of blocks){
  try{
   const signature=JSON.stringify([b.warpSource,b.warpOut.map(t=>t-b.warpOut[0]),b.roles]);
   const same=checked.get(signature);
   if(same){roles.push({...same,start:b.out[0],donor:b.donor});continue}
   const anchors=donorAnchors(bank,b,sr);
   const warped=warpBank(bank,sr,anchors.out,anchors.input,b.roles);
   const evidence=checkRenderedClock(strongOnsets(warped.drums.L,warped.drums.R,sr),anchors.targets,sr);
   if(!evidence.valid)throw Error('calage donneur non confirmé');
   roles.push({start:b.out[0],donor:b.donor,roles:availableRoles(b,warped,bank,sr),roleRms:Object.fromEntries(b.roles.map(k=>[k,rms(warped[k].L,warped[k].R)*bank.gain]))});
   checked.set(signature,roles.at(-1));
  }catch(e){if(!musicalFailure(e))throw e;roles.push({start:b.out[0],donor:b.donor,roles:[],reason:e.message})}
 
 }
 return roles;
}
export const ultraOps={
 ultraLocal:m=>localAccents(m,ultraAttackClock),
 ultraPlan({A,B,ranked,options,count}){
  const plan=n=>planUltraMix(A,B,ranked,{...options,count:n});
  return {result:count?plan(count):chooseUltraPlan(plan,ranked.length,options.prefs?.style)};
 },
 ultraRecoverGrid:recoverGridPCM,
 ultraInit(m){
  const bank=stemBank(m);
  const resolved=verifyBankBlocks(bank,m.blocks,m.sr);
  if(!resolved.some(x=>x.roles.length))throw Error(resolved[0]?.reason||'aucune phrase donneur calée');
  activeBanks.set(m.bank.key,bank);return {resolved}
 },
 ultraValidate(m){
  const bank=activeBanks.get(m.key);if(!bank)throw Error('banque absente');
  const resolved=verifyBankBlocks(bank,m.blocks,m.sr);if(!resolved.some(x=>x.roles.length))throw Error(resolved[0]?.reason||'aucune phrase donneur calée');return {resolved}
 },
 ultraDrop(m){activeBanks.delete(m.key);return {}},
 ultraChunk(m){return renderChunk(m,activeBanks)},
 ultraDispose(){activeBanks.clear();return {}},
 ultraVerify(m){
  const {L,R,sr,nativeHead,nativeTail}=m;
  if(L.length!==R.length||!L.length)return {valid:false,why:'signal absent'};
  for(let i=0;i<L.length;i++)if(!Number.isFinite(L[i])||!Number.isFinite(R[i]))return {valid:false,why:'signal non fini'};
  let max=0,min=Infinity,previous=null,maxJump=0,unexpectedDrop=false,unexpectedJump=false;
  const db=(a,b)=>20*Math.abs(Math.log10(Math.max(.001,a)/Math.max(.001,b)));
  for(let i=0;i+sr<=L.length;i+=sr){
   const x=rms(L,R,i,i+sr),k=i/sr,ref=m.nativeRms?.[k],prevRef=m.nativeRms?.[k-1];
   max=Math.max(max,x);min=Math.min(min,x);
   if(Number.isFinite(ref)&&ref>.006&&x<ref*.18)unexpectedDrop=true;
   if(previous!==null){const jump=db(x,previous);maxJump=Math.max(maxJump,jump);if(Number.isFinite(ref)&&Number.isFinite(prevRef)&&jump>16&&jump>db(ref,prevRef)+8)unexpectedJump=true}
   previous=x;
  }
  if(max<.006||(m.nativeRms?(unexpectedDrop||unexpectedJump):(min<Math.max(.001,max*.035)||maxJump>16)))return {valid:false,why:'niveau discontinu ou passage silencieux créé par le mix'};
  const refPeak=estimatedTruePeak(L,R);if(refPeak>PEAK_CEILING)limit(L,R,sr,PEAK_CEILING,.3);
  const keep=Math.min(nativeTail.L.length,L.length);
  for(let i=0;i<keep;i++){const j=L.length-keep+i,k=nativeTail.L.length-keep+i,w=smooth(i/Math.max(1,keep*.35));L[j]=L[j]*(1-w)+nativeTail.L[k]*w;R[j]=R[j]*(1-w)+nativeTail.R[k]*w}
  for(let i=0;i<nativeHead.L.length;i++){const w=1-smooth((i-nativeHead.L.length*.65)/Math.max(1,nativeHead.L.length*.35));L[i]=L[i]*(1-w)+nativeHead.L[i]*w;R[i]=R[i]*(1-w)+nativeHead.R[i]*w}
  const peak=estimatedTruePeak(L,R),clicks=clickRate(L,R,sr);
  if(!Number.isFinite(peak+clicks)||peak>PEAK_CEILING*1.006||clicks>m.clickRef+2)return {valid:false,why:'crête ou clics hors limites'};
  return {valid:true,L,R,peak,refPeak,clicks,maxJump,transfer:[L.buffer,R.buffer]};
 }
};
// Only A and one pre-screened C are read. Keep enough time to schedule
// the result, regardless of how late separation stopped.
export async function buildLocalUltra({A,B,candidates,earliest,exitLimit,position=()=>0,engine,cancelled=()=>false,gainA=1,prefs={},copyTransport=safariTransport()}){
 const base=grid(A.analysis,true),sr=A.buffer?.sampleRate,end=exitLimit-ULTRA.margin;
 if(!base||!sr||A.noMix||B.noMix||!B.key||!A.key||A.key===B.key)return bad('grille locale absente');
 const pattern=localPattern(prefs.patterns,prefs.ratings,prefs.style,prefs.excluded);
 const seen=new Set([A.key,B.key]);
 for(const t of candidates.slice(0,ULTRA.maxCandidates)){
  if(cancelled())return bad('préparation annulée');
  if(!t?.key||t.noMix||seen.has(t.key))continue;
  seen.add(t.key);
  const c=grid(t.analysis,true);
  if(!c||bestFactor(base,c).error>Math.log2(ULTRA.protectedStretch))continue;
  const from=c.db.find(i=>fourBars(c,i,4)&&validBeats(c.beats,i,i+16)&&
   c.beats[i]>=(t.analysis.audible?.start??0)+.15&&c.beats[i+16]<=(t.analysis.audible?.end??t.analysis.durationSec));
  if(from==null)continue;
  const last=base.db.findLast(i=>base.beats[i]<=Math.min(end,A.analysis.audible?.end??A.buffer.duration));
  if(last==null||end-base.beats[last]>ULTRA.maxEndGap)return bad('fin de phrase trop éloignée');
  if(base.beats[last]-Math.max(earliest,position()+1)<3.2)break;
  try{
   const buf=t.buffer||await t.load();
   if(cancelled())return bad('préparation annulée');
   if(buf.sampleRate!==sr)continue;
   const first=[6,5,4,3,2,1].map(n=>last-16*n).find(i=>i>=0&&base.beats[i]>=Math.max(earliest,position()+1,
    (A.analysis.audible?.start??0)+ULTRA.minListen)&&base.beats[last]-base.beats[i]<=48&&
    (base.beats[last]-base.beats[i])*sr<=ULTRA.maxSamples&&fourBars(base,i,(last-i)/4)&&validBeats(base.beats,i,last));
   if(first==null)break;
   const a=nativeRange(A.buffer,base.beats[first],base.beats[last]);
   const d=nativeRange(buf,c.beats[from]-.15,c.beats[from+16]);
   for(let i=0;i<d.L.length;i++)d.L[i]=(d.L[i]+d.R[i])*.5;
   const beats=base.beats.slice(first,last+1).map(t=>t-a.offset);
   const sourceBeats=c.beats.slice(from,from+17).map(t=>t-d.offset);
   const firstBar=base.db.indexOf(first);
   const sections=firstBar<0?[]:Array.from({length:(last-first)/4},(_,i)=>
     mixSectionAt(A.analysis,firstBar+i)?.label??null);
   const {result}=await engine.call({op:'ultraLocal',sr,L:a.L,R:a.R,mono:d.L,beats,sourceBeats,pattern,sections,gain:gainA},
     copyTransport?[]:[a.L.buffer,a.R.buffer,d.L.buffer]);
   if(cancelled())return bad('préparation annulée');
   if(!result.ok)continue;
   const start=a.offset,T=result.L.length/sr,resume=start+T;
   if(start<=position()+.25)continue;
   return {...result,plan:{version:5,mode:'local',local:true,style:'rhythm',pattern,start,T,end:resume,resume,
     donors:[{key:t.key,name:t.name,rhythmOnly:true}],blocks:[],gestures:[]}};
  }catch(e){if(cancelled())return bad('préparation annulée')}
  finally{t.release?.()}
 }
 return bad('aucune rythmique locale compatible');
}

export async function buildUltraMix({engine,A,B,candidates=[],separate,earliest=0,exitLimit,recent=[],recentDonors=[],prefs={},gainA=1,cancelled=()=>false,position=()=>0,chroma,loadChroma,saveChroma,log=()=>{},copyTransport=safariTransport()}){
 let usedSec=0,usedCalls=0;const loaded=new Set();
 const transferPCM=(pcm,owns)=>copyTransport?[]:[...new Set(owns?pcm:[])];

 const check=deadline=>{if(cancelled())throw Error('UltraMix remplacé');if(Number.isFinite(deadline)&&position()>deadline-2)throw Error('UltraMix prêt trop tard')};
 const budget=()=>({calls:ULTRA.maxCalls-usedCalls,sec:ULTRA.maxCloudSec-usedSec});
 try{
  check();if(!A?.key||!B?.key||A.key===B.key||A.noMix||B.noMix)return bad('identités ou autorisation invalides');
  const sr=A.buffer.sampleRate;
  // Decode no additional full tracks concurrently. Downsample only a
  // bounded segment into an owned 8 kHz mono buffer for the worker.
  const localGrid=async(track,buffer,start,end,preferLate=false)=>{
   const g=track.analysis?.grid,bpm=g?.beatBPM;if(!(bpm>=40&&bpm<=240)||end-start<16*60/bpm)return null;
   const sourceRate=buffer.sampleRate,rate=Math.min(sourceRate,8000),ratio=sourceRate/rate,lo=Math.max(0,Math.round(start*sourceRate)),hi=Math.min(buffer.length,Math.round(end*sourceRate));
   const L=buffer.getChannelData(0),R=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1)),mono=new Float32Array(Math.max(0,Math.floor((hi-lo)/ratio)));
   for(let i=0;i<mono.length;i++){
    if(i&&i%65536===0){await new Promise(resolve=>setTimeout(resolve,0));check()}
    const a=lo+Math.floor(i*ratio),z=Math.min(hi,lo+Math.floor((i+1)*ratio));let v=0;for(let j=a;j<z;j++)v+=(L[j]+R[j])*.5;mono[i]=v/Math.max(1,z-a)}
   check();const r=await engine.call({op:'ultraRecoverGrid',pcm:mono.buffer,sr:rate,offset:lo/sourceRate,bpm,preferLate,priorDownbeats:Array.from(g.downbeats||[]),meterKnown:[4,8].includes(g.pulsesPerBar)&&(g.meter?.confidence??g.confidence)>=.55},copyTransport?[]:[mono.buffer]);check();
   if(!r.grid)return null;
   log('UltraMix · grille locale mesurée : '+r.grid.beatBPM.toFixed(1)+' BPM · '+r.grid.verifiedCells+' phrases');
   return {...track,analysis:{...track.analysis,grid:r.grid,perBar:{},sections:[],structure:undefined}};
  };
  const hasPlacement=()=>placements(A,{earliest:Math.max(earliest,position()+3),exitLimit,sr,minSec:0,minBlocks:1}).some(w=>w.endGap<=ULTRA.maxEndGap);
  if(!grid(A.analysis,true)||!hasPlacement()){
   const end=Math.min(A.analysis?.audible?.end??A.buffer.duration,exitLimit-ULTRA.margin),start=Math.max(earliest,(A.analysis?.audible?.start??0)+ULTRA.minListen,end-92);
   if(end-start<16*60/(A.analysis?.grid?.beatBPM||120))return bad('pas assez de place avant AutoMix');
   const repaired=await localGrid(A,A.buffer,start,end,true);
   if(!repaired)return bad('grille de A : aucune phrase rythmique mesurée localement');
   A=repaired;
  }
  let ranked=rankUltraDonors(A,B,candidates,{recent:recentDonors,ratings:prefs.donors,log});
  const recoverDonors=async()=>{
   const base=grid(A.analysis,true),seen=new Set([A.key,B.key]),probes=candidates.filter(t=>{
    if(!t?.key||seen.has(t.key)||t.noMix)return false;seen.add(t.key);
    const bpm=t.analysis?.grid?.beatBPM;return !grid(t.analysis,true)&&bpm>=40&&bpm<=240&&bestFactor(base,{bpm}).error<=Math.log2(ULTRA.protectedStretch);
   }).sort((a,b)=>bestFactor(base,{bpm:a.analysis.grid.beatBPM}).error-bestFactor(base,{bpm:b.analysis.grid.beatBPM}).error).slice(0,ULTRA.maxCandidates);
   const recovered=new Map();
   for(const t of probes){
    check();let buffer;
    try{buffer=t.buffer||await t.load();check();const start=t.analysis.audible?.start??0,end=Math.min(t.analysis.audible?.end??buffer.duration,start+88);const r=await localGrid(t,buffer,start,end);if(r)recovered.set(t.key,r)}
    catch(e){check();log('UltraMix · grille donneur non récupérée : '+t.key)}
    finally{t.release?.()}
   }
   candidates=candidates.map(t=>recovered.get(t.key)||t);
  };
  if(!hasPlacement())return bad('aucune phrase calée assez proche de la transition AutoMix');
  const get=async t=>{try{return await precomputeGrandMixChroma(t,engine,chroma,{cancelled,loadChroma,saveChroma})}catch(e){check();log('UltraMix · refus '+t.key+' : chroma indisponible');return null}};
  const aChroma=ranked.some(row=>!row.rhythmOnly)?await get(A):null,chromas=new Map();check();
  if(aChroma)for(const row of ranked){const c=await get(row.track);check();if(c?.length)chromas.set(row.track.key,c)}
  // Never clone AudioBuffers, file handles or the B track to plan a mix.
  const describe=({key,name,analysis})=>{
   const {grid,perBar,sections,structure,durationSec,audible,key:tonality}=analysis;
   return {key,name,analysis:{grid,perBar,sections,structure,durationSec,audible,key:tonality}};
  };
  const plan=async(count,b=budget(),onlyKeys=null,short=false)=>{
   check();
   const rows=ranked.filter(r=>!onlyKeys||onlyKeys.includes(r.track.key)).map(({track,factor,rhythmOnly})=>({track:describe(track),factor,rhythmOnly}));
   if(!rows.length)return bad('aucun donneur compatible');
   const harmonic=rows.some(r=>!r.rhythmOnly);
   const options={earliest:Math.max(earliest,position()+3),exitLimit,sr,recent,prefs:{style:prefs.style,recent:prefs.recent,ratings:prefs.ratings,excluded:prefs.excluded,memory:prefs.memory,moveRatings:prefs.moveRatings},budget:b,short,maxEndGap:ULTRA.maxEndGap,
    aChroma:harmonic?aChroma:null,chromas:harmonic?new Map(rows.map(r=>[r.track.key,chromas.get(r.track.key)])):new Map()};
   const {result}=await engine.call({op:'ultraPlan',A:describe(A),B:{key:B.key},ranked:rows,options,count});
   check();return result;
  };
  let p=await plan(0);if(!p.ok)p=await plan(1,budget(),null,true);
  if(!p.ok){
   ranked=rankUltraDonors(A,B,candidates,{recent:recentDonors,ratings:prefs.donors,log,rhythmOnly:true});
   p=ranked.length?await plan(1):bad('aucun donneur compatible');if(!p.ok&&ranked.length)p=await plan(1,budget(),null,true);
   if(!p.ok){
    await recoverDonors();
    ranked=rankUltraDonors(A,B,candidates,{recent:recentDonors,ratings:prefs.donors,log,rhythmOnly:true});
    if(!ranked.length)return bad('aucun autre titre avec grille et tempo compatibles (A et B exclus)');
    p=await plan(1);if(!p.ok)p=await plan(1,budget(),null,true);if(!p.ok)return p;
   }
   log('UltraMix · variante percussions seules · harmonie de A conservée');
  }
  const sep=async(x,label,deadline)=>{
   check(deadline);const sec=x.L.length/sr;
   if(sec>ULTRA.maxRequestSec||usedCalls>=ULTRA.maxCalls||usedSec+sec>ULTRA.maxCloudSec)throw Error('budget séparation dépassé');
   usedCalls++;usedSec+=sec;log(label);
   const s=await separate(x.L,x.R,sr,Math.max(1,deadline-position()-2));check(deadline);return s;
  };
  let clickRef=2;
  const resolveRoles=(blocks,entries)=>{
   for(const entry of entries||[]){
    const b=blocks.find(b=>b.out[0]===entry.start);
    if(!b)continue;
    if(entry.out)b.out=entry.out;
    if(entry.replies)b.replies=entry.replies;
    if(entry.roleRms)b.roleRms={...b.roleRms,...entry.roleRms};
    if(entry.reason){b.reason=entry.reason;log('UltraMix · piste conservée sur A · '+entry.reason)}
    const omitted=b.roles.filter(k=>!entry.roles.includes(k));
    if(omitted.length){
     b.roles=entry.roles.slice();b.heldRoles=[...new Set([...(b.heldRoles||[]),...omitted])];
     if(entry.held)log('UltraMix · '+entry.held+' · original conservé · '+omitted.join(' + '));
     else if(!entry.reason)log(entry.replies?.length===0?'UltraMix · voix prioritaire, accompagnement de A conservé':'UltraMix · piste faible, original conservé · '+omitted.join(' + '));
    }
   }
  };
  const checksFor=key=>p.blocks.flatMap(b=>{
   if(b.donor===key)return [{...b,roles:b.layer?['drums']:b.roles}];
   if(b.layer?.donor===key&&b.roles.length>1)return [{...b,...b.layer}];
   return [];
  });
  const mergeChecks=(key,entries)=>{
   for(const entry of entries){
    const b=p.blocks.find(b=>b.out[0]===entry.start);
    if(!b||!b.roles.length)continue;
    const secondary=b.layer?.donor===key;
    const accepted=entry.roles.length===0?(secondary?['drums']:[]):
     b.roles.filter(role=>(role==='drums'?b.donor:b.layer?.donor??b.donor)!==key||entry.roles.includes(role));
    const roleRms={...entry.roleRms};
    if(secondary)delete roleRms.drums;
    resolveRoles([b],[{...entry,roles:accepted,roleRms}]);
   }
  };
  const prepareBank=async bank=>{
   const t=ranked.find(r=>r.track.key===bank.key).track;
   // Decode one donor at a time; only its bounded window reaches the cloud.
   let x;try{const buf=t.buffer||await t.load();check(p.start);if(buf.sampleRate!==sr)throw Error('fréquence audio différente');x=nativeRange(buf,bank.from-ULTRA.pad,bank.to+ULTRA.pad)}finally{t.release?.()}
   clickRef=Math.max(clickRef,clickRate(x.L,x.R,sr));
   const stems=await sep(x,'UltraMix · donneur '+bank.name,p.start);
   if(!validStems(stems,x.L.length))throw Error('pistes donneur incomplètes');
   const sampleCount=x.L.length,stemPCM=packStems(stems,ROLES);
   const preflight=await engine.call({op:'ultraInit',sr,bank,blocks:checksFor(bank.key),stemPCM,sampleCount,offset:x.offset,gain:t.gain?.()??1},transferPCM(stemPCM,separate.ownsBuffers));check(p.start);mergeChecks(bank.key,preflight.resolved);loaded.add(bank.key);
  };
  // If D fails, keep C's already prepared exact bank. No fresh cloud budget
  // on retries; no repeated A separation.
  let lastError='';
  for(const bank of p.donors){
   try{await prepareBank(bank)}catch(e){check(p.start);lastError=e.message;log('UltraMix · refus '+bank.name+' : '+e.message);await engine.call({op:'ultraDrop',key:bank.key})}
  }
  // When neither of the first two banks works, try a fresh ranked donor
  // only if both its separation and at least one A chunk still fit.
  if(!loaded.size){
   const failed=new Set(p.donors.map(b=>b.key));let percussion=ranked.every(r=>r.rhythmOnly);
   while(budget().calls>=2&&budget().sec>0){
    let choices=ranked.filter(r=>!failed.has(r.track.key)).map(r=>r.track.key);
    let candidate=choices.length?await plan(1,budget(),choices,true):bad('aucun donneur restant');
    if(!candidate.ok&&!percussion){
     percussion=true;ranked=rankUltraDonors(A,B,candidates,{recent:recentDonors,ratings:prefs.donors,log,rhythmOnly:true});
     choices=ranked.filter(r=>!failed.has(r.track.key)).map(r=>r.track.key);
     candidate=choices.length?await plan(1,budget(),choices,true):candidate;
     if(candidate.ok)log('UltraMix · repli percussif après refus des donneurs harmoniques');
    }
    if(!candidate.ok)break;
    p=candidate;const bank=p.donors[0];failed.add(bank.key);
    try{await prepareBank(bank);break}catch(e){check(p.start);lastError=e.message;log('UltraMix · autre donneur refusé : '+e.message);await engine.call({op:'ultraDrop',key:bank.key})}
   }
  }
  if(loaded.size!==p.donors.length){
   const banks=p.donors.filter(b=>loaded.has(b.key));
   if(!banks.length)return bad('aucun donneur séparé : '+lastError);
   const bank=banks[0],original=p,remaining=budget();
   const recovery=recoveryUltraPlans(A,ranked,bank,original,{earliest:Math.max(earliest,position()+3),exitLimit,sr,aChroma,chromas,recent,prefs,budget:remaining,maxEndGap:ULTRA.maxEndGap});
   p=null;let failure=recovery.why;
   for(const candidate of recovery.plans){
    check();if(position()>candidate.start-2)continue;
    try{
     const validated=await engine.call({op:'ultraValidate',key:bank.key,sr,blocks:candidate.blocks});check();resolveRoles(candidate.blocks,validated.resolved);
     if(position()>candidate.start-2){failure='préparation trop tardive';continue}
     p=candidate;break;
    }catch(e){check();failure=String(e.message||e);log('UltraMix · repli : '+failure)}
   }
   if(!p)return bad('repli A+C : '+(failure||'aucune phrase validée à temps')+' · '+usedCalls+'/'+ULTRA.maxCalls+' demandes, '+Math.round(usedSec)+'/'+ULTRA.maxCloudSec+' s utilisées');
   p.cloudCalls+=usedCalls;p.requestSec+=usedSec;
   log('UltraMix · repli A+C vérifié : '+Math.round(p.T)+' s · banque réutilisée · '+remaining.calls+' demandes restantes');

  }
  for(const row of ranked)log('UltraMix · '+(loaded.has(row.track.key)?'retenu ':'non retenu ')+(row.track.name||row.track.key)+' · '+(loaded.has(row.track.key)?'banque vérifiée':'classement / harmonie / budget'));
  p.gestures=ultraCues(p,recent);
  // Chunk rendering avoids a full separated A track. The output alone is
  // contiguous, bounded to 4.8M samples/channel, to preserve a native clock.
  const startSample=Math.round(p.start*sr),endSample=Math.round(p.end*sr),N=endSample-startSample,pPhase=[],appliedGestures=[];
  p.start=startSample/sr;p.end=endSample/sr;p.resume=p.end;p.T=N/sr;
  let L=new Float32Array(N),R=new Float32Array(N);
  for(const [i,c] of p.chunks.entries()){
   const x=nativeRange(A.buffer,p.start+c.from-c.pad,p.start+c.to+c.pad);
   const stems=await sep(x,'UltraMix · phrase '+(i+1)+'/'+p.chunks.length,p.start);
   const sampleCount=x.L.length;
   if(!validStems(stems,sampleCount))throw Error('Pistes A incomplètes avant rendu');
   const stemPCM=packStems(stems,ALL_ROLES),originalPCM=[pcmBuffer(x.L),pcmBuffer(x.R)];
   const wordCues=A.wordCues?.filter(cue=>cue.at>=x.offset && cue.at<=x.offset+sampleCount/sr);
   const r=await engine.call({op:'ultraChunk',sr,plan:p,wordCues,gestureLimit:Math.max(0,p.gestures.length-appliedGestures.length),gestureHistory:[...recent,...appliedGestures.map(g=>g.type)],usedGestures:appliedGestures.map(g=>g.type),stemPCM,originalPCM,sampleCount,offset:x.offset,from:c.coreFrom,to:c.coreTo,gainA},copyTransport?[]:[...new Set([...originalPCM,...transferPCM(stemPCM,separate.ownsBuffers)])]);check(p.start);pPhase.push(...r.phase);appliedGestures.push(...(r.appliedGestures||[]));resolveRoles(p.blocks,r.resolved);
   const off=Math.round(c.coreFrom*sr);
   if(r.L.length!==Math.round(c.coreTo*sr)-off||r.R.length!==r.L.length)throw Error('durée de phrase UltraMix incohérente');
   clickRef=Math.max(clickRef,r.nativeClicks);
   joinCore(L,r.L,off,sr);joinCore(R,r.R,off,sr);
  }
  const active=p.blocks.filter(b=>b.roles.length);
  if(!active.length)return bad('aucune phrase calée après vérification des attaques');
  if(pPhase.length!==active.length)return bad('phrases actives non vérifiées');
  const missed=p.blocks.filter(b=>!b.roles.length);
  const rawL=A.buffer.getChannelData(0),rawR=A.buffer.getChannelData(Math.min(1,A.buffer.numberOfChannels-1));
  for(const b of missed){
   const lo=Math.round(b.out[0]*sr),hi=Math.round(b.out.at(-1)*sr),edge=Math.round(.045*sr);
   for(let j=Math.max(0,lo-edge);j<Math.min(N,hi+edge);j++){
    const w=j<lo?smooth((j-lo+edge)/edge):j>=hi?smooth((hi+edge-j)/edge):1;
    L[j]=L[j]*(1-w)+rawL[startSample+j]*gainA*w;R[j]=R[j]*(1-w)+rawR[startSample+j]*gainA*w;
   }
  }
  p.gestures=appliedGestures.filter(g=>active.some(b=>g.start>=b.out[0]&&g.end<=b.out.at(-1)));
  p.donors=p.donors.filter(d=>p.gestures.some(g=>g.partner===d.key)||active.some(b=>b.donor===d.key||b.roles.length>1&&b.layer?.donor===d.key));
  p.combinedSec=active.reduce((sum,b)=>sum+(b.roles.length>1&&b.layer?b.out.at(-1)-b.out[0]:0),0);
  p.signatures=p.gestures.map(ultraSignature);
  p.instruments=ROLES.filter(role=>active.some(b=>b.roles.includes(role)));
  p.percussionOnly=p.instruments.length===1&&p.instruments[0]==='drums';
  p.verifiedSec=active.reduce((sum,b)=>sum+b.out.at(-1)-b.out[0],0);
  const head=nativeRange(A.buffer,p.start,p.start+.12),last=nativeRange(A.buffer,p.resume-.12,p.resume);
  const scaled=x=>({L:Float32Array.from(x.L,v=>v*gainA),R:Float32Array.from(x.R,v=>v*gainA)});
  const nativeRms=Array.from({length:Math.floor(N/sr)},(_,i)=>rms(rawL,rawR,startSample+i*sr,startSample+(i+1)*sr)*gainA);
  const v=await engine.call({op:'ultraVerify',sr,L,R,nativeHead:scaled(head),nativeTail:scaled(last),nativeRms,clickRef},[L.buffer,R.buffer]);check(p.start);
  if(!v.valid)return bad(v.why);
  return {ok:true,plan:p,L:v.L,R:v.R,metrics:{peak:v.peak,clicks:v.clicks,maxJump:v.maxJump,cloudCalls:usedCalls,requestSec:usedSec,phase:pPhase}};
 }catch(e){if(cancelled())throw new Error('UltraMix remplacé',{cause:e});return bad(String(e.message||e))}
 finally{try{await engine.call({op:'ultraDispose'})}catch{}}
}

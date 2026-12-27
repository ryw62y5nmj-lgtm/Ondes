/* UltraMix: bounded stem rearrangement with a measured phrase-to-phrase
   clock. No server work until a feasible plan exists. A native fallback is
   installed by the player before the optional cloud work starts. */
import {stretch,strongOnsets,estimatedTruePeak,limit,clickRate,zpf,PEAK_CEILING} from './dsp.js?v=2612270600';
import {barChroma,harmScore,grandMixHarmonyOk,precomputeGrandMixChroma} from './grandmix.js?v=2612270500';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
const ROLES=['drums','bass','other'];
const PROFILES=[
 {id:'groove',order:['drums','bass','other'],times:[.04,.23,.44],effect:'echo'},
 {id:'aerien',order:['other','drums','bass'],times:[.02,.25,.49],effect:'filter'},
 {id:'relance',order:['drums','other','bass'],times:[.10,.32,.50],effect:'cut'}
];
export const ULTRA=Object.freeze({minSec:60,maxSec:90,shortMinSec:40,protectedStretch:1.45,maxRequestSec:30,maxCloudSec:120,maxCalls:5,pad:.65,overlap:.045,maxStretch:1.28});
const nearest=(a,t)=>{let l=0,r=a.length-1;while(r-l>1){let m=(l+r)>>1;if(a[m]<t)l=m;else r=m}return Math.abs(a[l]-t)<=Math.abs(a[r]-t)?l:r};
function grid(a){
 const g=a?.grid,b=g?.beats,d=g?.downbeats;
 if(!g||!(g.confidence>=.55)||![4,8].includes(g.pulsesPerBar)||!b||!d||b.length<33||d.length<9||!(g.beatBPM>=40&&g.beatBPM<=240))return null;
 const bs=Array.from(b),db=Array.from(d).map(t=>nearest(bs,t)).filter((i,k,l)=>Math.abs(bs[i]-d[k])<.018&&(!k||i>l[k-1]));
 if(db.length<9)return null;
 return {beats:bs,db,bpm:g.beatBPM};
}
const validBeats=(b,i,j)=>i>=0&&j<b.length&&Array.from({length:j-i},(_,k)=>b[i+k+1]-b[i+k]).every(x=>Number.isFinite(x)&&x>.19&&x<1.6);
const fourBars=(g,i,n)=>g.db.includes(i)&&Array.from({length:n+1},(_,k)=>g.db.includes(i+4*k)).every(Boolean);
const profileOf=recent=>[...PROFILES].sort((a,b)=>{
 const score=p=>recent.filter(x=>x===p.id).length+(recent.at(-1)===p.id?10:0);
 return score(a)-score(b);
})[0];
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
  while(last<times.length&&times[last].at(-1)-times[first][0]+2*ULTRA.pad+2*ULTRA.overlap<26)last++;
  chunks.push({from:Math.max(0,times[first][0]-start-(first?ULTRA.overlap:0)),to:Math.min(T,times[last-1].at(-1)-start+(last<times.length?ULTRA.overlap:0)),coreFrom:times[first][0]-start,coreTo:times[last-1].at(-1)-start});
  first=last;
 }
 return chunks;
}
// Priority: measured harmony, then a protected rhythmic recomposition.
// A protected plan never overlaps tonal stems from opposing keys.
export function planUltraMix(A,B,{earliest=0,exitLimit=Infinity,recent=[],aChroma,bChroma}={}){
 const a=grid(A),b=grid(B);
 if(!a||!b)return bad('grilles de mesures insuffisamment fiables');
 const measured=!!(aChroma?.length&&bChroma?.length);
 const aEnd=Math.min(A.audible?.end??A.durationSec,A.durationSec,exitLimit),aStart=Math.max(25,(A.audible?.start??0)+16,earliest);
 const bStart=B.audible?.start??0,bEnd=Math.min(B.audible?.end??B.durationSec,B.durationSec);
 if(!Number.isFinite(aEnd+bEnd))return bad('durées indisponibles');
 const options=[];
 for(let e=a.db.length-1;e>=0;e--){
  const end=a.db[e];if(a.beats[end]>aEnd-.35)continue;
  if(aEnd-a.beats[end]>Math.max(7,480/a.bpm))break;
  for(let n=2;n<=24;n++){
   const start=end-16*n;
   if(start<0||!fourBars(a,start,n*4)||!validBeats(a.beats,start,end))continue;
   const T=a.beats[end]-a.beats[start];
   if(T<ULTRA.shortMinSec||T>ULTRA.maxSec||a.beats[start]<aStart)continue;
   const times=Array.from({length:n},(_,i)=>a.beats.slice(start+16*i,start+16*i+17));
   if(times.some(t=>t.at(-1)-t[0]+2*ULTRA.pad+2*ULTRA.overlap>ULTRA.maxRequestSec))continue;
   const chunks=makeChunks(times,a.beats[start],T);
   if(chunks.length+1>ULTRA.maxCalls)continue;
   const aCost=chunks.reduce((n,c)=>n+c.to-c.from+2*ULTRA.pad,0);
   options.push({start,end,n,T,times,chunks,aCost,score:Math.abs(T-66)+.5*(aEnd-a.beats[end])});
  }
 }
 options.sort((x,y)=>x.score-y.score);
 if(!options.length)return bad('pas de fenêtre musicale d’au moins 40 s avant la fin');
 const profile=profileOf(recent),banks=[];
 // Evaluate octave-related tempos on actual beat grids, with bounded stretching.
 for(const factor of [1,2,.5]){
  const nominal=a.bpm*factor/b.bpm;
  if(nominal<1/ULTRA.protectedStretch||nominal>ULTRA.protectedStretch)continue;
  for(const count of [2,1])for(const start of b.db){
   const bankBars=4*factor*count,end=start+bankBars*4,ret=end+8;
   if(!validBeats(b.beats,start,ret)||!fourBars(b,start,bankBars+2))continue;
   const startTime=b.beats[start],endTime=b.beats[ret];
   const cost=endTime-startTime+2*ULTRA.pad;
   if(startTime<bStart||startTime>bStart+30||endTime>bEnd-2||cost>ULTRA.maxRequestSec)continue;
   const bank=Array.from({length:count},(_,j)=>donorBlock(b,start+16*factor*j,factor));
   if(bank.some(x=>!x))continue;
   // Prefer audible, rhythmically active donor passages over a quiet intro.
   // Analysis activity is a ranking hint, not proof of stem availability.
   const activity=B.perBar?.activity;
   const rhythm=bank.map((_,j)=>{
    const from=b.db.indexOf(start+16*factor*j),values=activity?.slice(from,from+4*factor).filter(Number.isFinite)||[];
    return values.length?values.reduce((sum,v)=>sum+clamp(v,0,1),0)/values.length:.5;
   });
   banks.push({bank,factor,returnBeats:b.beats.slice(end,ret+1),cost,startTime,rhythm,bBars:measured?bank.map(t=>phraseChroma(bChroma,t.source)):null});
  }
 }
 if(!banks.length)return bad('aucune banque de mesures compatible avec le tempo et le budget audio');
 // Try long harmonic, long protected, then shorter windows in the same order.
 for(const long of [true,false])for(const mode of ['harmonic','protected']){
  if(mode==='harmonic'&&!measured)continue;
  for(const w of options.filter(w=>(w.T>=ULTRA.minSec)===long)){
   const aBars=measured?w.times.map(t=>phraseChroma(aChroma,t)):null;
   let best=null;
   for(const candidate of banks){
    const {bank,bBars,cost,startTime,rhythm}=candidate;
    if(w.aCost+cost>ULTRA.maxCloudSec)continue;
    const chosen=[];let score=0,okay=true;
    for(let i=0;i<w.n;i++){
     const final=i===w.n-1;
     const c=bank.map((t,j)=>({j,h:measured?harmScore(aBars[i],bBars[j],0):{score:0},rate:(t.source.at(-1)-t.source[0])/(w.times[i].at(-1)-w.times[i][0])}))
      .filter(x=>(!final||x.j===bank.length-1)&&((m)=>compatibleRates(m.warpOut,m.warpSource,mode==='harmonic'?ULTRA.maxStretch:ULTRA.protectedStretch))(warpAnchors(w.times[i],bank[x.j]))&&(mode==='protected'||grandMixHarmonyOk(x.h)))
      .map(x=>({...x,rank:(mode==='harmonic'?x.h.score:.12*Math.max(0,x.h.score))+.20*rhythm[x.j]-.45*Math.abs(Math.log(x.rate))-(chosen.at(-1)===x.j?.14:0)}))
      .sort((x,y)=>y.rank-x.rank);
     if(!c.length){okay=false;break}
     chosen.push(c[0].j);score+=c[0].rank;
    }
    if(!okay)continue;
    score=score/w.n+(bank.length===2?.06:0)-.002*(startTime-bStart);
    if(!best||score>best.score)best={...candidate,score,chosen};
   }
   if(!best)continue;
   const start=a.beats[w.start],end=a.beats[w.end],lastBeat=(a.beats[w.end]-a.beats[w.end-1])/best.factor;
   const blocks=w.times.map((t,i)=>{
    const d=best.bank[best.chosen[i]],out=t.map(x=>x-start);
    // For double-time use real donor offbeats as intermediate anchors;
    // for half-time use only real donor beats, not a fictional attack.
    const {warpOut,warpSource}=warpAnchors(out,d);
    return {out,source:d.source,warpOut,warpSource,bank:best.chosen[i]};
   });
   const bankFrom=best.bank[0].native[0],bankTo=best.returnBeats.at(-1);
   const vocalStart=a.beats[w.end-8]-start,tonalSwitch=a.beats[w.end-4]-start;
   const returnOut=[0];
   for(let i=0;i<8;i++){
    const native=best.returnBeats[i+1]-best.returnBeats[i],q=i>=4?1:smooth(i/3);
    returnOut.push(returnOut.at(-1)+native*q+lastBeat*(1-q));
   }
   const effectBeat=a.beats[w.end-(mode==='protected'?6:2)]-start;
   return {ok:true,start,end,span:w.T,profile,mode,octave:best.factor,blocks,chunks:w.chunks,bankFrom,bankTo,returnBeats:best.returnBeats,returnOut,vocalStart,tonalSwitch,effectBeat,
    nativeAt:returnOut[4],resume:best.returnBeats.at(-1),T:w.T+returnOut.at(-1),barCount:w.n*4,requestSec:w.aCost+best.cost,cloudCalls:w.chunks.length+1,tempoA:a.bpm,tempoB:b.bpm};
  }
 }
 return bad('aucune banque rythmique mesurée dans les limites de calage et de séparation');
}
export function ultraGains(p,t){
 if(p.mode==='protected'&&t<p.span){
  const drumStart=p.span*p.profile.times[p.profile.order.indexOf('drums')];
  const d=smooth((t-drumStart)/Math.min(10,p.span*.18));
  const leave=1-smooth((t-p.vocalStart)/Math.max(.001,p.tonalSwitch-p.vocalStart));
  const enter=smooth((t-p.tonalSwitch)/Math.max(.001,p.span-p.tonalSwitch));
  return {a:{vocals:leave,drums:1-d,bass:leave,other:leave},b:{vocals:0,drums:d,bass:enter,other:enter}};
 }
 const a={vocals:1-smooth((t-p.vocalStart)/Math.max(.001,p.span-p.vocalStart))},b={vocals:0};
 for(let i=0;i<3;i++){
  const r=p.profile.order[i],v=smooth((t-p.span*p.profile.times[i])/Math.min(10,p.span*.18));
  b[r]=v;a[r]=1-v;
 }
 if(t>=p.span){for(const r of ROLES){a[r]=0;b[r]=1}a.vocals=0;b.vocals=smooth((t-p.span)/Math.max(.05,p.returnOut[1]))}
 return {a,b};
}
export function ultraSourceAt(p,t){
 if(t>=p.span)return interp(p.returnOut,p.returnBeats,t-p.span);
 const block=p.blocks.find(b=>t<b.out.at(-1))||p.blocks.at(-1);
 return interp(block.warpOut||block.out,block.warpSource||block.source,t);
}
function interp(x,y,t){
 if(t<=x[0])return y[0]+(t-x[0])*(y[1]-y[0])/(x[1]-x[0]);
 for(let i=1;i<x.length;i++)if(t<=x[i])return y[i-1]+(y[i]-y[i-1])*(t-x[i-1])/(x[i]-x[i-1]);
 const j=x.length-1;return y[j]+(t-x[j])*(y[j]-y[j-1])/(x[j]-x[j-1]);
}
const rms=(x,r,lo=0,hi=x.length)=>{let s=0,n=0;for(let i=lo;i<hi;i+=8){s+=x[i]**2+r[i]**2;n+=2}return Math.sqrt(s/Math.max(1,n))};
const nativeRange=(b,start,end)=>{const sr=b.sampleRate,i=Math.max(0,Math.round(start*sr)),j=Math.min(b.length,Math.round(end*sr));return {L:b.getChannelData(0).slice(i,j),R:b.getChannelData(Math.min(1,b.numberOfChannels-1)).slice(i,j),offset:i/sr}};
function validStems(s,n){return ['vocals',...ROLES].every(k=>s?.[k]?.L?.length===n&&s[k].R?.length===n)}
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
function warpBank(bank,sr,out,source,extra=0,roles=ROLES){
 const o0=out[0],o=out.map(t=>t-o0),s=source.map(t=>t-bank.offset),n=Math.round((o.at(-1)+extra)*sr);
 const rate=t=>{let i=1;while(i<o.length-1&&t>o[i])i++;return (s[i]-s[i-1])/(o[i]-o[i-1])};
 if(roles.length===ROLES.length){
  const lo=clamp(Math.round(s[0]*sr),0,bank.ref.L.length),hi=clamp(Math.round(s.at(-1)*sr),lo,bank.ref.L.length);
  for(const k of ROLES)if(k==='drums'&&rms(bank.stems[k].L,bank.stems[k].R,lo,hi)<.0025)throw Error('Batterie de la banque inaudible');
 }
 const trace=[],positionAt=t=>sr*interp(o,s,t);
 // Only a small padded source segment is analysed per bank; the same
 // onset-locked clock is used for all stems.
 stretch(bank.ref.L,bank.ref.R,sr,Math.round(s[0]*sr),n,rate,bank.onsets,{trace,positionAt,maxShiftSec:.007});
 if(trace.some(([pos,t])=>Math.abs(pos-positionAt(t/sr))>Math.max(8,.020*sr)))throw Error('Dérive du réarrangement hors tolérance');
 const result={};
 for(const k of roles)result[k]={L:replay(bank.stems[k].L,trace,n,sr),R:replay(bank.stems[k].R,trace,n,sr)};
 return result;
}
function bankState(stems,ref,offset,sr,gain){
 if(!validStems(stems,ref.L.length))throw Error('Pistes entrantes incomplètes');
 const instrumental={L:new Float32Array(ref.L.length),R:new Float32Array(ref.L.length)};
 for(const k of ROLES){
  const v=stems[k];if(k==='drums'&&rms(v.L,v.R)<.003)throw Error('Batterie entrante inaudible');
  for(let i=0;i<v.L.length;i++){instrumental.L[i]+=v.L[i];instrumental.R[i]+=v.R[i]}
 }
 return {stems,ref:instrumental,raw:ref,offset,levels:null,onsets:strongOnsets(instrumental.L,instrumental.R,sr),gain};
}
function renderChunk(m,bank){
 const {sr,plan:p,stems:A,original,from,to,offset,gainA}=m,n=Math.round(to*sr)-Math.round(from*sr),L=new Float32Array(n),R=new Float32Array(n);
 if(!validStems(A,original.L.length))throw Error('Pistes sortantes incomplètes');
 const abs0=Math.round(p.start*sr)+Math.round(from*sr),base=Math.round(offset*sr),clip0=Math.round(from*sr);
 const aV=A.vocals;
 if(!bank.levels)bank.levels=Object.fromEntries(ROLES.map(k=>{
  const a=rms(A[k].L,A[k].R)*gainA,b=rms(bank.stems[k].L,bank.stems[k].R)*bank.gain;
  return [k,a>.003&&b>.003?clamp(a/b,.71,1.41):1];
 }));
 const filter=p.profile.effect==='filter'&&to>p.effectBeat?{L:zpf(aV.L,'highpass',850,sr,1),R:zpf(aV.R,'highpass',850,sr,1)}:null;
 // The role replacement is complementary, preserving exact native A
 // at the start even if the separation has reconstruction residual.
 for(let i=0;i<n;i++){
  const t=(clip0+i)/sr,k=abs0-base+i,g=ultraGains(p,t);let l=original.L[k],r=original.R[k];
  for(const role of ROLES){l-=(1-g.a[role])*A[role].L[k];r-=(1-g.a[role])*A[role].R[k]}
  l-=(1-g.a.vocals)*aV.L[k];r-=(1-g.a.vocals)*aV.R[k];
  if(p.mode==='protected'){
   let residualL=original.L[k]-aV.L[k],residualR=original.R[k]-aV.R[k];
   for(const role of ROLES){residualL-=A[role].L[k];residualR-=A[role].R[k]}
   l-=(1-g.a.vocals)*residualL;r-=(1-g.a.vocals)*residualR;
  }
  if(t>p.effectBeat){
   const wet=smooth((t-p.effectBeat)/Math.max(.05,p.span-p.effectBeat));
   if(filter){l+=wet*g.a.vocals*(filter.L[k]-aV.L[k]);r+=wet*g.a.vocals*(filter.R[k]-aV.R[k])}
   if(p.profile.effect==='echo'){
    const d=Math.round((p.span-p.effectBeat)*sr*.25);if(k>=d){const x=.22*wet*(p.mode==='protected'?g.a.vocals:1-smooth((t-p.span+.12)/.12));l+=x*aV.L[k-d];r+=x*aV.R[k-d]}
   }
   if(p.profile.effect==='cut'){
    const q=(t-p.effectBeat)/Math.max(.001,p.span-p.effectBeat),gate=1-.65*Math.sin(Math.PI*clamp(q,0,1))**2;
    l-=(1-gate)*g.a.vocals*aV.L[k];r-=(1-gate)*g.a.vocals*aV.R[k];
   }
  }
  // Fade reconstruction residual only once all A stems have left.
  const f=smooth((t-(p.span-.08))/.08);L[i]=(1-f)*l*gainA;R[i]=(1-f)*r*gainA;
 }
 const edge=.018,edgeN=Math.max(1,Math.round(edge*sr));
 for(let bi=0;bi<p.blocks.length;bi++){
  const b=p.blocks[bi],bs=Math.round(b.out[0]*sr),be=Math.round(b.out.at(-1)*sr),over=bi<p.blocks.length-1?edgeN:0;
  if(be+over<=clip0||bs>=clip0+n)continue;
  const warped=warpBank(bank,sr,b.warpOut||b.out,b.warpSource||b.source,edgeN/sr);
  if(bi===p.blocks.length-1&&to>=p.span-.0001){
   const offset=be-bs;
   bank.spliceTail={L:new Float32Array(edgeN),R:new Float32Array(edgeN)};
   for(const role of ROLES)for(let k=0;k<edgeN;k++){
    bank.spliceTail.L[k]+=(warped[role].L[offset+k]||0)*bank.gain;
    bank.spliceTail.R[k]+=(warped[role].R[offset+k]||0)*bank.gain;
   }
  }
  for(let j=Math.max(0,bs-clip0);j<Math.min(n,be+over-clip0);j++){
   const k=clip0+j-bs,t=(clip0+j)/sr,g=ultraGains(p,t);
   // Continuous splice AFTER the downbeat, no pre-echo into the preceding beat.
   let w=1;if(bi>0&&k<edgeN)w=smooth(k/edgeN);if(k>=be-bs)w=1-smooth((k-(be-bs))/edgeN);
   for(const role of ROLES){const lv=1+(bank.levels[role]-1)*(1-smooth((t-p.vocalStart)/Math.max(.001,p.span-p.vocalStart)));const v=w*g.b[role]*bank.gain*lv;L[j]+=v*(warped[role].L[k]||0);R[j]+=v*(warped[role].R[k]||0)}
  }
 }
 return {L,R,transfer:[L.buffer,R.buffer]};
}
function renderReturn(m,bank){
 const {sr,plan:p}=m,cut=p.returnOut[4],r=p.returnBeats;
 const ramp=warpBank(bank,sr,p.returnOut.slice(0,5),r.slice(0,5),.025,['vocals',...ROLES]),nRamp=Math.round(cut*sr);
 const native0=Math.round((r[4]-bank.offset)*sr),nativeEnd=Math.round((r[8]-bank.offset)*sr),N=nRamp+nativeEnd-native0,L=new Float32Array(N),R=new Float32Array(N);
 for(let i=0;i<N;i++){
  const t=i/sr;
  let l=0,rr=0;
  if(i<nRamp+Math.round(.025*sr)){
   const v=smooth(t/Math.max(.05,p.returnOut[1]));
   for(const role of ['vocals',...ROLES]){const g=role==='vocals'?v:1;l+=g*(ramp[role].L[i]||0);rr+=g*(ramp[role].R[i]||0)}
  }
  if(i>=nRamp){
   const j=native0+i-nRamp,w=smooth((i-nRamp)/Math.max(1,Math.round(.025*sr)));
   l=l*(1-w)+bank.raw.L[j]*w;rr=rr*(1-w)+bank.raw.R[j]*w;
  }
  L[i]=l*bank.gain;R[i]=rr*bank.gain;
  if(bank.spliceTail&&i<bank.spliceTail.L.length){
   const w=smooth(i/bank.spliceTail.L.length);L[i]=bank.spliceTail.L[i]*(1-w)+L[i]*w;R[i]=bank.spliceTail.R[i]*(1-w)+R[i]*w;
  }
 }
 return {L,R,transfer:[L.buffer,R.buffer]};
}
let activeBank=null;
export const ultraOps={
 ultraInit(m){activeBank=bankState(m.stems,m.original,m.offset,m.sr,m.gain);return {}},
 ultraChunk(m){if(!activeBank)throw Error('Banque UltraMix absente');return renderChunk(m,activeBank)},
 ultraReturn(m){if(!activeBank)throw Error('Banque UltraMix absente');return renderReturn(m,activeBank)},
 ultraDispose(){activeBank=null;return {}},
 ultraVerify(m){
  const {L,R,sr,span,nativeTail}=m;
  if(L.length!==R.length||!L.length||!Number.isFinite(estimatedTruePeak(L,R)))return {valid:false,why:'signal non fini'};
  // Check per-block energy before limiting. Never disguise a long silence
  // or a level jump as a successful remix.
  let max=0,min=Infinity,previous=null,maxJump=0;
  for(let i=0;i+sr<=L.length;i+=sr){const x=rms(L,R,i,i+sr);max=Math.max(max,x);min=Math.min(min,x);if(previous!==null&&i<sr*(span-.5))maxJump=Math.max(maxJump,20*Math.abs(Math.log10(Math.max(.001,x)/Math.max(.001,previous))));previous=x}
  if(max<.006||min<Math.max(.001,max*.035)||maxJump>16)return {valid:false,why:'niveau discontinu ou passage silencieux'};
  const refPeak=estimatedTruePeak(L,R);if(refPeak>PEAK_CEILING)limit(L,R,sr,PEAK_CEILING,.3);
  // Native joins are exact and must already respect the common ceiling.
  const keep=Math.min(Math.round(.12*sr),nativeTail.length,L.length);
  for(let i=0;i<keep;i++){const j=L.length-keep+i,k=nativeTail.length-keep+i,w=smooth(i/Math.max(1,keep*.35));L[j]=L[j]*(1-w)+nativeTail.L[k]*w;R[j]=R[j]*(1-w)+nativeTail.R[k]*w}
  for(let i=0;i<m.nativeHead.L.length;i++){const w=1-smooth((i-m.nativeHead.L.length*.65)/Math.max(1,m.nativeHead.L.length*.35));L[i]=L[i]*(1-w)+m.nativeHead.L[i]*w;R[i]=R[i]*(1-w)+m.nativeHead.R[i]*w}
  const peak=estimatedTruePeak(L,R),clicks=clickRate(L,R,sr);
  if(!Number.isFinite(peak+clicks)||peak>PEAK_CEILING*1.006||clicks>m.clickRef+2)return {valid:false,why:'crête ou clics hors limites'};
  return {valid:true,L,R,peak,refPeak,clicks,maxJump,transfer:[L.buffer,R.buffer]};
 }
};
export async function buildUltraMix({engine,A,B,separate,earliest,exitLimit,recent=[],gainA=1,gainB=1,cancelled=()=>false,position=()=>0,chroma,loadChroma,saveChroma,log=()=>{}}){
 let initialized=false,usedSec=0,usedCalls=0;
 const check=deadline=>{if(cancelled())throw Error('UltraMix remplacé');if(Number.isFinite(deadline)&&position()>deadline-2)throw Error('UltraMix prêt trop tard')};
 try{
  check();const sr=A.buffer.sampleRate;if(B.buffer.sampleRate!==sr)return bad('fréquences audio différentes');
  const getChroma=async(track)=>{try{return await precomputeGrandMixChroma(track,engine,chroma,{cancelled,loadChroma,saveChroma})}catch(e){check();log('UltraMix · harmonie non mesurée, relais protégé');return null}};
  const gA=await getChroma(A);check();
  const gB=await getChroma(B);check();
  const p=planUltraMix(A.analysis,B.analysis,{earliest:Math.max(earliest,position()+3),exitLimit,recent,aChroma:gA,bChroma:gB});
  if(!p.ok)return p;
  log('UltraMix · '+(p.mode==='protected'?'relais rythmique protégé':'recomposition harmonique')+' · '+Math.round(p.span)+' s');
  if(p.T*sr>4.8e6)return bad('limite mémoire du rendu UltraMix');
  const sep=async(x,label)=>{check(p.start);if(x.L.length>ULTRA.maxRequestSec*sr||usedCalls>=ULTRA.maxCalls||usedSec+x.L.length/sr>ULTRA.maxCloudSec)throw Error('budget séparation dépassé');usedCalls++;usedSec+=x.L.length/sr;log(label);const s=await separate(x.L,x.R,sr,Math.max(1,p.start-position()-2));check(p.start);return s};
  // One donor bank, sequential bounded A chunks, no parallel cloud jobs.
  let b= nativeRange(B.buffer,p.bankFrom-ULTRA.pad,p.bankTo+ULTRA.pad);
  let stems=await sep(b,'UltraMix · banque instrumentale entrante');
  initialized=true;await engine.call({op:'ultraInit',sr,stems,original:{L:b.L,R:b.R},offset:b.offset,gain:gainB});check(p.start);
  let clickRef=Math.max(clickRate(b.L,b.R,sr),2);stems=null;b=null;
  const N=Math.round(p.span*sr);let L=new Float32Array(N),R=new Float32Array(N);
  for(const [i,c] of p.chunks.entries()){
   const x=nativeRange(A.buffer,p.start+c.from-ULTRA.pad,p.start+c.to+ULTRA.pad);
   clickRef=Math.max(clickRef,clickRate(x.L,x.R,sr));
   const s=await sep(x,'UltraMix · recomposition '+(i+1)+'/'+p.chunks.length);
   const r=await engine.call({op:'ultraChunk',sr,plan:p,stems:s,original:{L:x.L,R:x.R},offset:x.offset,from:c.from,to:c.to,gainA});check(p.start);
   const off=Math.round(c.from*sr),end=Math.round(c.to*sr);
   for(let j=off;j<Math.min(N,end);j++){
    const t=j/sr,w=i&&t<c.coreFrom+ULTRA.overlap?smooth((t-c.from)/Math.max(.001,c.coreFrom+ULTRA.overlap-c.from)):1;
    L[j]=L[j]*(1-w)+r.L[j-off]*w;R[j]=R[j]*(1-w)+r.R[j-off]*w;
   }
  }
  const tail=await engine.call({op:'ultraReturn',sr,plan:p});check(p.start);
  await engine.call({op:'ultraDispose'});initialized=false;
  const resultL=new Float32Array(N+tail.L.length),resultR=new Float32Array(N+tail.R.length);resultL.set(L);resultR.set(R);resultL.set(tail.L,N);resultR.set(tail.R,N);L=null;R=null;
  // The worker has already spliced the continuing donor phrase with its native return.
  const head=nativeRange(A.buffer,p.start,p.start+.12),last=nativeRange(B.buffer,p.resume-.12,p.resume);
  const nativeHead={L:Float32Array.from(head.L,v=>v*gainA),R:Float32Array.from(head.R,v=>v*gainA)},nativeTail={L:Float32Array.from(last.L,v=>v*gainB),R:Float32Array.from(last.R,v=>v*gainB),length:last.L.length};
  // Maintain the exact sample offset used by the native source on handoff.
  p.resume=Math.round(p.resume*sr)/sr;p.T=resultL.length/sr;
  clickRef=Math.max(clickRef,clickRate(head.L,head.R,sr));
  const verified=await engine.call({op:'ultraVerify',sr,L:resultL,R:resultR,span:p.span,nativeHead,nativeTail,clickRef},[resultL.buffer,resultR.buffer]);check(p.start);
  if(!verified.valid)return bad(verified.why);
  return {ok:true,plan:p,L:verified.L,R:verified.R,metrics:{peak:verified.peak,clicks:verified.clicks,maxJump:verified.maxJump,cloudCalls:usedCalls,requestSec:usedSec}};
 }catch(e){if(cancelled())throw new Error('UltraMix remplacé',{cause:e});return bad(String(e.message||e))}
 finally{if(initialized)try{await engine.call({op:'ultraDispose'})}catch{}}
}

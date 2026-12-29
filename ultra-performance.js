// Worker-only performance. No file access, donor vocals, global clock changes
// or extra separations. All edits stay inside a phase-verified four-bar cell.
import {ULTRA_MOVES,ultraAnchors,ultraWindow,ultraSignature,ultraPhrasePlacement} from './dj-fx-plan.js?v=2612292500';

const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(x,hi));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
const power=(s,lo,hi)=>{
 let n=0,v=0;
 for(let i=Math.max(0,lo);i<Math.min(hi,s.L.length);i+=4){v+=s.L[i]**2+s.R[i]**2;n+=2}
 return Math.sqrt(v/Math.max(1,n));
};
const safeTypes=['echo','filter-down','filter-up'];

// Automatic melodic answers stay on the measured eighth-note grid.
// A transient, a short breath or a silent donor is not a response.
export function melodicReplies({b,voice,native,other,offset,sr}){
 const grid=[];
 for(let i=0;i<16;i++)grid.push(b.out[i],(b.out[i]+b.out[i+1])*.5);
 grid.push(b.out[16]);
 const sample=t=>Math.round((t-grid[0])*sr),hop=Math.max(1,Math.round(.04*sr));
 const floor=clamp(power(voice,offset,offset+sample(grid[32]))*.28,.003,.01);
 const replies=[];let first=-1;
 for(let i=0;i<=32;i++){
  let space=i<32;
  if(space){
   const lo=offset+sample(grid[i]),hi=offset+sample(grid[i+1]);
   for(let j=lo;j<hi;j+=hop){
    const end=Math.min(j+hop,hi);
    if(power(voice,j,end)>Math.min(floor,Math.max(.002,power(native,j,end)*.18))){space=false;break}
   }
  }
  if(space){if(first<0)first=i;continue}
  if(first>=0&&i-first>=2){
   const start=grid[first],end=grid[i];
   if(end-start>=.32&&power(other,sample(start),sample(end))>.0025)replies.push({start,end});
  }
  first=-1;
 }
 return replies;
}

// Prefer a real vocal rest for deck tricks. A cappella needs the inverse:
// a voice strong enough in every quarter of the intended exposure.
export function placeUltraCue({cue,b,sr,voice,native,offset,drums,bass,hits,second,motif,policy={},used=[],reserved=[]}){
 if(!cue)return null;
 const blocked=new Set([...(policy.excluded||[]),...used]),recent=(policy.memory||[]).flat();
 const at=t=>Math.round((t-b.out[0])*sr);
 const base=power(voice,offset,offset+at(b.out[16]));
 const search=type=>{
  if(blocked.has(type)||type==='juggle'&&!second||type==='recall'&&!motif)return null;
  if(['a-cappella','false-drop','double-drop'].includes(type)&&!b.roles.includes('bass'))return null;
  let best=null,score=-Infinity;
  const spans=ultraAnchors(type,b).flatMap(anchor=>{
   if(cue.phraseAnchor!=null&&anchor!==cue.phraseAnchor)return [];
   const full=ultraWindow(b,type,anchor);
   if(!full)return [];
   if(type!=='vocal-chop')return [full];
   // A rap pickup may leave just one beat. Never carry the quote
   // through the next lyric to fill a two-beat template.
   const first=anchor-1,start=b.out[first],beat=full.end-start;
   return [full,{...full,first,start,beat,duration:beat}];
  });
  for(const span of spans){
   const {anchor}=span;
   const placement=cue.performanceVersion===5?ultraPhrasePlacement(b,type,span):{};
   if(!placement||(cue.phraseRole&&cue.phraseRole!==placement.phraseRole))continue;
   const candidate={...cue,...span,...placement,type};
   if(recent.includes(ultraSignature(candidate)))continue;
   const lo=at(span.start),hi=at(span.end);
   const v=power(voice,offset+lo,offset+hi),d=power(drums,lo,hi);
   if(d<.0025)continue;
   const presence=v/Math.max(.004,base);
   if(['scratch','spinback','brake','vocal-chop'].includes(type)){
    if(type==='vocal-chop'){
     if(b.replies?.some(r=>r.start<span.end&&r.end>span.start))continue;
     if(power(voice,offset+at(b.out[span.first-2]),offset+lo)<.004)continue;
    }
    // A short syllable must not vanish in a whole-beat average.
    const threshold=type==='vocal-chop'?.004/1.35:Math.max(.003,Math.min(.012,base*.38));
    const hop=Math.max(1,Math.round(sr*(type==='vocal-chop'?.012:.04)));
    let clear=v<=threshold;
    for(let i=lo;clear&&i<hi;i+=hop)
     if(power(voice,offset+i,offset+Math.min(hi,i+hop))>threshold*1.35)clear=false;
    if(!clear)continue;
   }
   if(type==='a-cappella'){
    let clear=true;
    for(let i=0;i<4;i++){
     const a=offset+lo+Math.floor(i*(hi-lo)/4),z=offset+lo+Math.floor((i+1)*(hi-lo)/4);
     if(power(voice,a,z)<Math.max(.006,.27*power(native,a,z)))clear=false;
    }
    if(!clear)continue;
   }
   const onset=power(drums,at(b.out[anchor]),at(b.out[anchor])+Math.round(.09*sr));
   if(type==='double-drop'||type==='false-drop'){
    // Validate the actual landing, including bass. A nominal downbeat
    // with an empty kick or bass cannot carry a drop.
    const start=at(b.out[anchor]),post=start+Math.round(.11*sr);
    const attack=hits?hits.some(x=>Math.abs(x-start)<=sr*.022):
     power(drums,start,start+Math.round(sr*.05))>1.45*power(drums,start-Math.round(sr*.05),start);
    if(!attack||!bass||onset<Math.max(.003,d*.7)||power(bass,start,post)<.003)continue;
    if(type==='false-drop'&&power(bass,at(b.out[anchor+1]),at(b.out[anchor+1])+Math.round(.14*sr))<.003)continue;
   }
   const vocalFit=type==='a-cappella'?Math.min(presence,1.5):-Math.min(presence,2);
   const landing=b.landings?.[anchor/4];
   const structure=(landing?.strength||0)*.62+Math.max(0,landing?.lift||0)*.45;
   const fullReply=type==='vocal-chop'&&span.last-span.first===2;
   const merit=(anchor===cue.anchor?.5:0)+structure+vocalFit+.16*clamp(onset/d,0,2)+(fullReply?.38:0);
   if(merit>score){best=candidate;score=merit}
  }
  return best;
 };
 const desired=search(cue.type);
 if(desired)return desired;
 // A busy vocal can still support a syncopated drum answer. Never force
 // a scratch, spin or a copied syllable over it.
 const substitutes=['vocal-chop','scratch','spinback','brake'].includes(cue.type)?
  ['cut','roll',...safeTypes]:safeTypes;
 for(const type of substitutes)if(!reserved.includes(type)){
  const next=search(type);if(next)return next;
 }
 return null;
}

// A compact one-beat quotation from the first accepted cell. The reference
// belongs to this render's donor bank and expires with ultraDispose.
export function rememberDrum(b,drums,sr,index){
 const k=4,start=Math.round((b.out[k]-b.out[0])*sr),end=Math.round((b.out[k+1]-b.out[0])*sr);
 if(end<=start||power(drums,start,end)<.003)return null;
 return {index,donor:b.donor,start:b.out[k],L:drums.L.slice(start,end),R:drums.R.slice(start,end)};
}

// Two synchronized drum decks trade short attacks in the open spaces of a
// four-beat call. Preserve primary downbeats and natural sample pitch even
// when the measured beat durations are uneven. Only the drum stem is edited.
function chaseDrums({result,drums,second,hits,secondHits,at,k,lo,hi,sr,variant}){
 if(!second||!hits?.length||!secondHits?.length)return false;
 const nearest=(markers,pos)=>{
  let best=-1,distance=.055*sr;
  for(const sample of markers){
   const delta=Math.abs(sample-pos);
   if(Number.isInteger(sample)&&delta<distance){best=sample;distance=delta}
  }
  return best;
 };
 const steps=[
  [[.5,0,true],[1.75,1,false],[2.5,2,true],[3.5,1,false]],
  [[.75,1,true],[1.5,0,false],[2.5,1,true],[3.25,2,false],[3.75,1,true]],
  [[.5,0,true],[1.5,1,false],[2.75,2,true],[3.5,1,true]]
 ][variant];
 if(!steps)return false;
 let primary=0,secondary=0;
 for(const [offset,shape,alternate] of steps){
  const source=alternate?second:drums;
  const hit=nearest(alternate?secondHits:hits,at(k+shape));
  if(hit<0)continue;
  const start=at(k+offset);
  const end=Math.min(hi,at(k+offset+.24),at(k+Math.ceil(offset))-Math.round(.01*sr));
  const size=Math.min(end-start,source.L.length-hit,Math.round(.125*sr));
  if(size<.025*sr)continue;
  const strength=power(source,hit,hit+size);
  if(strength<.003)continue;
  const beat=at(k+shape),ref=power(drums,beat,Math.min(drums.L.length,beat+size));
  const gain=clamp(ref/strength,.42,1.3)*(alternate?.82:.67);
  const attack=Math.max(2,.002*sr),release=Math.max(2,.012*sr);
  for(let i=0;i<size;i++){
   const w=smooth(Math.min(i/attack,(size-1-i)/release));
   const dst=start-lo+i;
   result.L[dst]+=w*(source.L[hit+i]*gain-result.L[dst]*.74);
   result.R[dst]+=w*(source.R[hit+i]*gain-result.R[dst]*.74);
  }
  if(alternate)secondary++;else primary++;
 }
 return primary>0&&secondary>0;
}

// A brief edge ramp protects each splice. The unedited source is always
// available for both sides of the splice, even if an earlier hit was moved.
export function playDrumMove({cue:g,b,drums,second,hits,secondHits,motif,sr}){
 if(!g||!ULTRA_MOVES.includes(g.type)||g.type==='a-cappella')return false;
 const at=beat=>{
  const i=Math.floor(beat),f=beat-i;
  return Math.round((b.out[i]-b.out[0]+(f?(b.out[i+1]-b.out[i])*f:0))*sr);
 };
 const lo=at(g.first),end=at(g.last);
 if(lo<0||end>drums.L.length+1||end<=lo)return false;
 const hi=Math.min(end,drums.L.length),n=hi-lo;
 const result={L:drums.L.slice(lo,hi),R:drums.R.slice(lo,hi)};
 const level=power(drums,lo,hi);
 if(level<.0025)return false;
 const paint=(from,to,source,start,stop,strength=1)=>{
  const left=at(from),right=Math.min(at(to),hi),len=right-left;
  const span=Math.min(source.L.length,stop)-start;
  if(len<2||span<2||left<lo)return false;
  const amplitude=power(source,start,start+span);
  if(amplitude<.0015)return false;
  const gain=clamp(level/amplitude,.63,1.5)*strength;
  const edge=Math.max(2,Math.min(.007*sr,len/5));
  for(let i=0;i<len;i++){
   const h=i*(span-1)/len,j=Math.floor(h),k=start+j,f=h-j;
   const w=smooth(Math.min(i,len-1-i)/edge),u=left-lo+i;
   const l=source.L[k]*(1-f)+source.L[k+1]*f,r=source.R[k]*(1-f)+source.R[k+1]*f;
   result.L[u]+=(l*gain-result.L[u])*w;result.R[u]+=(r*gain-result.R[u])*w;
  }
  return true;
 };
 const attenuate=(from,to,ratio)=>{
  const a=at(from)-lo,z=Math.min(n,at(to)-lo);
  for(let i=a;i<z;i++){
   const w=1-(1-ratio)*smooth(Math.min(i-a,z-1-i)/(.012*sr));
   result.L[i]*=w;result.R[i]*=w;
  }
 };
 const k=g.first;
 if(g.type==='juggle'&&g.performanceVersion===5){
  if(g.last-g.first!==4||!b.layer||!chaseDrums({result,drums,second,hits,secondHits,at,k,lo,hi,sr,variant:g.variant??0}))return false;
 }else if(g.type==='juggle'){
  // Two phase-checked decks answer each other. Each cue contains
  // source beat, position, length and deck. No donor vocal enters.
  if(!second)return false;
  const pattern=[
   [[0,0,1,0],[1,1.5,1,1],[2,3,1,0]],
   [[0,0,1,0],[1,1,.5,1],[1,1.5,.5,0],[2,2,1,1],[1,3,.5,0],[1,3.5,.5,1]],
   [[0,0,.5,0],[0,.5,.5,1],[1,1,1,0],[2,2,.5,1],[1,2.75,.5,0],[1,3.5,.5,1]]
  ][g.variant??0];
  attenuate(k,k+4,.22);
  for(const [pos,t,len,deck] of pattern){
   if(!paint(k+t,k+t+len,deck?second:drums,at(k+pos),at(k+pos+len)))return false;
  }
  g.partner=b.layer.donor;
 }else if(g.type==='half-time'){
  // Move the existing backbeat to beat three without stretching A or its bass.
  for(const bar of [k,k+4]){
   attenuate(bar+1,bar+4,.18);
   if(!paint(bar+2,bar+3,drums,at(bar+1),at(bar+2)))return false;
  }
 }else if(g.type==='double-drop'){
  // Two eighths then four sixteenths. Close the fader before the
  // downbeat. Its kick and bass stay in place, at their original level.
  const source=at(k+1),mid=at(k+1.5),short=at(k+1.25);
  for(const [i,t] of [0,.5,1,1.25,1.5,1.75].entries()){
   const eighth=i<2;
   if(!paint(k+t,k+t+(eighth?.5:.25),drums,source,eighth?mid:short,.86-i*.063))return false;
  }
  attenuate(k+1.875,k+2,.04);
  g.release=b.out[g.anchor];g.technique='double-drop';
 }else if(g.type==='false-drop'){
  // Leave the expected downbeat as a ghost and answer one beat late.
  attenuate(k+.75,k+2,.095);
  if(!paint(k+2,k+3,drums,at(k+1),at(k+2)))return false;
  g.release=b.out[k+2];
 }else if(g.type==='recall'){
  attenuate(k+1,k+1.5,.28);
  if(!motif||!paint(k,k+1,motif,0,motif.L.length))return false;
  if(!paint(k+1.5,k+2,motif,0,Math.floor(motif.L.length/2),.84))return false;
  g.sourceTime=motif.start;g.sourceDonor=motif.donor;
 }
 // Reject inaudible, implausibly hot or near-silent edits before committing.
 const after=power(result,0,n);
 if(!Number.isFinite(after)||after<level*.23||after>level*1.7)return false;
 let delta=0;
 for(let i=0;i<n;i+=4)delta+=(result.L[i]-drums.L[lo+i])**2+(result.R[i]-drums.R[lo+i])**2;
 if(delta<level*level*n*.00001)return false;
 drums.L.set(result.L,lo);drums.R.set(result.R,lo);
 if(g.type==='juggle'&&g.performanceVersion===5){g.technique='chase';g.partner=b.layer.donor}
 return true;
}

export function ultraDuck(g,t){
 if(!g||t<=g.start||t>=g.end)return 0;
 const stop=g.type==='a-cappella'?g.end:g.release;
 if(!stop||t>=stop)return 0;
 if(g.type==='double-drop'){
  const beat=(stop-g.start)/2;
  return smooth((t-g.start)/beat)*smooth((stop-t)/.012);
 }
 // Retain the pickup until the final sixteenth, then open fully for the delayed kick.
 const start=g.type==='false-drop'?g.start+.75*(stop-g.start)/2:g.start;
 const edge=Math.min(.024,(stop-start)*.125);
 return smooth(Math.min(t-start,stop-t)/edge);
}

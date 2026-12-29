// Worker-only performance. No file access, donor vocals, global clock changes
// or extra separations. All edits stay inside a phase-verified four-bar cell.
import {ULTRA_MOVES,ultraAnchors,ultraWindow,ultraSignature} from './dj-fx-plan.js?v=2612291800';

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
export function placeUltraCue({cue,b,sr,voice,native,offset,drums,second,motif,policy={},used=[],reserved=[]}){
 if(!cue)return null;
 const blocked=new Set([...(policy.excluded||[]),...used]),recent=(policy.memory||[]).flat();
 const at=t=>Math.round((t-b.out[0])*sr);
 const base=power(voice,offset,offset+at(b.out[16]));
 const search=type=>{
  if(blocked.has(type)||type==='juggle'&&!second||type==='recall'&&!motif)return null;
  if(['a-cappella','false-drop'].includes(type)&&!b.roles.includes('bass'))return null;
  let best=null,score=-Infinity;
  for(const anchor of ultraAnchors(type)){
   const span=ultraWindow(b,type,anchor);if(!span)continue;
   const candidate={...cue,...span,type};
   if(recent.includes(ultraSignature(candidate)))continue;
   const lo=at(span.start),hi=at(span.end);
   const v=power(voice,offset+lo,offset+hi),d=power(drums,lo,hi);
   if(d<.0025)continue;
   const presence=v/Math.max(.004,base);
   if(type==='scratch'){
    // A short syllable must not vanish in a whole-beat average.
    const threshold=Math.max(.003,Math.min(.012,base*.38));
    const hop=Math.max(1,Math.round(sr*.04));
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
   const vocalFit=type==='a-cappella'?Math.min(presence,1.5):-Math.min(presence,2);
   const merit=(anchor===cue.anchor?.24:0)+vocalFit+.16*clamp(onset/d,0,2);
   if(merit>score){best=candidate;score=merit}
  }
  return best;
 };
 return search(cue.type)||safeTypes.filter(t=>!reserved.includes(t)).map(search).find(Boolean)||null;
}

// A compact one-beat quotation from the first accepted cell. The reference
// belongs to this render's donor bank and expires with ultraDispose.
export function rememberDrum(b,drums,sr,index){
 const k=4,start=Math.round((b.out[k]-b.out[0])*sr),end=Math.round((b.out[k+1]-b.out[0])*sr);
 if(end<=start||power(drums,start,end)<.003)return null;
 return {index,donor:b.donor,start:b.out[k],L:drums.L.slice(start,end),R:drums.R.slice(start,end)};
}

// A brief edge ramp protects each splice. The unedited source is always
// available for both sides of the splice, even if an earlier hit was moved.
export function playDrumMove({cue:g,b,drums,second,motif,sr}){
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
 if(g.type==='juggle'){
  // C / D / C on the 3+3+2 eighth-note accents. Both drum clocks passed.
  if(!second)return false;
  const offsets=[0,1.5,3],sources=[drums,second,drums];
  attenuate(k,k+4,.22);
  for(const [i,t] of offsets.entries()){
   const pos=[k,k+1,k+2][i];
   if(!paint(k+t,k+t+1,sources[i],at(pos),at(pos+1)))return false;
  }
  g.partner=b.layer.donor;
 }else if(g.type==='half-time'){
  // Move the existing backbeat to beat three without stretching A or its bass.
  for(const bar of [k,k+4]){
   attenuate(bar+1,bar+4,.18);
   if(!paint(bar+2,bar+3,drums,at(bar+1),at(bar+2)))return false;
  }
 }else if(g.type==='false-drop'){
  // Leave the expected downbeat as a ghost and answer one beat late.
  attenuate(k,k+2,.095);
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
 return true;
}

export function ultraDuck(g,t){
 if(!g||t<=g.start||t>=g.end)return 0;
 const stop=g.type==='false-drop'?g.release:g.end;
 if(!stop)return 0;
 const edge=Math.min(.045,(stop-g.start)*.125);
 return smooth(Math.min(t-g.start,stop-t)/edge);
}

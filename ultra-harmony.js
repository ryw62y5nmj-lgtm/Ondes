import {grandMixHarmonyOk} from './grandmix.js?v=2612312400';
import {makeFFT} from './analysis.js?v=2612292400';

// harmScore already counted the individual bar correlations. A good global
// key must not conceal a failed bar. Allow one rest in a four-bar cell.
export function ultraHarmonyOk(h){
 return grandMixHarmonyOk(h)&&h.coverage>=.75&&h.compatibleFraction===1;
}

// A conservative veto after separation and time stretching. Keep the
// full-track chroma decision for chords, unpitched speech and noisy stems.
// Only a prominent, well-resolved note can overturn it.
export function pitchProbe(sr){
 const N=4096,fft=makeFFT(N),re=new Float64Array(N),im=new Float64Array(N);
 const step=Math.max(1,Math.round(sr/4096)),rate=sr/step;
 const power=k=>re[k]*re[k]+im[k]*im[k];
 return (stem,start,end,bass)=>{
  const n=Math.min(N,Math.floor((end-start)/step),Math.floor(.72*rate));
  if(n<rate*(bass?.38:.22)||!stem?.L||!stem.R)return null;
  const first=Math.round((start+end-n*step)/2);
  if(first<0||first+n*step>Math.min(stem.L.length,stem.R.length))return null;
  re.fill(0);im.fill(0);
  let energy=0;
  for(let i=0,k=first;i<n;i++){
   let x=0;
   for(let j=0;j<step;j++,k++)x+=stem.L[k]+stem.R[k];
   const y=x*(.5-.5*Math.cos(2*Math.PI*i/n))/(2*step);
   re[i]=y;energy+=y*y;
  }
  if(!(energy>n*1e-6))return null;
  fft(re,im);
  const lo=Math.ceil((bass?32:75)*N/rate),hi=Math.min(N/2-2,Math.floor((bass?195:960)*N/rate));
  let peak=lo;
  for(let k=lo+1;k<=hi;k++)if(power(k)>power(peak))peak=k;
  // For a Hann-windowed sinusoid, the peak power is n * energy / 3.
  const l=power(peak-1),c=power(peak),r=power(peak+1);
  if(c<n*energy*.25||c<=l||c<=r)return null;
  const hz=(peak+.5*(r-l)/(2*c-l-r))*rate/N;
  return 12*Math.log2(hz/440);
 };
}
const distance=(a,b)=>Math.abs(a-b-12*Math.round((a-b)/12));
function clashes(a,b){
 if(a===null||b===null)return false;
 const d=distance(a,b);
 return Math.abs(d-1)<.38||d>5.62;
}

// In the worker, inspect two separate windows per bar. For automatic
// answers probe only the audible part of the longest reply in that bar.
// The mixer retains A for omitted stems. Never advertise muted replies.
export function guardUltraStems({b,roles,A,warped,offset,sr}){
 const rejected=[],checked=new Set();
 if(!roles.some(r=>r==='bass'||r==='other'))return {rejected,checkedBars:0};
 const pitch=pitchProbe(sr),sample=t=>Math.round((t-b.out[0])*sr);
 for(const role of ['bass','other']){
  if(!roles.includes(role))continue;
  const bass=role==='bass';
  for(let bar=0;bar<4;bar++){
   const start=b.out[bar*4],end=b.out[bar*4+4];
   let from=start,to=end;
   if(!bass&&b.replies){
    to=from;
    for(const reply of b.replies){
     const a=Math.max(start,reply.start),z=Math.min(end,reply.end);
     if(z-a>to-from){from=a;to=z}
    }
    if(to===from)continue;
   }
   const mid=(from+to)/2;
   const conflict=(a,z)=>{
    const lo=sample(a),hi=sample(z);
    const incoming=pitch(warped[role],lo,hi,bass);
    if(incoming===null)return false;
    const own=pitch(A[role],lo+offset,hi+offset,bass);
    const voice=pitch(A.vocals,lo+offset,hi+offset,false);
    if(own===null&&voice===null)return false;
    checked.add(bar);
    if(own!==null&&distance(own,incoming)<.45)return false;
    return clashes(incoming,own)||clashes(incoming,voice);
   };
   if(conflict(from,mid)&&conflict(mid,to)){
    rejected.push(role);
    roles.splice(roles.indexOf(role),1);
    if(!bass&&b.replies)b.replies=[];
    break;
   }
  }
 }
 return {rejected,checkedBars:checked.size};
}

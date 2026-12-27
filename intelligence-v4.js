// Shared musical evidence. Missing data remains unknown, never a successful measurement.
export const EVIDENCE_VERSION=4;
const finite=Number.isFinite;
const unit=x=>Math.max(0,Math.min(1,x));
export function tempoRelation(a,b,{factors=[1,.5,2],adaptive=false}={}){
 if(!finite(a)||!finite(b)||a<=0||b<=0)return null;
 const choices=adaptive?[2**Math.round(Math.log2(a/b))]:factors;
 return choices.filter(k=>finite(k)&&k>0).map(k=>({k,gap:b*k/a-1,error:Math.abs(Math.log2(b*k/a))}))
  .sort((x,y)=>x.error-y.error)[0]??null;
}
// Suppress only an isolated, relatively weak observation corroborated on both sides.
// Strong observations still reach the strict quality verifier, including true drift.
export function phaseEvidence(windows){
 return windows.filter((w,i,all)=>{
  if(i===0||i===all.length-1)return true;
  const a=all[i-1],b=all[i+1];
  if(a.r<.65||b.r<.65||w.r>=Math.min(a.r,b.r)*.7)return true;
  const expected=a.ms+(b.ms-a.ms)*(w.t-a.t)/(b.t-a.t);
  return Math.abs(a.ms-b.ms)>12||Math.abs(w.ms-expected)<=25;
 });
}
function chroma(row){
 if(!Array.isArray(row)||row.length!==12||row.some(x=>!finite(x)||x<0))return null;
 const sum=row.reduce((a,b)=>a+b,0);return sum>0?row.map(x=>x/sum):null;
}
export function localPhraseHarmony(a,b,e,f,n,k=1){
 const A=a?.perBar?.chroma,B=b?.perBar?.chroma;
 if(!A||!B||!finite(k)||k<=0||!Number.isInteger(n)||n<=0)return null;
 let sum=0,count=0;
 for(let j=0;j<n;j++){
  const x=chroma(A[e+j]),y=chroma(B[f+Math.floor(j/k)]);
  if(!x||!y)continue;
  // overlap of normalized pitch-class distributions, not a key estimate.
  sum+=x.reduce((s,v,i)=>s+Math.min(v,y[i]),0);count++;
 }
 return count>=Math.max(2,Math.ceil(n*.5))?{score:sum/count,coverage:count/n}:null;
}
export function evidenceRank(score,coverage){
 return finite(score)&&finite(coverage)?50+(score-50)*unit(coverage):50;
}
export function boundedPreference(events,ctx,tech){
 const votes=(events||[]).filter(e=>e.kind==='avis'&&e.tech===tech&&[-1,1].includes(e.v));
 let n=0,s=0;for(const e of votes){const w=e.ctx===ctx?1:.2;n+=w;s+=w*e.v}
 return s/(4+n);
}
export function technicalBias(events,ctx,tech){
 const rows=(events||[]).filter(e=>e.version===EVIDENCE_VERSION&&e.ctx===ctx&&e.tech===tech&&typeof e.passed==='boolean');
 // Repeated renders of the same pair are correlated.
 const unique=new Map();for(const r of rows)unique.set(r.pair||r.id,r.passed);
 return [...unique.values()].reduce((s,v)=>s+(v?1:-1),0)/(8+unique.size);
}
export function separationBudget({maxCalls,maxSeconds,maxRequest=30}){
 let calls=0,seconds=0;
 return {reserve(sec){if(!finite(sec)||sec<=0||sec>maxRequest+1e-6||calls+1>maxCalls||seconds+sec>maxSeconds+1e-6)return false;calls++;seconds+=sec;return true},
  snapshot:()=>({calls,seconds})};
}

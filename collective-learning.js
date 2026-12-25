// Shared priors never override strong personal evidence.
export function collectivePrior(row,personalCount=0){
 if(!row||!Number.isFinite(Number(row.score)))return 0;
 const support=Math.max(0,Number(row.users)||0);
 const n=Math.max(0,Number(personalCount)||0);
 return Math.max(-1,Math.min(1,Number(row.score)))*Math.min(1,support/3)*(0.35+0.65*12/(12+n));
}
export function personalEvidence(row,pending=[]){
 const n=Math.max(0,Number(row?.measured)||0),ok=Math.max(0,Math.min(n,Number(row?.successes)||0));
 const obs=pending.filter(x=>typeof x.passed==='boolean');
 const total=n+obs.length,success=ok+obs.filter(x=>x.passed).length;
 return {count:total,score:(2*(success+2)/(total+4)-1)*Math.min(1,total/10)};
}

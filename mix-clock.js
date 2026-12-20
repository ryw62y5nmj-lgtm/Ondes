// Horloge commune des platines. Les vitesses sont des secondes source par seconde jouée.
export function rateIntegral(points,t){
  if(!points?.length||!Number.isFinite(t))return NaN;
  if(t<=points[0][0])return t*points[0][1];
  let sum=points[0][0]*points[0][1];
  for(let i=1;i<points.length;i++){
    const [a,ra]=points[i-1],[b,rb]=points[i];
    if(b<=a)continue;
    const d=Math.min(t,b)-a;
    if(d>0)sum+=ra*d+(rb-ra)*d*d/(2*(b-a));
    if(t<=b)return sum;
  }
  const [end,r]=points[points.length-1];
  return sum+Math.max(0,t-end)*r;
}
// Temps de B correspondant à un instant du titre A, dans le référentiel source de A.
export function incomingSourceAt(plan,sourceA,initialRate=1){
  const rA=plan.aRate?.rA??1;
  const elapsed=(sourceA-plan.exit.time)/rA-(plan.bDelay||0);
  const pts=plan.rate?.points||[[0,initialRate]];
  return plan.entry.time+rateIntegral(pts,elapsed);
}

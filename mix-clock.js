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
  const elapsed=(sourceA-plan.exit.time)/rA-(plan.bDelay||0)+(plan.advanceSec||0);
  const pts=plan.rate?.points||[[0,initialRate]];
  return plan.entry.time+rateIntegral(pts,elapsed);
}


// Même rampe discrétisée que le rendu du préambule de A.
export function leadRatePoints(preSec,rA){
  if(!(preSec>0))return [[0,rA]];
  const pts=[[0,1]];
  for(let i=1;i<=12;i++){const q=i/12;pts.push([q*preSec,1+(rA-1)*(0.5-0.5*Math.cos(Math.PI*q))])}
  return pts;
}
export function leadSourceOffset(preSec,rA,elapsed){
  return rateIntegral(leadRatePoints(preSec,rA),Math.max(0,elapsed));
}
export function leadElapsedAtSource(preSec,rA,source){
  if(!(preSec>0))return 0;
  let lo=0,hi=preSec;
  for(let i=0;i<32;i++){const m=(lo+hi)/2;if(leadSourceOffset(preSec,rA,m)<source)lo=m;else hi=m}
  return (lo+hi)/2;
}

// AudioContext.currentTime s'arrête pendant la suspension du contexte.
export function audioClockPosition(startPos,startedAt,audioNow,duration){
  return Math.max(0,Math.min(duration,startPos+Math.max(0,audioNow-startedAt)));
}


// A synchronized transition can start directly, with no tempo lead at all.
export function grandMixSourceTime(plan,clip,t,skipStart,tG0){
  const rate=plan.aRate?.rA??1,leadStart=plan.clipStart??plan.exit.time;
  if(t<clip.tStart)return skipStart+(t-tG0);
  if(t<clip.tClip)return leadStart+leadSourceOffset(plan.preSec??0,rate,t-clip.tStart);
  return plan.exit.time+(t-clip.tClip)*rate;
}
export function grandMixAudioTime(plan,clip,source,skipStart,tG0){
  const rate=plan.aRate?.rA??1,leadStart=plan.clipStart??plan.exit.time;
  if(source>=plan.exit.time)return clip.tClip+(source-plan.exit.time)/rate;
  if(source<leadStart)return tG0+source-skipStart;
  return clip.tStart+leadElapsedAtSource(plan.preSec??0,rate,source-leadStart);
}

// Inverse source clock for diagnostics and seeking, using the same positive
// piecewise-linear rate law as the rendered PCM.
export function elapsedAtSource(points,source){
 if(!points?.length||!Number.isFinite(source)||points.some(([t,r],i)=>!Number.isFinite(t)||!Number.isFinite(r)||r<=0||(i&&t<=points[i-1][0])))return NaN;
 if(source<=rateIntegral(points,points[0][0]))return source/points[0][1];
 const end=points.at(-1),last=rateIntegral(points,end[0]);
 if(source>=last)return end[0]+(source-last)/end[1];
 let lo=points[0][0],hi=end[0];
 for(let i=0;i<48;i++){const m=(lo+hi)/2;if(rateIntegral(points,m)<source)lo=m;else hi=m}
 return (lo+hi)/2;
}

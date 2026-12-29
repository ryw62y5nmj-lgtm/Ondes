// Confirm a usable groove after stretching. All offsets are local to the
// current four-bar cell. Never advance or retime the original vocal.
function level(x,from,to){
 let sum=0,n=0;
 for(let i=Math.max(0,from);i<Math.min(x.L.length,to);i+=4){
  sum+=x.L[i]*x.L[i]+x.R[i]*x.R[i];n+=2;
 }
 return Math.sqrt(sum/Math.max(1,n));
}

// A phase check alone cannot distinguish a kick on 1 and 3 from a snare
// on 1 and 3. Compare bright attacks, ignoring ambiguous or sparse bars.
function backbeat(stem,beats,offset,sr){
 const width=Math.round(.072*sr),lag=Math.max(1,Math.round(sr/6000));
 const votes=[];
 for(let bar=0;bar<4;bar++){
  const hits=[];
  for(let k=bar*4;k<bar*4+4;k++){
   let x=0;
   const a=offset+beats[k],end=Math.min(stem.L.length,a+width);
   for(let j=Math.max(lag,a);j<end;j+=lag)
    x+=(stem.L[j]-stem.L[j-lag])**2+(stem.R[j]-stem.R[j-lag])**2;
   hits.push(Math.sqrt(x*lag/(2*width)));
  }
  const odd=hits[0]+hits[2],even=hits[1]+hits[3];
  if(Math.max(odd,even)<.006)continue;
  if(even>odd*2.5&&Math.min(hits[1],hits[3])>.18*even)votes.push(1);
  if(odd>even*2.5&&Math.min(hits[0],hits[2])>.18*odd)votes.push(-1);
 }
 const score=votes.reduce((a,b)=>a+b,0);
 return Math.abs(score)>=3?Math.sign(score):0;
}
export function guardUltraGroove({b,A,warped,roles,offset,sr,gainA,levels}){
 const beats=b.out.map(t=>Math.round((t-b.out[0])*sr));
 const original=backbeat(A.drums,beats,offset,sr),incoming=backbeat(warped.drums,beats,0,sr);
 const proof={original,incoming,opposed:original*incoming===-1,weakBass:[]};
 if(!roles.includes('bass'))return proof;
 // Use overlapping two-beat windows. An isolated syncopation is fine,
 // replacing a sustained line with a long hole or a surge is not.
 const window=(stem,pad,i)=>level(stem,pad+beats[i],pad+beats[i+2]);
 for(let i=0;i<15;i++){
  const a=window(A.bass,offset,i)*gainA,d=window(warped.bass,0,i)*levels.bass;
  if(a>.007&&(d<a*.34||d>a*3.2))proof.weakBass.push(i);
 }
 if(proof.weakBass.length)roles.splice(roles.indexOf('bass'),1);
 return proof;
}

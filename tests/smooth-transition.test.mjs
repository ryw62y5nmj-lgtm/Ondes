import assert from 'node:assert/strict';
import {analyseTrack,SR} from '../analysis.js';
import {planTransition} from '../engine.js';
function track(bpm,id){
 const L=new Float32Array(SR*100);
 for(let b=0,t=0;t<100;b++,t+=60/bpm){
  let p=Math.round(t*SR);
  for(let i=0;i<SR*.10&&p+i<L.length;i++)L[p+i]+=.6*Math.exp(-i/SR*40)*Math.sin(2*Math.PI*62*i/SR)+(b%2?.3*Math.exp(-i/SR*80)*Math.sin(2*Math.PI*680*i/SR):0);
 }
 return analyseTrack({L,R:L,id});
}
const a=track(120,'A'),b=track(128,'B');
const p=planTransition(a,b,'long',{masterTempo:true});
assert(p.ok,p.reason);
for(const x of p.plans){
 assert(!['stem-drop','cut','brake','vocal-over','foreshadow','echo-out'].includes(x.technique));
 if(x.align){assert.equal(x.aRate?.rA??1,1);assert(Math.abs(x.tempo.rate-120/128)<0.001);assert(Math.abs(x.rate.overlap-x.tempo.rate)<0.02)}
}
console.log('PASS automatic smooth transitions and master tempo',p.plans.map(x=>x.technique));

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {joinedRecoveryPlacement,joinedRecoveryBeats,buildJoinedGrandMixRecovery,gmOps,grandMixHandoffEnd,drumRelay} from '../grandmix.js';
import {planTransition,autoMixContractViolations} from '../engine.js';
const song=(id,bpm)=>{
 const duration=180,beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>i*60/bpm);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(90).fill(.15),perBar:{barLUFS:Array(90).fill(-14)},sections:[]};
};
const buffer=(data,sr)=>({getChannelData:()=>data,length:data.length,sampleRate:sr,numberOfChannels:2,duration:data.length/sr});
test('GrandMix : le placement est toujours avant, la fenêtre atteint la fin effective d’AutoMix',()=>{
 for(const [a,b] of [[86,93],[120,120],[91.5,180],[80,102]]){
  const A=song('a',a),B=song('b',b),p=planTransition(A,B,'equilibre',{fixedAutoMix:true,grandMix:true,grandMixLongRelay:true}).plans[0];
  assert.deepEqual(autoMixContractViolations(p),[]);
  const before=joinedRecoveryPlacement(p),during=joinedRecoveryPlacement(p,['before']);
  assert.equal(before.mode,'before');assert.ok(before.start<p.preSec);assert.equal(before.end,p.preSec+p.T);
  assert.equal(during.mode,'before');assert.ok(during.start<p.preSec);assert.equal(during.end,before.end);
  for(const w of [before,during]){assert.ok(w.end-w.start<=65);const times=joinedRecoveryBeats(p,A,B,w.start,w.end);assert.ok(times.length>=4);assert.ok(times.every((v,i)=>v>=0&&v<=w.end-w.start&&(!i||v>times[i-1])))}
  assert.ok(Math.abs(grandMixHandoffEnd(p)-(p.exit.time+p.Lo*p.aRate.rA))<1e-8);
  assert.equal(drumRelay(p).end,p.Lo);
 }
});
test('GrandMix : annonce intégrée au PCM vérifié, sans superposition de lecteur ni rupture de reprise',async()=>{
 const A=song('a',86),B=song('b',93),p=planTransition(A,B,'equilibre',{fixedAutoMix:true,grandMix:true}).plans[0],sr=16000;
 const x=Float32Array.from({length:Math.round((p.preSec+p.T)*sr)},(_,i)=>{const t=i/sr,q=t%p.beatSec;return .20*Math.sin(q*2*Math.PI*100)*Math.exp(-20*q)+.07*Math.sin(2*Math.PI*440*t)});
 const y=Float32Array.from({length:sr*180},(_,i)=>{const t=i/sr,q=t%(60/93);return .25*Math.sin(q*2*Math.PI*2100)*Math.exp(-45*q)+.12*Math.sin(2*Math.PI*100*t)});
 let calls=0;
 for(const recent of [[],['before']]){
  const r=await buildJoinedGrandMixRecovery({engine:{call:async m=>{calls++;assert.equal(m.op,'gmRecovery');assert.ok(m.joined);return gmOps[m.op](m)}},base:{plan:p,buffer:buffer(x,sr)},A:{analysis:A},B:{analysis:B,buffer:buffer(y,sr),key:'b',idx:1,name:'Signal B'},recent});
  assert.ok(r.ok,r.why);assert.equal(r.L.length,x.length);assert.equal(r.metrics.sepCalls,0);assert.ok(r.metrics.peakValid);
  assert.equal(r.gm.placement,'before');assert.ok(r.offset<p.preSec);assert.ok(r.gm.cuts.length>=2&&r.gm.cuts.every(c=>c.t1<=0));
  assert.equal(r.L[0],x[0]);assert.equal(r.L.at(-1),x.at(-1));
  assert.ok(r.L.slice(0,Math.round(r.offset*sr)).some((v,i)=>Math.abs(v-x[i])>.001),'cuts réellement rendus avant GrandMix');
  const start=Math.round((p.preSec+p.Lo*.6)*sr),end=Math.round((p.preSec+p.Lo*.9)*sr);
  let diff=0;for(let i=start;i<end;i++)diff+=Math.abs(r.L[i]-x[i]);assert.ok(diff>1,'annonce réellement audible pendant le mix');
 }
 assert.equal(calls,2);
});

test('GrandMix demeure actif sur le secours AutoMix sans calage BPM confirmé',async()=>{
 const sr=8000,x=Float32Array.from({length:sr*19},(_,i)=>.14*Math.sin(i*2*Math.PI*180/sr)),y=Float32Array.from({length:sr*30},(_,i)=>.2*Math.sin(i*2*Math.PI*1200/sr));
 const p={continuity:'native',align:false,preSec:1,T:18,Lo:18,beatSec:.5,exit:{time:11},clipStart:10,entry:{time:0},rate:{points:[[0,1],[18,1]]}};
 const r=await buildJoinedGrandMixRecovery({engine:{call:async m=>gmOps[m.op](m)},base:{plan:p,buffer:buffer(x,sr)},A:{analysis:{}},B:{analysis:{},buffer:buffer(y,sr),key:'b',idx:1,name:'B'}});
 assert.ok(r.ok,r.why);assert.equal(r.metrics.sepCalls,0);assert.equal(r.L.length,x.length);assert.equal(r.L[0],x[0]);assert.equal(r.L.at(-1),x.at(-1));
 assert.ok(r.L.some((v,i)=>Math.abs(v-x[i])>.001));
});

test('préfixe natif avant le clip AutoMix : deux cuts, annonce continue et horloge intacte même sans rampe',async()=>{
 const sr=8000,duration=60;
 const x=Float32Array.from({length:sr*duration},(_,i)=>.17*Math.sin(i*2*Math.PI*180/sr)+.06*Math.sin(i*2*Math.PI*440/sr));
 const y=Float32Array.from({length:sr*duration},(_,i)=>{const t=i/sr,q=t%.5;return .20*Math.sin(q*2*Math.PI*2100)*Math.exp(-25*q)+.07*Math.sin(i*2*Math.PI*1200/sr)});
 const p={continuity:'native',align:false,preSec:0,T:20,Lo:20,beatSec:.5,exit:{time:30},clipStart:30,entry:{time:0},rate:{points:[[0,1],[20,1]]},gains:{A:1}};
 const base={plan:p,buffer:buffer(x.slice(sr*30,sr*50),sr),resume:20};
 const A={analysis:{grid:{beats:Array.from({length:121},(_,i)=>i*.5)}},buffer:buffer(x,sr)};
 const r=await buildJoinedGrandMixRecovery({engine:{call:async m=>gmOps[m.op](m)},base,A,B:{analysis:{},buffer:buffer(y,sr),key:'b',idx:1,name:'B'},earliest:10});
 assert.ok(r.ok,r.why);assert.ok(r.offset<0);assert.ok(r.prefix.duration>=3);
 assert.equal(r.gm.placement,'before');assert.ok(r.gm.cuts.length>=2);assert.ok(r.gm.cuts.every(c=>c.t1<=0));
 assert.equal(r.L.length,base.buffer.length);assert.equal(r.L.at(-1),base.buffer.getChannelData(0).at(-1));assert.equal(base.resume,20);
 const raw=x.slice(sr*(30-r.prefix.duration),sr*30);
 const cueEnd=Math.round((r.prefix.duration+r.offset)*sr);
 assert.ok(r.prefix.L.slice(0,cueEnd).some((v,i)=>Math.abs(v-raw[i])>.005),'cuts PCM audibles');
 assert.ok(r.prefix.L.slice(cueEnd).some((v,i)=>Math.abs(v-raw[i+cueEnd])>.001),'annonce B avant AutoMix');
 assert.ok(r.L.some((v,i)=>Math.abs(v-base.buffer.getChannelData(0)[i])>.002),'annonce B dans AutoMix');
 assert.ok(r.metrics.peakValid&&r.metrics.sepCalls===0);
 assert.equal(r.prefix.L[0],raw[0]);
 assert.ok(Math.abs(r.gm.T+r.offset-20)<1/sr);
});

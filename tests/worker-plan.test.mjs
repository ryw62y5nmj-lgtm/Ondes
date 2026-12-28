import test from 'node:test';
import assert from 'node:assert/strict';
function song(id,bpm,key='8A',confidence=.95,duration=210){
 const bar=240/bpm,nb=Math.floor(duration/bar)+1,beats=Array.from({length:nb*4},(_,i)=>i*60/bpm);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence,downbeats:beats.filter((_,i)=>i%4===0),beats,tempoStatus:'stable'},key:{camelot:key,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(nb).fill(.15),perBar:{barLUFS:Array(nb).fill(-14)},sections:[]};
}
test('worker planning sends cloneable AutoMix and GrandMix plans',async()=>{
 let reply;
 globalThis.self={postMessage:r=>{reply=structuredClone(r)}};
 await import('../engine-worker.js?plan-test');
 for(const grandMix of [false,true]){
  const timing=grandMix?{earliest:10,base:12,override:0,rate:1.25}:null;
  self.onmessage({data:{id:42,op:'plan',a:song('a',120),b:song('b',122),inten:'equilibre',options:{adaptive:true,fixedAutoMix:true,grandMix,grandMixLongRelay:grandMix},timing}});
  assert.equal(reply.ok,true,reply.error);
  assert.ok(reply.plan.ok&&reply.plan.plans.length);
  assert.equal(reply.id,42);
 }
});
test('worker retains intersample peaks and rejects invalid PCM',async()=>{
 const {estimatedTruePeak}=await import('../dsp.js');
 let reply;
 globalThis.self={postMessage:r=>{reply=r}};
 await import('../engine-worker.js?meter-test');
 for(const data of [Float32Array.of(0,1,1,0),Float32Array.of(0,NaN)]){
  self.onmessage({data:{id:5,op:'peak',data}});
  assert.equal(reply.peak,estimatedTruePeak(data));
 }
});

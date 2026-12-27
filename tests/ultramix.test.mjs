import test from 'node:test';
import assert from 'node:assert/strict';
import {planUltraMix,ultraGains,ultraSourceAt,buildUltraMix,ultraOps,ULTRA} from '../ultramix.js';
import {PEAK_CEILING} from '../dsp.js';
const track=(bpm=120,seconds=180,pulsesPerBar=4)=>{const beats=Array.from({length:Math.floor(seconds*bpm/60)},(_,i)=>i*60/bpm);return {durationSec:seconds,audible:{start:0,end:seconds},grid:{beatBPM:bpm,confidence:.95,pulsesPerBar,beats,downbeats:beats.filter((_,i)=>i%4===0)}}};
const chroma=note=>Float32Array.from({length:1800*12},(_,i)=>i%12===note?1:0);
const args={earliest:30,aChroma:chroma(1),bChroma:chroma(1)};
test('UltraMix uses 60–90 seconds, measured phrases, a chronological native return and bounded cloud requests',()=>{
 const A=track(92,220,8),B=track(100,250);
 const p=planUltraMix(A,B,args);assert.ok(p.ok,p.why);
 assert.ok(p.span>=60&&p.span<=90);assert.equal(p.barCount%4,0);
 assert.ok(A.grid.downbeats.includes(p.start));assert.ok(A.grid.downbeats.includes(p.end));
 assert.ok(p.cloudCalls<=ULTRA.maxCalls);assert.ok(p.requestSec<=ULTRA.maxCloudSec);
 assert.ok(p.chunks.every(c=>c.to-c.from+2*ULTRA.pad<=30));
 for(const b of p.blocks){assert.equal(b.source.length,17);assert.equal(b.out.length,17);assert.ok(B.grid.downbeats.includes(b.source[0]));assert.ok(B.grid.downbeats.includes(b.source.at(-1)));}
 assert.equal(p.blocks.at(-1).source.at(-1),p.returnBeats[0]);assert.equal(p.resume,p.returnBeats.at(-1));
 assert.equal(ultraSourceAt(p,p.span),p.returnBeats[0]);assert.ok(Math.abs(ultraSourceAt(p,p.T)-p.resume)<1e-8);
 assert.equal(p.returnOut[8]-p.returnOut[4],p.returnBeats[8]-p.returnBeats[4]);
});
test('retains the voice while instruments are gradually replaced; three role/effect profiles rotate',()=>{
 const history=[];
 for(let i=0;i<6;i++){
  const p=planUltraMix(track(),track(),{...args,recent:history.slice(-6)});assert.ok(p.ok,p.why);
  assert.notEqual(p.profile.id,history.at(-1));history.push(p.profile.id);
  const a=ultraGains(p,0),b=ultraGains(p,p.span*.75),end=ultraGains(p,p.T);
  assert.equal(a.a.vocals,1);assert.equal(a.b.vocals,0);assert.equal(b.a.vocals,1);
  for(const role of ['drums','bass','other']){assert.equal(b.a[role],0);assert.equal(b.b[role],1)}
  assert.equal(end.a.vocals,0);assert.equal(end.b.vocals,1);
 }
 assert.equal(new Set(history).size,3);
});
test('unsafe harmony, downbeats or stretching and short windows are rejected before cloud',()=>{
 assert.equal(planUltraMix(track(),track(),{...args,bChroma:chroma(6)}).ok,false);
 assert.equal(planUltraMix(track(120,65),track(),args).ok,false);
 assert.equal(planUltraMix(track(80),track(150),args).ok,false);
 assert.equal(planUltraMix({...track(),grid:{...track().grid,confidence:.2}},track(),args).ok,false);
});
test('full synthetic preparation, native joins and no more than five bounded requests',async()=>{
 const sr=4000,A=track(),B=track(108);
 const audio=(freq)=>Float32Array.from({length:sr*180},(_,i)=>.12*Math.sin(2*Math.PI*freq*i/sr)+.06*Math.sin(2*Math.PI*80*i/sr)+.045*Math.sin(2*Math.PI*120*i/sr)+.03*Math.sin(2*Math.PI*400*i/sr));
 const a=audio(330),b=audio(350),buffer=x=>({length:x.length,sampleRate:sr,numberOfChannels:1,getChannelData:()=>x});
 const calls=[];
 const separate=async(L,R,sr)=>{calls.push(L.length/sr);const st={};for(const [k,g] of Object.entries({vocals:.35,drums:.25,bass:.25,other:.15}))st[k]={L:Float32Array.from(L,x=>x*g),R:Float32Array.from(R,x=>x*g)};return st};
 const engine={call:async m=>ultraOps[m.op](m)};
 const opts={A:{key:'a',analysis:A,buffer:buffer(a)},B:{key:'b',analysis:B,buffer:buffer(b)},engine,separate,earliest:30,chroma:new Map([['a',chroma(1)],['b',chroma(1)]])};
 const r=await buildUltraMix(opts);assert.ok(r.ok,r.why);assert.ok(calls.length<=5);assert.ok(calls.every(t=>t<=30));assert.ok(calls.reduce((x,y)=>x+y,0)<=120);
 assert.ok(r.metrics.peak<=PEAK_CEILING*1.006);
 const start=Math.round(r.plan.start*sr),resume=Math.round(r.plan.resume*sr);
 assert.deepEqual(r.L.slice(0,200),a.slice(start,start+200));
 assert.deepEqual(r.L.slice(-200),b.slice(resume-200,resume));
 assert.equal(r.L.length,r.R.length);assert.equal(r.plan.T,r.L.length/sr);
 const n=calls.length;
 const refused=await buildUltraMix({...opts,chroma:new Map([['a',chroma(1)],['b',chroma(6)]])});assert.equal(refused.ok,false);assert.equal(calls.length,n);
});

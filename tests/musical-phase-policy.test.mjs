import {test} from 'node:test';
import assert from 'node:assert/strict';
import {musicalRoute,enhancementPolicy,localEvidence,setMaxGap,getMaxGap} from '../musical-policy.js';
import {completeBeatGrid} from '../analysis.js';
import {planDjFx,planDjSequence} from '../dj-fx-plan.js';

const track=confidence=>({grid:{confidence,beatBPM:120,downbeats:[0,2,4,6,8,10]}});
test('a harmonic clash still requires separation when the rhythm confidence is low',()=>{
 const route=musicalRoute(track(.2),track(.95),{gap:0,mode:'direct'},{tier:'clash'});
 assert.equal(route.kind,'separate');assert.equal(route.recovery,true);
 assert.equal(enhancementPolicy(route,'filter-sweep',true,{density:.9},[[0,1]]).grandMix,true);
 assert.equal(musicalRoute({grid:{confidence:.2,beatBPM:120,downbeats:[0,2]}},track(.95),{gap:0,mode:'direct'},{tier:'clash'}).kind,'blocked');
});
test('route tempo gap is symmetric and rates with unknown phase cannot authorize enhancements',()=>{
 const before=getMaxGap();
 try{
  setMaxGap(.2);
  const a=track(.95),b=track(.95);
  for(const gap of [.24,1/1.24-1])assert.equal(musicalRoute(a,b,{gap,mode:'ramp'},{tier:'identical'}).maxBars,8);
  setMaxGap(0);
  for(const r of [0,-1,NaN,Infinity])assert.equal(enhancementPolicy({kind:'natural'},'filter-blend',true,{},[[0,r]]).grandMix,false);
  assert.equal(enhancementPolicy({kind:'natural'},'filter-blend',true,{},[]).grandMix,false);
 }finally{setMaxGap(before)}
});
test('invalid phrase evidence can never poison candidate ranking',()=>{
 const r=localEvidence({perBar:{phraseStrength:[NaN],activity:[NaN,2]}},{perBar:{activity:[.5]}},0,0,2,0);
 assert.ok(Number.isFinite(r.bonus));assert.equal(r.density,null);
});
test('the first recognized downbeat, the intro beats and every downbeat share one measured clock',()=>{
 const pulses=Array.from({length:20},(_,i)=>1.4+i*.25);
 const g=completeBeatGrid(pulses,8,5,.25);
 assert.equal(g.extrapolatedBeats,3);
 assert.deepEqual(g.beats.slice(0,4),[.15,.65,1.15,1.65]);
 assert.deepEqual(g.downbeats,[.65,2.65,4.65]);
 assert.ok(g.downbeats.every(t=>g.beats.includes(t)));
 assert.deepEqual(g.downbeats.map(t=>g.beats.indexOf(t)),[1,5,9]);
});
test('DJ gestures follow actual local output beat timestamps and leave one full beat between gestures',()=>{
 const grid=Array.from({length:61},(_,i)=>i*.40+i*i*.00065);
 const opt={mode:'auto',intensity:'dj',technique:'filter-blend',align:true,Lo:24,beatSec:.5,beatTimes:grid,seed:'local'};
 const fx=planDjSequence(opt);
 assert.equal(fx.length,2);
 for(const g of fx){
  assert.ok(grid.includes(g.start));
  assert.ok(grid.some(t=>Math.abs(t-(g.start+g.duration))<1e-8));
  assert.ok(Math.abs(g.beat-.5)>.001);
 }
 assert.ok(grid.findLast(t=>t<fx[1].start)-fx[0].start-fx[0].duration>=-1e-8);
});
test('a phase jump within a two-beat gesture disables it instead of smearing beats',()=>{
 const opts={mode:'gater',intensity:'dj',technique:'filter-blend',align:true,Lo:4,beatSec:.5,beatTimes:[0,.5,1,1.5,2.2,2.7,3.2,3.7],effects:[{type:'bass',start:2.4,end:2.4}]};
 assert.equal(planDjFx(opts),null);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {incomingStage,gmGains,buildGrandMix} from '../grandmix.js';
const W={nb:12,beat:.5,bar:2,T:24,beatT:Array.from({length:49},(_,i)=>i*.5)};
test('une seule famille du prochain titre est annoncée',()=>{
 for(const melody of [true,false]){
  const {stages,cuts}=incomingStage(W,melody,20);
  assert.deepEqual(stages[0].src,melody?{other:0,drums:'A',bass:'A'}:{other:'A',drums:0,bass:0});
  assert.equal(stages.length,1);
  if(melody)assert.ok(cuts.length>0);else assert.equal(cuts.length,0);
  for(const cut of cuts){assert.equal(cut.t1%W.bar,0);assert.ok(cut.t1<20);assert.equal(cut.t1-cut.t0,.25)}
 }
});
test('retrait des seuls rôles annoncés et compatibilité des anciens rendus',()=>{
 const gm={T:24,beat:.5,bar:2,oT0:-.85,donors:[{}],...incomingStage(W,false,20),melodyRelease:{donor:0,roles:['drums','bass'],t:20,bar:2}};
 const g=gmGains(gm,21);assert.equal(g.D[0].drums,0);assert.equal(g.D[0].bass,0);assert.equal(g.A.other,1);
 gm.melodyRelease={donor:0,t:20,bar:2};assert.equal(gmGains(gm,21).D[0].other,0);
});
test('aucun troisième titre ni essai autonome si le raccord manque',async()=>{
 const beats=Array.from({length:400},(_,i)=>i*.5);
 const a={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>i%4===0),confidence:.9},durationSec:200,audible:{start:0,end:200}};
 let calls=0;
 const r=await buildGrandMix({A:{key:'a',analysis:a,buffer:{sampleRate:44100}},cands:[{key:'third',analysis:a,isNext:false}],engine:{call(){calls++;throw Error('unexpected')}},earliest:0,limit:180,handoff:170,incomingKey:'b',incomingPlan:{exit:{time:160}}});
 assert.equal(r.ok,false);assert.equal(calls,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {arrange,ultraOps} from '../ultramix.js';
import {chooseAudibleGrandMixVariant} from '../grandmix.js';
import {localGridTempo} from '../engine.js';

test('UltraMix uses a one-time compatible donor before the flexible one',()=>{
 const times=Array.from({length:3},(_,k)=>Array.from({length:17},(_,j)=>k*8+j*.5));
 const w={start:0,times,cloudCalls:1,requestSec:26};
 const c={key:'C',cost:10,blocks:times.map(()=>({score:95}))};
 const d={key:'D',cost:10,blocks:[{score:70},null,null]};
 const p=arrange(w,[c,d],[]);
 assert.deepEqual(p.blocks.map(b=>b.donor),['D','C','C']);
 assert.equal(p.cloudCalls,3);
 assert.equal(arrange(w,[c,{...d,blocks:[null,null,null]}],[]),null);
});
test('UltraMix returns an unavailable plan as data, not a worker error',()=>{
 const out=ultraOps.ultraPlan({A:{key:'A'},B:{key:'B'},ranked:[],options:{},count:1});
 assert.equal(out.result.ok,false);
});
test('GrandMix preserves drums and melody when only the donor bass is silent',()=>{
 const x=new Float32Array(512).fill(.1),stem={L:x,R:x},stems={drums:stem,other:stem};
 const options=['hybrid','groove','drums','drumLead'];
 assert.equal(chooseAudibleGrandMixVariant('hybrid',options,stems),'drumLead');
 assert.equal(chooseAudibleGrandMixVariant('groove',options,stems),'drums');
 assert.equal(chooseAudibleGrandMixVariant('hybrid',['drums'],stems),'drums');
});
test('AutoMix rejects broken internal downbeats despite plausible endpoints',()=>{
 for(const bad of [2,1.9,NaN,Infinity])assert.equal(localGridTempo({downbeats:[0,2,bad,6,8]},0,4,99),99);
 assert.equal(localGridTempo({downbeats:[0,2,4,6,8]},0,3.5,99),120);
});

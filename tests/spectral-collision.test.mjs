import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spectralCollision} from '../engine.js';
const track=v=>({perBar:{activity:Array(20).fill(v),lowActivity:Array(20).fill(v)}});
const run=(a,b,clash=false)=>{const x=[];assert.equal(spectralCollision(x,20,10,a,b,{e:0,f:0,barSec:2},clash),true);return x};
const at=(x,target,t)=>x.find(o=>o.target===target).points.find(p=>p.t===t).v;
test('collision control attenuates secondary bands and preserves dominant bands',()=>{
 const x=run(track(1),track(1),true);
 assert.equal(at(x,'A.gMid',5),1);
 assert.ok(at(x,'B.gMid',5)<.2);
 assert.ok(at(x,'A.gLow',15)<.2);
 assert.equal(at(x,'B.gMid',15),1);
 assert.ok(x.every(o=>o.points.every(p=>Number.isFinite(p.v)&&p.v>=0&&p.v<=1)));
});
test('collision control adapts to activity and accepts legacy analyses',()=>{
 assert.ok(at(run(track(1),track(1)),'B.gMid',5)<at(run(track(0),track(0)),'B.gMid',5));
 assert.ok(run({},{}).every(o=>o.points.every(p=>Number.isFinite(p.v))));
 assert.equal(spectralCollision([],9,4,{},{},{barSec:2}),false);
});

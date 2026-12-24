import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adaptiveDominance} from '../engine.js';
const make=()=>['A','B'].map(side=>({target:side+'.gain',points:[{t:0,v:1},{t:20,v:1}]}));
test('dominance alternates without gain boost and varies by profile',()=>{
 const results=[];
 for(let profile=0;profile<3;profile++){
  const a=make();adaptiveDominance(a,20,10,profile);
  const at=(i,t)=>a[i].points.find(p=>p.t===t).v;
  assert.ok(at(0,5)>.99&&at(1,5)<.2);
  assert.ok(at(0,15)<.01&&at(1,15)>.99);
  assert.ok(a.every(x=>x.points.every(p=>Number.isFinite(p.v)&&p.v>=0&&p.v<=1)));
  results.push(at(0,10));
 }
 assert.equal(new Set(results).size,3);
});
test('out of range windows are not altered',()=>{
 const a=make(),before=JSON.stringify(a);adaptiveDominance(a,9,4,0);assert.equal(JSON.stringify(a),before);
});

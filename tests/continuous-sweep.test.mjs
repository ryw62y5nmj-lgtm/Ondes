import test from 'node:test';
import assert from 'node:assert/strict';
import {continuousSpectralSweep} from '../engine.js';
test('continuous complementary crossover spans full transition',()=>{
 for(const L of [10,24,30]){
 const a=continuousSpectralSweep(L,L*.8,.5);
 assert.deepEqual(a[0].points,a[1].points);
 const p=a[0].points;
 assert.equal(p[0].v,20000);assert.equal(p.at(-1).v,25);
 assert.ok(p.every((x,i)=>!i||x.t>=p[i-1].t&&x.v<=p[i-1].v));
 }
});

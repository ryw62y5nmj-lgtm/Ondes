import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptiveSpectralCrossfade} from '../engine.js';
test('spectral handoff transfers highs before bass and restores incoming bands',()=>{
 for(const duration of [10,20,30]){
 const a=[];assert.equal(adaptiveSpectralCrossfade(a,duration,duration*.55),true);
 const v=(side,band,t)=>a.find(x=>x.target===side+'.'+band).points.find(p=>Math.abs(p.t-t)<1e-8).v;
 assert.ok(v('B','gHigh',duration*.3)>v('B','gLow',duration*.3));
 for(const band of ['gLow','gMid','gHigh']){
 assert.equal(v('B',band,0),0);assert.ok(v('A',band,duration)<1e-6);assert.ok(v('B',band,duration)>.999);
 }
 }
});

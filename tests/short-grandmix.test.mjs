import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gmWindow,makeStages,GM,gmGains} from '../grandmix.js';
const beats=Array.from({length:400},(_,i)=>i*.5);
const a={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>i%4===0),confidence:.9},
  durationSec:200,audible:{start:0,end:200},sections:[{startBar:0,endBar:100,label:'body'}],
  perBar:{barLUFS:Array(100).fill(-14)}};
test('huit mesures ou refus, avec conservation des gains',()=>{
 assert.equal(gmWindow(a,1,24,()=>5).ok,false);
 const w=gmWindow(a,1,60,()=>5);
 assert.equal(w.ok,true);assert.equal(w.nb,8);
 assert.ok(w.w0>=25&&w.w1<=60);
 const st=makeStages(w,{mel:0,drums:1,bass:1},()=>.5);
 assert.ok(Math.abs(st.at(-1).t1-w.T)<1e-8);
 const gm={T:w.T,beat:w.beat,bar:w.bar,oT0:-.85,donors:[{},{}],stages:st,cuts:[]};
 for(let t=0;t<w.T;t+=.01){const g=gmGains(gm,t);for(const r of ['other','drums','bass'])
   assert.ok(Math.abs(g.A[r]+g.D[0][r]+g.D[1][r]-1)<1e-7)}
});
test('la réserve de calcul reste obligatoire',()=>{
 const w=gmWindow(a,100,115,()=>30);
 assert.equal(w.ok,false);assert.equal(w.late,true);
});

import assert from 'node:assert/strict';
import {planTransition,localGridTempo} from '../engine.js';
function track(id,global,rates){
 const downbeats=[0];for(const bpm of rates)downbeats.push(downbeats.at(-1)+240/bpm);
 return {id,durationSec:downbeats.at(-1),audible:{start:0,end:downbeats.at(-1)},loudness:{integratedLUFS:-14},grid:{beatBPM:global,downbeats,pulsesPerBar:4,confidence:1},sections:[],novelty:[],perBar:{barLUFS:rates.map(()=>-14)}};
}
let a=track('A',120,[...Array(40).fill(120),...Array(24).fill(126)]),b=track('B',120,[...Array(20).fill(114),...Array(44).fill(120)]);
const r=planTransition(a,b,'equilibre',{technique:'bass-down',masterTempo:true});
assert.ok(r.ok);
let sync=r.plans.find(p=>p.align);
assert.ok(sync);
assert.ok(Math.abs(sync.tempo.tA-126)<.001);assert.ok(Math.abs(sync.tempo.tB-114)<.001);
assert.ok(Math.abs(sync.rate.overlap-126/114)<.00001);
assert.ok(Math.abs(sync.aRate.rA-1)<1e-8);
assert.ok(localGridTempo(a.grid,40,4,0)>125.99);
console.log('PASS',sync.tempo,sync.rate.overlap,sync.exit,sync.entry);
const steady=(id,bpm)=>track(id,bpm,Array(64).fill(bpm));
const same=planTransition(steady('C',120),steady('D',120),'equilibre',{technique:'bass-down',masterTempo:true}).plans.find(p=>p.align);
assert.ok(same&&Math.abs(same.rate.overlap-1)<1e-8);
const octave=planTransition(steady('E',140),steady('F',70),'equilibre',{technique:'bass-down',masterTempo:true}).plans.find(p=>p.align);
assert.ok(octave&&octave.tempo.k===2&&Math.abs(octave.rate.overlap-1)<1e-8);
console.log('PASS stable and octave');


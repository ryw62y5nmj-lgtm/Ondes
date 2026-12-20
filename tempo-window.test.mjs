import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GM,tempoFit,gmWindow,incomingMelodyAnchor} from './grandmix.js';
const song=bpm=>{
 const beats=Array.from({length:801},(_,i)=>i*60/bpm);
 return {durationSec:beats.at(-1),audible:{start:0,end:beats.at(-1)},grid:{beatBPM:bpm,confidence:1,pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>i%4===0)}};
};
test('86 et 75,6 BPM entrent dans la plage de calage',()=>{
 assert.ok(Math.abs(tempoFit(song(86),song(75.6)).gap)<GM.maxGap);
});
test('réduit le passage si le préambule est court',()=>{
 const a=song(120),b=song(120),plan={exit:{time:190},entry:{time:20}};
 const w=gmWindow(a,30,198,()=>0,193,x=>!!incomingMelodyAnchor(a,b,x,plan));
 assert.equal(w.ok,true);assert.ok(w.nb<32);assert.ok(incomingMelodyAnchor(a,b,w,plan));
});

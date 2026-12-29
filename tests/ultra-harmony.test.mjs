import test from 'node:test';
import assert from 'node:assert/strict';
import {harmScore,grandMixHarmonyOk} from '../grandmix.js';
import {ultraHarmonyOk,guardUltraStems} from '../ultra-harmony.js';

const chroma=i=>Float32Array.from({length:12},(_,p)=>Number(p===i));
const score=(a,d)=>harmScore(a.map(chroma),d.map(chroma),0);
test('UltraMix refuses one clashing bar despite a strong average, without changing GrandMix',()=>{
 for(let i=0;i<4;i++){
  const d=[0,0,0,0];d[i]=1;
  const h=score([0,0,0,0],d);
  assert.equal(h.score,.837);
  assert.equal(grandMixHarmonyOk(h),true);
  assert.equal(ultraHarmonyOk(h),false);
 }
});
test('matching changes and one rest pass, insufficient overlap does not',()=>{
 const a=[0,2,7,9];
 assert.ok(ultraHarmonyOk(score(a,a)));
 assert.ok(ultraHarmonyOk(score(a,[0,2,7,-1])));
 assert.equal(ultraHarmonyOk(score(a,[0,2,-1,-1])),false);
 assert.equal(ultraHarmonyOk(null),false);
});

// Isolated test tones, four bars, deliberately different stem offsets.
function fixture(sr=4000){
 const offset=Math.round(sr*.31),start=12.4;
 const tone=(freq,pad=0)=>{
  const x=new Float32Array(pad+8*sr);
  for(let i=0;i<8*sr;i++){
   const f=typeof freq==='function'?freq(i/sr):freq;
   x[pad+i]=.06*Math.sin(2*Math.PI*f*i/sr);
  }
  return {L:x,R:x};
 };
 const b={out:Array.from({length:17},(_,i)=>start+i/2)};
 return {sr,b,tone,offset,roles:['drums','bass','other'],
  A:{bass:tone(55,offset),other:tone(330,offset),vocals:tone(220,offset)},
  warped:{bass:tone(110),other:tone(660)}};
}
test('separated stems preserve octave matches, reject a sustained bass clash on the last bar only',()=>{
 for(const sr of [4000,44100,48000]){
  const f=fixture(sr);
  assert.deepEqual(guardUltraStems(f),{rejected:[],checkedBars:4});
  f.warped.bass=f.tone(t=>t<6?110:110*2**(1/12));
  assert.deepEqual(guardUltraStems(f).rejected,['bass']);
  assert.deepEqual(f.roles,['drums','other']);
 }
});
test('a brief passing note or material outside a reply cannot veto the stem',()=>{
 const f=fixture();
 f.warped.other=f.tone(t=>t<1?330*2**(1/12):330);
 assert.deepEqual(guardUltraStems(f).rejected,[]);
 f.warped.other=f.tone(t=>t<2?330*2**(1/12):330);
 f.b.replies=[{start:f.b.out[4],end:f.b.out[6]}];
 assert.deepEqual(guardUltraStems(f).rejected,[]);
 f.b.replies=[{start:f.b.out[0],end:f.b.out[2]}];
 assert.deepEqual(guardUltraStems(f).rejected,['other']);
 assert.deepEqual(f.roles,['drums','bass']);
 assert.deepEqual(f.b.replies,[]);
});
test('a sustained clash with the retained voice can reduce both donor roles to drums',()=>{
 const f=fixture();
 f.A.other=f.tone(0,f.offset);f.A.bass=f.tone(0,f.offset);
 f.warped.other=f.tone(220*2**(1/12));f.warped.bass=f.tone(110*2**(.5));
 assert.deepEqual(guardUltraStems(f).rejected,['bass','other']);
 assert.deepEqual(f.roles,['drums']);
 assert.deepEqual(guardUltraStems({roles:f.roles}),{rejected:[],checkedBars:0});
});

import {planUltraMix,rankUltraDonors} from '../ultramix.js';
import {CHROMA_FS,CHROMA_N,CHROMA_HOP} from '../grandmix.js';
test('UltraMix V4 keeps drums across a local dissonance and restores tonal roles on compatible phrases',()=>{
 const beats=Array.from({length:360},(_,i)=>i/2),downbeats=beats.filter((_,i)=>!(i%4));
 const track=key=>({key,name:key,analysis:{durationSec:180,grid:{pulsesPerBar:4,beatBPM:120,confidence:.95,beats,downbeats},key:{camelot:'6A',conf:.9}}});
 const profile=clash=>Float32Array.from({length:1100*12},(_,k)=>{
  const t=(Math.floor(k/12)*CHROMA_HOP+CHROMA_N/2)/CHROMA_FS;
  return Number(k%12===(clash&&t>=108&&t<112?1:0));
 });
 const A=track('A'),B=track('B'),C=track('C');
 const p=planUltraMix(A,B,rankUltraDonors(A,B,[C]),{earliest:30,exitLimit:155,sr:8000,aChroma:profile(true),
  chromas:new Map([['C',profile(false)]]),count:1,prefs:{style:'bass'}});
 assert.ok(p.ok,p.why);
 assert.ok(p.T>=60);
 const affected=p.blocks.filter(b=>p.start+b.out[0]<112&&p.start+b.out[16]>108);
 assert.ok(affected.length);
 for(const b of affected){assert.equal(b.rhythmOnly,true);assert.deepEqual(b.roles,['drums'])}
 assert.ok(p.blocks.some(b=>!b.rhythmOnly&&b.roles.includes('bass')));
});

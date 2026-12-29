import test from 'node:test';
import assert from 'node:assert/strict';
import {playDeckMove} from '../ultra-deck.js';

const sr=8000;
const grid=Array.from({length:17},(_,i)=>i*.5+(i===5?.068:0));
const stereo=n=>({L:new Float32Array(n),R:new Float32Array(n)});
const copy=x=>({L:x.L.slice(),R:x.R.slice()});
const level=(x,a,b)=>{
 let v=0;
 for(let i=a;i<b;i++)v+=x[i]**2;
 return Math.sqrt(v/(b-a));
};
function fixture(type,variant=0,rate=sr){
 const cue={type,grid,first:4,last:['scratch','spinback'].includes(type)?5:6,beat:.5,variant};
 const bus=stereo(rate*8);
 for(let i=0;i<bus.L.length;i++){
  bus.L[i]=.15*Math.sin(2*Math.PI*180*i/rate)+.06*Math.sin(2*Math.PI*91*i/rate);
  bus.R[i]=-.5*bus.L[i];
 }
 return {cue,bus,sr:rate};
}
function phrase(f){
 const {cue,bus,sr}=f,offset=f.offset=Math.round(.45*sr);
 const voice=f.voice=stereo(bus.L.length+offset);
 const start=Math.round((cue.grid[cue.first]-.36)*sr)+offset;
 for(let i=0;i<sr*.15;i++)voice.L[start+i]=voice.R[start+i]=.12*Math.sin(2*Math.PI*301*i/sr);
 return voice;
}
test('Deck · phase-locked stereo edits, bounded level, exact seams and no drift',()=>{
 for(const rate of [4000,44100,48000])for(const type of ['scratch','spinback','cut','echo','vocal-chop']){
  const f=fixture(type,1,rate),before=copy(f.bus),voice=phrase(f),dryVoice=copy(voice);
  const a=Math.round(grid[f.cue.first]*rate),b=Math.round(grid[f.cue.last]*rate);
  assert.equal(playDeckMove(f),true,type+' '+rate);
  assert.equal(f.cue.technique,({cut:'transformer',echo:'echo-out',scratch:'chirp'})[type]||type);
  assert.deepEqual(voice,dryVoice);
  for(const key of ['L','R']){
   const x=f.bus[key],y=before[key];
   assert.deepEqual(x.subarray(0,a+1),y.subarray(0,a+1));
   assert.deepEqual(x.subarray(b-1),y.subarray(b-1));
   assert.ok(x.subarray(a,b).some((v,i)=>Math.abs(v-y[i+a])>.01));
   assert.ok(x.subarray(a,b).every(v=>Number.isFinite(v)&&Math.abs(v)<=.95));
   assert.ok(level(x,a,b)<=level(before.L,a,b)*1.12);
  }
  if(type!=='vocal-chop')assert.ok(f.bus.L.subarray(a,b).every((v,i)=>Math.abs(v*-.5-f.bus.R[a+i])<1e-6));
 }
});
test('Deck · transformer gates and echo taps land on the variable grid',()=>{
 const f=fixture('cut'),a=grid[4]*sr,b=grid[5]*sr;
 f.bus.L.fill(.2);f.bus.R.fill(.2);
 assert.ok(playDeckMove(f));
 assert.ok(f.bus.L[a+350]>.18);
 assert.ok(f.bus.L[a+1900]<.025);
 assert.ok(f.bus.L[a+2400]>.18);
 assert.ok(f.bus.L[b+900]>.18);
 assert.ok(f.bus.L[b+1550]<.025);
 const e=fixture('echo');
 e.bus.L.fill(0);e.bus.R.fill(0);
 e.bus.L.fill(.3,a+100,a+300);e.bus.R.fill(.3,a+100,a+300);
 assert.ok(playDeckMove(e));
 const taps=[a,(a+b)/2,b,(b+grid[6]*sr)/2].map(t=>e.bus.L[Math.round(t)+200]);
 assert.ok(taps.every((x,j)=>x>.05&&(!j||x<taps[j-1]*.83)));
 assert.equal(e.bus.L[a+4000+200],0);
});
test('Deck · baby, chirp and alternating chirp have distinct trajectories and fader articulations',()=>{
 const out=[0,1,2].map(v=>{
  const f=fixture('scratch',v);assert.ok(playDeckMove(f));assert.equal(f.cue.technique,v?'chirp':'baby');
  return f.bus.L.slice(grid[4]*sr,grid[5]*sr);
 });
 assert.notDeepEqual(out[0],out[1]);assert.notDeepEqual(out[1],out[2]);
 const at=out[0].length/4;
 assert.ok(level(out[1],at-40,at+40)<level(out[0],at-40,at+40)*.2);
});
test('Deck · vocal chops use only a recent A syllable and reject even a short vocal overlap',()=>{
 const f=fixture('vocal-chop'),voice=phrase(f),a=grid[4]*sr;
 const initial=copy(f.bus),at=f.offset+a+sr*.28;
 voice.L.fill(.04,at,at+sr*.01);
 assert.equal(playDeckMove(f),false);assert.deepEqual(f.bus,initial);assert.equal(f.cue.technique,undefined);
 voice.L.fill(0,at,at+sr*.01);
 assert.ok(playDeckMove(f));
 assert.ok(f.bus.L.slice(a+100,a+900).some((v,i)=>Math.abs(v*.5+f.bus.R[i+a+100])>.025));
 const old=fixture('vocal-chop');
 old.voice=stereo(sr*8);old.voice.L.fill(.15,0,sr*.65);
 assert.equal(playDeckMove(old),false);
});
test('Deck · invalid inputs, silence and inaudible moves leave the bus and cue intact',()=>{
 for(const change of [f=>f.cue.type='unknown',f=>f.cue.variant=3,f=>f.cue.grid=grid.slice(1),
  f=>f.cue.grid=grid.map((t,i)=>i===8?NaN:t),f=>f.cue.last=17,f=>f.sr=Infinity,
  f=>f.cue.depth=.0001,f=>f.bus.L[2*sr]=NaN,f=>f.bus=stereo(8*sr),f=>f.cue.type='vocal-chop']){
  const f=fixture('scratch');change(f);
  const before=copy(f.bus);
  assert.equal(playDeckMove(f),false);assert.deepEqual(f.bus,before);assert.equal(f.cue.technique,undefined);
 }
});
test('Deck · shared vocal buffers are immutable, sparse drum attacks cannot inflate the cue level',()=>{
 const aliased=fixture('cut'),dry=copy(aliased.bus);
 aliased.voice={L:aliased.bus.L.subarray(100),R:aliased.bus.R.subarray(100)};
 assert.equal(playDeckMove(aliased),false);assert.deepEqual(aliased.bus,dry);
 for(const variant of [0,1,2]){
  const f=fixture('scratch',variant),a=2*sr,z=grid[5]*sr;
  for(let i=0;i<f.bus.L.length;i++){
   const j=i%(sr/2);
   f.bus.L[i]=f.bus.R[i]=j<sr*.05?.32*Math.exp(-j/(.015*sr))*Math.sin(2*Math.PI*95*j/sr):0;
  }
  const input=level(f.bus.L,a,z);
  assert.ok(playDeckMove(f));
  assert.ok(level(f.bus.L,a,z)<=input*1.10001);
 }
});

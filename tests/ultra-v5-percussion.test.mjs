import test from 'node:test';
import assert from 'node:assert/strict';
import {playDeckMove} from '../ultra-deck.js';
import {placeUltraCue,playDrumMove} from '../ultra-performance.js';
const sr=8000;
const grid=Array.from({length:17},(_,i)=>i*.46+.018*Math.sin(i));
grid[0]=0;
const sample=k=>Math.round(grid[k]*sr);
const stereo=()=>({L:new Float32Array(sample(16)),R:new Float32Array(sample(16))});
const clone=x=>({L:x.L.slice(),R:x.R.slice()});
function percussion(hz){
 const x=stereo(),hits=[];
 for(let i=0;i<x.L.length;i++)x.L[i]=.015*Math.sin(i*.22);
 for(let k=0;k<16;k++){
  const start=sample(k)+24;
  hits.push(start);
  for(let i=0;i<sr*.13;i++)x.L[start+i]+=.3*Math.sin(2*Math.PI*hz*i/sr)*Math.exp(-i/(.029*sr));
 }
 for(let i=0;i<x.L.length;i++)x.R[i]=-.6*x.L[i];
 return {x,hits};
}
const cue=type=>({type,first:4,last:type==='juggle'?8:6,grid,variant:1,depth:.9,performanceVersion:5});

test('V5 scratch cues an actual drum attack and applies forward/back fader strokes inside the cue',()=>{
 const {x,hits}=percussion(160),before=clone(x),g=cue('scratch');
 assert.equal(playDeckMove({cue:g,bus:x,hits:[],sr}),false);
 assert.deepEqual(x,before);
 assert.ok(playDeckMove({cue:g,bus:x,hits,sr}));
 assert.equal(g.technique,'flare');
 assert.deepEqual(x.L.slice(0,sample(4)+1),before.L.slice(0,sample(4)+1));
 assert.deepEqual(x.L.slice(sample(6)-1),before.L.slice(sample(6)-1));
 assert.ok(x.L.slice(sample(4),sample(5)).some((v,i)=>Math.abs(v-before.L[i+sample(4)])>.04));
 assert.ok(x.L.every((v,i)=>Number.isFinite(v)&&Math.abs(v*.6+x.R[i])<1e-6));
});

test('V5 cuts keep every on-beat attack intact and gate the off-beat on a variable clock',()=>{
 const {x}=percussion(170),before=clone(x),g=cue('cut');
 assert.ok(playDeckMove({cue:g,bus:x,sr}));
 assert.equal(g.technique,'accent-cut');
 for(const k of [4,5,6]){
  assert.deepEqual(x.L.slice(sample(k),sample(k)+250),before.L.slice(sample(k),sample(k)+250));
 }
 const mid=sample(4)+Math.round(.37*(sample(5)-sample(4)));
 let dry=0,wet=0;
 for(let i=mid;i<mid+100;i++){dry+=before.L[i]**2;wet+=x.L[i]**2}
 assert.ok(wet<dry*.05);
});

test('V5 drum chase needs attacks from both decks, preserves each downbeat and the next release',()=>{
 const drum=percussion(110),second=percussion(390),before=clone(drum.x),b={out:grid,layer:{donor:'D'}},g=cue('juggle');
 const args={cue:g,b,drums:drum.x,second:second.x,hits:drum.hits,secondHits:[],sr};
 assert.equal(playDrumMove(args),false);
 assert.deepEqual(drum.x,before);
 assert.equal(g.technique,undefined);
 assert.ok(playDrumMove({...args,secondHits:second.hits}));
 assert.equal(g.technique,'chase');assert.equal(g.partner,'D');
 for(const k of [4,5,6,7,8]){
  assert.deepEqual(drum.x.L.slice(sample(k),sample(k)+240),before.L.slice(sample(k),sample(k)+240));
 }
 assert.deepEqual(drum.x.L.slice(sample(8)),before.L.slice(sample(8)));
 assert.notDeepEqual(drum.x.R,before.R);
});

test('V5 placement cannot move a phrase setup elsewhere when its anchor is occupied by a vocal',()=>{
 const {x:drums,hits}=percussion(150),b={out:grid,roles:['drums'],landings:[{}, {},{section:'chorus',sectionStart:true},{},{}]};
 const voice=stereo(),g={type:'scratch',anchor:8,phraseAnchor:8,phraseRole:'setup',performanceVersion:5};
 voice.L.fill(.15,sample(7),sample(8));
 const place=()=>placeUltraCue({cue:g,b,sr,voice,native:drums,offset:0,drums,hits,policy:{excluded:['cut','roll','echo','filter-down','filter-up']}});
 assert.equal(place(),null);
 voice.L.fill(0);
 assert.equal(place()?.anchor,8);
});

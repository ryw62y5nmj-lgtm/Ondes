import test from 'node:test';
import assert from 'node:assert/strict';
import {selectTempoConsensus} from '../analysis.js';
import {localGridTempo} from '../engine.js';
import {chooseGrandMixVariant,GM_VARIANTS} from '../grandmix.js';
import {warpPenalty} from '../ultramix.js';

test('BPM correction requires independent onset support',()=>{
 const a={score:.9,mi:1,observed:.64,hit:.96,cv:.01,meter:{pulsesPerBar:4,confidence:.85}};
 const b={...a,score:.88,mi:.5,observed:.83};
 assert.equal(selectTempoConsensus([a,b]),b);
 assert.equal(selectTempoConsensus([{...b,observed:.65},a]),a);
});
test('AutoMix rejects isolated boundary jitter but follows a sustained change',()=>{
 const tempo=downbeats=>localGridTempo({downbeats},0,6,0);
 assert.equal(tempo([0,2,4,6,8,10,12.15]),120);
 assert.equal(tempo([0,2,4,6,8,10.2,12.4]),1440/12.4);
});
test('GrandMix keeps drums and spaces out melodic entries',()=>{
 let history=[];
 const pick=harmonicOk=>chooseGrandMixVariant({rhythmPriority:true,aligned:true,harmonicOk,history});
 for(let i=0;i<10;i++)history.push(pick(true));
 assert.ok(history.every(v=>GM_VARIANTS[v].includes('drums')));
 assert.equal(history.filter(v=>v==='hybrid').length,2);
 assert.ok(history.includes('groove'));
 assert.equal(pick(false),'drums');
});
test('UltraMix favors a steady warp at equivalent average tempo',()=>{
 const out=[0,1,2,3,4];
 assert.equal(warpPenalty(out,out),0);
 assert.ok(warpPenalty(out,[0,1.04,2,3.04,4])>5);
});

import {chooseUltraPlan} from '../ultramix.js';
import {monoForChroma,precomputeGrandMixChroma} from '../grandmix.js';
test('GrandMix melodic preference preserves rhythm and spacing',()=>{
 const history=[];
 for(let i=0;i<12;i++)history.push(chooseGrandMixVariant({rhythmPriority:true,preferMelody:true,aligned:true,harmonicOk:true,history}));
 assert.ok(history.every(v=>GM_VARIANTS[v].includes('drums')));
 assert.equal(history.indexOf('hybrid'),3);
 assert.deepEqual(history.filter(v=>GM_VARIANTS[v].includes('other')),['hybrid','drumLead']);
});
test('UltraMix keeps a full duet, prefers a full solo over a short duet, retains fallback',()=>{
 const pick=(a,b)=>chooseUltraPlan(n=>({ok:!!(n===2?a:b),T:n===2?a:b,n}),2).n;
 assert.equal(pick(64,64),2);assert.equal(pick(48,64),1);
 assert.equal(pick(48,0),2);assert.equal(pick(0,48),1);
});
test('Shared analysis preserves every sample across slices',async()=>{
 const x=Float32Array.from({length:960000},(_,i)=>i%97/97);
 const buffer={numberOfChannels:1,sampleRate:48000,getChannelData:()=>x};
 let seen;
 await precomputeGrandMixChroma({key:'test',buffer},{call:async({mono})=>{seen=mono;return {frames:new Float32Array(12)}}},new Map());
 assert.deepEqual(seen,monoForChroma(x,x,48000));
});

import {applyFixedSweep} from '../engine.js';
test('AutoMix spectral handoff stays monotone and matched across all profiles',()=>{
 for(let k=0;k<8;k++)for(const pivot of [.55,.72]){
  const curves=[];
  applyFixedSweep(curves,[],19.5,'filter-blend',k,true,.5,{preferredSwap:19.5*pivot});
  const get=target=>curves.find(c=>c.target===target).points.map(p=>p.v);
  const a=get('A.lpfHz');
  assert.deepEqual(a,get('B.hpfHz'));
  assert.ok(a.every((v,i)=>Number.isFinite(v)&&v>0&&(!i||v<=a[i-1])));
  for(const name of ['A.gain','B.gain']){
   const g=get(name);
   assert.ok(g.every((v,i)=>v>=0&&v<=1&&(!i||Math.abs(v-g[i-1])<.015)));
  }
 }
});
test('External tempo cannot replace a measured grid with missing or unstable evidence',()=>{
 const a={score:.95,mi:1,observed:.85,cv:.02,hit:.92,meter:{pulsesPerBar:4,confidence:.9}};
 for(const cv of [undefined,.12]){
  const b={...a,mi:.5,score:.91,cv};
  assert.equal(selectTempoConsensus([a,b],120),a);
 }
});

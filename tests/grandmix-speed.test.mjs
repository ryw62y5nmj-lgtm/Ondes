import {test} from 'node:test';
import assert from 'node:assert/strict';
import {GM,gmWindow,buildGrandMix,precomputeGrandMixChroma} from '../grandmix.js';

function track(duration=240){
  const beats=Array.from({length:duration*2+1},(_,i)=>i/2);
  const downbeats=beats.filter((_,i)=>i%4===0);
  return {grid:{beatBPM:120,beats,downbeats,pulsesPerBar:4,confidence:1},
    audible:{start:0,end:duration},durationSec:duration,key:{tuningCents:0},
    sections:[{label:'verse',startBar:0,endBar:downbeats.length}],
    perBar:{barLUFS:downbeats.map(()=>-12)}};
}
test('GrandMix adapte la durée au coût du passage et conserve sa fin près de la transition',()=>{
  const a=track();
  const normal=gmWindow(a,50,110);
  assert.equal(normal.ok,true);
  assert.equal(normal.nb,24);
  const adapted=gmWindow(a,50,110,(_,sec)=>sec*1.1);
  assert.equal(adapted.ok,true);
  assert.equal(adapted.nb,12);
  assert.ok(adapted.w0>=50+adapted.prepSec);
  assert.ok(adapted.w1<=110);
  assert.ok(adapted.w1>=106);
  assert.equal(gmWindow(a,50,110,()=>100).late,true);
});
test('chroma pré-analysé persistant : ni redécodage ni appel worker',async()=>{
  const frames=new Float32Array(24).fill(1),cache=new Map();
  let loads=0,workerCalls=0,decodes=0;
  const t={key:'hash',analysis:track(),load(){decodes++;throw Error('cache miss')}};
  const engine={call(){workerCalls++;throw Error('worker called')}};
  const opts={loadChroma:async key=>{assert.equal(key,'hash');loads++;return frames}};
  assert.equal(await precomputeGrandMixChroma(t,engine,cache,opts),frames);
  assert.equal(await precomputeGrandMixChroma(t,engine,cache,opts),frames);
  assert.equal(loads,1);assert.equal(decodes,0);assert.equal(workerCalls,0);
});
test('cache chroma LRU borné aux titres récents et écrit localement après calcul',async()=>{
  const cache=new Map(),frames=new Float32Array(12);
  const engine={async call(m){assert.equal(m.op,'gmChroma');return {frames}}};
  let saved=0;
  for(let i=0;i<GM.chromaCacheEntries+1;i++)await precomputeGrandMixChroma({key:'t'+i,analysis:track(),mono:new Float32Array(12)},engine,cache,{saveChroma:async()=>{saved++}});
  assert.equal(cache.size,GM.chromaCacheEntries);
  assert.equal(cache.has('t0'),false);
  assert.equal(cache.has('t1'),true);
  assert.equal(saved,GM.chromaCacheEntries+1);
});
test('annulation pendant le worker : mémoire de décodage libérée, ne pas écrire le cache',async()=>{
  const cache=new Map(),frames=new Float32Array(12);let cancelled=false,released=0,saved=0;
  const samples=new Float32Array(128);
  const t={key:'x',analysis:track(),load:async()=>({sampleRate:44100,numberOfChannels:1,getChannelData:()=>samples}),release:()=>{released++}};
  const engine={async call(){assert.equal(released,1);cancelled=true;return {frames}}};
  await assert.rejects(precomputeGrandMixChroma(t,engine,cache,{cancelled:()=>cancelled,saveChroma:()=>{saved++}}),/remplacé/);
  assert.equal(cache.size,0);assert.equal(released,1);assert.equal(saved,0);
});
test('ne démarre pas de calcul quand la position actuelle a dépassé le début prévu',async()=>{
  const a=track();let calls=0;
  const result=await buildGrandMix({A:{key:'a',analysis:a,buffer:{sampleRate:44100}},cands:[],engine:{call(){calls++;throw Error('unexpected')}},earliest:50,limit:110,position:()=>109});
  assert.equal(result.ok,false);assert.equal(result.late,true);
  assert.equal(result.metrics.partial,true);assert.equal(result.metrics.sepCalls,0);assert.equal(calls,0);
});
test('ne décode pas les donneurs dont aucun début de phrase ne convient',async()=>{
  const a=track(),b={...track(),sections:[]};let calls=0,decodes=0;
  const result=await buildGrandMix({A:{key:'a',analysis:a,buffer:{sampleRate:44100}},cands:[{key:'b',analysis:b,load(){decodes++;throw Error('unexpected')}}],chroma:new Map([['a',new Float32Array(12)]]),engine:{call(){calls++;throw Error('unexpected')}},earliest:50,limit:110});
  assert.equal(result.ok,false);assert.match(result.why,/trop courts/);
  assert.equal(calls,0);assert.equal(decodes,0);
});

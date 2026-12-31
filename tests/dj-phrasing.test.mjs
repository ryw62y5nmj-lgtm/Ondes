import test from 'node:test';
import assert from 'node:assert/strict';
import {phraseBassSwap,stagedLoopPlan} from '../engine.js';
import {deckARaw} from '../dsp.js';
import {leadSourceOffset,leadElapsedAtSource,rateIntegral} from '../mix-clock.js';

test('échange sur une frontière de section proche du milieu',()=>{
  assert.equal(phraseBassSwap({bars:16,exitBar:16,entryBar:0,
    sectionsA:[{startBar:0},{startBar:24,boundaryStrength:.8}]}),8);
  assert.equal(phraseBassSwap({bars:16,exitBar:16,entryBar:8,tempoFactor:.5,
    sectionsB:[{startBar:24,boundaryStrength:.8}]}),8);
  assert.equal(phraseBassSwap({bars:4,sectionsA:[{startBar:2}]}),null);
  assert.equal(phraseBassSwap({bars:16}),null);
});
test('boucles décroissantes bornées par la durée et les données disponibles',()=>{
  const p=stagedLoopPlan(16,.2,4);
  assert.deepEqual(p.steps.map(x=>Math.round(x.len/.2*100)/100),[4,2,1,.5,.25]);
  assert.equal(p.steps.at(-1).repeats,2);
  assert.ok(p.start+p.steps.reduce((s,x)=>s+x.len*x.repeats,0)<=16*.2+1e-4);
  assert.equal(stagedLoopPlan(3,.2,0),null);
  assert.equal(stagedLoopPlan(4,0,0),null);
});
test('le rendu répète la matière déjà jouée et termine au point prévu',()=>{
  const sr=1000,L=Float32Array.from({length:6000},(_,i)=>i/10000),R=Float32Array.from(L,x=>-x);
  const loop=stagedLoopPlan(16,.2,4),p={Lo:3.2,loop};
  const out=deckARaw({L,R},1000,sr,3400,p);
  const start=Math.round(loop.start*sr);
  assert.ok(Math.abs(out.L[start+50]-L[1000+start-800+50])<1e-6);
  assert.ok(out.L.every(Number.isFinite));
  assert.ok(out.R.every((v,i)=>Math.abs(v+out.L[i])<1e-6));
  assert.equal(out.L[3300],0);
  let maxJump=0;for(let i=1;i<3200;i++)maxJump=Math.max(maxJump,Math.abs(out.L[i]-out.L[i-1]));
  assert.ok(maxJump<.02,'les jonctions sont fondues');
});
test('rampe de tempo : retour aux vitesses natives sans saut de position',()=>{
  for(const rate of [.94,1,1.06]){
    const p=4,at=leadSourceOffset(p,rate,p);
    assert.ok(Math.abs(leadElapsedAtSource(p,rate,at)-p)<1e-7);
    assert.ok(Math.abs(rateIntegral([[0,rate],[2,1],[4,1]],4)-(3+rate))<1e-8);
  }
});

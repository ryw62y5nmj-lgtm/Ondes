import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimatedTruePeak,limit,PEAK_CEILING} from '../dsp.js';
import {normGain,effectiveLUFS,harmony,pairScore,pairContext,energyRecoveryVariant} from '../engine.js';

test('true peak estimated at all boundaries and between samples, non-finite signal rejected',()=>{
  assert.equal(estimatedTruePeak(Float32Array.of(1)),1);
  assert.equal(estimatedTruePeak(Float32Array.of(0,1)),1);
  assert.ok(estimatedTruePeak(Float32Array.of(-.8,.8,.8,-.8))>.89);
  assert.equal(estimatedTruePeak(Float32Array.of(0,NaN)),Infinity);
});
test('linked limiter controls inter-sample peaks without stereo imbalance',()=>{
  const sr=22050,L=Float32Array.from({length:sr},(_,i)=>[-.8,.8,.8,-.8][i%4]),R=L.map(x=>x*.5);
  assert.ok(estimatedTruePeak(L,R)>PEAK_CEILING);
  limit(L,R,sr,PEAK_CEILING);
  assert.ok(estimatedTruePeak(L,R)<=PEAK_CEILING+1e-6);
  assert.ok(L.every((x,i)=>Math.abs(x*.5-R[i])<1e-7));
});
test('normalization uses applied LUFS rather than double gain and never defeats peak cap',()=>{
  const a={loudness:{integratedLUFS:-20},peak:5};
  assert.ok(normGain(a)*a.peak<=PEAK_CEILING+1e-9);
  assert.equal(normGain({preGain:2,levelLUFS:-15,loudness:{integratedLUFS:-22}}),1);
  assert.equal(effectiveLUFS({preGain:2,levelLUFS:-15,loudness:{integratedLUFS:-22}}),-15);
  assert.equal(effectiveLUFS({loudness:{integratedLUFS:-17},peak:.3}),-14);
  assert.ok(Number.isFinite(normGain({preGain:2,loudness:{integratedLUFS:NaN}})));
});
test('invalid harmonic and BPM metadata stay unknown, clash cannot enter energy fallback',()=>{
  for(const key of [{conf:NaN,camelot:'8A'},{conf:.9},{conf:.9,camelot:'99A'}])
    assert.equal(harmony({key},{key:{conf:.9,camelot:'8A'}}).known,false);
  assert.ok(Number.isFinite(pairScore({grid:{pulsesPerBar:4,beatBPM:120}},{grid:{pulsesPerBar:4,beatBPM:120}})));
  assert.equal(pairContext({},{}).mode,'echo');
  const p={align:true,Lo:20,beatSec:.5,effects:[],route:{kind:'guarded'},harmony:{tier:'clash'}};
  assert.equal(energyRecoveryVariant(p),null);
  assert.equal(energyRecoveryVariant({...p,harmony:{tier:'identical'},route:{kind:'separate'}}),null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {measuredBandRisk} from '../engine.js';
const band=i=>Array.from({length:24},(_,j)=>i===j?1:0);
test('dynamic spectral risk distinguishes overlapping and complementary frequencies',()=>{
 assert.equal(measuredBandRisk(band(1),band(1),'gLow'),1);
 assert.equal(measuredBandRisk(band(1),band(3),'gLow'),0);
 assert.equal(measuredBandRisk(band(1),band(20),'gLow'),0);
 assert.equal(measuredBandRisk(null,band(1),'gLow'),null);
});

test('spectral bins follow 250 and 2500 Hz crossovers',()=>{
 assert.equal(measuredBandRisk(band(8),band(8),'gLow'),1);
 assert.equal(measuredBandRisk(band(10),band(10),'gLow'),0);
 assert.equal(measuredBandRisk(band(17),band(17),'gMid'),1);
 assert.equal(measuredBandRisk(band(17),band(17),'gHigh'),0);
 assert.ok(measuredBandRisk(band(18),band(18),'gHigh')>0);
});

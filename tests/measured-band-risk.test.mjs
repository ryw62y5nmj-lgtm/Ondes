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

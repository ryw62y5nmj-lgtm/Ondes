import test from 'node:test';
import assert from 'node:assert/strict';
import {spectralOverlap,acousticCompatibility} from '../mathematical-intelligence.js';
const band=i=>Array.from({length:24},(_,j)=>i===j?1:0);
test('measured spectra distinguish identical and complementary bands',()=>{
 assert.equal(spectralOverlap([band(0)],[band(0)]),1);
 assert.equal(spectralOverlap([band(0)],[band(23)]),0);
 assert.equal(acousticCompatibility({perBar:{spectrum:[band(0)]}},{perBar:{spectrum:[band(23)]}}).spectrum,1);
});
test('missing and silent spectra are not treated as evidence',()=>{
 assert.equal(spectralOverlap([], [band(0)]),null);
 assert.equal(spectralOverlap([Array(24).fill(0)],[band(0)]),null);
});

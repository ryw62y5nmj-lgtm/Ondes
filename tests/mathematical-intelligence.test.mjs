import {test} from 'node:test';
import assert from 'node:assert/strict';
import {musicalSignature,mathematicalScore,signatureCompatibility} from '../mathematical-intelligence.js';
test('signature preserves missing data rather than fabricating measurements',()=>{
 assert.equal(musicalSignature({}).bpm,null);
 assert.deepEqual(musicalSignature({perBar:{activity:[.5,NaN]}}).activity,[.5,null]);
});
test('weighted score reports coverage and clamps values',()=>{
 assert.deepEqual(mathematicalScore({rhythm:1,harmony:0}),{score:100*25/45,coverage:.45});
 assert.deepEqual(mathematicalScore({}),{score:null,coverage:0});
 assert.equal(mathematicalScore({rhythm:2}).score,100);
});
test('tempo octave compatibility',()=>{
 assert.equal(signatureCompatibility({grid:{beatBPM:80}},{grid:{beatBPM:160}}).score,100);
});

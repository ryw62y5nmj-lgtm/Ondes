import test from 'node:test';
import assert from 'node:assert/strict';
import {collectivePrior,personalEvidence} from '../collective-learning.js';
test('collective prior decays as personal evidence grows',()=>{
 const r={score:.8,users:3};
 assert.equal(collectivePrior(r,0),.8);
 assert.ok(collectivePrior(r,100)<.4);
 assert.equal(collectivePrior(null),0);
});
test('pending measurements update personal evidence',()=>{
 const r={measured:10,successes:5};
 assert.ok(personalEvidence(r,[{passed:true}]).score>personalEvidence(r).score);
 assert.equal(personalEvidence(r).count,10);
});

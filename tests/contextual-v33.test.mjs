import test from 'node:test';
import assert from 'node:assert/strict';
import {contextualCompatibility,mathematicalScore} from '../mathematical-intelligence.js';
test('contextual criteria omit absent evidence',()=>assert.deepEqual(contextualCompatibility('blend'),{}));
test('contextual criteria penalize repetition and smooth learning',()=>{
 const m=contextualCompatibility('blend',['blend','cut','blend'],[{tech:'blend',passed:true},{tech:'blend',passed:false},{tech:'other',passed:true}]);
 assert.ok(Math.abs(m.diversity-1/3)<1e-10);
 assert.equal(m.learning,.5);
 assert.equal(mathematicalScore(m).coverage,.1);
});

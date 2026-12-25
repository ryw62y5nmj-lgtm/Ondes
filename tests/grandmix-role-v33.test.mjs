import test from 'node:test';
import assert from 'node:assert/strict';
import {grandMixRoleScores} from '../grandmix.js';
test('GrandMix role scoring favors rhythm when harmony is poor',()=>{
 const a={loudness:{integratedLUFS:-14},perBar:{activity:[.2],lowActivity:[.2]}};
 const bad=grandMixRoleScores(a,a,{harmony:0,rhythm:1});
 const good=grandMixRoleScores(a,a,{harmony:1,rhythm:1});
 assert.ok(good.melody.score>bad.melody.score);
 assert.equal(bad.preferGroove,true);
 assert.equal(good.preferGroove,false);
});
test('missing evidence does not force rhythmic relay',()=>{
 assert.equal(grandMixRoleScores({},{}).preferGroove,false);
});

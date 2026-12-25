import test from 'node:test';
import assert from 'node:assert/strict';
import {acousticCompatibility,mathematicalScore} from '../mathematical-intelligence.js';
test('dense overlapping activity lowers compatibility',()=>{
 const dense={perBar:{activity:[1,1],lowActivity:[1,1]}}, sparse={perBar:{activity:[0,0],lowActivity:[0,0]}};
 assert.deepEqual(acousticCompatibility(dense,dense),{collision:0,spectrum:0});
 assert.deepEqual(acousticCompatibility(dense,sparse),{collision:1,spectrum:1});
});
test('missing acoustic data does not invent confidence',()=>{
 assert.deepEqual(acousticCompatibility({},{}),{});
 assert.equal(mathematicalScore(acousticCompatibility({},{})).coverage,0);
});

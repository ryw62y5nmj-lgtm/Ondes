import test from 'node:test';
import assert from 'node:assert/strict';
import {compensationDb} from '../engine.js';
test('adaptive compensation bounds deep holes and preserves breaks',()=>{
 assert.equal(compensationDb(0,-8,1),3);
 assert.equal(compensationDb(0,-8,1,true),0);
 assert.equal(compensationDb(0,20,1),-7);
 assert.equal(compensationDb(0,-8,0),0);
 assert.equal(compensationDb(0,-1,1),1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudRequestBudget} from '../stems.js';
test('GPU request budget rejects oversized clips and bounds timeout',()=>{
 assert.equal(cloudRequestBudget(30*44100,44100,999999),120000);
 assert.equal(cloudRequestBudget(44100,44100,5000),5000);
 assert.throws(()=>cloudRequestBudget(30*44100+1,44100));
 assert.throws(()=>cloudRequestBudget(0,44100));
});

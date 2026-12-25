import test from 'node:test';
import assert from 'node:assert/strict';
import {planDjSequence} from '../dj-fx-plan.js';
const opts={mode:'auto',intensity:'dj',technique:'filter-blend',align:true,Lo:24,beatSec:.5,seed:'v33'};
test('sequential gestures are separated by a beat',()=>{
 const fx=planDjSequence(opts);assert.equal(fx.length,2);
 assert.ok(fx[0].start+fx[0].duration+.5<=fx[1].start+1e-8);
});
test('manual and disabled gestures preserve user choice',()=>{
 assert.equal(planDjSequence({...opts,mode:'gater'}).length,1);
 assert.deepEqual(planDjSequence({...opts,mode:'off'}),[]);
});

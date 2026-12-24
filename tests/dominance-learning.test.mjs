import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseDominanceProfile} from '../engine.js';
test('verified acoustic outcomes guide curve selection',()=>{
 const stats={'filter-blend|0':{n:20,ok:0},'filter-blend|1':{n:20,ok:20},'filter-blend|2':{n:20,ok:0}};
 assert.equal(chooseDominanceProfile('filter-blend','pair',stats),1);
});
test('recent curve profiles are penalized without observations',()=>{
 const t='filter-blend',p=chooseDominanceProfile(t,'pair');
 assert.notEqual(chooseDominanceProfile(t,'pair',{},[t+'|'+p]),p);
});

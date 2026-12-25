import test from 'node:test';
import assert from 'node:assert/strict';
import {selectTempoConsensus} from '../analysis.js';
const t=(bpm,score)=>({mi:60/bpm,score,hit:.9,meter:{pulsesPerBar:4}});
test('consensus selects measured octave grid only with adequate evidence',()=>{
 for(const [a,b] of [[50.5,101],[48.5,97],[210.5,105.25]]){
 const x=t(a,.9),y=t(b,.85);
 assert.equal(selectTempoConsensus([x,y],b),y);
 assert.equal(selectTempoConsensus([x,t(b,.5)],b),x);
 assert.equal(selectTempoConsensus([x,y],null),x);
 }
});

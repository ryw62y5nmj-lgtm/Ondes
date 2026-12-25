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

test('non-octave disagreement requires stronger measured evidence',()=>{
 const x=t(110,.9),y=t(124,.88);
 assert.equal(selectTempoConsensus([x,y],124),y);
 assert.equal(selectTempoConsensus([x,t(124,.82)],124),x);
 assert.equal(selectTempoConsensus([x,{...y,hit:.7}],124),x);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectTempoConsensus} from '../analysis.js';
const t=(bpm,confidence=.55,score=.85,observed=.85)=>({mi:60/bpm,score,observed,hit:.95,cv:.01,meter:{pulsesPerBar:4,confidence}});
for(const [raw,corrected] of [[42,84],[210,105],[58,116]]){
 test('measured octave alternative '+raw+' to '+corrected,()=>{
  const a=t(raw),b=t(corrected,.75,.82);
  assert.equal(selectTempoConsensus([a,b]),b);
 });
 test('preserve genuine tempo '+raw+' without stronger meter evidence',()=>{
  const a=t(raw,.8),b=t(corrected,.6,.82);
  assert.equal(selectTempoConsensus([a,b]),a);
 });
}
test('reject octave with weak onset evidence',()=>{
 const a=t(58),b=t(116,.8,.82,.6);
 assert.equal(selectTempoConsensus([a,b]),a);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectTempoConsensus} from '../analysis.js';
const trial=(bpm,score,observed)=>({mi:60/bpm,score,observed,hit:.95,cv:.01,meter:{pulsesPerBar:4}});
test('reference octave cannot override stronger measured onset evidence',()=>{
 const best=trial(120,.85,.85),weak=trial(60,.78,.65);
 assert.equal(selectTempoConsensus([best,weak],60),best);
});
test('reference octave accepted when measured evidence agrees',()=>{
 const best=trial(120,.85,.85),alt=trial(60,.78,.82);
 assert.equal(selectTempoConsensus([best,alt],60),alt);
});
test('invalid periods cannot win tempo consensus',()=>{
 const best=trial(120,.85,.85);
 assert.equal(selectTempoConsensus([{...best,mi:0},best],120),best);
});

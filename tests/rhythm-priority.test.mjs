import test from 'node:test';
import assert from 'node:assert/strict';
import {selectTempoConsensus} from '../analysis.js';
import {localGridTempo} from '../engine.js';
import {chooseGrandMixVariant,GM_VARIANTS} from '../grandmix.js';
import {warpPenalty} from '../ultramix.js';

test('BPM correction requires independent onset support',()=>{
 const a={score:.9,mi:1,observed:.64,hit:.96,cv:.01,meter:{pulsesPerBar:4,confidence:.85}};
 const b={...a,score:.88,mi:.5,observed:.83};
 assert.equal(selectTempoConsensus([a,b]),b);
 assert.equal(selectTempoConsensus([{...b,observed:.65},a]),a);
});
test('AutoMix rejects isolated boundary jitter but follows a sustained change',()=>{
 const tempo=downbeats=>localGridTempo({downbeats},0,6,0);
 assert.equal(tempo([0,2,4,6,8,10,12.15]),120);
 assert.equal(tempo([0,2,4,6,8,10.2,12.4]),1440/12.4);
});
test('GrandMix keeps drums and spaces out melodic entries',()=>{
 let history=[];
 const pick=harmonicOk=>chooseGrandMixVariant({rhythmPriority:true,aligned:true,harmonicOk,history});
 for(let i=0;i<10;i++)history.push(pick(true));
 assert.ok(history.every(v=>GM_VARIANTS[v].includes('drums')));
 assert.equal(history.filter(v=>v==='hybrid').length,2);
 assert.ok(history.includes('groove'));
 assert.equal(pick(false),'drums');
});
test('UltraMix favors a steady warp at equivalent average tempo',()=>{
 const out=[0,1,2,3,4];
 assert.equal(warpPenalty(out,out),0);
 assert.ok(warpPenalty(out,[0,1.04,2,3.04,4])>5);
});

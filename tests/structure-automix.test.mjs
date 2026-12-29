import {test} from 'node:test';
import assert from 'node:assert/strict';
import {structureMixBias} from '../engine.js';
const track=(sections)=>({structure:{version:'structure-v1',confidence:.85,sections}});
const sec=(startBar,endBar,label,confidence=.9)=>({startBar,endBar,label,confidence,start:startBar*2,end:endBar*2});
test('AutoMix prioritises a reliable outro and an intro rather than interrupting a chorus',()=>{
  const a=track([sec(0,16,'chorus'),sec(16,32,'outro')]);
  const b=track([sec(0,8,'intro'),sec(8,24,'verse')]);
  assert.ok(structureMixBias(a,b,16,0,8,1)>structureMixBias(a,b,3,10,8,1));
});
test('AutoMix falls back without section evidence and ignores low confidence',()=>{
  assert.equal(structureMixBias({}, {},4,0,8,1),0);
  assert.equal(structureMixBias(track([sec(0,24,'chorus',.3)]),{},4,0,8,1),0);
});

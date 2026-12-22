import test from 'node:test';
import assert from 'node:assert/strict';
import {fitFmaRanker,fmaBias} from '../fma-ranker.js';
function data(improvement=true){
  return Array.from({length:400},(_,i)=>({
    id:'pair'+i,artists:['artist'+i,'artist'+(i+400)],
    rows:[{ctx:'direct|proche',tech:'clean-blend',planScore:.7,utility:improvement?.1:.9},
      {ctx:'direct|proche',tech:'bass-swap',planScore:.69,utility:.4},
      {ctx:'direct|proche',tech:'blend-eq',planScore:.65,utility:improvement?.95:.2}]
  }));
}
test('catalog model stays inactive until it improves held-out automatic quality',()=>{
  assert.equal(fitFmaRanker(data().slice(0,10)).ready,false);
  const model=fitFmaRanker(data());
  assert.equal(model.ready,true);
  assert.ok(model.metrics.learned>model.metrics.baseline);
  assert.ok(fmaBias(model,'direct|proche','blend-eq')>0);
  assert.equal(fmaBias(model,'echo|eloigne','blend-eq'),0);
  assert.equal(fitFmaRanker(data(false)).ready,false);
});
test('a large number of repeated artist pairs cannot establish independent validation',()=>{
  const examples=data().map((p,i)=>({...p,artists:['repeat'+(i%2),'repeat'+(2+(i%2))]}));
  const result=fitFmaRanker(examples);
  assert.equal(result.ready,false);
  assert.ok(result.trainArtists+result.validationArtists<=4);
});

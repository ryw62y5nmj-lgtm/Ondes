import test from 'node:test';
import assert from 'node:assert/strict';
import {applyDjEffect} from '../effects.js';

test('le rendu des platines applique le geste avec le décalage de prélecture',async()=>{
  let result;globalThis.self={postMessage:r=>{result=r}};
  await import('../engine-worker.js');
  const sr=22050,n=sr*3,lead=sr/2,off=sr;
  const L=Float32Array.from({length:n+off},(_,i)=>.3*Math.sin(i*.1)),R=Float32Array.from(L,x=>-x);
  const djFx={type:'gater',side:'A',start:1,duration:.5,beat:.5,division:.25};
  const p={Lo:2,djFx,gainA:1,gainB:1,bands:false};
  const msg={op:'decks',sr,n,hz:200,p,A:{L,R,off,lead},cvA:{gain:new Float32Array(601).fill(1)}};
  self.onmessage({data:msg});
  assert.ok(result.ok,result.error);
  // Le rendu A inclut le geste après la prélecture, sur le même canal stéréo.
  const plain=L.slice(off,off+n),expected=applyDjEffect(plain,Float32Array.from(plain,x=>-x),sr,djFx);
  const from=sr,to=Math.round(1.5*sr);
  for(let i=from;i<to;i++){
    assert.ok(Math.abs(result.A.L[i]-expected.L[i])<1e-6);
    assert.ok(Math.abs(result.A.R[i]-expected.R[i])<1e-6);
  }
});

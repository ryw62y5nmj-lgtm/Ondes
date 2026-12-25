import test from 'node:test';
import assert from 'node:assert/strict';
import {progressiveGainEnvelope} from '../engine.js';
test('progressive envelope is monotonic, equal power and continuous',()=>{
 const curves=['A','B'].map(side=>({target:side+'.gain',points:[{t:0,v:side==='A'?1:0},{t:24,v:side==='A'?0:1}]}));
 progressiveGainEnvelope(curves,24);
 const [a,b]=curves.map(c=>c.points);
 for(let i=0;i<a.length;i++){
  assert.ok(Math.abs(a[i].v**2+b[i].v**2-1)<1e-10);
  if(i){assert.ok(a[i].v<=a[i-1].v&&b[i].v>=b[i-1].v);assert.ok(Math.abs(a[i].v-a[i-1].v)<.025&&Math.abs(b[i].v-b[i-1].v)<.025);}
 }
 assert.ok(a[0].v===1&&b[0].v===0&&a.at(-1).v<1e-10&&b.at(-1).v===1);
});

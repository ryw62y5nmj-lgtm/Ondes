import test from 'node:test';
import assert from 'node:assert/strict';
import {tempoRelation,phaseEvidence,localPhraseHarmony,evidenceRank,technicalBias,separationBudget} from '../intelligence-v4.js';
import {keyOf,SR} from '../analysis.js';
import {rateIntegral,elapsedAtSource} from '../mix-clock.js';
test('V4 octave relation is reciprocal and missing tempo invalid',()=>{
 for(const [a,b] of [[45,210],[88,176],[101,73],[73,101]]){
  const x=tempoRelation(a,b,{adaptive:true}),y=tempoRelation(b,a,{adaptive:true});
  assert.equal(x.k*y.k,1);assert.ok(Math.abs(x.error-y.error)<1e-12);
 }
 assert.equal(tempoRelation(0,120),null);
});
test('V4 ambiguous isolated motif is ignored, but confirmed drift is not',()=>{
 const w=[{t:1,ms:2,r:.9},{t:2,ms:65,r:.4},{t:3,ms:3,r:.9},{t:4,ms:4,r:.9}];
 assert.equal(phaseEvidence(w).length,3);
 assert.equal(phaseEvidence(w.map((x,i)=>i===1?{...x,r:.9}:x)).length,4);
 assert.equal(phaseEvidence(w.map((x,i)=>i>1?{...x,ms:65}:x)).length,4);
});
test('V4 local harmonic evidence uses real frame pitch classes and tolerates old analysis',()=>{
 const mono=Float32Array.from({length:SR*6},(_,i)=>.3*Math.sin(2*Math.PI*(i<SR*3?220:277.18)*i/SR));
 const chroma=[];assert.ok(keyOf(mono,[0,1.5,3,4.5],chroma));
 assert.equal(chroma.length,4);
 const a={perBar:{chroma}},b={perBar:{chroma:[...chroma.slice(2),...chroma.slice(0,2)]}};
 assert.ok(localPhraseHarmony(a,a,0,0,2).score>.99);
 assert.ok(localPhraseHarmony(a,b,0,0,2).score<.9);
 assert.equal(localPhraseHarmony(a,{},0,0,2),null);
 assert.ok(evidenceRank(95,.25)<evidenceRank(80,1));
});
test('V4 technical evidence is versioned, bounded and deduplicated',()=>{
 const r={version:4,ctx:'direct',tech:'x',pair:'a:b',passed:true};
 assert.equal(technicalBias([r,r],r.ctx,r.tech),1/9);
 assert.equal(technicalBias([{...r,version:3}],r.ctx,r.tech),0);
 assert.equal(technicalBias([r,{...r,passed:false}],r.ctx,r.tech),-1/9);
});
test('V4 budget counts reservations, rejects oversize and stops on cap',()=>{
 const b=separationBudget({maxCalls:4,maxSeconds:100});
 for(let i=0;i<3;i++)assert.equal(b.reserve(30),true);
 assert.equal(b.reserve(11),false);assert.equal(b.reserve(10),true);
 assert.equal(b.reserve(1),false);assert.deepEqual(b.snapshot(),{calls:4,seconds:100});
});
test('V4 source clock roundtrip including negative offsets and rate changes',()=>{
 const p=[[0,1.1],[2,1.2],[5,.9],[7,1]];
 for(let t=-2;t<10;t+=.125)assert.ok(Math.abs(elapsedAtSource(p,rateIntegral(p,t))-t)<1e-9);
 assert.ok(Number.isNaN(elapsedAtSource([[0,0]],1)));
});

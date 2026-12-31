import test from 'node:test';
import assert from 'node:assert/strict';
import {renderScratchOut} from '../scratch-out.js';
import {estimatedTruePeak,PEAK_CEILING} from '../dsp.js';

function demo({sr=8000,beats=8,variant=0}={}){
  const times=[0];
  for(let i=0;i<beats;i++)times.push(times[i]+.55-.008*i);
  const channel=(n,hz,level)=>Float32Array.from({length:n},(_,i)=>level*Math.sin(i*2*Math.PI*hz/sr));
  const L=channel(Math.round(times.at(-1)*sr),223,.23),bL=channel(sr*2,523,.26);
  return {sr,times,variant,L,R:L.map(x=>-.5*x),bL,bR:bL.map(x=>-.5*x)};
}

test('Sortie DJ · les trois phrasés suivent les temps réels, sur une ou deux mesures',()=>{
  for(const sr of [8000,44100,48000])for(const beats of [4,8]){
    const patterns=new Set();
    for(let variant=0;variant<3;variant++){
      const input=demo({sr,beats,variant}),copy=structuredClone(input);
      const r=renderScratchOut(input);
      assert.equal(r.ok,true,r.why);assert.equal(r.variant,variant);
      assert.deepEqual(input,copy);
      const {events}=r;
      patterns.add(events.map(e=>e.start).join(','));
      assert.deepEqual(events.slice(0,4).map(e=>e.kind),['cut','scratch','cut','scratch']);
      assert.equal(events.at(-1).kind,'scratch');
      assert.equal(events.at(-1).end,input.L.length/sr);
      assert.deepEqual(events.slice(0,4).map(e=>e.source),['B','B','B','A']);
      const loops=events.slice(4,-1);
      assert.ok(loops.length>=3&&loops.every(e=>e.kind==='loop'&&e.src===events[0].src&&e.source==='B'));
      assert.ok(loops.at(-1).end-loops.at(-1).start<.6*(loops[0].end-loops[0].start));
      for(let i=0;i<events.length;i++){
        const {start,end}=events[i];
        assert.ok(end>start&&start>0);
        if(i)assert.ok(start>=events[i-1].end);
        if(i>=5)assert.equal(start,events[i-1].end);
      }
      for(const c of ['L','R']){
        const x=r[c],pre=Math.round(events[0].start*sr);
        assert.equal(x.length,input[c].length);assert.equal(x.at(-1),0);
        assert.deepEqual(x.subarray(0,pre+1),input[c].subarray(0,pre+1));
        for(const e of events){
          const lo=Math.round(e.start*sr),hi=Math.round(e.end*sr);
          assert.ok(x.subarray(lo,hi).some(v=>Math.abs(v)>.04));
          if(e.kind==='loop')assert.ok(Math.abs(x[hi-1])<1e-6);
        }
      }
      assert.ok(r.L.every((v,i)=>Math.abs(r.R[i]+.5*v)<1e-6));
      assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING+1e-6);
    }
    assert.equal(patterns.size,3);
  }
});

test('Sortie DJ · les cuts et la boucle relisent la même prise de B à vitesse native',()=>{
  const input=demo();
  for(const x of [input.bL,input.bR])x.fill(0,0,input.sr*.25);
  const r=renderScratchOut(input);
  assert.ok(r.ok,r.why);
  for(const e of r.events.filter(e=>e.kind!=='scratch')){
    assert.ok(e.src>.2&&e.src<.27);
    const p=Math.round(e.start*input.sr),q=Math.round(e.src*input.sr);
    const end=Math.round((e.end-e.start)*input.sr)-45;
    let wet=0,source=0,cross=0;
    for(let k=45;k<end;k++){
      const x=r.L[p+k],y=input.bL[q+k];
      wet+=x*x;source+=y*y;cross+=x*y;
    }
    assert.ok(cross/Math.sqrt(wet*source)>.99999);
  }
});

test('Sortie DJ · le scratch ralentit au demi-tour puis repasse par les mêmes échantillons',()=>{
  const input=demo(),r=renderScratchOut(input);
  assert.ok(r.ok,r.why);
  const e=r.events[1],lo=Math.round(e.start*input.sr),hi=Math.round(e.end*input.sr);
  const n=hi-lo;
  assert.equal(n%2,0);
  for(let k=Math.ceil(input.sr*.005);k<n/2;k++)assert.ok(Math.abs(r.L[lo+k]-r.L[hi-k])<.001);
  const crossings=(a,b)=>{
    let count=0;
    for(let k=Math.floor(a*n);k<Math.floor(b*n);k++)if(r.L[lo+k]*r.L[lo+k+1]<0)count++;
    return count;
  };
  assert.ok(crossings(.19,.29)>1.5*crossings(.4,.5));
});

test('Sortie DJ · mono partagé, crête de B et refus sans modifier un passage non exploitable',()=>{
  const input=demo();
  input.R=input.L;input.bR=input.bL;
  input.bL[85]=1.01;
  const r=renderScratchOut(input);
  assert.ok(r.ok,r.why);assert.deepEqual(r.L,r.R);
  assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING+1e-6);
  assert.deepEqual(r,renderScratchOut(input));
  const silent=new Float32Array(input.bL.length),bad=input.bL.slice();
  bad[100]=NaN;
  for(const partial of [{bL:silent,bR:silent},{bL:bad},{bL:new Float32Array(2)},
    {L:new Float32Array(input.L.length),R:new Float32Array(input.L.length)},
    {variant:3},{times:[]},{times:[0,.5,.5,.75,input.times.at(-1)]},
    {times:input.times.slice(0,-1)},{sr:0}]){
    const sample={...input,...partial},copy=structuredClone(sample);
    const x=renderScratchOut(sample);
    assert.equal(x.ok,false);assert.ok(x.why);assert.deepEqual(sample,copy);
  }
});

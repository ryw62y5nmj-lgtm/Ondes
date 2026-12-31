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
      assert.deepEqual(events.slice(0,4).map(e=>e.source),['B','A','B','A']);
      assert.ok(events.filter(e=>e.kind==='scratch').every(e=>e.source==='A'&&e.src===events[1].src));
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

test('Sortie DJ · subdivisions de A et dernier scratch au tempo de B sans dérive du relais',()=>{
  for(const beat of [.31,.625,.82])for(const beats of [4,8])for(let variant=0;variant<3;variant++){
    const input=demo({beats,variant}),{sr}=input;
    input.times=input.times.map((_,k)=>k*beat);
    input.L=Float32Array.from({length:Math.round(beats*beat*sr)},(_,i)=>.2*Math.sin(i*.27));
    input.R=input.L;
    const ref=renderScratchOut(input);
    assert.ok(ref.ok,ref.why);
    for(const e of ref.events)for(const t of [e.start,e.end]){
      const quarters=Math.round(t*4/beat);
      assert.ok(Math.abs(t-quarters*beat/4)<=.51/sr);
    }
    for(const bBeat of [beat*.92,beat*1.08]){
      const r=renderScratchOut({...input,bBeat});
      assert.ok(r.ok,r.why);
      assert.deepEqual(r.events.slice(0,4),ref.events.slice(0,4));
      assert.equal(r.events[4].start,ref.events[4].start);
      assert.ok(Math.abs((r.events.at(-1).end-r.events.at(-1).start)-.5*bBeat)<1/sr);
      assert.equal(r.events.at(-1).end,input.L.length/sr);
      for(let i=5;i<r.events.length;i++)assert.equal(r.events[i-1].end,r.events[i].start);
    }
  }
});

test('Sortie DJ · attaque de B verrouillée, aucune deuxième frappe sur la relance de boucle',()=>{
  const input=demo(),{sr,bL}=input;
  input.times=input.times.map((_,k)=>k*.5);
  input.L=input.L.slice(0,4*sr);
  input.R=input.L;
  input.bR=bL;
  for(let i=0;i<bL.length;i++){
    const t=i/sr;
    bL[i]*=t<.06?.5:t>=.24&&t<.29?2:.05;
  }
  const r=renderScratchOut({...input,entryLocked:true,bBeat:.5});
  assert.ok(r.ok,r.why);
  for(const e of r.events.filter(e=>e.kind!=='scratch')){
    assert.equal(e.src,0);
    const p=Math.round(e.start*sr),q=Math.round(e.end*sr);
    assert.ok(r.L.subarray(p+12,p+25).some(v=>Math.abs(v)>.04));
    if(e.kind==='loop'&&e.end-e.start===.25)
      assert.ok(r.L.subarray(q-48,q).every(v=>Math.abs(v)<1e-6));
  }
});

test('Sortie DJ · en cas de tonalités éloignées, raccourcir les citations sans déplacer la boucle',()=>{
  const input=demo(),r=renderScratchOut({...input,percussive:true}),ref=renderScratchOut(input);
  assert.ok(r.ok,r.why);
  assert.deepEqual(r.events.slice(4).map(e=>e.start),ref.events.slice(4).map(e=>e.start));
  for(const i of [0,2]){
    const {start,end}=r.events[i];
    assert.equal(start,ref.events[i].start);
    assert.equal(end,r.events[i+1].start);
    assert.ok(Math.abs((end-start)*2-(ref.events[i].end-start))<2/input.sr);
  }
  const e=r.events[4],p=Math.round(input.sr*(e.end-.02));
  assert.ok(Math.abs(r.L[p])<.1*Math.abs(ref.L[p]));
});

test('Sortie DJ · le niveau du relais reste inchangé à moins de 4 dB, correction bornée et sans écrêtage',()=>{
  for(const [factor,gain] of [[1,1],[.3,10**.15],[2.5,10**(-.15)]]){
    const input=demo();
    for(const x of [input.bL,input.bR])for(let i=0;i<x.length;i++)x[i]*=factor;
    const r=renderScratchOut(input);
    assert.ok(r.ok,r.why);
    assert.equal(r.entryGain,gain);
    if(factor<1){
      input.bL[input.sr]=.86;
      const limited=renderScratchOut(input);
      assert.ok(limited.ok,limited.why);
      assert.ok(limited.entryGain>=1&&limited.entryGain<gain);
      assert.ok(limited.entryGain*estimatedTruePeak(input.bL,input.bR)<=PEAK_CEILING);
    }
  }
});

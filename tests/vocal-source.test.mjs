import test from 'node:test';
import assert from 'node:assert/strict';
import {incomingVoice} from '../vocal-source.js';

const sr=8000;
function fixture(seconds=66,mono=false){
  const n=seconds*sr;
  const signal=(hz,amp)=>Float32Array.from({length:n},(_,i)=>amp*Math.sin(2*Math.PI*hz*i/sr));
  const voice=signal(520,.10),bass=signal(62,.12),other=signal(392,.06);
  const a=Float32Array.from(voice,(v,i)=>v+bass[i]+other[i]);
  const b=mono?a:a.map((x,i)=>x-.4*voice[i]);
  const buffer={sampleRate:sr,numberOfChannels:mono?1:2,length:n,getChannelData:i=>i?b:a};
  const analysis={grid:{beatBPM:120,downbeats:Array.from({length:Math.floor(seconds/2)},(_,i)=>2*i)}};
  let calls=0,cached,begin;
  function separate(L,R,rate,left){
    calls++;
    assert.equal(rate,sr);assert.ok(left>0&&left<=120);
    assert.ok(L.length>=14*sr&&L.length<=22*sr&&L.length===R.length);
    assert.notEqual(L.buffer,a.buffer);assert.notEqual(R.buffer,b.buffer);
    const v=voice.slice(0,L.length),z=new Float32Array(L.length);
    const vr=mono?v.slice():v.map(x=>x*.6);
    begin=L;
    cached={vocals:{L:v,R:vr},drums:{L:z,R:z},bass:{L:bass.slice(0,L.length),R:bass.slice(0,L.length)},
      other:{L:other.slice(0,L.length),R:other.slice(0,L.length)}};
    return cached;
  }
  return {args:{buffer,analysis,separate},inspect:()=>({calls,cached,begin})};
}

test('Voix entrante · un appel sur le premier couplet, copies stéréo transférables sans détacher le cache',async()=>{
  for(const mono of [true,false]){
    const {args,inspect}=fixture(66,mono);
    args.analysis.structure={sections:[{label:'intro',start:0,end:16,confidence:.9},
      {label:'verse',start:16,end:38,confidence:.85}]};
    const r=await incomingVoice(args),{calls,cached,begin}=inspect();
    assert.equal(calls,1);assert.equal(r.offset,16);
    assert.deepEqual(begin,args.buffer.getChannelData(0).slice(16*sr,32*sr));
    assert.deepEqual(r.L,cached.vocals.L);assert.deepEqual(r.R,cached.vocals.R);
    assert.notEqual(r.L.buffer,r.R.buffer);
    structuredClone(r,{transfer:[r.L.buffer,r.R.buffer]});
    assert.equal(cached.vocals.L.length,16*sr);
    assert.equal(cached.vocals.R.length,16*sr);
  }
});

test('Les mots synchronisés puis le spectre médium orientent le choix sans modifier le morceau',async()=>{
  const {args,inspect}=fixture();
  const spectrum=Array.from({length:33},(_,i)=>Array.from({length:24},(_,j)=>+(j===(i<6?1:14))));
  args.analysis.perBar={spectrum};
  const initial=structuredClone(args.analysis);
  const r=await incomingVoice(args);
  assert.equal(r.offset,12);
  const marks=[28,29,30,31,32].map(at=>({at}));
  const w=await incomingVoice({...args,wordCues:marks});
  assert.ok(w.offset+.35<=28&&w.offset+w.L.length/sr>=32.7);
  assert.deepEqual(args.analysis,initial);
  assert.equal(inspect().calls,2);
});

test('Pas de séparation sans droit, temps disponible, audio valide ou durée suffisante',async()=>{
  const {args,inspect}=fixture(14);
  assert.equal(await incomingVoice({...args,separate:null}),null);
  assert.equal(await incomingVoice({...args,cancelled:()=>true}),null);
  assert.equal(await incomingVoice({...args,remaining:.3}),null);
  assert.equal(await incomingVoice({...args,analysis:{audible:{start:.02,end:14}}}),null);
  args.buffer.getChannelData(1)[sr]=NaN;
  assert.equal(await incomingVoice(args),null);
  args.buffer.getChannelData(0).fill(0);args.buffer.getChannelData(1).fill(0);
  assert.equal(await incomingVoice(args),null);
  assert.equal(inspect().calls,0);
});

test('Aucune relance cloud après erreur, fin de session ou annulation',async()=>{
  const {args,inspect}=fixture(14);
  let stop=false;
  const r=await incomingVoice({...args,remaining:6,cancelled:()=>stop,separate:(...p)=>{
    assert.equal(p[3],6);
    stop=true;return args.separate(...p);
  }});
  assert.equal(r,null);assert.equal(inspect().calls,1);
  let calls=0;
  assert.equal(await incomingVoice({...args,separate:async()=>{calls++;throw Error('délai')}}),null);
  assert.equal(calls,1);
});

test('Refus du master, copies atténuées, piste invalide, silence et mauvaise reconstruction',async()=>{
  const {args}=fixture(14);
  for(const damage of [
    st=>{delete st.vocals},
    st=>{delete st.drums},
    st=>{st.vocals.R=st.vocals.R.subarray(1)},
    st=>{st.vocals.L[sr]=NaN},
    st=>{st.bass.R.fill(.2)},
    (st,L,R)=>{st.vocals={L,R}},
    ...[0,.4,1].map(g=>(st,L,R)=>{
      st.vocals={L:L.map(x=>x*g),R:R.map(x=>x*g)};
      st.other={L:L.map(x=>x*(1-g)),R:R.map(x=>x*(1-g))};
      st.bass.L.fill(0);st.bass.R.fill(0);
    })
  ]){
    const r=await incomingVoice({...args,separate:(L,R,...rest)=>{
      const st=args.separate(L,R,...rest);
      damage(st,L,R);
      return st;
    }});
    assert.equal(r,null);
  }
});

test('Une égalisation du master ne constitue pas une voix, même si les pistes recomposent le mix',async()=>{
  const {args}=fixture(14,true);
  const samples=args.buffer.getChannelData(0);
  let seed=5;
  for(let i=0;i<samples.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    samples[i]=.3*(seed/4294967296-.5);
  }
  const r=await incomingVoice({...args,separate:(L,R,...rest)=>{
    const st=args.separate(L,R,...rest);
    for(const c of ['L','R']){
      const cut=L.map((v,i)=>(v-(L[i-1]??0))*.5);
      st.vocals[c]=cut;st.other[c]=L.map((v,i)=>v-cut[i]);st.bass[c].fill(0);
    }
    return st;
  }});
  assert.equal(r,null);
});

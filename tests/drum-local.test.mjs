import test from 'node:test';
import assert from 'node:assert/strict';
import {isolatedDrums} from '../drum-local.js';

function fixture(sr=8000,{spacing=.5,bed=.06,alternate=false}={}){
  const drums=new Float32Array(3*sr),held=new Float32Array(drums.length);
  let seed=21;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1);
  for(let i=0;i<drums.length;i++){
    const t=i/sr,q=t%spacing,odd=Math.floor(t/spacing)%2;
    const kick=.55*Math.sin(2*Math.PI*(58*q+1.6*(1-Math.exp(-45*q))))*Math.exp(-20*q);
    const clap=noise()*.32*Math.exp(-52*q);
    drums[i]=alternate?(odd?clap:kick):kick+clap;
    for(const f of [60,320,650,1200])held[i]+=bed*Math.sin(2*Math.PI*f*t);
  }
  return {drums,held,mix:drums.map((x,i)=>x+held[i])};
}
const dot=(x,y)=>x.reduce((sum,v,i)=>sum+v*y[i],0);

test('local drums retain kick attacks and attenuate sustained bass and midrange without shifting the stereo image',()=>{
  for(const [sr,spacing] of [[8000,.5],[44100,.25],[48000,.66]]){
    const {mix,drums,held}=fixture(sr,{spacing}),right=mix.map(x=>-.7*x);
    const l=mix.slice(),r=right.slice(),out=isolatedDrums(mix,right,sr);
    assert.ok(out);
    assert.deepEqual(mix,l);assert.deepEqual(right,r);
    assert.equal(out.L.length,l.length);assert.equal(out.R.length,r.length);
    assert.ok(out.L.every((v,i)=>Math.abs(.7*v+out.R[i])<1e-6));
    assert.ok(dot(out.L,drums)/dot(drums,drums)>.6);
    assert.ok(Math.abs(dot(out.L,held))/dot(held,held)<.08);
    // Compare correlations on either side of the zero-lag peak.
    for(const offset of [-1,1]){
      const delayed=drums.map((_,i)=>drums[i+offset]??0);
      assert.ok(dot(out.L,drums)>dot(out.L,delayed));
    }
  }
});

test('local drums keep alternating kicks and claps and do not synthesize tails',()=>{
  const sr=16000,{mix}=fixture(sr,{alternate:true});
  const out=isolatedDrums(mix,new Float32Array(mix.length),sr);
  assert.ok(out);
  assert.ok(out.R.every(x=>Math.abs(x)<1e-7));
  for(let k=0;k<6;k++){
    const start=k*sr/2;
    assert.ok(out.L.subarray(start,start+.06*sr).some(x=>Math.abs(x)>.04));
    assert.ok(out.L.subarray(start+.24*sr,start+.44*sr).every(x=>x===0));
  }
});

test('local drums reject ambiguous, invalid, non-rhythmic and predominantly tonal passages',()=>{
  const sr=8000,{mix,held,drums}=fixture(sr);
  const silence=new Float32Array(mix.length),bad=mix.slice();bad[100]=NaN;
  const solitary=drums.map((v,i)=>i<sr/2?v:0);
  const scattered=new Float32Array(mix.length);
  for(const t of [.11,.423,.936,1.37,1.581,2.307,2.705])scattered.set(drums.subarray(0,sr*.15),Math.round(t*sr));
  const bass=drums.map((_,i)=>Math.sin(2*Math.PI*62*i/sr)*Math.exp(-18*(i/sr%.5)));
  const pitched=drums.map((_,i)=>Math.exp(-10*(i/sr%.5))*(Math.sin(2*Math.PI*250*i/sr)+Math.sin(2*Math.PI*500*i/sr)));
  const noise=drums.map((_,i)=>Math.sin(i*i*312.823)*.1);
  for(const x of [silence,held,bad,solitary,scattered,bass,pitched,noise,fixture(sr,{bed:.45}).mix]){
    assert.equal(isolatedDrums(x,x,sr),null);
  }
  assert.equal(isolatedDrums(mix,mix.subarray(1),sr),null);
  assert.equal(isolatedDrums(mix,mix,NaN),null);
  assert.equal(isolatedDrums(mix.subarray(0,200),mix.subarray(0,200),sr),null);
});

import {buildJoinedGrandMixRecovery,gmOps,gmGains} from '../grandmix.js';
import {localDrumSwap} from '../drum-local.js';

function setup(sr,spacing=.5,kick=60){
  const n=sr*48,beats=Array.from({length:Math.floor(48/spacing)},(_,i)=>i*spacing);
  const x=Float32Array.from({length:n},(_,i)=>{
    const t=i/sr,q=t%spacing;
    return .07*Math.sin(2*Math.PI*320*t)+.06*Math.sin(2*Math.PI*155*t)
      +.35*Math.sin(2*Math.PI*kick*q)*Math.exp(-20*q)+Math.sin(i*i*312.823)*.22*Math.exp(-52*q);
  });
  const buffer={sampleRate:sr,getChannelData:()=>x,length:n,duration:48,numberOfChannels:1};
  return {buffer,analysis:{grid:{beatBPM:60/spacing,confidence:.95,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>!(i%4))}}};
}

test('GrandMix sans intro à séparer : vrai changement de percussion estimé puis reprise exacte, zéro requête',async()=>{
  const sr=8000,A=setup(sr),B=setup(sr,.46,100),raw=A.buffer.getChannelData(0).subarray(20*sr,40*sr);
  const plan={preSec:8,align:true,spectralSweep:true,entry:{time:0},exit:{time:28},clipStart:20,T:12,Lo:10,
    aRate:{rA:1},rate:{points:[[0,.92],[12,1]]},barSec:2,beatSec:.5};
  const base={plan,buffer:{...A.buffer,length:raw.length,getChannelData:()=>raw}};
  const run=recentRemixes=>buildJoinedGrandMixRecovery({engine:{call:async m=>{
    assert.equal(m.op,'gmRecovery');return gmOps.gmRecovery(m);
  }},base,A,B,recentEntries:[],recentRemixes});
  const r=await run([]);
  assert.ok(r.ok,r.why);assert.equal(r.metrics.sepCalls,0);
  assert.equal(r.gm.remix?.id,'drumSwap');
  assert.equal(r.gm.localDrums,true);
  assert.equal(r.gm.djEntry,undefined);
  assert.equal(r.gm.cuts.length,0);
  assert.ok(r.metrics.events>=4);
  const point=s=>Math.round((r.offset+s)*sr);
  const lo=point(r.gm.remix.start),hi=point(r.gm.remix.end);
  assert.equal(hi,plan.preSec*sr);
  assert.deepEqual(r.L.slice(0,lo),raw.slice(0,lo));
  assert.deepEqual(r.L.slice(hi),raw.slice(hi));
  assert.ok(r.L.slice(lo,hi).some((v,i)=>Math.abs(v-raw[lo+i])>.1));
  assert.equal(gmGains(r.gm,r.gm.remix.start+.2).D[0].drums,1);
  assert.equal(gmGains(r.gm,r.gm.remix.end+.2).D[0].drums,0);
  const next=await run(['drumSwap']);assert.ok(next.ok);assert.equal(next.gm.remix,undefined);
});

test('Aucune substitution locale sur des temps décalés ou un écart excessif',()=>{
  const sr=8000,L=setup(sr).buffer.getChannelData(0),bL=setup(sr,.5,90).buffer.getChannelData(0);
  const beats=Array.from({length:9},(_,i)=>.5+i*.5);
  const attempt=source=>localDrumSwap({L,R:L,bL,bR:bL,sr,bsr:sr,beats,source});
  assert.ok(attempt(beats));
  assert.equal(attempt(beats.map(t=>t+.04)),null);
  assert.equal(attempt(beats.map(t=>t*.75)),null);
});

test('AutoMix tente parfois une mesure locale, publie le geste effectivement rendu et respecte le retour',async t=>{
  const {planTransition}=await import('../engine.js');
  const sr=8000,A=setup(sr),B=setup(sr,.5,90),song=(tr,id)=>({...tr.analysis,id,durationSec:48,audible:{start:0,end:48},
    novelty:Array(24).fill(.15),key:{camelot:'8A',conf:.9},peak:.7,sections:[],loudness:{integratedLUFS:-14},
    perBar:{barLUFS:Array(24).fill(-14),activity:Array(24).fill(.8)}});
  const get=history=>planTransition(song(A,'a'),song(B,'b'),'equilibre',{fixedAutoMix:true,recentEntries:history}).plans[0].djEntry;
  const first=get([]);
  assert.ok(first.tryDrums&&first.drumGrid.length>=9);
  const entry=get(['cuts']);
  assert.ok(entry.tryDrums);
  assert.ok(!get(['drumSwap'])?.tryDrums);
  let reply;
  globalThis.self={postMessage:r=>{reply=r}};
  t.after(()=>delete globalThis.self);
  await import('../engine-worker.js?drum-auto');
  const curve=v=>Float32Array.of(v,v);
  const x=A.buffer.getChannelData(0).slice(0,sr*6),y=B.buffer.getChannelData(0).slice(0,sr*6);
  function render(djEntry,b=y){
    self.onmessage({data:{op:'decks',sr,n:x.length,hz:1,A:{L:x,R:x,off:0,lead:0},B:{L:b,R:b},
      p:{Lo:6,spectralSweep:true,gainA:1,gainB:1,djEntry},cvA:{gain:curve(1),lpfHz:curve(9000)},cvB:{gain:curve(0),hpfHz:curve(9000)}}});
    assert.ok(reply.ok,reply.error);
    return reply;
  }
  const r=render(entry),ref=render(null);
  assert.equal(r.djEntry.family,'drumSwap');
  assert.equal(r.djEntry.end,2);
  assert.ok(r.A.L.slice(0,2*sr).some((v,i)=>Math.abs(v-ref.A.L[i])>.08));
  for(const d of ['A','B'])for(const c of ['L','R'])assert.deepEqual(r[d][c].slice(2*sr),ref[d][c].slice(2*sr));
  assert.equal(render(entry,new Float32Array(y.length)).djEntry,undefined);
  const intro=y.slice();
  intro.fill(0,0,2*sr);
  const late=render(first,intro);
  assert.equal(late.djEntry?.family,'drumSwap','batterie trouvée après une première mesure vide');
  assert.equal(late.djEntry.end,2);
  for(const d of ['A','B'])for(const c of ['L','R'])assert.deepEqual(late[d][c].slice(2*sr),ref[d][c].slice(2*sr));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGrandMix,buildJoinedGrandMixRecovery,buildGrandMixRecovery,grandMixHandoffEnd,gmOps,gmScene
} from '../grandmix.js';

const sr=8000,beats=Array.from({length:300},(_,i)=>i/2);
const analysis=id=>({id,grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>!(i%4)),confidence:.9},
  durationSec:150,sections:[{startBar:0,endBar:75,label:'body'}],perBar:{barLUFS:Array(75).fill(-14)},audible:{start:0,end:150}});
const plan={exit:{time:100},clipStart:100,preSec:0,entry:{time:16},Lo:10,T:12,beatSec:.5,barSec:2,align:true,
  aRate:{rA:1},rate:{points:[[0,1],[10,1]]}};
const samples=(hz,sec=150,t0=0)=>Float32Array.from({length:sec*sr},(_,i)=>{
  const t=10+t0+i/sr;
  return .13*Math.sin(hz*2*Math.PI*t)*Math.exp(-25*(t%.5))+.06*Math.sin(160*2*Math.PI*t);
});
const buffer=L=>({sampleRate:sr,numberOfChannels:1,length:L.length,getChannelData:()=>L});
const track=(key,hz)=>{const b=buffer(samples(hz));return {key,name:key,analysis:analysis(key),buffer:b,load:async()=>b}};
const A=track('a',1200),B=track('b',1800);
const base={plan,buffer:buffer(samples(1200,12))};
const engine={async call(m){return gmOps[m.op](m)}};
const opts={A,engine,earliest:10,incomingKey:'b',incomingPlan:plan,cands:[B],seed:'a',recentEntries:[]};

test('GrandMix intégré alterne les entrées avant AutoMix et conserve la reprise et la paire',async()=>{
  const recentEntries=[],renders=[];
  for(let i=0;i<4;i++){
    const r=await buildJoinedGrandMixRecovery({...opts,B,base,recentEntries});
    assert.ok(r.ok,r.why);
    const e=r.gm.djEntry;
    assert.ok(e&&e.start>=0&&e.end+r.offset<=plan.preSec+.001);
    assert.notEqual(e.family,recentEntries.at(-1));
    assert.deepEqual(r.gm.cuts,[],'pas de seconde annonce par-dessus le motif');
    assert.match(gmScene(r.gm,e.start+.02),e.family==='loop'?/Boucle/:/Cuts/);
    if(e.family==='combo')assert.match(gmScene(r.gm,e.loopStart+.01),/Boucle/);
    assert.equal(r.metrics.sepCalls,0);assert.ok(r.metrics.peakValid);
    assert.equal(r.L.length,base.buffer.length);
    assert.equal(r.L.at(-1),base.buffer.getChannelData(0).at(-1));
    const delta=r.prefix.L.some((v,j)=>Math.abs(v-A.buffer.getChannelData(0)[j+Math.round((100-r.prefix.duration)*sr)])>.01);
    assert.ok(delta,'modification du vrai PCM avant AutoMix');
    if(i){
      assert.ok(r.prefix.L.some((v,j)=>Math.abs(v-renders.at(-1).prefix.L[j])>.01),'le son change vraiment');
      assert.deepEqual(r.L,renders.at(-1).L,'le passage suivant reste identique');
    }
    recentEntries.push(e.family);renders.push(r);
  }
  assert.ok(recentEntries.includes('combo'));
});

test('GrandMix autonome : pas de doublon avec AutoMix ni de geste sans repères fiables',async()=>{
  const run=incomingPlan=>buildGrandMixRecovery({...opts,incomingPlan,boundary:100,entry:16});
  const safe=await run(plan);
  assert.ok(safe.ok,safe.why);assert.ok(safe.gm.djEntry);
  assert.equal(safe.metrics.sepCalls,0);assert.equal(safe.gm.cuts.length,0);
  assert.ok(safe.gm.djEntry.end<safe.gm.T);
  const existing=await run({...plan,djEntry:{family:'cuts'}});
  assert.equal(existing.ok,false);assert.match(existing.why,/déjà programmée/);
  const native=await run({...plan,align:false});
  assert.ok(native.ok,native.why);
  assert.ok(native.gm.djEntry.beatTimes.every(t=>beats.includes(t+native.gm.w0)));
  assert.deepEqual(native.gm.cuts,[]);
});

test('GrandMix avancé utilise les batteries déjà séparées, deux séparations et relais inchangé',async()=>{
  const chroma=note=>Float32Array.from({length:1200*12},(_,i)=>i%12===note?1:0);
  const handoff=grandMixHandoffEnd(plan);
  let calls=0;
  const worker={async call(m){
    if(m.op==='gmStretch'){
      const L=samples(1800,m.n/sr,m.clipT0);
      return {L,R:L.slice(),i0:0,align:{ok:true,afterMs:0,clockPreserved:true}};
    }
    if(m.op==='gmRender'){
      const withEntry=gmOps.gmRender(m),without=gmOps.gmRender({...m,djEntry:null});
      const end=Math.round((withEntry.djEntry.end-m.clipT0)*sr);
      assert.ok(withEntry.L.some((v,i)=>Math.abs(v-without.L[i])>.01));
      assert.deepEqual(withEntry.L.slice(end),without.L.slice(end));
      return withEntry;
    }
    return gmOps[m.op](m);
  }};
  const r=await buildGrandMix({...opts,engine:worker,rhythmPriority:true,recentVariants:[],handoff,limit:handoff+3,
    separate:async(L,R)=>{calls++;return {drums:{L,R},bass:{L,R}}},
    chroma:new Map([['a',chroma(1)],['b',chroma(6)]])});
  assert.ok(r.ok,r.why);assert.equal(calls,2);assert.equal(r.metrics.sepCalls,2);
  assert.equal(r.gm.variant,'drums');
  assert.ok(r.gm.djEntry.end<=r.gm.melodyRelease.t);
  assert.ok(r.gm.cuts.every(c=>c.t0>=r.gm.djEntry.end));
});

test('GrandMix en demi-tempo utilise les pulsations mesurées, sans les inventer si elles manquent',async()=>{
  const slow=track=>{
    const beats=Array.from({length:75},(_,i)=>i*2);
    const grid={beatBPM:30,pulseBPM:60,pulses:beats.flatMap(t=>[t,t+1]),beats,pulsesPerBar:8,confidence:.85,
      downbeats:beats.filter((_,i)=>!(i%4))};
    return {...track,analysis:{...track.analysis,grid}};
  };
  const a=slow(A),b=slow(B);
  const run=()=>buildGrandMixRecovery({...opts,A:a,cands:[b],entry:16,boundary:100});
  const first=await run();
  assert.ok(first.ok,first.why);
  const times=first.gm.djEntry.beatTimes;
  assert.equal(times[1]-times[0],1);
  assert.equal(first.gm.beat,2,'tempo maître préservé');
  delete a.analysis.grid.pulses;
  const second=await run();
  assert.equal(second.ok,false);assert.ok(second.why);
});

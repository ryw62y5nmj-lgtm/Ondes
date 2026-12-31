import test from 'node:test';
import assert from 'node:assert/strict';
import {applyFixedSweep} from '../engine.js';
import {requiredGestureSequence} from '../dj-fx-plan.js';
import {buildGrandMix, grandMixHandoffEnd, gmOps} from '../grandmix.js';

// Each instrument has its own frequency so the final samples can prove
// which parts actually changed, independently of the UI and gmGains.
const sr=8000, duration=140;
const A={drums:140,bass:60,vocals:340,other:580};
const B={drums:220,bass:80,vocals:460,other:820};
const beats=Array.from({length:duration*2},(_,i)=>i/2);
const analysis={
  grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>!(i%4)),confidence:.95,tempoStatus:'stable'},
  durationSec:duration,sections:[{startBar:0,endBar:70,label:'body'}],
  perBar:{barLUFS:Array(70).fill(-14),activity:Array(70).fill(.65),lowActivity:Array(70).fill(.5)},
  audible:{start:0,end:duration}
};
const plan={exit:{time:100,bar:50},clipStart:96,preSec:4,entry:{time:18,bar:9},Lo:20,T:20,
  barSec:2,beatSec:.5,align:true,aRate:{rA:1},grandMixRequested:true,
  spectralSweep:true,automation:[],rate:{points:[[0,1],[20,1]]}};
applyFixedSweep(plan.automation,[],plan.Lo,'filter-blend');
plan.djSequence=requiredGestureSequence({...plan,beatTimes:beats.slice(0,41),seed:'qa'});
const handoff=grandMixHandoffEnd(plan);
const chroma=note=>Float32Array.from({length:1000*12},(_,i)=>+(i%12===note));
function wave(hz,n){
  const out=new Float32Array(n),drum=hz===A.drums||hz===B.drums;
  for(let i=0;i<sr;i++){
    const hit=drum?1.8*Math.exp(-(i%(sr/2))/(sr*.015)):0;
    out[i]=.06*(1+hit)*Math.sin(2*Math.PI*hz*i/sr);
  }
  for(let i=sr;i<n;i+=sr)out.copyWithin(i,0,sr);
  return out;
}
function track(freq){
  const loop=new Float32Array(sr);
  for(const hz of Object.values(freq))wave(hz,sr).forEach((v,i)=>loop[i]+=v);
  const data=new Float32Array(duration*sr);
  for(let i=0;i<duration;i++)data.set(loop,i*sr);
  return {sampleRate:sr,numberOfChannels:1,length:data.length,getChannelData:()=>data};
}
const original=track(A),donor=track(B);
async function run({history=[],incoming=B,note=1,afterMs=null}={}){
  const calls=[];
  const engine={async call(m){
    // Override alignment only to exercise a specific measured drift.
    if(m.op==='gmStretch'&&afterMs!==null){
      const L=donor.getChannelData(0).slice(0,m.n);
      return {L,R:L.slice(),i0:0,align:{ok:true,afterMs,clockPreserved:true},clicksIn:0};
    }
    return gmOps[m.op](m);
  }};
  const separate=async L=>{
    const freqs=calls.length?A:incoming;
    calls.push(L.length/sr);
    return Object.fromEntries(Object.entries(freqs).map(([role,hz])=>{
      const x=wave(hz,L.length);
      return [role,{L:x,R:x.slice()}];
    }));
  };
  const result=await buildGrandMix({A:{key:'a',analysis,buffer:original},incomingKey:'b',incomingPlan:plan,
    cands:[{key:'b',name:'B',analysis,load:async()=>donor}],earliest:10,handoff,limit:handoff+3.25,
    rhythmPriority:true,recoverVariants:true,allowShort:true,beforeRequired:true,localReserveReady:true,seed:42,originalGrid:analysis.grid,
    recentRemixes:history,recentVariants:history.map(id=>id==='drumSwap'?'drums':'groove'),
    chroma:new Map([['a',chroma(1)],['b',chroma(note)]]),engine,separate});
  assert.equal(result.metrics?.sepCalls??0,calls.length,result.why);
  return {...result,calls};
}

// Measure an integer number of cycles at the centre of each beat.
function amplitude(pcm,start,hz){
  const n=sr/4;
  let x=0,y=0;
  for(let j=0;j<n;j++){
    const angle=2*Math.PI*hz*j/sr;
    x+=pcm[start+j]*Math.cos(angle);
    y+=pcm[start+j]*Math.sin(angle);
  }
  return 2*Math.hypot(x,y)/n;
}
function checkSwap(r,id){
  assert.ok(r.ok,r.why);
  assert.equal(r.gm.remix?.id,id);
  assert.equal(r.calls.length,2);
  assert.ok(r.metrics.peakValid);
  const groove=id==='grooveSwap', from=Math.round(-r.clipT0*sr);
  const yes=[A.vocals,A.other,B.drums,groove?B.bass:A.bass];
  const no=[B.vocals,B.other,A.drums,groove?A.bass:B.bass];
  for(let beat=0;beat<4;beat++){
    const i=from+sr/8+beat*sr/2;
    for(const hz of yes)assert.ok(amplitude(r.L,i,hz)>.035,`${id} beat ${beat} missing ${hz} Hz`);
    for(const hz of no)assert.ok(amplitude(r.L,i,hz)<.001,`${id} beat ${beat} leaking ${hz} Hz`);
  }
  assert.deepEqual(r.L.slice(-sr/2),original.getChannelData(0).slice(r.a0+r.n-sr/2,r.a0+r.n));
}

test('GrandMix switches drums then groove on a compatible pair with the same separation budget',async()=>{
  const first=await run();
  checkSwap(first,'drumSwap');
  const next=await run({history:[first.gm.remix.id]});
  checkSwap(next,'grooveSwap');
  assert.deepEqual(next.calls,first.calls);
});

test('GrandMix keeps the bass of A on clashing keys and abandons a silent donor',async()=>{
  checkSwap(await run({note:6}),'drumSwap');
  const quiet=await run({history:['drumSwap'],incoming:{drums:0,bass:0,vocals:0,other:0}});
  assert.equal(quiet.ok,false);
  assert.equal(quiet.joined,false);
  assert.equal(quiet.calls.length,1);
});

test('GrandMix rejects a measured 48 ms drift before any separation',async()=>{
  const r=await run({history:['drumSwap'],afterMs:48});
  assert.equal(r.ok,false);
  assert.equal(r.joined,false);
  assert.equal(r.calls.length,0);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {grandMixHandoffEnd,grandMixPlaybackWindow,buildGrandMix,gmOps,gmGains,incomingStage} from '../grandmix.js';

const sr=22050;
const beats=Array.from({length:400},(_,i)=>i/2);
const analysis={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>i%4===0),confidence:.9},
  durationSec:200,sections:[{startBar:0,endBar:100,label:'body'}],perBar:{barLUFS:Array(100).fill(-14)},audible:{start:0,end:200}};
const plan={exit:{time:100},clipStart:90,entry:{time:16},Lo:24,barSec:2,align:true,aRate:{rA:1}};
const handoff=grandMixHandoffEnd(plan);
const chroma=note=>Float32Array.from({length:1200*12},(_,i)=>i%12===note?1:0);
const chromaProfile=profile=>Float32Array.from({length:1200*12},(_,i)=>profile[i%12]||0);
const samples=Float32Array.from({length:120*sr},(_,i)=>.1*Math.sin(440*2*Math.PI*i/sr));
const buffer={sampleRate:sr,numberOfChannels:1,length:samples.length,getChannelData:()=>samples};
function setup(note){
 const a={key:'a',analysis,buffer},b={key:'b',name:'B',analysis,load:async()=>buffer};
 return {A:a,earliest:10,maxBars:4,limit:handoff+3,handoff,incomingPlan:plan,incomingKey:'b',cands:[b],
  chroma:new Map([['a',chroma(1)],['b',chroma(note)]])};
}
test('aucune séparation si les deux familles sont harmoniquement incompatibles',async()=>{
 let calls=0;
 const r=await buildGrandMix({...setup(6),incomingMelodyOnly:true,separate:()=>calls++});
 assert.equal(r.ok,false);assert.match(r.why,/accord insuffisant/);assert.equal(calls,0);
});
test('harmonie incompatible : conserve la transition et peut annoncer la batterie seule',async()=>{
 const engine={async call(m){
   if(m.op==='gmStretch')return {L:samples.slice(0,m.n),R:samples.slice(0,m.n),i0:0,align:{ok:true,afterMs:0,clockPreserved:true}};
   return gmOps[m.op](m);
 }};
 const separate=async(L,R)=>({drums:{L,R}});
 const r=await buildGrandMix({...setup(6),engine,separate});
 assert.ok(r.ok,r.why);assert.deepEqual(r.gm.melodyRelease.roles,['drums']);
 assert.deepEqual(r.gm.donors[0].roles,['drums']);
 assert.match(r.gm.donors[0].note,/percussions seules/);
});
test('GrandMix reste visible jusqu’au relais quand il est intégré, sinon avant le raccord seulement',()=>{
 assert.deepEqual(grandMixPlaybackWindow(8,12,20,26,true),{mode:'joined',end:26});
 assert.deepEqual(grandMixPlaybackWindow(8,12,20,26,false),{mode:'preview',end:20});
 assert.equal(grandMixPlaybackWindow(8,20,20,26,false),null);
 assert.equal(grandMixPlaybackWindow(19.8,20,20,26,false),null);
});
test('quatre mesures suffisent pour annoncer B sur un long recouvrement, préambule intact',async()=>{
 let calls=0;
 const engine={async call(m){
   if(m.op==='gmStretch')return {L:samples.slice(0,m.n),R:samples.slice(0,m.n),i0:0,align:{ok:true,afterMs:0,clockPreserved:true}};
   return gmOps[m.op](m);
 }};
 const separate=async(L,R)=>{calls++;return {other:{L,R}}};
 const r=await buildGrandMix({...setup(1),engine,separate});
 assert.ok(r.ok,r.why);assert.equal(calls,2);assert.equal(r.gm.nb,4);
 assert.ok(r.gm.w1>=handoff&&r.gm.w1<plan.exit.time+plan.Lo);
 assert.ok(r.a0/sr<plan.clipStart);
 assert.ok(Math.abs(r.clipT0+r.gm.w0-r.a0/sr)<1/sr);
 assert.deepEqual(r.L.slice(0,sr),samples.slice(r.a0,r.a0+sr));
 assert.deepEqual(r.L.slice(-sr),samples.slice(r.a0+r.n-sr,r.a0+r.n));
});
test('mode mélodie anticipée garde les mélodies malgré une préférence pour batterie et basse',async()=>{
 const engine={async call(m){
   if(m.op==='gmStretch')return {L:samples.slice(0,m.n),R:samples.slice(0,m.n),i0:0,align:{ok:true,afterMs:0,clockPreserved:true}};
   return gmOps[m.op](m);
 }};
 const separate=async(L,R)=>({other:{L,R},drums:{L,R},bass:{L,R},vocals:{L,R}});
 const chromaA=chromaProfile({1:1}),chromaB=chromaProfile({1:1,2:1.2});
 const donorBias=(_donor,role)=>role==='melody'?-1:1;
 const build=async incomingMelodyOnly=>buildGrandMix({...setup(1),engine,separate,donorBias,incomingMelodyOnly,
   chroma:new Map([['a',chromaA],['b',chromaB]])});
 const regular=await build(false),melodyOnly=await build(true);
 assert.deepEqual(regular.gm.melodyRelease.roles,['drums','bass']);
 assert.deepEqual(melodyOnly.gm.melodyRelease.roles,['other']);
 assert.ok(Math.abs(melodyOnly.gm.donors[0].harm-0.598)<0.01);
});
test('le cut et le relais rendent les instruments originaux sans trou de gain',()=>{
 const W={nb:8,beat:.5,bar:2,T:16,beatT:beats.slice(0,33)};
 const gm={v:2,...W,...incomingStage(W,false,14),donors:[{}],melodyRelease:{roles:['drums','bass'],donor:0,t:14,bar:2}};
 for(let t=0;t<16;t+=.01){
  const g=gmGains(gm,t);
  assert.equal(g.A.other,1);assert.equal(g.A.vocals,1);
  for(const k of ['bass','drums'])assert.ok(Math.abs(g.A[k]+g.D[0][k]-1)<1e-8);
 }
 assert.equal(gmGains(gm,7.88).A.drums,1);
 assert.equal(gmGains(gm,15).A.drums,1);
 assert.ok(gmGains(gm,14.25).D[0].drums>gmGains(gm,14.5).D[0].drums);
});

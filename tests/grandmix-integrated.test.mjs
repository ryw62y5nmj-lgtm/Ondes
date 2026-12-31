import {test} from 'node:test';
import assert from 'node:assert/strict';
import {joinedRecoveryPlacement,joinedRecoveryBeats,buildJoinedGrandMixRecovery,gmOps,grandMixHandoffEnd,drumRelay} from '../grandmix.js';
import {planTransition,autoMixContractViolations,buildContinuityMix} from '../engine.js';
import {PEAK_CEILING,estimatedTruePeak} from '../dsp.js';
const song=(id,bpm)=>{
 const duration=180,beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>i*60/bpm);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(90).fill(.15),perBar:{barLUFS:Array(90).fill(-14)},sections:[]};
};
const buffer=(data,sr)=>({getChannelData:()=>data,length:data.length,sampleRate:sr,numberOfChannels:2,duration:data.length/sr});
// Placer les frappes de A sur la vraie rampe mesurée, y compris si le tempo change.
function strikes(n,sr,times,hz){
 const samples=Float32Array.from({length:n},(_,i)=>.06*Math.sin(2*Math.PI*180*i/sr));
 for(const t of times){
  const i=Math.round(t*sr);
  for(let k=0;k<.2*sr&&i+k<n;k++){
   const q=k/sr;
   samples[i+k]+=(.21*Math.sin(2*Math.PI*hz*q)+.15*Math.sin(2*Math.PI*90*q))*Math.exp(-30*q);
  }
 }
 return samples;
}
function checkEntry(r,base){
 assert.ok(r.ok,r.why);
 const {gm,metrics}=r,sr=base.buffer.sampleRate;
 const entry=gm.remix??gm.djEntry;
 assert.ok(gm.localPerformance||gm.localDrums);
 assert.ok(entry&&entry.end>entry.start);
 assert.ok(entry.start>=0&&r.offset+entry.end<=base.plan.preSec+.001);
 assert.equal(gm.placement,'before');
 assert.deepEqual(gm.cuts,[],'aucun cut supplémentaire');
 assert.equal(metrics.sepCalls,0);
 assert.ok(metrics.peakValid);
 assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING*10**(.05/20));
 if(r.prefix)assert.ok(estimatedTruePeak(r.prefix.L,r.prefix.R)<=PEAK_CEILING*10**(.05/20));
 for(const [ch,out] of [r.L,r.R].entries()){
  const dry=base.buffer.getChannelData(ch);
  assert.equal(out.length,dry.length);
  const first=Math.round(base.plan.preSec*sr);
  assert.ok(out.subarray(first).every((v,k)=>v===dry[first+k]),'AutoMix intact dès le début du recouvrement');
 }
}
function checkAudible(out,dry){
 assert.equal(out.length,dry.length);
 let changed=0,delta=0,energy=0;
 for(let i=0;i<dry.length;i++){
  const d=out[i]-dry[i];
  if(Math.abs(d)>.01)changed++;
  delta+=d*d;energy+=dry[i]**2;
 }
 assert.ok(changed>dry.length*.005&&delta>energy*.001,'geste réellement audible sur le préambule');
}
test('GrandMix : le placement est toujours avant, la fenêtre atteint la fin effective d’AutoMix',()=>{
 for(const [a,b] of [[86,93],[120,120],[91.5,180],[80,102]]){
  const A=song('a',a),B=song('b',b),p=planTransition(A,B,'equilibre',{fixedAutoMix:true,grandMix:true,grandMixLongRelay:true}).plans[0];
  assert.deepEqual(autoMixContractViolations(p),[]);
  const before=joinedRecoveryPlacement(p),during=joinedRecoveryPlacement(p,['before']);
  assert.equal(before.mode,'before');assert.ok(before.start<p.preSec);assert.equal(before.end,p.preSec+p.T);
  assert.equal(during.mode,'before');assert.ok(during.start<p.preSec);assert.equal(during.end,before.end);
  for(const w of [before,during]){assert.ok(w.end-w.start<=65);const times=joinedRecoveryBeats(p,A,B,w.start,w.end);assert.ok(times.length>=4);assert.ok(times.every((v,i)=>v>=0&&v<=w.end-w.start&&(!i||v>times[i-1])))}
  assert.ok(Math.abs(grandMixHandoffEnd(p)-(p.exit.time+p.Lo*p.aRate.rA))<1e-8);
  assert.equal(drumRelay(p).end,p.Lo);
 }
});
test('GrandMix sur la rampe 86 → 93 BPM, préambule audible puis AutoMix intact',async()=>{
 const A=song('a',86),B=song('b',93),p=planTransition(A,B,'equilibre',{fixedAutoMix:true,grandMix:true}).plans[0],sr=16000;
 const x=strikes(Math.round((p.preSec+p.T)*sr),sr,joinedRecoveryBeats(p,A,B,0,p.preSec+p.T),1100);
 const y=strikes(sr*180,sr,B.grid.beats,2100);
 const base={plan:p,buffer:buffer(x,sr),resume:21.75},original=x.slice();
 for(const recent of [[],['before']]){
  const attempts=[];
  const engine={call:async m=>{
   assert.equal(m.op,'gmRecovery');assert.ok(m.joined);
   assert.equal(m.L.length,Math.round(p.preSec*sr),'seul le préambule passe au worker');
   assert.ok(m.bL.length<=14*sr+1);
   const result=gmOps[m.op](m);
   attempts.push({drumsOnly:m.drumsOnly,ok:result.ok});
   return result;
  }};
  const r=await buildJoinedGrandMixRecovery({engine,base,A:{analysis:A},B:{analysis:B,buffer:buffer(y,sr),key:'b',idx:1,name:'Signal B'},recent,recentEntries:[],recentRemixes:[]});
  checkEntry(r,base);
  assert.ok(attempts.length>=1&&attempts.length<=2,'une recherche locale supplémentaire au maximum sur ces signaux');
  if(attempts.length===2)assert.deepEqual(attempts[0],{drumsOnly:true,ok:false});
  assert.ok(attempts.at(-1).ok);
  assert.equal(base.resume,21.75);
  assert.ok(x.every((v,i)=>v===original[i]),'réserve non modifiée');
  const at=Math.round(p.preSec*sr);
  checkAudible(r.L.subarray(0,at),x.subarray(0,at));
  assert.equal(r.L[0],x[0]);
 }
});

test('GrandMix conserve le secours AutoMix sans geste inventé en l’absence de grille et d’attaques',async()=>{
 const sr=8000,x=Float32Array.from({length:sr*19},(_,i)=>.14*Math.sin(i*2*Math.PI*180/sr)),y=Float32Array.from({length:sr*30},(_,i)=>.2*Math.sin(i*2*Math.PI*1200/sr));
 const p={continuity:'native',align:false,preSec:1,T:18,Lo:18,beatSec:.5,exit:{time:11},clipStart:10,entry:{time:0},rate:{points:[[0,1],[18,1]]}};
 const dry=x.slice();
 const r=await buildJoinedGrandMixRecovery({engine:{call:async m=>gmOps[m.op](m)},base:{plan:p,buffer:buffer(x,sr)},A:{analysis:{}},B:{analysis:{},buffer:buffer(y,sr),key:'b',idx:1,name:'B'},recentEntries:[],recentRemixes:[]});
 assert.equal(r.ok,false);assert.ok(r.why);
 assert.ok(x.every((v,i)=>v===dry[i]));
});

test('sans rampe, le geste se termine dans le préfixe natif sans modifier un seul échantillon AutoMix',async()=>{
 const sr=8000,duration=60;
 const beats=Array.from({length:121},(_,i)=>i*.5);
 const x=strikes(sr*duration,sr,beats,1100),y=strikes(sr*duration,sr,beats,2100);
 const p={continuity:'native',align:false,preSec:0,T:20,Lo:20,beatSec:.5,exit:{time:30},clipStart:30,entry:{time:0},rate:{points:[[0,1],[20,1]]},gains:{A:1}};
 const base={plan:p,buffer:buffer(x.slice(sr*30,sr*50),sr),resume:20};
 const A={analysis:{},buffer:buffer(x,sr)};
 const r=await buildJoinedGrandMixRecovery({engine:{call:async m=>gmOps[m.op](m)},base,A,B:{analysis:{},buffer:buffer(y,sr),key:'b',idx:1,name:'B'},earliest:10,recentEntries:[],recentRemixes:[]});
 checkEntry(r,base);
 assert.ok(r.offset<0);assert.ok(r.prefix.duration>=3);assert.equal(base.resume,20);
 const raw=x.slice(30*sr-r.prefix.L.length,sr*30);
 checkAudible(r.prefix.L,raw);
 assert.equal(r.prefix.L[0],raw[0]);
 assert.ok(Math.abs(r.gm.T+r.offset-20)<1/sr);
});

test('AutoMix natif varie le balayage, GrandMix traverse une intro muette sans redemander les stems',async()=>{
 const sr=8000,make=n=>{
   const channels=[new Float32Array(n),new Float32Array(n)];
   return {getChannelData:c=>channels[c],length:n,sampleRate:sr,numberOfChannels:2,duration:n/sr};
 };
 const ctx={sampleRate:sr,createBuffer:(c,n)=>make(n)};
 const track=(name,bpm,silence)=>{
   const buf=make(sr*60),analysis=song(name,bpm);
   analysis.audible.end=60;analysis.durationSec=60;
   const L=buf.getChannelData(0);
   for(let i=sr*silence;i<L.length;i++)L[i]=.15*Math.sin(2*Math.PI*i*1100/sr)*Math.exp(-12*(i/sr%(60/bpm)))+.08*Math.sin(2*Math.PI*i*180/sr);
   buf.getChannelData(1).set(L);return {name,analysis,buffer:buf,key:name};
 };
 const A=track('a',91.5,0),B=track('b',180,0);
 const base=buildContinuityMix(ctx,A,B),p=base.plan;
 assert.ok(p.T<21&&p.T>=19&&!p.align);assert.equal(p.djSequence.length,2);
 const second=buildContinuityMix(ctx,A,B,{recentProfiles:['filter-blend|'+p.sweepProfile]});
 assert.notEqual(p.sweepProfile,second.plan.sweepProfile);
 assert.notDeepEqual(p.automation,second.plan.automation);
 const quiet=track('b',180,25),late=buildContinuityMix(ctx,A,quiet);
 assert.ok(late.plan.entry.time>24.97&&late.plan.entry.time<25);
 const gm=await buildJoinedGrandMixRecovery({engine:{call:async m=>gmOps[m.op](m)},base:late,A,B:quiet,recentEntries:[],recentRemixes:[]});
 checkEntry(gm,late);
 assert.ok(gm.gm.donors[0].startSec>=22);
 assert.ok(gm.offset<0);
});

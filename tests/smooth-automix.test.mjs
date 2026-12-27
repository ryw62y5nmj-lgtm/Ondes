import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyFixedSweep,autoMixContractViolations,planTransition,sampleCurve,viewCurve} from '../engine.js';
import {spectralDeck} from '../dsp.js';
const song=(id,bpm,key='8A')=>{
 const duration=180,beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>i*60/bpm);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},key:{camelot:key,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(90).fill(.15),perBar:{barLUFS:Array(90).fill(-14)},sections:[]};
};
test('AutoMix : un seul partage spectral, préparation du sortant même à BPM identiques et 2 gestes',()=>{
 for(const [a,b,key] of [[100.8,102.1,'12A'],[102.1,100.8,'11A'],[191,91.5,'12A'],[191,102.1,'3A'],[120,120,'8A']]){
  const r=planTransition(song('a',a),song('b',b,key),'equilibre',{fixedAutoMix:true,grandMix:true});
  assert.ok(r.ok,r.reason);
  for(const p of r.plans){
   assert.deepEqual(autoMixContractViolations(p),[]);
   const lo=p.automation.find(o=>o.target==='A.lpfHz').points,hi=p.automation.find(o=>o.target==='B.hpfHz').points;
   assert.deepEqual(lo,hi);assert.equal(lo[0].v,9000);assert.equal(lo.at(-1).v,25);
   assert.ok(p.preSec>0&&p.clipStart<p.exit.time);
   assert.ok(p.effects.some(e=>e.type==='exitPrep'&&e.start<0&&e.end===0));
   assert.ok(!p.effects.some(e=>['bass','bassEQ','midSwap'].includes(e.type)));
   assert.ok(!p.automation.some(o=>/\.g(Low|Mid|High)/.test(o.target)));
   for(const side of ['A','B']){const v=viewCurve(p,side,p.T,20);assert.ok(v.every((x,i)=>!i||Math.abs(x-v[i-1])<=.025))}
   const bad={...p,automation:[...p.automation,{target:'A.gLow',points:[{t:0,v:1},{t:p.Lo,v:0}]}]};
   assert.ok(autoMixContractViolations(bad).some(v=>v.includes('unique')));
   assert.ok(autoMixContractViolations({...p,lead:null}).some(v=>v.includes('préparation')));
  }
 }
});
const rms=(arr,sr,t,d=.25)=>Math.sqrt(arr.subarray(Math.round(t*sr),Math.round((t+d)*sr)).reduce((s,v)=>s+v*v,0)/Math.round(sr*d));
test('DSP spectral : masques complémentaires, continuité et niveau',async()=>{
 let reply;globalThis.self={postMessage:m=>reply=m};await import('../engine-worker.js');
 const sr=22050,T=19.5,L=18.5;
 const x=Float32Array.from({length:Math.round(T*sr)},(_,i)=>{const t=i/sr,q=t%.5;return .33*Math.sin(q*2*Math.PI*100)*Math.exp(-18*q)+.07*Math.sin(2*Math.PI*330*t)+.06*Math.sin(2*Math.PI*4000*t)});
 for(const profile of [0,1,2,3,4,5])for(const soft of [false,true]){
  const automation=[],effects=[];applyFixedSweep(automation,effects,L,'filter-blend',profile,soft,.5);
  const cv=(side,unity=false)=>Object.fromEntries(automation.filter(o=>o.target.startsWith(side+'.')&&(!unity||!o.target.endsWith('.gain'))).map(o=>[o.target.slice(2),sampleCurve(o.points,T,200)]));
  const A=spectralDeck(x,x,sr,cv('A'),200,1,'A'),B=spectralDeck(x,x,sr,cv('B'),200,1,'B');
  await self.onmessage({data:{id:1,op:'stems',A,B,sr,Lo:L}});
  assert.ok(reply.ok);assert.ok(reply.report.bassOverlapSec<=.6,JSON.stringify(reply.report));
  assert.ok(rms(A.L,sr,.25)>rms(A.L,sr,L-1));assert.ok(rms(B.L,sr,.25)<rms(B.L,sr,L-1));
  assert.ok(rms(B.L,sr,L+.2)>.98*rms(x,sr,L+.2));
  if(profile===0&&!soft){
   const a=spectralDeck(x,x,sr,cv('A',true),200,1,'A'),b=spectralDeck(x,x,sr,cv('B',true),200,1,'B');
   let err=0;for(let i=0;i<x.length;i++)err=Math.max(err,Math.abs(a.L[i]+b.L[i]-x[i]));assert.ok(err<1e-6,err);
  }
  for(const v of [A.L,B.L]){let last=rms(v,sr,0);for(let t=.5;t<L-.5;t+=.5){const r=rms(v,sr,t);assert.ok(Math.abs(last-r)<.07,JSON.stringify({profile,soft,t,last,r}));last=r}}
 }
});
test('DSP : aigus réellement atténués avant le mélange, graves préservés et raccord continu',()=>{
 const sr=48000,P=6,T=19.5,L=18.5,hz=200,automation=[],effects=[];
 const lead=applyFixedSweep(automation,effects,L,'filter-blend',1,false,.5,{preSec:P});
 const head=sampleCurve(lead.curves[0].points,P,hz),tail=sampleCurve(automation.find(o=>o.target==='A.lpfHz').points,T,hz);
 const cutoff=new Float32Array(P*hz+tail.length);cutoff.set(head.subarray(0,P*hz));cutoff.set(tail,P*hz);
 const cv={lpfHz:cutoff};
 const make=f=>Float32Array.from({length:(P+T)*sr},(_,i)=>.2*Math.sin(2*Math.PI*f*i/sr));
 const high=make(14000),low=make(100);
 const A=spectralDeck(high,low,sr,cv,hz,1,'A',P*sr);
 assert.ok(rms(A.L,sr,P-.5)<.2*rms(high,sr,P-.5),'aigus préalablement retirés');
 assert.ok(rms(A.R,sr,P-.5)>.99*rms(low,sr,P-.5),'graves intacts');
 assert.ok(Math.abs(rms(A.L,sr,P-.3)-rms(A.L,sr,P+.05))<.01);
 assert.ok(Math.abs(A.R[P*sr]-low[P*sr])<.001);
});

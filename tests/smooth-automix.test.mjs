import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyFixedSweep,autoMixContractViolations,planTransition,sampleCurve,viewCurve} from '../engine.js';
import {deckProcess,stemGains} from '../dsp.js';
const song=(id,bpm,key='8A')=>{
 const duration=180,beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>i*60/bpm);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},key:{camelot:key,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(90).fill(.15),perBar:{barLUFS:Array(90).fill(-14)},sections:[]};
};
test('AutoMix : les trois tempos signalés gardent des volumes continus et deux balayages effectifs',()=>{
 for(const [a,b,key] of [[100.8,102.1,'12A'],[102.1,100.8,'11A'],[191,91.5,'12A'],[191,102.1,'3A']]){
  const r=planTransition(song('a',a),song('b',b,key),'equilibre',{fixedAutoMix:true,grandMix:true});
  assert.ok(r.ok,r.reason);
  for(const p of r.plans){
   assert.deepEqual(autoMixContractViolations(p),[]);
   for(const side of ['A','B']){
    const v=viewCurve(p,side,p.T,20);assert.ok(v.every((x,i)=>!i||Math.abs(x-v[i-1])<=.025));
    const q=p.automation.find(o=>o.target===side+(side==='A'?'.lpfHz':'.hpfHz')).points;
    assert.equal(q[0].v,20000);assert.equal(q.at(-1).v,25);assert.ok(q[40].v>q[80].v&&q[80].v>q[120].v);
   }
   const bad={...p,automation:p.automation.map(o=>o.target==='A.gLow'?{...o,points:[{t:0,v:1},{t:8,v:1},{t:8.1,v:0},{t:p.Lo,v:0}]}:o)};
   assert.ok(autoMixContractViolations(bad).some(v=>v.includes('brutal')));
  }
 }
});
test('DSP : les balayages filtrent réellement les deux titres et les pistes IA ne coupent pas la batterie',async()=>{
 let reply;globalThis.self={postMessage:m=>reply=m};await import('../engine-worker.js');
 const sr=22050,T=19.5,L=18.5;
 for(const profile of [0,1,2])for(const soft of [false,true]){
  const automation=[],effects=[];applyFixedSweep(automation,effects,L,'filter-blend',profile,soft,.5);
  const x=Float32Array.from({length:Math.round(T*sr)},(_,i)=>{const t=i/sr,q=t%.5;return .33*Math.sin(q*2*Math.PI*100)*Math.exp(-18*q)+.07*Math.sin(2*Math.PI*330*t)+.06*Math.sin(2*Math.PI*4000*t)});
  const rend=(side)=>{const cv={};for(const o of automation.filter(o=>o.target.startsWith(side+'.')))cv[o.target.slice(2)]=sampleCurve(o.points,T,200);return deckProcess(x,x,sr,cv,200,1,true,[250,2500],false)};
  const A=rend('A'),B=rend('B');await self.onmessage({data:{id:1,op:'stems',A,B,sr,Lo:L}});
  assert.ok(reply.ok);assert.ok(reply.report.bassOverlapSec<=.6,JSON.stringify(reply.report));
  const rms=(arr,t)=>Math.sqrt(arr.subarray(Math.round(t*sr),Math.round((t+.25)*sr)).reduce((s,v)=>s+v*v,0)/Math.round(sr*.25));
  assert.ok(rms(A.L,.25)>rms(A.L,L-1));assert.ok(rms(B.L,.25)<rms(B.L,L-1));
  assert.ok(rms(B.L,L+.2)>.98*rms(x,L+.2));
  // Vérifie l'absence de bascule brutale dans les enveloppes sur signal réel.
  for(const v of [A.L,B.L]){let last=rms(v,0);for(let t=.5;t<L-.5;t+=.5){const r=rms(v,t);assert.ok(Math.abs(last-r)<.045,JSON.stringify({profile,soft,t,last,r}));last=r}}
  for(const side of ['A','B'])for(let t=0;t<L;t+=.05){const g=stemGains({smoothMix:true,Tm:9,r:3},side,t);assert.equal(g.drums,1);assert.equal(g.bass,1);assert.equal(g.other,1)}
 }
});

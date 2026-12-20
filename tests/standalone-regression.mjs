import assert from 'node:assert/strict';
import {buildGrandMix,gmOps} from '../grandmix.js';
// A short track has insufficient room to extend through a handoff, but
// the earlier independent window can be tested before the AutoMix clip.
const beats=Array.from({length:400},(_,i)=>i*.5);
const analysis={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>i%4===0),confidence:.9},durationSec:200,sections:[{startBar:0,endBar:100,label:'body'}],perBar:{barLUFS:Array(100).fill(-14)},audible:{start:0,end:200}};
const logs=[];
const ret=await buildGrandMix({A:{key:'a',analysis,buffer:{sampleRate:22050}},earliest:0,limit:100,handoff:99.9,incomingPlan:{clipStart:90,exit:{time:91}},cands:[],position:()=>0,log:x=>logs.push(x)});
assert.equal(ret.joined,false);
assert.ok(ret.fallbackReason);
assert.ok(ret.why.includes('aucun donneur compatible'));
assert.ok(logs.some(x=>x.includes('autonome')));
const sr=22050,T=8;
const pulses=(off,dur)=>{
  const out=new Float32Array(Math.ceil(sr*dur));
  for(let k=0;k<16;k++){
    const a=Math.round((off+k*.5)*sr);
    for(let i=0;i<Math.round(.045*sr)&&i+a<out.length;i++)out[a+i]=.7*Math.sin(2*Math.PI*140*i/sr)*Math.exp(-120*i/sr)+.3*Math.sin(2*Math.PI*650*i/sr)*Math.exp(-160*i/sr);
  }
  return out;
};
const L=pulses(1.015,11),master=pulses(0,T),map=Array.from({length:17},(_,k)=>[k*.5,1+k*.5]);
const args={sr,L,R:L.slice(),segT0:0,map,tA:0,tB:T,useA:0,useB:T,clipT0:0,n:T*sr,shift:0,oL:master,oR:master.slice(),oOff:0};
const free=gmOps.gmStretch(args),fixed=gmOps.gmStretch({...args,preserveClock:true});
assert.ok(fixed.align.clockPreserved);
assert.ok(Math.abs(fixed.align.beforeMs-fixed.align.afterMs)<.1);
assert.ok(Math.abs(free.align.afterMs)<Math.abs(fixed.align.afterMs));
console.log('Fallback bounded, independent clock exact', {fallback:ret.why,free:free.align,fixed:fixed.align});

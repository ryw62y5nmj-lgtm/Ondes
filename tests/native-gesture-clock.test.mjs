import test from 'node:test';
import assert from 'node:assert/strict';
import {buildContinuityMix} from '../engine.js';

const sr=8000,duration=44;
const ctx={sampleRate:sr,createBuffer(numberOfChannels,length){
  const data=Array.from({length:numberOfChannels},()=>new Float32Array(length));
  return {numberOfChannels,length,sampleRate:sr,duration:length/sr,getChannelData:i=>data[i]};
}};
function track(id,beatBPM,beats){
  const buffer=ctx.createBuffer(1,duration*sr);
  const x=buffer.getChannelData(0);
  for(let i=0;i<x.length;i++)x[i]=.12*Math.sin(2*Math.PI*181*i/sr);
  return {name:id,buffer,analysis:{id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM,beats},key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7}};
}

test('AutoMix natif cale les deux gestes sur A même si le raccord commence entre deux temps',()=>{
  const B=track('b',104,[]);
  for(const drift of [0,.012]){
    const beats=Array.from({length:88},(_,k)=>.24+k*.5+drift*Math.sin(k*.7));
    const {plan,resume}=buildContinuityMix(ctx,track('a',120,beats),B);
    assert.equal(plan.continuity,'native');
    assert.equal(plan.align,false);
    assert.equal(plan.djSequence.length,2);
    assert.ok(beats.every(t=>Math.abs(t-plan.exit.time)>.05));
    for(const g of plan.djSequence){
      for(const dt of [g.start,g.start+g.duration]){
        const t=plan.exit.time+dt;
        const error=Math.min(...beats.map(b=>Math.abs(b-t)));
        assert.ok(error<=1/sr,g.type+' décalé de '+Math.round(1000*error)+' ms');
      }
    }
    assert.equal(resume,plan.entry.time+plan.T);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {ultraOps} from '../ultramix.js';

// Exact translation at 120 BPM. Short isolated drum hits leave plenty of
// silent reference frames while the bass continues through them.
function render({sr,freq,change=false}){
 const bars=change?8:4,pad=.5,duration=2*bars,n=(duration+2*pad)*sr;
 const signal=f=>Float32Array.from({length:n},(_,i)=>f(i/sr));
 const drums=signal(t=>{
  const q=t%.5;
  return q<.055?.32*Math.exp(-q/.018)*Math.sin(2*Math.PI*95*q):0;
 });
 const silent=new Float32Array(n);
 const donor=signal(t=>.1*Math.cos(2*Math.PI*freq*t));
 // Odd whole Hz and a half-second pad put A at its positive maximum
 // on the seam. A changes pitch continuously, never its level or phase.
 const bass=signal(t=>change&&t>=8+pad?
  .1*Math.cos(2*Math.PI*freq*2**(1/12)*(t-8-pad)):
  -.1*Math.cos(2*Math.PI*freq*t));
 const original=Float32Array.from(drums,(x,i)=>x+bass[i]);
 const pack=(...stems)=>stems.flatMap(x=>[x.buffer,x.slice().buffer]);
 const blocks=Array.from({length:bars/4},(_,i)=>{
  const out=Array.from({length:17},(_,j)=>8*i+j/2);
  return {out,donor:'C',warpOut:out,warpSource:out.map(t=>t+pad),roles:['drums','bass']};
 });
 const plan={blocks,donors:[{key:'C'}],start:pad,gestures:[]};
 try{
  ultraOps.ultraInit({bank:{key:'C'},sr,sampleCount:n,offset:0,gain:1,
   stemPCM:pack(drums,donor,silent),blocks});
  const result=ultraOps.ultraChunk({sr,sampleCount:n,plan,offset:0,gainA:1,from:0,to:duration,
   stemPCM:pack(silent,drums,bass,silent),originalPCM:pack(original)});
  return {result,drums,donor,original,padSamples:pad*sr};
 }finally{ultraOps.ultraDispose()}
}

test('UltraMix V4 keeps a steady 55 Hz bass under sparse drums when no time stretch is needed',()=>{
 for(const sr of [4000,44100,48000]){
  const {result,drums,donor,padSamples}=render({sr,freq:55});
  assert.deepEqual(result.resolved[0].roles,['drums','bass']);
  // Ignore both entry and return fades. The middle of the phrase must
  // contain the unaltered donor samples, including between drum hits.
  let error=0;
  for(let i=2*sr;i<6*sr;i++){
   const j=i+padSamples;
   error=Math.max(error,Math.abs(result.L[i]-drums[j]-donor[j]));
  }
  assert.ok(error<1e-5,`${sr} Hz, peak sample error ${error}`);
  assert.equal(result.phase[0].harmony.checkedBars,4);
 }
});

test('UltraMix V4 smooths a late bass veto inside a chunk without moving the next drum attack',()=>{
 const sr=4000,seam=8*sr;
 const {result,original,padSamples}=render({sr,freq:115,change:true});
 assert.deepEqual(result.resolved.map(b=>b.roles),[['drums','bass'],['drums']]);
 assert.deepEqual(result.phase[1].harmony.rejected,['bass']);
 for(const x of [result.L,result.R]){
  const jump=Math.abs(x[seam]-x[seam-1]);
  assert.ok(jump<.01,`bass handoff steps by ${jump}`);
  // A is playing its own bass again. The kick is identical on both
  // sources and must still line up sample for sample after the splice.
  for(let i=seam+Math.round(.02*sr);i<seam+sr;i++)
   assert.ok(Math.abs(x[i]-original[i+padSamples])<1e-5);
 }
});

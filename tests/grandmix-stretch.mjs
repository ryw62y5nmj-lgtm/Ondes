import assert from 'node:assert/strict';
import {gmOps} from '../grandmix.js';
const sr=22050,T=8,donorBpm=128,masterBpm=120,donorBeat=60/donorBpm,masterBeat=60/masterBpm;
const pulses=(beat,off,dur)=>{
  const out=new Float32Array(Math.ceil(sr*dur));
  for(let k=0;k<32;k++){
    const a=Math.round((off+k*beat)*sr);
    for(let i=0;i<Math.round(.045*sr)&&i+a<out.length;i++){
      out[a+i]=.7*Math.sin(2*Math.PI*140*i/sr)*Math.exp(-120*i/sr)+.3*Math.sin(2*Math.PI*650*i/sr)*Math.exp(-160*i/sr);
    }
  }
  return out;
};
const L=pulses(donorBeat,1,11),master=pulses(masterBeat,0,T);
const n=T*sr,map=Array.from({length:17},(_,k)=>[k*masterBeat,1+k*donorBeat]);
const r=gmOps.gmStretch({sr,L,R:L.slice(),segT0:0,map,tA:0,tB:T,useA:0,useB:T,clipT0:0,n,shift:0,oL:master,oR:master.slice(),oOff:0});
assert.equal(r.L.length,n);assert.ok(r.L.every(Number.isFinite));
const err=[];
for(let k=1;k<16;k++){
  const a=Math.round(k*masterBeat*sr),q=Math.round(.07*sr);
  let mx=0,bi=a;for(let i=a-q;i<a+q;i++)if(Math.abs(r.L[i])>mx){mx=Math.abs(r.L[i]);bi=i}
  if(mx>.08)err.push((bi-a)/sr*1000);
}
console.log({matched:err.length,peakOffsetsMs:err.map(x=>+x.toFixed(1)),align:r.align});
assert.ok(err.length>=13);assert.ok(Math.max(...err.map(Math.abs))<35);

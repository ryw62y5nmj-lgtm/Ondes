import test from 'node:test';
import assert from 'node:assert/strict';
import {vocalRelayPlan,vocalRelayAudible,eligibleGrandMixVariants,chooseGrandMixVariant,gmGains,gmOps,incomingStage,GM_VARIANTS} from '../grandmix.js';
const beats=Array.from({length:200},(_,i)=>i*.5+.013*Math.sin(i*.27));
const grid={beats,downbeats:beats.filter((_,i)=>i%4===0),confidence:.9};
const W={w0:beats[40],w1:beats[88],T:beats[88]-beats[40],beat:.5,bar:2,nb:12,beatT:beats.slice(40,89).map(t=>t-beats[40])};
const transition=beats[48],release=8;
const plan=recent=>vocalRelayPlan(W,grid,transition,release,recent);
const gm=v=>({v:2,...W,...incomingStage(W,'vocalRelay',release),variant:'vocalRelay',vocalRelay:v,donors:[{}],cuts:[{t0:v.start,t1:v.downbeat,kind:'vocal-relay'}],melodyRelease:{roles:GM_VARIANTS.vocalRelay,t:release,duration:W.T-release,bar:2}});
test('three non-repeating cuts terminate on measured downbeats, even on a variable grid',()=>{
 const history=[],durations=[],orders=[];
 for(let i=0;i<9;i++){
   const v=plan(history.slice(-6));assert.ok(v);
   assert.ok(grid.downbeats.some(t=>Math.abs(t-(W.w0+v.downbeat))<1e-8));
   assert.ok(W.w0+v.start<transition&&W.w0+v.downbeat<=transition+1e-8);
   assert.notEqual(v.id,history.at(-1));history.push(v.id);
   durations.push(v.beats);orders.push(v.order.join(','));
 }
 assert.equal(new Set(history).size,3);assert.equal(new Set(durations).size,3);assert.equal(new Set(orders).size,3);
 assert.equal(vocalRelayPlan({...W,overlapOnly:true},grid,transition,release),null);
 assert.equal(vocalRelayPlan({...W,beatPhase:1},grid,transition,release),null);
 assert.equal(vocalRelayPlan(W,{...grid,confidence:.3},transition,release),null);
 assert.equal(vocalRelayPlan(W,grid,W.w0+.1,release),null);
});
test('six variants rotate when vocal relay is feasible; no unsafe promotion',()=>{
 const history=[];
 for(let i=0;i<6;i++)history.push(chooseGrandMixVariant({aligned:true,harmonicOk:true,vocalRelayOk:true,history}));
 assert.equal(new Set(history).size,6);
 for(const opts of [{aligned:false,harmonicOk:true},{aligned:true,harmonicOk:false},{aligned:true,harmonicOk:true,wideTempo:true},{aligned:true,harmonicOk:true,melodyOnly:true}]){
   assert.ok(!eligibleGrandMixVariants({...opts,vocalRelayOk:true}).includes('vocalRelay'));
 }
});
test('voice remains constant; accompaniment disappears before measure and comes back in donor order',()=>{
 for(const v of [plan([]),plan(['vocal-court']),plan(['vocal-court','vocal-long'])]){
   const g=gm(v),before=gmGains(g,v.start-.05),cut=gmGains(g,v.downbeat-.03);
   assert.equal(before.A.drums,1);
   assert.equal(cut.A.vocals,1);
   for(const role of GM_VARIANTS.vocalRelay){assert.equal(cut.A[role],0);assert.equal(cut.D[0][role],0);}
   for(const r of v.order){assert.equal(gmGains(g,v.entries[r]-.001).D[0][r],0);assert.ok(gmGains(g,v.entries[r]+.1).D[0][r]>.99);}
   const end=gmGains(g,W.T);assert.equal(end.A.drums,1);assert.equal(end.D[0].drums,0);
 }
});
test('PCM renderer actually isolates voice and adds donor instruments, not donor voice',()=>{
 const sr=8000,len=sr*10,v=plan([]),g=gm(v);
 const signal=(f,a)=>Float32Array.from({length:len},(_,i)=>a*Math.sin(2*Math.PI*f*i/sr));
 const stereo=x=>({L:x,R:x.slice()});
 const a={vocals:stereo(signal(330,.12)),drums:stereo(signal(90,.06)),bass:stereo(signal(55,.05)),other:stereo(signal(650,.03))};
 const d={drums:stereo(signal(110,.05)),bass:stereo(signal(70,.05)),other:stereo(signal(800,.04)),vocals:stereo(signal(1200,.8))};
 // Residual not present in the separated stems must also vanish during the cut.
 const residue=signal(999,.02),original=Float32Array.from(residue,(x,i)=>x+a.vocals.L[i]+a.drums.L[i]+a.bass.L[i]+a.other.L[i]);
 const r=gmOps.gmRender({sr,len,i0:0,clipT0:0,gm:g,A:a,D:[d],oL:original,oR:original,lev:{'0.drums':1,'0.bass':1,'0.other':1}});
 const diff=(f,t0,t1)=>{let max=0;for(let i=Math.ceil(t0*sr);i<Math.floor(t1*sr);i++)max=Math.max(max,Math.abs(r.L[i]-f(i)));return max};
 assert.ok(diff(i=>original[i],0,v.start-.02)<1e-7);
 assert.ok(diff(i=>a.vocals.L[i],v.start+v.edge+.01,v.downbeat-.005)<1e-7);
 assert.ok(diff(i=>a.vocals.L[i]+d.drums.L[i],v.downbeat+.12,v.entries.bass-.01)<1e-7);
 assert.ok(diff(i=>a.vocals.L[i]+d.drums.L[i]+d.bass.L[i]+d.other.L[i],v.entries.other+.12,release-.1)<1e-7);
 assert.ok(vocalRelayAudible(a,{L:original,R:original},sr,v.start,v.downbeat));
 const zero=stereo(new Float32Array(len));assert.equal(vocalRelayAudible({...a,vocals:zero},{L:original,R:original},sr,v.start,v.downbeat),false);
});

import {buildGrandMix,grandMixHandoffEnd,joinedGrandMixWindow} from '../grandmix.js';
test('integrated build uses the same two separation calls and falls back without a vocal',async()=>{
 const sr=8000,beats=Array.from({length:400},(_,i)=>i/2);
 const analysis={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>!(i%4)),confidence:.9},
  durationSec:180,sections:[{startBar:0,endBar:90,label:'body'}],perBar:{barLUFS:Array(90).fill(-14)},audible:{start:0,end:180}};
 const samples=Float32Array.from({length:sr*140},(_,i)=>.16*Math.sin(2*Math.PI*330*i/sr)+.06*Math.sin(2*Math.PI*60*i/sr)+.05*Math.sin(2*Math.PI*110*i/sr)+.04*Math.sin(2*Math.PI*800*i/sr));
 const buffer={sampleRate:sr,numberOfChannels:1,length:samples.length,getChannelData:()=>samples};
 const p={exit:{time:100},clipStart:96,entry:{time:20},Lo:19,barSec:2,beatSec:.5,align:true,aRate:{rA:1},grandMixRequested:true,
  spectralSweep:true,automation:[{target:'B.gain',points:[{t:0,v:0},{t:12,v:1},{t:19,v:1}]},{target:'B.hpfHz',points:[{t:0,v:9000},{t:12,v:25},{t:19,v:25}]}]};
 const handoff=grandMixHandoffEnd(p);
 const w=joinedGrandMixWindow(analysis,analysis,p,{earliest:10,limit:handoff+3,handoff,allowShort:true});
 assert.ok(w.ok,w.why);assert.ok(w.w0<p.exit.time);
 const chroma=Float32Array.from({length:1200*12},(_,i)=>i%12===1?1:0);
 async function build(voice){
  let calls=0;
  const engine={async call(m){if(m.op==='gmStretch')return {L:samples.slice(0,m.n),R:samples.slice(0,m.n),i0:0,align:{ok:true,afterMs:0,clockPreserved:true},clicksIn:0};return gmOps[m.op](m)}};
  const separate=async(L,R)=>{calls++;
   const tone=(f,a)=>{const x=Float32Array.from({length:L.length},(_,i)=>a*Math.sin(2*Math.PI*f*i/sr));return {L:x,R:x.slice()}};
   return {vocals:tone(330,voice?.16:0),drums:tone(110,.05),bass:tone(60,.06),other:tone(800,.04)};
  };
  const r=await buildGrandMix({A:{key:'a',analysis,buffer},cands:[{key:'b',analysis,name:'B',load:async()=>buffer}],incomingKey:'b',incomingPlan:p,
    earliest:10,limit:handoff+3,handoff,allowShort:true,recoverVariants:true,engine,separate,recentVariants:['percussion','drums','groove','melody','hybrid'],chroma:new Map([['a',chroma],['b',chroma]])});
  return {r,calls};
 }
 const a=await build(true);assert.equal(a.r.gm?.variant,'vocalRelay',a.r.why);assert.equal(a.r.gm.vocalChecked,true);assert.ok(a.r.ok,a.r.why);
 const b=await build(false);assert.equal(b.r.gm?.variant,'hybrid',b.r.why);assert.equal(b.r.gm?.vocalRelay,undefined);assert.equal(a.calls,b.calls);assert.equal(a.calls,2);
});

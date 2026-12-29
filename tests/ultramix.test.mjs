import test from 'node:test';
import assert from 'node:assert/strict';
import {ULTRA_STYLES} from '../ultra-arrangement.js';
import {buildLocalUltra,planUltraMix,rankUltraDonors,ultraMetrics,ultraGains,ultraSourceAt,buildUltraMix,ultraOps,ultraPhaseEvidence,recoveryUltraPlans,ULTRA} from '../ultramix.js';
import {mathematicalScore} from '../mathematical-intelligence.js';
import {planUltraGestures,ULTRA_FX,ULTRA_MOVES,ultraSignature} from '../dj-fx-plan.js';
import {placeUltraCue} from '../ultra-performance.js';
import {localPattern} from '../ultra-local.js';
import {PEAK_CEILING} from '../dsp.js';
const analysis=(bpm=120,seconds=180,note='6A')=>{
 const beats=Array.from({length:Math.floor(seconds*bpm/60)},(_,i)=>i*60/bpm),bars=beats.filter((_,i)=>i%4===0),n=bars.length;
 return {durationSec:seconds,audible:{start:0,end:seconds},grid:{beatBPM:bpm,confidence:.95,pulsesPerBar:4,beats,downbeats:bars},key:{camelot:note,conf:.9},perBar:{activity:Array(n).fill(.55),lowActivity:Array(n).fill(.5),barLUFS:Array(n).fill(-14),phraseStrength:bars.map((_,i)=>i%4===0?1:0),spectrum:Array.from({length:n},()=>Array(24).fill(1/24))}};
};
const chroma=note=>Float32Array.from({length:1800*12},(_,i)=>i%12===note?1:0);
const track=(key,bpm=120,seconds=180)=>({key,name:key,analysis:analysis(bpm,seconds)});
const A=track('A'),B=track('B'),C=track('C'),D=track('D');
const opts={earliest:30,exitLimit:155,sr:4000,aChroma:chroma(1),chromas:new Map([['C',chroma(1)],['D',chroma(1)]])};
const plan=(count=2,a=A,cs=[C,D],o={})=>planUltraMix(a,B,rankUltraDonors(a,B,cs),{...opts,count,...o});
test('C/D selection excludes A, B, duplicates, forbidden titles, distant keys and bad clocks; scores documented',()=>{
 const logs=[],bad={...track('E'),noMix:true},far={...track('F'),analysis:analysis(120,180,'12B')},uncertain={...track('G'),analysis:analysis()};uncertain.analysis.grid.confidence=.1;
 const r=rankUltraDonors(A,B,[A,B,C,{...C},D,bad,far,uncertain],{recent:['C'],log:s=>logs.push(s)});
 assert.deepEqual(r.map(x=>x.track.key),['D','C']);assert.ok(logs.some(t=>t.includes('identité A/B')));assert.ok(logs.some(t=>t.includes('sans mix')));assert.ok(logs.some(t=>t.includes('tonalité éloignée')));assert.ok(logs.some(t=>t.includes('grille insuffisante')));
});
test('individual scoring criteria change the ranking, and missing evidence remains omitted',()=>{
 const reference=analysis(),base=ultraMetrics(reference,analysis(),{factor:1,key:'C'});
 const cases={
  rhythm:ultraMetrics(reference,analysis(135),{factor:1}),
  harmony:ultraMetrics(reference,analysis(120,180,'7A'),{factor:1}),
  collision:ultraMetrics(reference,{...reference,perBar:{...reference.perBar,activity:[.95],lowActivity:[.95]}},{factor:1}),
  energy:ultraMetrics(reference,{...reference,perBar:{...reference.perBar,barLUFS:[-28]}},{factor:1}),
  spectrum:ultraMetrics({...reference,perBar:{...reference.perBar,spectrum:[Array.from({length:24},(_,i)=>i===0?1:0)]}},{...reference,perBar:{...reference.perBar,spectrum:[Array.from({length:24},(_,i)=>i===23?1:0)]}},{factor:1}),
  diversity:ultraMetrics(reference,analysis(),{factor:1,key:'C',history:['C']})
 };
 for(const [k,v] of Object.entries(cases)){assert.notEqual(base[k],v[k],k);assert.notEqual(mathematicalScore(base).score,mathematicalScore({...base,[k]:v[k]}).score,k)}
 assert.equal(ultraMetrics({grid:reference.grid},{grid:reference.grid}).energy,undefined);
});
test('placement, exact native A return, two donors, cloud budget and exclusive bass/voice',()=>{
 const p=plan();assert.ok(p.ok,p.why);assert.equal(p.donors.length,2);assert.ok(p.T>=60&&p.T<=90);
 assert.ok(A.analysis.grid.downbeats.includes(p.start));assert.ok(A.analysis.grid.downbeats.includes(p.end));assert.equal(p.resume,p.end);assert.equal(ultraSourceAt(p,p.T),p.end);
 assert.ok(p.start>=30&&p.end<=155-ULTRA.margin);assert.ok(p.cloudCalls<=5&&p.requestSec<=120);
 assert.ok(p.phrases.every(x=>[4,8,16].includes(x.barCount)));assert.equal(p.phrases.reduce((n,x)=>n+x.barCount,0),p.barCount);assert.ok(p.blocks.every(b=>['C','D'].includes(b.donor)));assert.ok(p.donors.some(d=>d.variantCount===2));assert.equal(new Set(p.blocks.map(b=>b.donor)).size,2);
 for(let t=0;t<=p.T;t+=.037){const {a,d}=ultraGains(p,t);assert.equal(a.vocals,1);assert.equal(d.vocals,0);assert.ok(a.bass*d.bass<1e-10)}
 assert.deepEqual(ultraGains(p,0).a,{vocals:1,drums:1,bass:1,other:1});assert.deepEqual(ultraGains(p,p.T).a,ultraGains(p,0).a);
});
test('octaves, partial windows, strict measured harmony and no B in planner',()=>{
 for(const [a,b,factor] of [[80,150,2],[150,80,.5]]){
  const c=track('C',b,240),p=plan(1,track('A',a,240),[c],{exitLimit:210});assert.ok(p.ok,p.why);assert.equal(p.donors[0].factor,factor);
  assert.ok(p.blocks.every(block=>block.warpSource.length===16*factor+1));
 }
 assert.equal(plan(1,A,[B]).ok,false);
 assert.equal(plan(1,A,[C],{exitLimit:65}).ok,false);
 assert.equal(plan(1,A,[C],{chromas:new Map([['C',chroma(6)]])}).ok,false);
 assert.ok(plan(1,A,[C],{exitLimit:85}).T<60);
});
test('gestures follow multiple measured beat positions, bounded and non-repeating, with intensity changing choices',()=>{
 const p=plan();assert.ok(p.ok);assert.ok(p.gestures.length>=4&&p.gestures.length<=8);
 for(const g of p.gestures){assert.equal(g.side,'instrumental');assert.ok(p.blocks.some(b=>b.out[g.last]===g.end&&b.out[g.first]===g.start));assert.ok(Math.abs(g.start+g.duration-g.end)<1e-8)}
 assert.ok(new Set(p.gestures.map(g=>g.last)).size>=3);
 const history=p.gestures.map(g=>g.type),next=planUltraGestures({blocks:p.blocks,history,seed:'C|D'});
 assert.ok(next.every(g=>g.type!==history.at(-1)));assert.equal(new Set(next.map(g=>g.type)).size,next.length);
 const quiet=planUltraGestures({blocks:p.blocks.map(b=>({...b,metrics:{intensity:.1,energy:1}})),seed:'C|D'});
 assert.ok(quiet.every(g=>g.depth===.58&&!['scratch','spinback','brake'].includes(g.type)));
});
test('one distinct motif does not imply drift, repeated displaced windows do',()=>{
 const beats=Array.from({length:17},(_,i)=>.5+i*.5),sr=4000;
 const audio=(shifts)=>Int32Array.from(beats.slice(0,-1).map((t,i)=>Math.round((t+shifts[Math.floor(i/4)])*sr)));
 assert.ok(ultraPhaseEvidence(audio([0,.075,0,0]),beats,sr).valid);
 assert.equal(ultraPhaseEvidence(audio([.075,.075,0,0]),beats,sr).valid,false);
 assert.equal(ultraPhaseEvidence(new Int32Array(0),beats,sr).valid,false);
});
function fixture(){
 const sr=4000,secs=180,reads=[],calls=[];
 const make=(key,f)=>{
  const t=track(key),x=Float32Array.from({length:sr*secs},(_,i)=>{
   const q=i%(sr/2),pulse=q<sr*.055?.32*Math.exp(-q/(sr*.018))*Math.sin(2*Math.PI*95*q/sr):0;
   return .04*Math.sin(2*Math.PI*f*i/sr)+.025*Math.sin(2*Math.PI*173*i/sr)+pulse;
  });
  const buf={length:x.length,duration:secs,sampleRate:sr,numberOfChannels:1,getChannelData:()=>x};
  return {...t,load:async()=>{reads.push(key);return buf},buffer:buf,x};
 };
 const a=make('A',330),c=make('C',350),d=make('D',390);
 const b={key:'B',get buffer(){throw Error('B must never be read')},get analysis(){throw Error('B must never be analysed')}};
 const sep=async(L,R,sr)=>{calls.push(L.length/sr);return Object.fromEntries(Object.entries({vocals:.35,drums:.25,bass:.25,other:.15}).map(([k,g])=>[k,{L:Float32Array.from(L,x=>x*g),R:Float32Array.from(R,x=>x*g)}]))};
 const build={A:a,B:b,candidates:[c,d,b],engine:{call:async m=>ultraOps[m.op](m)},separate:sep,earliest:30,exitLimit:155,chroma:new Map([['A',chroma(1)],['C',chroma(1)],['D',chroma(1)]])};
 return {a,c,d,b,build,calls,reads};
}
test('real DSP renders A+C+D and exact sample joins to A; B is never read',async()=>{
 const h=fixture(); // B can be supplied as an adversarial duplicate: identity exclusion must happen before any analysis.
 const r=await buildUltraMix(h.build);assert.ok(r.ok,r.why);assert.equal(r.plan.donors.length,2);
 assert.ok(r.metrics.cloudCalls<=5&&r.metrics.requestSec<=120);assert.ok(h.calls.every(t=>t<=30));assert.equal(r.metrics.phase.length,r.plan.blocks.length);
 assert.ok(r.metrics.peak<=PEAK_CEILING*1.006);
 const sr=4000,s=Math.round(r.plan.start*sr),e=Math.round(r.plan.resume*sr);
 assert.equal(r.L.length,e-s);assert.deepEqual(r.L.slice(0,200),h.a.x.slice(s,s+200));assert.deepEqual(r.L.slice(-200),h.a.x.slice(e-200,e));
});
test('failed second bank falls back to one donor within the same request budget; no candidates uses no cloud',async()=>{
 const h=fixture(),sep=h.build.separate;let attempts=0;
 const r=await buildUltraMix({...h.build,separate:async(...a)=>{if(++attempts===2)throw Error('D unavailable');return sep(...a)}});
 assert.ok(r.ok,r.why);assert.equal(r.plan.donors.length,1);assert.ok(attempts<=5);
 const before=attempts,none=await buildUltraMix({...h.build,candidates:[],separate:async()=>{attempts++;throw Error('unexpected')}});
 assert.equal(none.ok,false);assert.equal(attempts,before);
});
test('abort does not request further cloud windows and disposes banks',async()=>{
 const h=fixture();let abort=false,calls=0,disposed=false;
 await assert.rejects(buildUltraMix({...h.build,cancelled:()=>abort,separate:async(...a)=>{calls++;abort=true;return h.build.separate(...a)},engine:{call:async m=>{if(m.op==='ultraDispose')disposed=true;return ultraOps[m.op](m)}}}),/UltraMix remplacé/);
 assert.equal(calls,1);assert.ok(disposed);
});

test('donor vocal PCM has no effect on the actual render',async()=>{
 const h=fixture(),base=await buildUltraMix(h.build);assert.ok(base.ok,base.why);
 let count=0;const r=await buildUltraMix({...h.build,separate:async(...a)=>{
  const stems=await h.build.separate(...a);if(++count<=base.plan.donors.length){stems.vocals.L.fill(.9);stems.vocals.R.fill(-.9)}return stems;
 }});
 assert.ok(r.ok,r.why);assert.deepEqual(r.L,base.L);assert.deepEqual(r.R,base.R);
});
test('worker transfer ownership: only donor instruments reach init, native A buffers are not detached',async()=>{
 const h=fixture();h.build.separate.ownsBuffers=true;let inits=0,transfers=0;
 const r=await buildUltraMix({...h.build,engine:{call:async(m,tr=[])=>{
  if(m.op==='ultraInit'){inits++;assert.equal(m.stemPCM.length,6);assert.ok(m.stemPCM.every(b=>b instanceof ArrayBuffer&&b.byteLength===m.sampleCount*4));assert.equal(m.originalPCM,undefined);assert.equal(tr.length,6)}
  if(m.op==='ultraChunk'){transfers++;assert.equal(tr.length,10)}
  return ultraOps[m.op](structuredClone(m,{transfer:tr}));
 }}});
 assert.ok(r.ok,r.why);assert.equal(inits,r.plan.donors.length);assert.equal(transfers,r.plan.chunks.length);assert.equal(h.a.x.length,4000*180);
});

test('Safari input transport: exact buffers survive cloning, no donor audio is requested again',async()=>{
 const h=fixture();h.build.separate.ownsBuffers=true;let init=0,chunks=0;
 const r=await buildUltraMix({...h.build,copyTransport:true,engine:{call:async(m,tr=[])=>{
  if(m.op==='ultraInit'||m.op==='ultraChunk'){
   assert.equal(tr.length,0);assert.ok(m.stemPCM.every(b=>b instanceof ArrayBuffer&&b.byteLength===m.sampleCount*4));
   if(m.op==='ultraInit')init++;else chunks++;
  }
  return ultraOps[m.op](structuredClone(m,{transfer:tr}));
 }}});
 assert.ok(r.ok,r.why);assert.equal(init,r.plan.donors.length);assert.equal(chunks,r.plan.chunks.length);assert.equal(h.calls.length,init+chunks);
});
test('invalid worker bank reports the affected role and expected bytes, never a stack trace',()=>{
 const pcm=Array.from({length:6},()=>new ArrayBuffer(16));pcm[3]=new ArrayBuffer(12);
 assert.throws(()=>ultraOps.ultraInit({stemPCM:pcm,sampleCount:4}),/Pistes donneur : bass incomplet.*attendu 16/);
});
test('real worker message protocol transports banks and chunks and returns clean errors',async()=>{
 const {Worker}=await import('node:worker_threads');
 const url=new URL('../engine-worker.js',import.meta.url).href;
 const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(`
 import {parentPort} from 'node:worker_threads';
 globalThis.self={postMessage:(data,transfer=[])=>parentPort.postMessage(data,transfer)};
 await import(${JSON.stringify(url)});
 parentPort.on('message', data=>self.onmessage({data}));
 `)),{type:'module'});
 let id=0;
 const call=(m,tr=[])=>new Promise((resolve,reject)=>{
  const current=++id;
  const receive=r=>{if(r.id!==current)return;worker.off('message',receive);r.ok?resolve(r):reject(new Error(r.error))};
  worker.on('message',receive);worker.postMessage({...m,id:current},tr);
 });
 try{
  await assert.rejects(call({op:'ultraInit',stemPCM:Array.from({length:6},()=>new ArrayBuffer(4)),sampleCount:2}),e=>e.message==='Pistes donneur : drums incomplet (4 / 4 octets, attendu 8)');
  const sr=8000,mono=Float32Array.from({length:24*sr},(_,i)=>{const q=(i/sr)%.5;return q<.05?.4*Math.exp(-q/.018)*Math.sin(2*Math.PI*100*q):0});
  const grid=await call({op:'ultraRecoverGrid',pcm:mono.buffer,sr,offset:10,bpm:120,priorDownbeats:[],meterKnown:false},[mono.buffer]);
  assert.ok(grid.grid?.verifiedCells>=2);assert.equal(mono.byteLength,0);
  const h=fixture();h.build.separate.ownsBuffers=true;
  const r=await buildUltraMix({...h.build,copyTransport:true,engine:{call}});
  assert.ok(r.ok,r.why);assert.equal(r.metrics.phase.length,r.plan.blocks.length);
 }finally{await worker.terminate()}
});

test('recovery reuses exact previously separated bank even outside ranked top slots; remaining 1 call permits a short native phrase',()=>{
 const original=plan(2);assert.ok(original.ok,original.why);
 const retained={...original.donors[0],from:120,to:128,variantCount:1};
 const row=rankUltraDonors(A,B,[C,D]);
 const r=recoveryUltraPlans(A,row,retained,original,{...opts,budget:{calls:1,sec:11}});
 assert.ok(r.plans.length,r.why);
 const p=r.plans[0];
 assert.equal(p.donors[0].from,120);assert.equal(p.donors[0].to,128);assert.equal(p.cloudCalls,1);
 assert.equal(p.barCount,4);assert.ok(p.T<ULTRA.shortMinSec);assert.ok(p.requestSec<=11);
 assert.ok(A.analysis.grid.downbeats.includes(p.start));assert.ok(A.analysis.grid.downbeats.includes(p.resume));assert.ok(p.end<=opts.exitLimit-ULTRA.margin);
 const no=recoveryUltraPlans(A,row,retained,original,{...opts,budget:{calls:0,sec:120}});
 assert.equal(no.plans.length,0);assert.match(no.why,/budget/);
 const incompatible=recoveryUltraPlans(A,row,retained,original,{...opts,chromas:new Map([[retained.key,chroma(6)]]),budget:{calls:1,sec:11}});
 assert.equal(incompatible.plans.length,0);assert.match(incompatible.why,/harmonie/);
});
test('failed D and failed long revalidation: shorten A+C, no repeat donor separation, no B, exact return',async()=>{
 const h=fixture(),sep=h.build.separate;let attempts=0,validated=[];
 const r=await buildUltraMix({...h.build,separate:async(...a)=>{if(++attempts===2)throw Error('D refusé');return sep(...a)},engine:{call:async m=>{
  if(m.op==='ultraValidate'){validated.push(m.blocks.length);if(m.blocks.length>2)throw Error('calage donneur non confirmé')}
  return ultraOps[m.op](m);
 }}});
 assert.ok(r.ok,r.why);assert.equal(r.plan.donors.length,1);assert.ok(r.plan.recovery);assert.ok(r.plan.barCount<=8);
 assert.ok(validated[0]>2);assert.ok(validated.at(-1)<=2);
 assert.equal(attempts,2+r.plan.chunks.length);assert.equal(r.metrics.cloudCalls,attempts);assert.ok(r.metrics.requestSec<=120);
 const e=Math.round(r.plan.resume*4000);assert.deepEqual(r.L.slice(-200),h.a.x.slice(e-200,e));
});
test('71.5 BPM: recovery uses a real four-bar phrase under the remaining single-request budget',()=>{
 const a=track('A',71.5,240),c=track('C',71.5,240),b=track('B',92.9,240);
 const ranks=rankUltraDonors(a,b,[c]),x=16*60/71.5;
 const retained={key:'C',name:'C',from:x,to:2*x,cost:x+2*ULTRA.pad,factor:1,variantCount:1};
 const chromas=new Map([['C',chroma(1)]]);
 const r=recoveryUltraPlans(a,ranks,retained,{start:60,end:120},{earliest:30,exitLimit:155,sr:48000,aChroma:chroma(1),chromas,budget:{calls:1,sec:16}});
 assert.ok(r.plans.length,r.why);const p=r.plans[0];
 assert.equal(p.barCount,4);assert.ok(Math.abs(p.T-x)<1e-8);assert.ok(p.requestSec<=16);
 assert.equal(p.cloudCalls,1);assert.equal(p.donors[0].key,'C');
});
test('quiet or silent donor bass keeps original A bass at unity and does not invalidate the full UltraMix',async()=>{
 const render=async value=>{
  const h=fixture();let calls=0;
  const r=await buildUltraMix({...h.build,separate:async(...a)=>{
   const stems=await h.build.separate(...a);
   if(++calls<=2){stems.bass.L.fill(value);stems.bass.R.fill(-value)}
   return stems;
  }});
  assert.ok(r.ok,r.why);assert.equal(r.plan.donors.length,2);
  assert.equal(calls,2+r.plan.chunks.length);assert.equal(r.metrics.cloudCalls,calls);
  const held=r.plan.blocks.filter(b=>b.heldRoles?.includes('bass'));assert.ok(held.length);
  for(const b of held){assert.ok(!b.roles.includes('bass'));assert.ok(b.roles.includes('drums'));const g=ultraGains(r.plan,(b.out[0]+b.out.at(-1))/2);assert.equal(g.a.bass,1);assert.equal(g.d.bass,0)}
  assert.equal(r.metrics.phase.length,r.plan.blocks.length);assert.ok(r.metrics.peak<=PEAK_CEILING*1.006);
  return {r,h};
 };
 const zero=await render(0),quiet=await render(.0005);
 assert.deepEqual(zero.r.L,quiet.r.L);assert.deepEqual(zero.r.R,quiet.r.R);
 const end=Math.round(zero.r.plan.resume*4000);assert.deepEqual(zero.r.L.slice(-200),zero.h.a.x.slice(end-200,end));
});
test('silent melodic donor and bass preserve A instruments; drums alone still make a verified mix',async()=>{
 const h=fixture();let calls=0;
 const r=await buildUltraMix({...h.build,separate:async(...a)=>{
  const stems=await h.build.separate(...a);
  if(++calls<=2)for(const k of ['bass','other']){stems[k].L.fill(0);stems[k].R.fill(0)}
  return stems;
 }});
 assert.ok(r.ok,r.why);
 assert.ok(r.plan.blocks.every(b=>b.roles.length===1&&b.roles[0]==='drums'));
 for(const b of r.plan.blocks){const g=ultraGains(r.plan,(b.out[0]+b.out.at(-1))/2);assert.equal(g.a.bass,1);assert.equal(g.a.other,1);assert.equal(g.d.bass,0);assert.equal(g.d.other,0)}
 assert.equal(calls,2+r.plan.chunks.length);
});
test('silent drums do not bypass the phase check or request A separation',async()=>{
 const h=fixture();let calls=0;
 const r=await buildUltraMix({...h.build,separate:async(...a)=>{
  const stems=await h.build.separate(...a);calls++;stems.drums.L.fill(0);stems.drums.R.fill(0);return stems;
 }});
 assert.equal(r.ok,false);assert.match(r.why,/batterie donneur inaudible/);assert.equal(calls,2);
});
test('donor bass above absolute floor but too quiet relative to A is removed before attenuating A',async()=>{
 const h=fixture();let calls=0;
 const r=await buildUltraMix({...h.build,separate:async(...a)=>{
  const stems=await h.build.separate(...a);
  if(++calls<=2){stems.bass.L.fill(.003);stems.bass.R.fill(.003)}
  else{stems.bass.L.fill(.08);stems.bass.R.fill(.08)}
  return stems;
 }});
 assert.ok(r.ok,r.why);const held=r.plan.blocks.filter(b=>b.heldRoles?.includes('bass'));assert.ok(held.length);
 for(const b of held){const g=ultraGains(r.plan,(b.out[0]+b.out.at(-1))/2);assert.equal(g.a.bass,1);assert.equal(g.d.bass,0)}
});

test('no pendulum: drums remain fully transferred across every internal four-bar boundary',()=>{
 const p=plan();assert.ok(p.ok,p.why);
 for(const b of p.blocks.slice(1)){
  const t=b.out[0];
  for(const delta of [-.4,-.01,0,.01,.4]){
   const g=ultraGains(p,t+delta);assert.equal(g.a.drums,0);assert.equal(g.d.drums,1);
   assert.equal(g.a.vocals,1);assert.equal(g.d.vocals,0);
  }
 }
 assert.equal(ultraGains(p,0).a.drums,1);assert.equal(ultraGains(p,p.T).a.drums,1);
});
test('attack clock corrects a consistent phase error and ignores one displaced motif',async()=>{
 const {ultraAttackClock}=await import('../ultramix.js');
 const sr=48000,beats=Array.from({length:17},(_,i)=>.65+i*.5);
 const ons=Int32Array.from(beats.slice(0,-1).map((t,i)=>Math.round((t+.057+(i>=4&&i<8?-.07:0))*sr)));
 const c=ultraAttackClock(ons,beats,sr);assert.ok(c);assert.ok(Math.abs(c.at(5)-57)<3);
 const unstable=Int32Array.from(beats.slice(0,-1).map((t,i)=>Math.round((t+[-.08,.07,-.04,.04][Math.floor(i/4)])*sr)));
 assert.equal(ultraAttackClock(unstable,beats,sr),null);
});
test('actual unequal BPM and independent beat offsets are corrected in the rendered drum stems',async()=>{
 const h=fixture(),sr=4000,secs=180;
 const make=(key,bpm,delay)=>{
  const t=track(key,bpm,secs),period=60/bpm;
  const x=Float32Array.from({length:sr*secs},(_,i)=>{
   const q=((i/sr-delay)%period+period)%period;
   return .022*Math.sin(2*Math.PI*180*i/sr)+(q<.052?.45*Math.exp(-q/.016)*Math.sin(2*Math.PI*105*q):0);
  });
  const buffer={length:x.length,duration:secs,sampleRate:sr,numberOfChannels:1,getChannelData:()=>x};
  return {...t,buffer,load:async()=>buffer,x};
 };
 const a=make('A',120,.032),c=make('C',108,-.038);
 const r=await buildUltraMix({...h.build,A:a,candidates:[c],
  chroma:new Map([['A',chroma(1)],['C',chroma(1)]])});
 assert.ok(r.ok,r.why);assert.ok(r.metrics.phase.length);
 for(const x of r.metrics.phase)assert.ok(Math.abs(x.native.center-x.warped.center)<=18);
 assert.ok(r.plan.blocks.every(b=>Math.abs((b.warpSource[1]-b.warpSource[0])/(b.warpOut[1]-b.warpOut[0])-120/108)<.001)); // source-time per output-time is 120/108
 // D has its own BPM and a third attack offset. Its phase proof cannot
 // be inherited from C even when the two play on the same downbeat.
 const d=make('D',126,.020);
 const duo=await buildUltraMix({...h.build,A:a,candidates:[c,d],prefs:{style:'mashup'}});
 assert.ok(duo.ok,duo.why);assert.ok(duo.plan.combinedSec>=16);
 for(const x of duo.metrics.phase.filter(x=>x.layer)){
  assert.notEqual(x.donor,x.layer.donor);
  for(const entry of [x,x.layer])assert.ok(Math.abs(entry.native.center-entry.warped.center)<=18);
 }
});
test('arrangement does not deliberately restore all native instruments during the middle of UltraMix',()=>{
 const p=plan();assert.ok(p.ok,p.why);
 assert.ok(p.blocks.every(b=>b.roles.includes('drums')));
 assert.equal(p.style,'mashup');
 assert.ok(p.blocks.some(b=>b.scene==='respiration'&&!b.roles.includes('bass')));
 assert.ok(p.blocks.some(b=>b.scene==='relance'&&b.roles.includes('bass')&&b.roles.includes('other')));
 assert.deepEqual(p.blocks.at(-1).roles,['drums']);
 assert.equal(p.blocks[0].donor,p.blocks[1].donor);
 for(const [i,b] of p.blocks.entries()){
  if(!i)continue;
  const t=b.out[0],expected=Number(b.roles.includes('other')&&p.blocks[i-1].roles.includes('other'));
  for(const delta of [-.02,.02])assert.ok(Math.abs(ultraGains(p,t+delta).d.other-expected)<.01);
 }
});

test('incompatible harmony falls back to actual verified drums only, no donor voice bass or melody',async()=>{
 const h=fixture();h.c.analysis.key={camelot:'12B',conf:.95};
 const r=await buildUltraMix({...h.build,candidates:[h.c],chroma:new Map([['A',chroma(1)],['C',chroma(6)]])});
 assert.ok(r.ok,r.why);assert.ok(r.plan.blocks.every(b=>b.roles.join(',')==='drums'));
 assert.equal(r.plan.donors.length,1);assert.equal(r.metrics.phase.length,r.plan.blocks.length);
 assert.ok(r.metrics.cloudCalls<=ULTRA.maxCalls&&r.metrics.requestSec<=ULTRA.maxCloudSec);
 for(const b of r.plan.blocks){const g=ultraGains(r.plan,(b.out[0]+b.out.at(-1))/2);assert.equal(g.a.bass,1);assert.equal(g.a.other,1);assert.equal(g.d.bass,0);assert.equal(g.d.other,0)}
});
test('one rejected phrase does not destroy verified neighbours and native fallback is sample-exact',async()=>{
 const h=fixture();let rejected;
 const r=await buildUltraMix({...h.build,engine:{call:async m=>{
  const result=ultraOps[m.op](m);
  if(m.op==='ultraInit'&&rejected===undefined&&result.resolved.length>1){
   const x=result.resolved[0];rejected=x.start;
   x.roles=[];x.reason='calage donneur non confirmé';
  }
  return result;
 }}});
 assert.ok(r.ok,r.why);assert.notEqual(rejected,undefined);
 const b=r.plan.blocks.find(b=>b.out[0]===rejected);assert.equal(b.roles.length,0);
 assert.equal(r.metrics.phase.length,r.plan.blocks.filter(b=>b.roles.length).length);
 assert.ok(r.plan.verifiedSec<r.plan.T&&r.plan.verifiedSec>0);
 const start=Math.round((r.plan.start+b.out[0]+.5)*4000),end=Math.round((r.plan.start+b.out.at(-1)-.5)*4000),off=Math.round(r.plan.start*4000);
 assert.deepEqual(r.L.slice(start-off,end-off),h.a.x.slice(start,end));
 assert.ok(r.plan.gestures.every(g=>g.start>=b.out.at(-1)||g.end<=b.out[0]));
});
test('if both first donors fail, an unused compatible donor can recover without increasing the budget',async()=>{
 const h=fixture(),e={...h.c,key:'E',name:'E'},sep=h.build.separate;let calls=0;
 const r=await buildUltraMix({...h.build,candidates:[h.c,h.d,e],chroma:new Map([['A',chroma(1)],['C',chroma(1)],['D',chroma(1)],['E',chroma(1)]]),
  separate:async(...a)=>{const stems=await sep(...a);if(++calls<=2){stems.drums.L.fill(0);stems.drums.R.fill(0)}return stems}});
 assert.ok(r.ok,r.why);assert.equal(r.plan.donors[0].key,'E');
 assert.ok(calls<=ULTRA.maxCalls&&r.metrics.requestSec<=ULTRA.maxCloudSec);
});
test('provisional grid gets a rhythm-only chance, but actual attacks still must validate',async()=>{
 const h=fixture();h.a.analysis.grid.confidence=.48;h.c.analysis.grid.confidence=.48;
 const r=await buildUltraMix({...h.build,candidates:[h.c]});assert.ok(r.ok,r.why);
 assert.ok(r.plan.blocks.every(b=>b.roles.join(',')==='drums'));assert.ok(r.metrics.phase.length);
 h.a.analysis.grid.confidence=.1;
 const recovered=await buildUltraMix({...h.build,candidates:[h.c]});assert.ok(recovered.ok,recovered.why);assert.ok(recovered.plan.blocks.every(b=>b.roles.join(',')==='drums'));assert.equal(h.a.analysis.grid.confidence,.1);
});
test('native quiet passage is not an artificial hole; a newly created silence is refused',()=>{
 const sr=4000,n=sr*4,L=Float32Array.from({length:n},(_,i)=>i>=sr&&i<2*sr?0:.1*Math.sin(2*Math.PI*180*i/sr)),R=L.slice();
 const nativeHead={L:L.slice(0,480),R:R.slice(0,480)},nativeTail={L:L.slice(-480),R:R.slice(-480)};
 const base={sr,nativeHead,nativeTail,nativeRms:[.0707,0,.0707,.0707],clickRef:100};
 assert.equal(ultraOps.ultraVerify({...base,L:L.slice(),R:R.slice()}).valid,true);
 L.fill(0,2*sr,3*sr);R.fill(0,2*sr,3*sr);
 assert.equal(ultraOps.ultraVerify({...base,L,R}).valid,false);
});
test('a locally unconfirmable native grid restores that phrase without losing the remaining verified stems',async()=>{
 const h=fixture();let rejected;
 const r=await buildUltraMix({...h.build,engine:{call:async m=>{
  if(m.op==='ultraChunk'&&rejected===undefined){
   const b=m.plan.blocks.find(b=>b.out[0]>=m.from&&b.out.at(-1)<=m.to);
   if(b){
    rejected=b.out[0]; const lo=Math.round((m.plan.start+b.out[0]-m.offset)*m.sr),hi=Math.round((m.plan.start+b.out.at(-1)-m.offset)*m.sr);
    // Neither separated drums nor the original excerpt can prove a pulse here.
    for(const pcm of [m.stemPCM[2],m.stemPCM[3],...m.originalPCM])new Float32Array(pcm).fill(0,lo,hi);
   }
  }
  return ultraOps[m.op](m);
 }}});
 assert.ok(r.ok,r.why);const b=r.plan.blocks.find(b=>b.out[0]===rejected);
 assert.equal(b.roles.length,0);assert.match(b.reason,/grille de A/);
 assert.equal(r.metrics.phase.length,r.plan.blocks.filter(b=>b.roles.length).length);
 assert.ok(r.plan.verifiedSec>0);
});
test('93.3 BPM with missing meter and downbeats is locally rebuilt from real attacks, not from metadata alone',async()=>{
 const {recoverUltraClock}=await import('../ultramix.js');
 const sr=8000,bpm=93.3,period=60/bpm,duration=78,offset=40;
 const hits=Int32Array.from(Array.from({length:Math.floor(duration/period)},(_,i)=>Math.round((.23+i*period+(i%4===2?.008:0))*sr)));
 const grid=recoverUltraClock(hits,sr,{offset,duration,bpm,priorDownbeats:[],meterKnown:false});
 assert.ok(grid);assert.ok(Math.abs(grid.beatBPM-bpm)<.3);assert.ok(grid.verifiedCells>=4);
 assert.equal(grid.meterVerified,false);assert.ok(grid.beats[0]>=offset);assert.ok(grid.downbeats.every(t=>grid.beats.includes(t)));
 assert.equal(recoverUltraClock(new Int32Array(0),sr,{offset,duration,bpm}),null);
 const rng=Array.from({length:30},(_,i)=>Math.round((i*2.35+(i*i%7)*.053)*sr));
 assert.equal(recoverUltraClock(Int32Array.from(rng),sr,{offset,duration,bpm}),null);
});
test('both A and donor with missing meter recover locally from PCM, no B access, no global grid overwrite, verified rhythmic insert',async()=>{
 const h=fixture();let probes=0;
 for(const t of [h.a,h.c])Object.assign(t.analysis.grid,{confidence:.15,pulsesPerBar:null,beats:[],downbeats:[]});
 const r=await buildUltraMix({...h.build,candidates:[h.c,h.b],engine:{call:async m=>{if(m.op==='ultraRecoverGrid')probes++;return ultraOps[m.op](m)}}});
 assert.ok(r.ok,r.why);assert.equal(probes,2);assert.equal(h.a.analysis.grid.pulsesPerBar,null);assert.equal(h.c.analysis.grid.pulsesPerBar,null);
 assert.ok(r.plan.verifiedSec>=8);assert.ok(r.plan.blocks.every(b=>b.roles.join(',')==='drums'));assert.ok(r.plan.gestures.length>=1&&r.plan.gestures.every(g=>['filter-up','filter-down','echo'].includes(g.type)));
 assert.ok(r.metrics.cloudCalls<=ULTRA.maxCalls&&r.metrics.requestSec<=ULTRA.maxCloudSec);
 assert.equal(r.metrics.phase.length,r.plan.blocks.length);
});
test('unknown meter with silent PCM refuses before requesting any cloud separation',async()=>{
 const h=fixture();Object.assign(h.a.analysis.grid,{confidence:.15,pulsesPerBar:null,beats:[],downbeats:[]});
 h.a.x.fill(0);const r=await buildUltraMix({...h.build,candidates:[h.c]});
 assert.equal(r.ok,false);assert.match(r.why,/aucune phrase rythmique mesurée/);assert.equal(h.calls.length,0);
});
test('full DSP recovery at the reported 93.3 BPM with a 96 BPM donor and unreported meter',async()=>{
 const h=fixture(),sr=8000,secs=118;
 const make=(key,bpm,delay)=>{
  const t=track(key,bpm,secs),period=60/bpm;
  const x=Float32Array.from({length:sr*secs},(_,i)=>{
   const q=((i/sr-delay)%period+period)%period;
   return .02*Math.sin(2*Math.PI*180*i/sr)+(q<.052?.40*Math.exp(-q/.016)*Math.sin(2*Math.PI*105*q):0);
  });
  const buffer={length:x.length,duration:secs,sampleRate:sr,numberOfChannels:1,getChannelData:()=>x};return {...t,buffer,load:async()=>buffer};
 };
 const a=make('A',93.3,.07),c=make('C',96,-.02);Object.assign(a.analysis.grid,{confidence:.15,pulsesPerBar:null,beats:[],downbeats:[]});
 const r=await buildUltraMix({...h.build,A:a,candidates:[c],exitLimit:109,earliest:30});
 assert.ok(r.ok,r.why);assert.ok(r.plan.verifiedSec>=30);assert.ok(Math.abs(r.plan.tempoA-93.3)<.5);
 assert.ok(r.plan.blocks.every(b=>b.roles.join(',')==='drums'));assert.ok(r.metrics.phase.every(p=>Math.abs(p.native.center-p.warped.center)<=18));
 assert.equal(a.analysis.grid.pulsesPerBar,null);
});
test('UltraMix is placed as late as the measured downbeat allows with a two-second AutoMix guard',()=>{
 const p=plan(1);assert.ok(p.ok,p.why);
 assert.ok(155-p.end>=ULTRA.margin&&155-p.end<=ULTRA.margin+2);assert.ok(p.T>=60&&p.T<=68);
 assert.equal(p.resume,p.end);assert.ok(p.gestures.length>=4&&p.gestures.length<=8);
 assert.ok(p.gestures.some(g=>['cut','roll','gater','scratch','spinback','brake'].includes(g.type)));
 assert.ok(p.gestures.some(g=>['echo','filter-up','filter-down'].includes(g.type)));
 assert.notEqual(p.gestures[0].type,p.gestures[1].type);
});
test('provisional meter uses two audible safe gestures instead of uncertain cuts; verified meter varies impact and colour',()=>{
 const p=plan(1);const safe=planUltraGestures({blocks:p.blocks,safeOnly:true,seed:'safe'});
 assert.equal(safe.length,2);assert.ok(safe.every(g=>['echo','filter-up','filter-down'].includes(g.type)&&g.depth>=.58));
 assert.notEqual(safe[0].type,safe[1].type);
 const cut=planUltraGestures({blocks:p.blocks,seed:'cut',excluded:['roll','gater','scratch','spinback','brake']})[0];
 assert.equal(cut.type,'cut');assert.equal(cut.division,2);assert.ok(cut.duty<=.58&&cut.depth>=.58);
});
test('actual rendered UltraMix gestures change the instrumental audio and report only what is applied',async()=>{
 const h=fixture();const wet=await buildUltraMix(h.build);assert.ok(wet.ok,wet.why);assert.ok(wet.plan.gestures.length>=4&&wet.plan.gestures.length<=8);
 const dry=await buildUltraMix({...h.build,engine:{call:async m=>ultraOps[m.op](m.op==='ultraChunk'?{...m,gestureLimit:0}:m)}});
 assert.ok(dry.ok,dry.why);assert.equal(dry.plan.gestures.length,0);assert.equal(wet.plan.start,dry.plan.start);
 let difference=0;for(let i=0;i<wet.L.length;i++)difference+=Math.abs(wet.L[i]-dry.L[i]);
 assert.ok(difference>1);
 assert.ok(wet.plan.gestures.every(g=>wet.plan.blocks.some(b=>b.roles.length&&g.start>=b.out[0]&&g.end<=b.out.at(-1))));
});
test('a late short arrangement is preferred to an early long one, and an excessive gap is not scheduled',()=>{
 const a=track('A'),c=track('C'),ranked=rankUltraDonors(a,B,[c]);
 const short=planUltraMix(a,B,ranked,{...opts,earliest:112,exitLimit:155,count:1,short:true,maxEndGap:ULTRA.maxEndGap});
 assert.ok(short.ok,short.why);assert.ok(155-short.end<=ULTRA.margin+ULTRA.maxEndGap);
 const early=track('A');early.analysis.audible.end=115;
 const refuse=planUltraMix(early,B,ranked,{...opts,exitLimit:155,count:1,short:true,maxEndGap:ULTRA.maxEndGap});
 assert.equal(refuse.ok,false);
});

test('UltraMix V2 · 72–174 BPM, no single-loop default, 30 s per window, 120 s total',()=>{
 for(const tempo of [72,82,90,93.3,100,110,120,128,140,160,174]){
  const p=plan(2,track('A',tempo),[track('C',tempo),track('D',tempo)],{sr:48000});
  assert.ok(p.ok,p.why);assert.ok(p.T>=60&&p.T<=90,String(tempo));
  assert.ok(p.chunks.every(c=>c.to-c.from+2*c.pad<30&&c.pad>=.48));
  assert.ok(p.donors.every(d=>d.to-d.from+2*ULTRA.pad<=30));
  const seconds=p.donors.reduce((v,d)=>v+d.cost,0)+p.chunks.reduce((v,c)=>v+c.to-c.from+2*c.pad,0);
  assert.ok(Math.abs(seconds-p.requestSec)<1e-6&&seconds<=120);
  assert.ok(p.cloudCalls<=5);
  const variants=new Set(p.blocks.map(b=>b.donor+':'+b.variant));
  assert.ok(variants.size>=3);
  if([100,110].includes(tempo))assert.equal(variants.size,4);
  assert.ok(p.blocks.some(b=>b.layer?.donor&&b.layer.donor!==b.donor));
 }
});
test('Six selectable scores have different instrumentation or rhythmic density, constrained by harmony',()=>{
 const shapes=new Set();
 for(const style of Object.keys(ULTRA_STYLES)){
  const p=plan(2,A,[C,D],{prefs:{style}});
  assert.equal(p.style,style);
  shapes.add(p.blocks.map(b=>b.roles.join('/')+(b.layer?.donor||'')).join('|')+':'+p.gestures.length);
  assert.ok(new Set(p.gestures.map(g=>g.type)).size===p.gestures.length);
  assert.ok(p.gestures.length>=4&&p.gestures.length<=8);
 }
 assert.equal(shapes.size,6);
 const history=plan(2,A,[C,D],{prefs:{recent:['mashup']}});
 assert.notEqual(history.style,'mashup');
 const limited=plan(1,A,[C],{prefs:{style:'mashup'}});
 assert.notEqual(limited.style,'mashup');assert.ok(limited.blocks.every(b=>!b.layer));
 const rhythmic=planUltraMix(A,B,rankUltraDonors(A,B,[C],{rhythmOnly:true}),{...opts,count:1,prefs:{style:'harmony'}});
 assert.ok(rhythmic.blocks.every(b=>b.roles.join()==='drums'&&!b.layer));
 assert.equal(rankUltraDonors(A,B,[C,D],{ratings:{D:2}})[0].track.key,'D');
 assert.equal(rankUltraDonors(A,B,[B],{ratings:{B:40}}).length,0);
});
test('Actual DSP · C percussion + D low stem, optional layer rejection keeps the primary groove',async()=>{
 const render=async (mute,fail=false)=>{
  const h=fixture();let calls=0;
  const r=await buildUltraMix({...h.build,prefs:{style:'mashup'},separate:async(...a)=>{
   const stems=await h.build.separate(...a);
   if(++calls===2&&mute){stems.bass.L.fill(0);stems.bass.R.fill(0)}
   return stems;
  },engine:{call:async m=>{
   const out=ultraOps[m.op](m);
   if(fail&&m.op==='ultraInit'&&m.bank.key==='D'){
    const entry=out.resolved.find(e=>e.roles.includes('bass'));
    entry.roles=[];entry.reason='calage donneur non confirmé';
   }
   return out;
  }}});
  assert.ok(r.ok,r.why);return r;
 };
 const wet=await render(false),muted=await render(true),failed=await render(false,true);
 const block=wet.plan.blocks.find(b=>b.donor==='C'&&b.layer?.donor==='D'&&b.roles.includes('bass'));
 assert.ok(block);assert.ok(wet.plan.combinedSec>=16);
 assert.equal(wet.metrics.phase.find(r=>r.start===block.out[0]).layer.donor,'D');
 const check=r=>r.plan.blocks.find(b=>b.out[0]===block.out[0]);
 assert.ok(check(muted).heldRoles.includes('bass'));
 assert.deepEqual(check(failed).roles,['drums']);
 const start=Math.round((block.out[0]+2.5)*4000);
 assert.notDeepEqual(wet.L.slice(start,start+2000),muted.L.slice(start,start+2000));
 assert.equal(wet.metrics.cloudCalls,muted.metrics.cloudCalls);
});
test('Standalone local fallback · native edges, real onset requirement, no B, no cloud, variation',async()=>{
 const h=fixture(),before=h.a.x.slice();
 const run=patterns=>buildLocalUltra({...h.build,position:()=>0,cancelled:()=>false,prefs:{patterns}});
 const first=await run([]);assert.ok(first.ok,first.why);assert.equal(first.metrics.cloudCalls,0);
 assert.ok(first.plan.resume<=h.build.exitLimit-2&&first.metrics.peakValid);
 const start=Math.round(first.plan.start*4000),end=Math.round(first.plan.end*4000);
 assert.deepEqual(first.L.slice(0,200),before.slice(start,start+200));
 assert.deepEqual(first.L.slice(-200),before.slice(end-200,end));
 const second=await run([first.plan.pattern]);
 assert.notEqual(first.plan.pattern,second.plan.pattern);assert.notDeepEqual(first.L,second.L);
 assert.deepEqual(h.a.x,before);assert.equal(h.calls.length,0);
 h.c.x.fill(0);h.d.x.fill(0);assert.equal((await run([])).ok,false);
});
test('V5 local percussion leaves a confidently identified break dry and uses no separation',async()=>{
 const h=fixture(),track=h.build.A.analysis;
 const run=()=>buildLocalUltra({...h.build,position:()=>0,cancelled:()=>false});
 const reference=await run();assert.ok(reference.ok,reference.why);
 const bars=track.grid.downbeats;
 const first=bars.findIndex(t=>Math.abs(t-reference.plan.start)<.001);
 assert.ok(first>=0);
 track.structure={version:'structure-v1',sections:[{label:'break',confidence:.9,startBar:first+1,endBar:first+3}]};
 const wet=await run();assert.ok(wet.ok,wet.why);assert.equal(wet.plan.version,5);
 assert.equal(wet.plan.start,reference.plan.start);assert.equal(wet.metrics.cloudCalls,0);
 assert.ok(wet.metrics.bars.every(b=>b!==1&&b!==2));
 // Exclude the last 80 ms decay of an accent before the break.
 const lo=Math.ceil((bars[first+1]+.1)*4000),hi=Math.floor(bars[first+3]*4000);
 const start=Math.round(wet.plan.start*4000);
 assert.deepEqual(wet.L.slice(lo-start,hi-start),h.a.x.slice(lo,hi));
});
test('Break & Drop · measured reduction, vocal preserved and full rhythm back on the downbeat',async()=>{
 const h=fixture();
 const r=await buildUltraMix({...h.build,prefs:{style:'drop'}});
 assert.ok(r.ok,r.why);const p=r.plan,i=p.blocks.findIndex(b=>b.scene==='respiration'),b=p.blocks[i];
 assert.equal(p.blocks[i+1].scene,'relance');
 const mid=ultraGains(p,b.out[14]),after=ultraGains(p,b.out[16]);
 assert.equal(mid.a.vocals,1);assert.equal(mid.a.other,1);
 assert.ok(mid.a.drums+mid.d.drums<.26&&mid.a.bass+mid.d.bass<.36);
 assert.equal(after.a.drums+after.d.drums,1);
 // The source is stationary. Compare two FX-free bars at matched beats.
 const power=t=>r.L.slice(Math.round(4000*t),Math.round(4000*(t+.95))).reduce((s,v)=>s+v*v,0);
 assert.ok(power(b.out[14])<power(b.out[6])*.72);
 assert.ok(power(b.out[16])>power(b.out[14]));
});
test('A requested mashup keeps both donors in the 98 BPM window. Auto retains its full minute.',()=>{
 const a=track('A',98),candidates=[track('C',98),track('D',98)],ranked=rankUltraDonors(a,B,candidates);
 const pick=style=>ultraOps.ultraPlan({A:a,B,ranked,options:{...opts,sr:48000,prefs:{style}},count:0}).result;
 const manual=pick('mashup'),auto=pick('auto');
 assert.equal(manual.style,'mashup');assert.equal(manual.donors.length,2);
 assert.ok(manual.T>=40&&manual.T<60&&manual.blocks.some(b=>b.layer));
 assert.ok(manual.cloudCalls<=5&&manual.requestSec<=120);
 assert.ok(auto.T>=60);
});

test('V3 · each highlight changes the rendered signal at its reported time, with the same separation budget',async()=>{
 const h=fixture(),sr=4000;
 const run=type=>buildUltraMix({...h.build,prefs:{style:'mashup',excluded:ULTRA_FX.filter(f=>f!==type)}});
 const dry=await run(null);
 assert.ok(dry.ok,dry.why);assert.deepEqual(dry.plan.gestures,[]);
 for(const type of ULTRA_MOVES){
  const r=await run(type);assert.ok(r.ok,type+' '+r.why);
  const {plan:p,metrics:m}=r;
  assert.deepEqual(p.gestures.map(g=>g.type),[type]);
  const g=p.gestures[0],b=p.blocks.find(b=>b.out[0]<=g.start&&b.out[16]>=g.end);
  assert.deepEqual(p.signatures,[ultraSignature(g)]);
  assert.equal(g.start,b.out[g.first]);assert.equal(g.end,b.out[g.last]);
  assert.equal(p.start,dry.plan.start);assert.equal(p.resume,dry.plan.resume);
  assert.ok(p.resume<=h.build.exitLimit-ULTRA.margin);
  assert.equal(m.cloudCalls,dry.metrics.cloudCalls);assert.equal(m.requestSec,dry.metrics.requestSec);
  assert.ok(m.cloudCalls<=5&&m.requestSec<=120&&h.calls.every(t=>t<=30));
  assert.ok(m.peak<=PEAK_CEILING*1.006);assert.equal(m.clicks,0);
  assert.ok(p.donors.every(d=>['C','D'].includes(d.key)));
  const lo=Math.round(g.start*sr),hi=Math.round(g.end*sr);
  let energy=0,delta=0;
  for(let i=lo;i<hi;i++){energy+=dry.L[i]**2;delta+=(r.L[i]-dry.L[i])**2}
  assert.ok(delta>energy*.0001,type+' inaudible');
  assert.deepEqual(r.L.slice(0,lo),dry.L.slice(0,lo));
  assert.deepEqual(r.R.slice(hi),dry.R.slice(hi));
  if(type==='juggle'){
   assert.notEqual(g.partner,b.donor);
   assert.equal(g.partner,m.phase.find(row=>row.start===b.out[0]).layer.donor);
  }
  if(type==='recall')assert.ok(g.sourceTime<=b.out[0]-8&&['C','D'].includes(g.sourceDonor));
  if(type==='half-time')assert.equal(g.last-g.first,8);
  if(type==='false-drop'){
   assert.equal(g.release,b.out[g.anchor+1]);
   const gains=ultraGains(p,b.out[g.anchor]);
   assert.equal(gains.a.bass+gains.d.bass,0);assert.equal(gains.a.vocals,1);
  }
  if(type==='a-cappella'){
   const base=Math.round(p.start*sr);
   for(let i=lo+200;i<hi-200;i++)assert.ok(Math.abs(r.L[i]-h.a.x[base+i]*.35)<1e-6);
  }
 }
});
test('V3 · scratch avoids syllables, a cappella avoids gaps, all vetoes survive the worker',async()=>{
 const h=fixture(),prefs={style:'mashup',excluded:ULTRA_FX.filter(t=>t!=='scratch')};
 const a=await buildUltraMix({...h.build,prefs});assert.ok(a.ok,a.why);assert.deepEqual(a.plan.gestures,[]);
 let n=0;
 const r=await buildUltraMix({...h.build,prefs,separate:async(...args)=>{
  const stems=await h.build.separate(...args);
  if(++n>2){stems.vocals.L.fill(0);stems.vocals.R.fill(0)}
  return stems;
 }});
 assert.ok(r.ok,r.why);assert.deepEqual(r.plan.gestures.map(g=>g.type),['scratch']);
 const b={out:Array.from({length:17},(_,i)=>i/2),roles:['drums','bass']},sr=4000;
 const channels=x=>({L:new Float32Array(8*sr).fill(x),R:new Float32Array(8*sr).fill(x)});
 const voice=channels(0),native=channels(.05),drums=channels(.04);
 const choose=type=>placeUltraCue({cue:{type,anchor:4},b,sr,voice,native,drums,offset:0,policy:{excluded:ULTRA_FX.filter(f=>f!==type)}});
 assert.equal(choose('a-cappella'),null);
 for(const beat of [4,8,12,15])voice.L.fill(.021,beat*2000-880,beat*2000-820);
 assert.equal(choose('scratch'),null);
 voice.L.fill(0,12*2000-880,12*2000-820);
 assert.equal(choose('scratch').anchor,12);
});
test('V3 · three performances cannot repeat a gesture with the same placement and response',()=>{
 let memory=[];
 for(let i=0;i<8;i++){
  const p=plan(2,A,[C,D],{prefs:{style:'performance',memory}});
  assert.ok(p.gestures.length>=4);
  const sig=p.gestures.map(ultraSignature);
  assert.ok(sig.every(s=>!memory.flat().includes(s)));
  memory=[...memory,sig].slice(-3);
 }
 const blocks=plan().blocks;
 const pick=v=>planUltraGestures({blocks,moveRatings:{echo:v},safeOnly:true,target:1,seed:'vote'});
 assert.equal(pick(12)[0].type,'echo');assert.notEqual(pick(-12)[0].type,'echo');
 const auto=key=>plan(2,{...A,key},[C,D],{prefs:{style:'auto'}}).style;
 const styles=Array.from({length:15},(_,i)=>auto('track'+i));
 assert.ok(new Set(styles).size>=3);assert.equal(styles[0],auto('track0'));
});
test('V3 · six local percussion sequences, no new requests, no synthetic claim of isolated stems',async()=>{
 const h=fixture(),outputs=[],patterns=[];
 for(const style of Object.keys(ULTRA_STYLES)){
  const r=await buildLocalUltra({...h.build,prefs:{style}});
  assert.ok(r.ok,r.why);assert.equal(r.metrics.cloudCalls,0);assert.equal(r.plan.local,true);
  assert.ok(outputs.every(x=>x.some((v,i)=>Math.abs(v-r.L[i])>1e-5)));
  outputs.push(r.L);patterns.push(r.plan.pattern);
 }
 assert.equal(new Set(patterns).size,6);
 const recent=[];for(let i=0;i<6;i++)recent.push(localPattern(recent.slice(-3)));
 assert.equal(new Set(recent).size,6);assert.equal(h.calls.length,0);
 assert.notEqual(localPattern([],{},'performance',['roll']),'roulement');
});
test('V3 · automatic melodic replies require a sustained vocal rest and return to A before the next word',async()=>{
 const prefs={style:'auto',ratings:{mashup:40},recent:['bass','drop','performance','harmony'],excluded:ULTRA_FX};
 const h=fixture(),continuous=await buildUltraMix({...h.build,prefs});
 assert.ok(continuous.ok,continuous.why);assert.equal(continuous.plan.style,'mashup');
 assert.deepEqual(continuous.plan.instruments,['drums','bass']);
 assert.ok(continuous.plan.blocks.some(b=>b.replies?.length===0));
 const sr=4000;let calls=0;
 const r=await buildUltraMix({...h.build,prefs,separate:async(...a)=>{
  const stems=await h.build.separate(...a);
  if(++calls>2)for(let i=0;i<stems.vocals.L.length;i++){
   // Keep the sum of A's stems unchanged while leaving gaps in the voice.
   const q=i%16000,g=Math.min(1,Math.max(0,Math.abs(q-5000)-3300)/400);
   for(const side of ['L','R']){stems.other[side][i]+=stems.vocals[side][i]*(1-g);stems.vocals[side][i]*=g}
  }
  return stems;
 }});
 assert.ok(r.ok,r.why);assert.equal(r.metrics.clicks,0);
 assert.equal(r.metrics.cloudCalls,continuous.metrics.cloudCalls);
 assert.deepEqual(r.plan.instruments,['drums','bass','other']);
 const replies=r.plan.blocks.flatMap(b=>b.replies||[]);
 assert.ok(replies.length>0);
 for(const {start,end} of replies){
  assert.ok(end-start>=.5);
  assert.equal(ultraGains(r.plan,start).d.other,0);
  assert.equal(ultraGains(r.plan,(start+end)/2).d.other,1);
  assert.equal(ultraGains(r.plan,end).a.other,1);
  const c=r.plan.chunks.find(x=>x.from<=start&&x.to>=end);
  for(let t=start;t<end;t+=.04){
   const q=Math.round((t-c.from+c.pad)*sr)%16000;
   assert.ok(q>=1700&&q<=8300,'a vocal syllable was covered');
  }
 }
});

// Timing regressions use an independent peak picker on the final waveform.
// The nominal grids stay perfectly straight even when the attacks move.
const srPulse=8000;
function pulseFixture(delayA,delayC=()=>0){
 const make=(key,delay)=>{
  const t=track(key),x=new Float32Array(180*srPulse);
  for(const [i,t0] of t.analysis.grid.beats.entries()){
   const start=Math.round((t0+delay(i)/1000)*srPulse);
   for(let j=0;j<.05*srPulse;j++)if(start+j>=0)
    x[start+j]=.48*Math.sin(2*Math.PI*95*j/srPulse)*Math.exp(-j/(.011*srPulse));
  }
  const buffer={length:x.length,duration:180,sampleRate:srPulse,numberOfChannels:1,getChannelData:()=>x};
  return {...t,x,buffer,load:async()=>buffer};
 };
 const silent=n=>({L:new Float32Array(n),R:new Float32Array(n)});
 const separate=async(L,R)=>({drums:{L,R},bass:silent(L.length),other:silent(L.length),vocals:silent(L.length)});
 return {A:make('A',delayA),B,candidates:[make('C',delayC)],engine:{call:async m=>ultraOps[m.op](m)},separate,
  earliest:30,exitLimit:155,chroma:new Map([['A',chroma(1)],['C',chroma(1)]]),prefs:{style:'auto',excluded:ULTRA_FX}};
}
const firstBar=i=>i%16<4;
const secondBar=i=>i%16>=4&&i%16<8;
function pulsePeak(samples,t){
 const a=Math.round(t*srPulse),radius=Math.round(.145*srPulse);
 let peak=a;
 for(let i=a-radius;i<=a+radius;i++)if(Math.abs(samples[i])>Math.abs(samples[peak]))peak=i;
 assert.ok(Math.abs(samples[peak])>.08,'missing attack at '+t);
 return peak;
}
test('UltraMix · align successive attacks when one bar disagrees with the other three',async()=>{
 for(const [a,c] of [
  [i=>secondBar(i)?68:0,()=>0],
  [i=>secondBar(i)?68:0,i=>secondBar(i)?-54:0],
  [i=>i%4<2?32:-32,()=>0],
  [i=>firstBar(i)?-68:0,()=>0],
  [()=>0,i=>firstBar(i)?-68:0]
 ]){
  const h=pulseFixture(a,c),r=await buildUltraMix(h);
  assert.ok(r.ok,r.why);
  const p=r.plan,base=Math.round(p.start*srPulse);
  assert.equal(p.verifiedSec,p.T);assert.ok(p.T>=60);
  assert.ok(r.metrics.cloudCalls<=5&&r.metrics.requestSec<=120);
  assert.ok(p.resume<=h.exitLimit-ULTRA.margin);
  for(let t=2;t<p.T-2;t+=.5){
   const err=pulsePeak(r.L,t)+base-pulsePeak(h.A.x,t+p.start);
   assert.ok(Math.abs(err)<=.020*srPulse,'drift at '+t+' s = '+1000*err/srPulse+' ms');
  }
  for(const proof of r.metrics.phase)assert.ok(proof.alignment.valid&&proof.alignment.measured>=12);
 }
});
test('UltraMix · no nominal-grid ghost kick where two separation windows meet',async()=>{
 const h=pulseFixture(()=>68),r=await buildUltraMix(h);
 assert.ok(r.ok,r.why);assert.ok(r.plan.chunks.length>=2);
 for(const {coreFrom:t} of r.plan.chunks.slice(1)){
  for(const channel of [r.L,r.R]){
   const edge=Math.round(t*srPulse);
   assert.ok(channel.slice(edge-80,edge+200).every(v=>Math.abs(v)<.005),'unshifted hit at '+t);
   assert.ok(Math.abs(pulsePeak(channel,t)-edge-.068*srPulse)<.012*srPulse);
  }
 }
 const base=Math.round(r.plan.resume*srPulse);
 assert.deepEqual(r.L.slice(-200),h.A.x.slice(base-200,base));
});
test('UltraMix · local accents and performed cuts follow the same measured A clock',async()=>{
 const h=pulseFixture(i=>secondBar(i)?68:0);
 const local=await buildLocalUltra({...h,prefs:{style:'bass'}});
 assert.ok(local.ok,local.why);assert.equal(local.metrics.cloudCalls,0);
 const base=Math.round(local.plan.start*srPulse);
 const added=t=>local.L.slice(Math.round(t*srPulse),Math.round((t+.04)*srPulse))
  .some((x,i)=>Math.abs(x-h.A.x[base+Math.round(t*srPulse)+i])>.0001);
 assert.ok(added(3.068));assert.equal(added(3),false);
 const wet=await buildUltraMix({...pulseFixture(()=>54),prefs:{style:'performance',excluded:ULTRA_FX.filter(t=>t!=='cut')}});
 assert.ok(wet.ok,wet.why);assert.equal(wet.plan.gestures.length,1);
 const g=wet.plan.gestures[0];assert.equal(g.type,'cut');
 for(const t of [g.start,g.end])assert.ok(Math.abs(t-Math.round(2*t)/2-.054)<.006);
});
test('UltraMix · repeated attacks beyond the correctable range are not treated as a silent bar',async()=>{
 const {ultraAttackClock}=await import('../ultramix.js');
 for(const [bpm,delay] of [[120,.235],[200,.136]]){
  const beats=Array.from({length:17},(_,i)=>1+60*i/bpm);
  const hits=Int32Array.from(beats,(t,i)=>Math.round((t+(secondBar(i)?delay:0))*srPulse));
  assert.equal(ultraAttackClock(hits,beats,srPulse),null);
 }
 const displaced=i=>secondBar(i)?136:0;
 const r=await buildUltraMix(pulseFixture(displaced));
 assert.equal(r.ok,false);assert.match(r.why,/aucune phrase calée/);
 const local=await buildLocalUltra(pulseFixture(displaced));
 assert.equal(local.ok,false);
});

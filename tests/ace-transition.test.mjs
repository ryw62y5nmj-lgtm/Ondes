import test from 'node:test';
import assert from 'node:assert/strict';
import {AceClient,makeAcePlan,bridgeUrl} from '../ace-transition.js';
import {hybridRender,renderAnalyzed} from '../ace-dsp.js';
const key={pc:0,minor:false,conf:.9,name:'C Major'};
const track={key,grid:{confidence:.9,tempoStatus:'stable',pulsesPerBar:4,beatBPM:120},loudness:{integratedLUFS:-15}};
const plan={verifier:{passed:true,align:{measured:true},tempo:{targetBPM:120}},align:true,harmony:{known:true,score:1},barSec:2,Lo:16,preSec:2};
const settings={model:'acestep-v15-xl-turbo',genre:'house',bars:4,creativity:.35};
test('planner preserves lead and handoff, derives metadata and rejects uncertain mixes',()=>{
  const p=makeAcePlan(track,track,plan,settings);
  assert.equal(p.bpm,120);assert.equal(p.request.key_scale,'C Major');assert.equal(p.seconds,8);
  assert.ok(p.start>=4&&p.start+p.seconds<=18-2);
  assert.ok(p.request.duration>=10);
  assert.equal(makeAcePlan(track,track,{...plan,align:false},settings),null);
  assert.equal(makeAcePlan(track,track,{...plan,harmony:{known:false}},settings),null);
  assert.equal(makeAcePlan(track,track,{...plan,cuts:[{t0:1,t1:2}]},settings),null);
  assert.equal(makeAcePlan(track,track,plan,{...settings,model:'fake'}),null);
  assert.equal(makeAcePlan(track,track,plan,{...settings,bars:NaN}),null);
  const adjacent={...track,key:{...key,pc:7}};
  assert.equal(makeAcePlan(track,adjacent,{...plan,harmony:{known:true,score:.85}},settings),null);
  assert.ok(makeAcePlan(track,{...track,key:{...key,pc:9,minor:true}},plan,settings));
});
test('bridge client sends official adapter requests, respects auth and never uploads audio',async()=>{
  const id='a'.repeat(64),calls=[];
  const wav=new Uint8Array(64);wav.set([82,73,70,70],0);wav.set([87,65,86,69],8);
  const fetcher=async(url,o)=>{calls.push({url,...o});return url.endsWith('/audio')?new Response(wav,{headers:{'Content-Type':'audio/wav'}}):new Response(JSON.stringify({id,state:'ready'}),{status:202})};
  const c=new AceClient('http://127.0.0.1:8766','private-token',fetcher);
  const p=makeAcePlan(track,track,plan,settings);
  assert.equal((await c.generate({...p.request,seed:1},Date.now()+10000)).byteLength,64);
  assert.equal(calls.length,2);assert.equal(calls[0].headers.Authorization,'Bearer private-token');
  assert.equal(JSON.parse(calls[0].body).model,settings.model);
  assert.equal(calls[1].body,undefined);
  assert.throws(()=>bridgeUrl('http://untrusted.example'));
  assert.throws(()=>bridgeUrl('https://user:pw@example.com'));
  await assert.rejects(c.generate({...p.request,seed:1},Date.now()+100));
  const failed=new AceClient('https://example.com','x',async()=>new Response('',{status:503}));
  await assert.rejects(failed.generate({...p.request,seed:1},Date.now()+10000),/503/);
});
test('client rejects misleading audio and cancels abandoned jobs without blocking fallback',async()=>{
  const id='b'.repeat(64),calls=[];
  const fetcher=async(url,o)=>{calls.push(url);return url.endsWith('/audio')?new Response('not audio',{headers:{'Content-Type':'text/plain'}}):new Response(JSON.stringify({id,state:'ready'}),{status:202})};
  const c=new AceClient('https://example.com','token',fetcher);
  await assert.rejects(c.generate({...settings,seed:1},Date.now()+10000),/Format audio inattendu/);
  assert.ok(calls.some(url=>url.endsWith('/cancel')));
});
test('client caps audio streamed without Content-Length and cancels failed transfer',async()=>{
  const id='c'.repeat(64),calls=[];
  let cancelled=false;
  const stream=new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(8*1024*1024))},cancel(){cancelled=true}});
  const c=new AceClient('https://example.com','token',async(url)=>{calls.push(url);return url.endsWith('/audio')?new Response(stream,{headers:{'Content-Type':'audio/wav'}}):new Response(JSON.stringify({id,state:'ready'}))});
  await assert.rejects(c.generate({...settings,seed:1},Date.now()+10000),/trop volumineux/);
  assert.ok(cancelled);assert.ok(calls.some(url=>url.endsWith('/cancel')));
});
const sr=22050;
const synth=(seconds,phase=0,amp=.15)=>{
  const x=new Float32Array(seconds*sr);
  for(let i=0;i<x.length;i++){const t=i/sr-phase,dt=((t%.5)+.5)%.5; x[i]=amp*(.3*Math.sin(2*Math.PI*261.63*t)+Math.min(1,dt/.004)*Math.exp(-dt*55)*Math.sin(2*Math.PI*420*dt));}
  return x;
};
test('DSP declines non-finite, wrong harmonic and unstable generated audio',()=>{
  const L=synth(16),g=synth(12,.1),p={start:4,seconds:8,bpm:120,bar:2,key,sourceKey:key,creativity:.5};
  const a={key:{...key,pc:6},grid:{confidence:.9,stabilityCV:.001,tempoStatus:'stable',beatBPM:120,downbeats:[.1,2.1,4.1,6.1,8.1,10.1]}};
  assert.equal(renderAnalyzed({L,R:L,generatedL:g,generatedR:g,sr,plan:p,analysis:a}).accepted,false);
  assert.equal(renderAnalyzed({L,R:L,generatedL:g,generatedR:g,sr,plan:p,analysis:{...a,key,grid:{...a.grid,tempoStatus:'variable'}}}).accepted,false);
  const broken=g.slice();broken[0]=NaN;
  assert.throws(()=>hybridRender({L,R:L,generatedL:broken,generatedR:g,sr,plan:p}),/Non-finite/);
});
test('measured rhythmic fixture preserves both sample-exact boundaries and duration',()=>{
  const L=synth(16),g=synth(12,.1),p={start:4,seconds:8,bpm:120,bar:2,key,sourceKey:key,creativity:.5};
  const analysis={key,grid:{confidence:.9,stabilityCV:.001,tempoStatus:'stable',beatBPM:120,downbeats:[.1,2.1,4.1,6.1,8.1,10.1]}};
  const result=renderAnalyzed({L,R:L,generatedL:g,generatedR:g,sr,plan:p,analysis});
  assert.equal(result.accepted,true,result.reason);assert.equal(result.L.length,L.length);
  assert.deepEqual(result.L.slice(0,4*sr),L.slice(0,4*sr));
  assert.deepEqual(result.L.slice(12*sr),L.slice(12*sr));
  assert.ok(result.metrics.maxLoudnessDelta<=1.5);assert.ok(result.metrics.peakDb<=-1);
  assert.ok(result.L.some((v,i)=>v!==L[i]));
});
test('profile annotation measures key but does not hallucinate tempo on a sustained tone',async()=>{
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {execFileSync}=await import('node:child_process');
  const root=await mkdtemp(join(process.cwd(),'tmp-ace-annotation-'));
  try{
    const pcm=Buffer.alloc(sr*12*8);
    for(let i=0;i<sr*12;i++){const v=.08*Math.sin(2*Math.PI*261.63*i/sr);pcm.writeFloatLE(v,i*8);pcm.writeFloatLE(v,i*8+4)}
    const file=join(root,'tone.f32');await writeFile(file,pcm);
    const meta=JSON.parse(execFileSync(process.execPath,['ace-service/annotate.mjs',file],{encoding:'utf8'}));
    assert.equal(meta.bpm,null);assert.equal(meta.timesignature,null);
  }finally{await rm(root,{recursive:true,force:true})}
});

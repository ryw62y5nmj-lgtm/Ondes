import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {planTransition,autoMixContractViolations,buildContinuityMix} from '../engine.js';
import {chooseRemix} from '../grandmix-remix.js';
import {buildJoinedGrandMixRecovery} from '../grandmix.js';
import {scratchProposal,finishState,buildScratchTransition} from '../scratch-transition.js';
import {incomingVoice} from '../vocal-source.js';
import {refineStems} from '../stems.js';

const sr=8000,ctx={sampleRate:sr,createBuffer(ch,n){
  const pcm=Array.from({length:ch},()=>new Float32Array(n));
  return {sampleRate:sr,numberOfChannels:ch,length:n,duration:n/sr,getChannelData:i=>pcm[i]};
}};
function analysis(id,duration=120,bpm=120){
  const beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>i*60/bpm);
  const downbeats=beats.filter((_,i)=>!(i%4)),bars=v=>downbeats.map(()=>v);
  return {id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats,tempoStatus:'stable'},
    key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:bars(.15),
    perBar:{barLUFS:bars(-14),activity:bars(.9)},sections:[]};
}
function track(id){
  const buffer=ctx.createBuffer(1,sr*60),wave=buffer.getChannelData(0);
  for(let i=0;i<wave.length;i++)wave[i]=.15*Math.sin(2*Math.PI*114*i/sr)+.06*Math.sin(2*Math.PI*321*i/sr);
  return {key:id,buffer,analysis:analysis(id,60)};
}
test('AutoMix vocalOnly garde le fondu, y compris si un ancien choix de scratch est encore en mémoire',()=>{
  for(const [bpm,grandMix,djFxMode] of [[120,false,'scratch'],[124,true,'auto'],[95,false,'roll']]){
    const r=planTransition(analysis('a'),analysis('b',120,bpm),'dj',
      {fixedAutoMix:true,adaptive:true,vocalOnly:true,grandMix,djFxMode});
    assert.ok(r.ok,r.reason);
    for(const p of r.plans){
      assert.ok(p.vocalOnly&&p.spectralSweep&&!p.djEntry&&!p.loop&&!p.djFx&&!p.doubleDrop);
      assert.deepEqual(p.djSequence,[]);
      assert.deepEqual(autoMixContractViolations(p),[]);
      assert.ok(autoMixContractViolations({...p,djSequence:[{type:'cut'}]}).length);
    }
  }
});
test('Secours local sans voix · aucune boucle de batterie, aucun retour à des cuts sur le master',async()=>{
  const A=track('a'),B=track('b');
  const base=buildContinuityMix(ctx,A,B,{vocalOnly:true});
  assert.deepEqual(base.plan.djSequence,[]);
  assert.equal(base.plan.djFx,null);
  assert.ok(base.plan.vocalOnly&&!base.plan.effects.some(e=>e.type==='djGesture'));
  const r=await buildJoinedGrandMixRecovery({engine:{call(){assert.fail('Pas de prises sur le master')}},
    base,A,B,recentEntries:['drumSwap'],recentRemixes:['drumSwap']});
  assert.equal(r.ok,false);
});
test('GrandMix · la rotation des échanges reste continue même après avoir épuisé toutes les options',()=>{
  const levels={drums:.11,other:.13,bass:.16},active={drums:.9,other:.85,bass:.92};
  const source={level:levels,active,attack:Array(16).fill(.05)},history=[];
  const opts={beats:Array.from({length:17},(_,i)=>i*.5),until:8,eligible:['drums','groove','melody','hybrid'],
    a:source,b:source,harmony:.95,vocal:true,history,vocalOnly:true,section:'chorus'};
  for(let n=0;n<12;n++){
    const f=chooseRemix(opts);
    assert.ok(f&&!f.switches&&!f.roll&&!f.drop);
    assert.notEqual(f.id,history.at(-1));history.push(f.id);
  }
  assert.deepEqual([...new Set(history)].sort(),['drumSwap','grooveSwap','melodySwitch']);
});
test('Une voix préparée avec les quatre pistes de GrandMix est jouée par le vrai worker, sans accès à B complet',async t=>{
  const A=track('a'),B=track('b'),v=new Float32Array(16*sr);
  const x=B.buffer.getChannelData(0);
  for(let i=0;i<v.length;i++){
    const q=i/sr-1.10,env=Math.max(0,Math.min(q/.01,1,(.36-q)/.06));
    const wave=2*Math.PI*173*q;
    v[i]=.12*env*(.76*Math.sin(wave)+Math.sin(2*wave)+.5*Math.sin(4*wave)+.25*Math.sin(7*wave));
    x[i]+=v[i];
  }
  const separate=async(L,R,sr)=>{
    const pair=x=>({L:x.slice(),R:x.slice()}),silence=new Float32Array(L.length);
    return refineStems({vocals:pair(v),drums:pair(silence),bass:pair(silence),
      other:pair(L.map((x,i)=>x-v[i]))},L,R,sr);
  };
  const voice=await incomingVoice({...B,separate});
  assert.ok(voice);
  const before=globalThis.self;
  t.after(()=>{globalThis.self=before});
  let reply;
  globalThis.self={postMessage:r=>{reply=r}};
  await import('../engine-worker.js');
  const worker={async call(m,transfer){
    assert.ok(m.vL&&m.vR&&!m.bL&&!m.bR);
    await self.onmessage({data:structuredClone({...m,id:1},{transfer})});return reply;
  }};
  const p=scratchProposal(A.analysis,B.analysis,finishState(),{grand:true});
  const result=await buildScratchTransition(ctx,worker,A.buffer,B.buffer,p,1,1,voice);
  assert.ok(result,reply?.why);
  assert.ok(result.plan.effects.every(e=>e.source==='B'&&e.stem==='vocals'));
  assert.ok(voice.L.length&&x.length);
  await self.onmessage({data:{id:2,op:'scratchOut',L:x,R:x,bL:x,bR:x,sr}});
  assert.equal(reply.rendered,false);
});
test('Une annulation coupe immédiatement l’attente de séparation et interdit toute lecture tardive',async()=>{
  const s=readFileSync(new URL('../app.js',import.meta.url),'utf8'),stop=new AbortController();
  let signal,rendered=false;
  const x=vm.createContext({AbortController,setTimeout,clearTimeout,cacheUid:()=> 'active',P:{gen:1},S:{tracks:[{},{}]},
    gmOn:()=>true,advancedSepFor:(_m,_c,s)=>{signal=s},cloudQual:()=> 'fast',
    incomingVoice:()=>new Promise(()=>{}),buildScratchTransition(){rendered=true}});
  vm.runInContext(s.slice(s.indexOf('async function vocalFinish('),s.indexOf('async function buildMix(')),x);
  const wait=x.vocalFinish(0,1,{},{},{},{},40,{gen:1,signal:stop.signal});
  stop.abort();
  assert.equal(await wait,null);assert.ok(signal.aborted);assert.equal(rendered,false);
});

import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
function section(a,b){return app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)))}
function state(){
 const sandbox={AbortController,Promise,console,diagnostic(){},P:{gen:0},createEngine(){return {call(){return new Promise((resolve,reject)=>sandbox.reject=reject)},terminate(){sandbox.terminated=(sandbox.terminated||0)+1;sandbox.reject?.(Error('terminated'))}}}};
 vm.createContext(sandbox);vm.runInContext(section('let prepController=','let ctx=null')+';this.api={advanceGeneration,checkGeneration,queuePrep,preparationEngine,get signal(){return prepController.signal}}',sandbox);
 return sandbox;
}
test('changement manuel: annule le worker et ne lance pas un calcul périmé',async()=>{
 const s=state(),a=s.api;let events=[];
 const g=a.advanceGeneration('lecture');
 const old=a.queuePrep(g,async signal=>{const w=a.preparationEngine(g,signal);try{events.push('old');await w.call({op:'decks'})}finally{w.close()}});
 await Promise.resolve();
 const g2=a.advanceGeneration('suivant');const skipped=a.queuePrep(g2,async()=>events.push('skipped'));
 const g3=a.advanceGeneration('suivant');const newest=a.queuePrep(g3,async()=>events.push('new'));
 await Promise.allSettled([old,skipped,newest]);assert.deepEqual(events,['old','new']);assert.ok(s.terminated>=1);
});
test('les préparations ne se chevauchent pas même si un calcul natif termine tard',async()=>{
 const s=state(),a=s.api;let release;const events=[];
 const first=a.queuePrep(a.advanceGeneration('lecture'),async()=>{events.push('start');await new Promise(r=>release=r);events.push('end')});
 await Promise.resolve();const second=a.queuePrep(a.advanceGeneration('suivant'),async()=>events.push('next'));
 await Promise.resolve();assert.deepEqual(events,['start']);release();await Promise.all([first,second]);assert.deepEqual(events,['start','end','next']);
});
test('annulation du mix libère clip, préchauffage et entrant sans vider le résultat partagé',()=>{
 const s=vm.createContext({});vm.runInContext(section('function releaseFinishedMix(', '/* ---------- Choix')+';this.release=releaseFinishedMix',s);
 const called=[];const n=k=>({disconnect(){called.push(k)}});const res={buffer:{}};const sc={res,srcClip:n('clip'),cg:n('cg'),warm:n('warm'),warmGain:n('wg'),srcB:n('B'),gB:n('gB'),gateB:n('gateB')};
 s.release(sc,true);assert.deepEqual(called,['clip','cg','warm','wg']);assert.ok(res.buffer);assert.equal(sc.res,null);
 called.length=0;s.release(sc,false);assert.deepEqual(called,['clip','cg','warm','wg','B','gB','gateB']);
});
test('décodage série, déduplication et suppression des promesses terminées',async()=>{
 const s=vm.createContext({S:{tracks:[{id:1},{id:2}]},Promise,decodeTail:Promise.resolve()});let release;const calls=[];
 s.decodeTrackBuffer=t=>{calls.push(t.id);return t.id===1?new Promise(r=>release=r):Promise.resolve('b')};
 vm.runInContext(section('const pendingBuffers=new Map();','async function decodeTrackBuffer')+';this.get=getBuffer;this.pending=pendingBuffers',s);
 const a=s.get(0),b=s.get(0),c=s.get(1);await Promise.resolve();assert.deepEqual(calls,[1]);release('a');assert.deepEqual(await Promise.all([a,b,c]),['a','a','b']);assert.deepEqual(calls,[1,2]);assert.equal(s.pending.size,0);
});
test('annulation cloud: interrompt le fetch sans redemander les pistes',async()=>{
 const stems=readFileSync(new URL('../stems.js',import.meta.url),'utf8');
 let calls=0,started;
 const wait=new Promise(r=>started=r);
 const s=vm.createContext({AbortController,setTimeout,clearTimeout,performance,SR:44100,cloudFmt:'flac',resample:async(L,R)=>[L,R],toPCM:()=>new Uint8Array(4),fetch:(_url,{signal})=>{calls++;started();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'})),{once:true}))}});
 vm.runInContext(stems.slice(stems.indexOf('async function cloudSeparateOne'))+';this.separate=cloudSeparateOne',s);
 const ac=new AbortController(),a=new Float32Array(2);
 const task=s.separate(a,a,44100,null,{url:'https://example.test',token:'test',signal:ac.signal});
 await wait;ac.abort();await assert.rejects(task,/préparation remplacée/);assert.equal(calls,1);
});
test('journal borné persistant: conserve la dernière étape après redémarrage',()=>{
 const store=new Map(),storage=(k,v)=>v===undefined?store.get(k):store.set(k,v);
 const run=()=>{const s=vm.createContext({ls:storage,S:{tracks:[],cur:-1,nextIdx:-1,playing:false},P:{gen:0},window:{addEventListener(){}},setInterval(){}});vm.runInContext(section("const DIAG_KEY=", "function status(")+';this.log=diagnostic',s);return s};
 const a=run();for(let i=0;i<100;i++)a.log('step',{n:i});
 const before=JSON.parse(store.get('diagnostics-v1'));assert.equal(before.length,80);assert.equal(before.at(-1).n,99);
 run();const after=JSON.parse(store.get('diagnostics-v1'));assert.equal(after.length,80);assert.equal(after.at(-1).event,'startup');assert.equal(after.at(-1).previous,'step');
});

test('Écran masqué · la fin audio lance une seule préparation B vers C sans image ni minuterie',()=>{
  const listeners={},calls=[],timers=new Set();
  const S={playing:true,cur:0,history:[],tracks:[{}, {buffer:{}},{}],
    mix:{i:0,j:1,res:{plan:{scratch:true,clipStart:5,T:2},buffer:{length:200},resume:1}}};
  const P={srcA:{},startedAt:0,startPos:0,baseGain:1,gainA:{gain:{cancelScheduledValues(){},setValueAtTime(){}}}};
  const ctx={state:'running',currentTime:1,sampleRate:100,createBufferSource:()=>({connect(){},start(){}}),
    createGain:()=>({gain:{},connect(){}})};
  const document={hidden:true,addEventListener:(k,v)=>listeners[k]=v};
  const x=vm.createContext({P,S,ctx,document,window:document,paused:false,grid:v=>v,masterIn:{},GMS:{},normGain:()=>1,
    setInterval:f=>{timers.add(f);return f},clearInterval:f=>timers.delete(f),
    killSched(){},clearTimeout(){},autoTimer:0,lastDone:null,advanceGeneration(){},diagnostic(){},renderLearn(){},
    setCycle(){},ultraKill(){},recordAutoMix(){},gmKill(){},markPlayed(){},evictBuffers(){},renderAll(){},status(){},
    prepareNext:o=>calls.push([S.cur,o.skipAdvanced])});
  vm.runInContext(section('function syncPlayback(', 'function ensureCtx(')+section('function releaseFinishedMix(', '/* ---------- Choix')+
    section('function scheduleMix(){','async function scheduleGapless')+section('function handoff(){','async function togglePlay'),x);
  assert.ok(x.scheduleMix());
  const first=P.sched,ended=first.srcClip.onended;
  listeners.visibilitychange();listeners.visibilitychange();
  assert.equal(timers.size,1);
  ended();assert.equal(calls.length,0);
  ctx.currentTime=first.tSwap;
  ended();ended();
  assert.equal(P.srcA,first.srcB);
  assert.deepEqual(calls,[[1,undefined]]);
  P.sched={kind:'gapless',j:2,tSwap:20,srcB:{},gB:{gain:{value:1}},resume:0};
  ctx.currentTime=21;
  ended();assert.equal(calls.length,1);
  ctx.state='suspended';const tick=[...timers][0];
  tick();assert.equal(calls.length,1);
  ctx.state='running';tick();tick();
  assert.deepEqual(calls,[[1,undefined],[2,undefined]]);
  document.hidden=false;listeners.pageshow();
  assert.equal(timers.size,0);
  assert.equal(calls.length,2);
});

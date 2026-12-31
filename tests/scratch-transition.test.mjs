import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {finishState,heardFinish,scratchProposal,buildScratchTransition,scratchPosition} from '../scratch-transition.js';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
function song(){
  const beats=Array.from({length:41},(_,k)=>k/2);
  return {durationSec:20.37,audible:{start:0,end:20.37},perBar:{activity:Array(11).fill(.8),lowActivity:Array(11).fill(.75)},
    grid:{beatBPM:120,tempoStatus:'stable',confidence:.94,beats,downbeats:beats.filter((_,k)=>k%4===0)}};
}
function signal(channels,length,sampleRate){
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {sampleRate,numberOfChannels:channels,length,getChannelData:k=>data[k]};
}
const sr=16000,ctx={sampleRate:sr,createBuffer:signal};
function clip(hz,lead=0,ch=2){
  const b=signal(ch,sr*21,sr);
  for(let k=0;k<ch;k++){
    const x=b.getChannelData(k);
    for(let i=lead;i<x.length;i++){
      const t=(i-lead)/sr;
      x[i]=.15*Math.sin(2*Math.PI*hz*t)*(.8+.2*Math.cos(t*7))+.22*Math.exp(-32*(t%.5))*Math.sin(2*Math.PI*(k+1)*88*t);
    }
  }
  return b;
}
let result;
globalThis.self={postMessage:r=>{result=r}};
await import('../engine-worker.js?scratch-integration');
const worker={call:async(m,transfer)=>{
  assert.equal(m.op,'scratchOut');
  self.onmessage({data:structuredClone(m,{transfer})});
  assert.equal(result.ok,true,result.error);
  return result;
}};
test('Fin DJ · seule une sortie entendue change le choix, puis le fondu revient avant une autre variante',()=>{
  const a=song(),b=song(),choices=[];
  let state=finishState();
  for(let k=0;k<8;k++){
    const proposed=scratchProposal(a,b,state);
    const plan=proposed?{scratch:true,variant:proposed.variant,effects:[{end:.5}]}:{T:20};
    const sc={kind:'mix',tClip:10,res:{},plan};
    choices.push(proposed?.variant??'fondu');
    assert.equal(heardFinish(state,sc,10.15),false);
    assert.deepEqual(scratchProposal(a,b,state),proposed);
    assert.equal(heardFinish(state,sc,11),true);
    assert.equal(heardFinish(state,sc,11.1),false);
    state=finishState(state.regular+','+state.variant);
  }
  assert.deepEqual(choices,[1,'fondu',2,'fondu',0,'fondu',1,'fondu']);
});
test('Fin DJ · respect des grilles, de la dernière mesure, des intros douces et de la position de lecture',()=>{
  const a=song(),b=song(),st=finishState();
  const proposal=(opts={})=>scratchProposal(a,b,st,opts);
  assert.deepEqual(proposal().beats,[16,16.5,17,17.5,18,18.5,19,19.5,20]);
  assert.equal(proposal({minStart:16.5}).beats.length,5);
  assert.equal(proposal({minStart:18.01}),null);
  assert.equal(proposal({ultra:true}),null);
  b.fadeIn={end:6};assert.equal(proposal(),null);b.fadeIn=null;
  b.perBar.activity[0]=b.perBar.lowActivity[0]=.05;assert.equal(proposal(),null);
  b.perBar.activity[0]=.95;
  a.grid.confidence=.2;assert.equal(proposal(),null);a.grid.confidence=.92;
  a.grid.beats[38]=19.26;assert.ok(proposal()?.end<=18);
  a.grid.downbeats=[];assert.equal(proposal(),null);
});
test('Fin DJ · deux canaux transférés au worker, A intact, B sans blanc ni doublon au retour natif',async()=>{
  for(const minStart of [0,17]){
    const a=clip(240),b=clip(410,3200,1),p=scratchProposal(song(),song(),finishState(),{minStart});
    const res=await buildScratchTransition(ctx,worker,a,b,p,.85,.77);
    assert.ok(res);
    const {plan,buffer,resume}=res;
    assert.equal(plan.beats,minStart?4:8);
    assert.equal(plan.scratch,true);assert.ok(plan.entry.time>=.197&&plan.entry.time<=.201);
    assert.equal(plan.effects.at(-1).end,plan.Lo);
    assert.equal(plan.effects.at(-1).kind,'scratch');
    assert.equal(scratchPosition(plan,plan.Lo).phase,'Entrée directe');
    assert.equal(Math.round((resume-plan.entry.time)*sr),buffer.length-plan.Lo*sr);
    for(const c of [0,1]){
      const x=buffer.getChannelData(c);
      assert.equal(x[5],Math.fround(a.getChannelData(c)[p.start*sr+5]*.85));
      assert.equal(x[plan.Lo*sr-1],0);
      assert.equal(x[plan.Lo*sr],0);
      const offset=Math.round(sr*plan.entry.time);
      for(let j=40;j<2*sr;j++)assert.equal(x[plan.Lo*sr+j],Math.fround(.77*b.getChannelData(0)[offset+j]));
      assert.equal(x.at(-1),Math.fround(.77*b.getChannelData(0)[Math.round(resume*sr)-1]));
    }
  }
});
test('Fin DJ · un silence ou un refus du moteur garde le raccord habituel',async()=>{
  const a=clip(222),b=clip(444),p=scratchProposal(song(),song(),finishState());
  assert.equal(await buildScratchTransition(ctx,worker,a,signal(1,sr*6,sr),p,1,1),null);
  assert.equal(await buildScratchTransition(ctx,worker,signal(1,sr*21,sr),b,p,1,1),null);
});
test('Lecture et aperçu · un seul rendu, aucun AutoMix sous les scratchs, repli sur la même paire',async()=>{
  let forced=false,advanced=false,calls=0,classic=0,forcedMode=null;
  const S={cur:0,nextIdx:1,tracks:[{analysis:song(),buffer:clip(220)},{analysis:song(),buffer:clip(440)}],finishes:finishState()};
  const x=vm.createContext({S,ctx,gmOn:()=>true,ultraOn:()=>advanced,mixAllowed:()=>!forced,cloudUrl:()=>null,
    ls:key=>key==='djFxMode'?forcedMode:null,ensureCtx:()=>ctx,getBuffer:async i=>S.tracks[i].buffer,curPos:()=>0,
    checkGeneration(){},normGain:()=>1,scratchProposal,buildScratchTransition,diagnostic(){},intensityFor:()=>1,
    ctxOf:()=>'',mixHistory:()=>({}),techniqueFor:()=>null,autoReasonFor:()=>null,lengthFor:()=>null,entryMode:()=>null,
    learnBias:()=>null,learn:{enabled:false},profileStats:()=>null,buildBest:async()=>{classic++;return {plan:{fixedAutoMix:true}}}});
  vm.runInContext(section('function proposeFinish(', 'async function scheduleContinuityBackup('),x);
  const w={call(m,transfer){if(m.op==='plan')return {plan:{ok:true,plans:[]}};calls++;return worker.call(m,transfer)}};
  for(const deferStems of [true,false]){
    const r=await x.buildMix(0,1,{},{worker:w,deferStems});
    assert.ok(r.res.plan.scratch);
  }
  assert.equal(calls,2);assert.equal(classic,0);
  forced=true;assert.equal(x.proposeFinish(0,1),null);forced=false;
  advanced=true;assert.equal(x.proposeFinish(0,1),null);advanced=false;
  forcedMode='brake';assert.equal(x.proposeFinish(0,1),null);forcedMode='auto';
  const fallback=await x.buildMix(0,1,{},{worker:{call:m=>m.op==='plan'?{plan:{ok:true,plans:[]}}:{rendered:false}}});
  assert.ok(fallback.res.plan.fixedAutoMix);assert.equal(classic,1);
});
test('Programmation · la sortie, le départ de B et sa reprise utilisent une seule horloge',async()=>{
  const a=clip(200),b=clip(310),p=scratchProposal(song(),song(),finishState());
  const res=await buildScratchTransition(ctx,worker,a,b,p,1,1);
  const starts=[],gain=[];
  const S={mix:{j:1,res},tracks:[{buffer:a},{buffer:b}]},P={srcA:{},startedAt:1,startPos:5,baseGain:1,
    gainA:{gain:{cancelScheduledValues(){},setValueAtTime:(...args)=>gain.push(args)}}};
  const context={...ctx,currentTime:1,createBufferSource:()=>({connect(){},start(...args){starts.push({source:this.buffer,args})}}),createGain:()=>({gain:{},connect(){}})};
  const x=vm.createContext({S,P,ctx:context,grid:t=>Math.round(t*sr)/sr,normGain:()=>1,masterIn:{},setCycle(){},killSched(){}});
  vm.runInContext(section('function scheduleMix(){','async function scheduleGapless'),x);
  assert.ok(x.scheduleMix());
  const {tStart,tSwap}=P.sched;
  assert.equal(tStart,12);assert.equal(tSwap,18);
  assert.deepEqual(gain.at(-1),[0,tStart]);
  assert.deepEqual(starts.filter(s=>s.source===b).map(s=>s.args),[[tSwap,res.resume]]);
  assert.equal(tSwap-tStart,res.buffer.length/sr);
});
test('L’analyse peut anticiper le vrai début sonore de plus d’une seconde',async()=>{
  const a=clip(320),b=clip(450,sr*2),entry=song();entry.audible.start=.9;
  const proposal=scratchProposal(song(),entry,finishState());
  const res=await buildScratchTransition(ctx,worker,a,b,proposal,1,1);
  assert.ok(res.plan.entry.time>=1.997&&res.plan.entry.time<=2.001);
  assert.ok(res.resume>=3.997&&res.resume<=4.001);
});
test('Un aperçu influence la prochaine prise sans valider le son avant écoute',()=>{
  let saved=null;
  const S={finishes:finishState()},P={preview:true,sched:{kind:'mix',tClip:10,res:{},plan:{scratch:true,variant:1,effects:[{end:.5}]}}};
  const x=vm.createContext({S,P,heardFinish,ls:(_,s)=>saved=s});
  vm.runInContext(section('function recordAutoMix(', 'function rememberEntry('),x);
  x.recordAutoMix(P.sched,11);assert.equal(saved,null);
  assert.equal(S.finishes.variant,-1);assert.equal(S.previewFinishes.variant,1);
  P.preview=false;P.sched={kind:'mix',tClip:10,res:{},plan:{T:20}};
  x.recordAutoMix(P.sched,10);assert.equal(saved,null);
  x.recordAutoMix(P.sched,12);assert.equal(saved,'1,1');
  assert.equal(S.previewFinishes,null);
  assert.equal(scratchProposal(song(),song(),S.finishes).variant,2);
});

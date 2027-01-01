import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {finishState,heardFinish,scratchProposal,relayBars,buildScratchTransition,scratchPosition} from '../scratch-transition.js';
import {incomingVoice,outgoingVoice} from '../vocal-source.js';
import {estimatedTruePeak,PEAK_CEILING} from '../dsp.js';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const sr=12000;
const ctx={sampleRate:sr,createBuffer(ch,length){
  const pcm=Array.from({length:ch},()=>new Float32Array(length));
  return {sampleRate:sr,numberOfChannels:ch,length,duration:length/sr,getChannelData:i=>pcm[i]};
}};
const tone=(t,f)=>Math.sin(2*Math.PI*f*t);
function track(b,beat=.5,long=false){
  const beats=Array.from({length:121},(_,i)=>beat*i),downbeats=beats.filter((_,k)=>!(k%4));
  const grid={beatBPM:60/beat,tempoStatus:'stable',confidence:.91,beats,downbeats,pulsesPerBar:4};
  const durationSec=beats.at(-1),buffer=ctx.createBuffer(1,Math.round(durationSec*sr)),x=buffer.getChannelData(0);
  const endBar=long?22:16;
  const section={label:'chorus',confidence:.91,start:downbeats[12],end:downbeats[endBar],startBar:12,endBar};
  const voice=new Float32Array(x.length),bed=new Float32Array(x.length);
  for(let i=0;i<x.length;i++){
    const t=i/sr,q=(t/beat)%1;
    const env=Math.max(0,Math.min((q-.06)/.05,1,(.86-q)/.14));
    const yaw=.065*tone(t,177)+.118*tone(t,354)+.07*tone(t,708)+.04*tone(t,1239);
    voice[i]=b?(t>=section.start&&t<section.end?env*yaw:0):.083*tone(t,463);
    bed[i]=.138*tone(t,b?82:59)+.025*tone(t,293);
    x[i]=bed[i]+voice[i];
  }
  const analysis={grid,durationSec,audible:{start:0,end:durationSec},key:{camelot:'8A',conf:.93},
    perBar:{activity:downbeats.map(()=>.82),lowActivity:downbeats.map(()=>.8)},structure:{sections:b?[section]:[]}};
  const offset=b?section.start-.5:durationSec-16;
  const separate=(L,R,rate)=>{
    const start=b?Math.round(offset*sr):voice.length-L.length,take=x=>x.slice(start,start+L.length);
    const pair=z=>({L:z,R:z.slice()}),blank=new Float32Array(L.length);
    return {vocals:pair(take(voice)),drums:pair(blank),bass:pair(take(bed)),other:pair(blank.slice())};
  };
  return {buffer,analysis,voice,bed,separate,section};
}
async function run(beat=.5,failA=false,long=false){
  const A=track(false),B=track(true,beat,long),tracks=[A,B],calls=[];
  const proposal=scratchProposal(A.analysis,B.analysis,finishState(),{grand:true,preferOverlap:long});
  assert.equal(proposal.beats.length,long?33:17);
  let reply;
  globalThis.self??={};globalThis.self.postMessage=r=>{reply=r};
  await import('../engine-worker.js?relay');
  const worker={call:async(m,transfer)=>{
    assert.equal(m.op,'scratchOut');assert.ok(!m.bL&&!m.bR);
    await self.onmessage({data:structuredClone({...m,id:1},{transfer})});return reply;
  }};
  const context=vm.createContext({AbortController,setTimeout,clearTimeout,cacheUid:()=> 'active',P:{gen:1},S:{tracks},
    gmOn:()=>true,advancedSepFor:()=>async(...args)=>{
      const track=calls.length===0?B:A;calls.push(track===A?'A':'B');
      if(failA&&track===A)throw Error('séparation indisponible');
      return track.separate(...args);
    },cloudQual:()=> 'fast',incomingVoice,outgoingVoice,relayBars,buildScratchTransition,normGain:()=>1});
  vm.runInContext(app.slice(app.indexOf('async function vocalFinish('),app.indexOf('async function buildMix(')),context);
  const r=await context.vocalFinish(0,1,A,B,ctx,proposal,40,{gen:1,worker,signal:new AbortController().signal});
  if(!long||!failA)assert.ok(r,reply?.why);
  return {A,B,r,calls,proposal};
}
function amplitude(x,a,b,hz){
  let s=0,c=0;
  const begin=Math.round(a*sr),end=Math.round(b*sr);
  for(let i=begin;i<end;i++){s+=x[i]*tone(i/sr,hz);c+=x[i]*Math.cos(2*Math.PI*hz*i/sr)}
  return Math.hypot(s,c)*2/(end-begin);
}
test('GrandMix · le refrain de B remplace la voix de A. Scratch superposé, coupure, boucle vocale et départ natif',async()=>{
  for(const beat of [.5,.49]){
    const {A,B,r,calls}=await run(beat),p=r.plan,x=r.buffer.getChannelData(0);
    assert.deepEqual(calls,['B','A']);assert.ok(p.relay?.chorus);
    assert.equal(p.beats,16);assert.equal(p.Lo,8);
    assert.ok(p.effects.every(e=>e.source==='B'&&e.stem==='vocals'));
    const hook=p.effects.find(e=>e.kind==='vocal');
    assert.equal(hook.technique,'chorus');assert.equal(hook.start,2);assert.equal(hook.end,6);
    assert.ok(hook.src+p.vocalOffset>=B.section.start-.01);
    assert.ok(amplitude(x,0,.12,463)>.075);
    assert.ok(amplitude(x,2,4,463)<.005);
    assert.ok(amplitude(x,2,4,59)>.13);
    assert.ok(amplitude(x,2,4,354)>.03);
    assert.ok(amplitude(x,2,4,82)<.004);
    const hand=p.effects.find(e=>e.kind==='scratch'&&e.start>hook.start&&e.end<hook.end);
    assert.ok(hand&&hand.end-hand.start>=.99);
    assert.ok(scratchPosition(p,hand.start+.05).bPos>p.vocalOffset+hand.src);
    assert.deepEqual(p.relay.cut,[6.75,7]);
    assert.ok(x.subarray(6.75*sr,7*sr).every(v=>v===0));
    assert.equal(scratchPosition(p,6.8).phase,'Coupure');
    assert.ok(amplitude(x,7,8,59)<.005);
    const loops=p.effects.filter(e=>e.kind==='loop');
    assert.equal(loops.length,5);assert.equal(loops[0].start,7);assert.equal(loops.at(-1).end,8);
    assert.ok(loops.every(e=>x.subarray(e.start*sr,e.end*sr).some(v=>Math.abs(v)>.04)));
    assert.ok(estimatedTruePeak(x)<=PEAK_CEILING+.00001);
    assert.equal(r.resume,p.entry.time+2);
    assert.equal(x.at(-1),B.buffer.getChannelData(0)[Math.round(r.resume*sr)-1]);
    assert.equal(A.buffer.length,60*sr);
  }
});
test('GrandMix · la prise de A manque, le scratch vocal long reste disponible sans coupure du disque',async()=>{
  const {r,calls}=await run(.5,true),p=r.plan;
  assert.deepEqual(calls,['B','A']);assert.equal(p.relay,null);
  assert.ok(!p.effects.some(e=>e.kind==='vocal'));
  assert.ok(amplitude(r.buffer.getChannelData(0),6.75,7,59)>.115);
});
test('Le relais est occasionnel et protégé contre une rupture de grille ou une mauvaise tonalité',()=>{
  const a=track(false).analysis,b=track(true).analysis;
  const choose=(state=finishState())=>scratchProposal(a,b,state,{grand:true});
  assert.equal(choose().relay,true);
  const s=finishState(),sc={kind:'mix',tClip:0,res:{},plan:{scratch:true,relay:true,variant:1,effects:[{kind:'cut',end:.5},{kind:'scratch',end:2}]}};
  assert.equal(heardFinish(s,sc,.75),false);assert.equal(heardFinish(s,sc,2),true);
  assert.equal(choose(s),null);
  assert.equal(choose(finishState('1,1,1')).relay,false);
  b.key.camelot='2B';assert.equal(choose().relay,false);
  a.perBar.phraseStrength=[];a.perBar.phraseStrength[28]=.96;
  assert.ok(choose().beats.length<=9);
});

test('GrandMix · 12 s de refrain sur la rythmique de A, la séquence de fin reste sur la dernière mesure',async()=>{
  for(const beat of [.50,.49]){
    const {A,B,r,calls}=await run(beat,false,true),p=r.plan,x=r.buffer.getChannelData(0);
    assert.deepEqual(calls,['B','A']);
    assert.equal(p.beats,32);
    assert.equal(p.clipStart,44);
    assert.equal(p.Lo,16);
    assert.ok(p.relay?.chorus);
    const hook=p.effects.find(e=>e.kind==='vocal');
    assert.deepEqual([hook.start,hook.end,hook.grid.length],[2,14,25]);
    assert.ok(p.effects.every(e=>e.kind==='vocal'||e.end<=2||e.start>=12));
    for(let i=2;i<12;i++){
      assert.ok(amplitude(x,i,i+1,59)>.12,'basse de A');
      assert.ok(amplitude(x,i,i+1,463)<.005,'voix de A retirée');
      assert.ok(amplitude(x,i,i+1,82)<.004,'aucune basse de B');
      // Deux syllabes recalées peuvent avoir des phases opposées. Vérifier
      // chaque moitié de temps au lieu de les sommer sur une seconde.
      for(let j=0;j<4;j++)assert.ok(amplitude(x,i+j/4,i+(j+1)/4,354)>.04,'chant de B à '+(i+j/4));
      const state=scratchPosition(p,i+.2);
      assert.ok(Math.abs(state.bPos-(p.vocalOffset+hook.src+(i+.2-2)*beat/.5))<1/sr);
    }
    assert.deepEqual(p.relay.cut,[14.75,15]);
    assert.ok(x.subarray(14.75*sr,15*sr).every(v=>v===0));
    assert.equal(p.effects.filter(e=>e.kind==='loop')[0].start,15);
    assert.ok(estimatedTruePeak(x)<=PEAK_CEILING+.00001);
    assert.equal(x.at(-1),B.buffer.getChannelData(0)[Math.round(r.resume*sr)-1]);
    assert.equal(p.clipStart+p.Lo,A.analysis.durationSec);
  }
});
test('Relais prolongé · refuser un couplet trop court, une grille cassée, une fin muette ou un retrait de A impossible',async()=>{
  const a=track(false),b=track(true),options={grand:true,preferOverlap:true};
  const pick=()=>scratchProposal(a.analysis,b.analysis,finishState(),options),p=pick();
  const voice=await incomingVoice({...b,preferChorus:true});
  assert.ok(p.extended&&voice);
  assert.deepEqual(relayBars(a.analysis,b.analysis,p,voice,sr),[]);
  b.analysis.key.camelot='2B';assert.equal(pick(),null);
  b.analysis.key.camelot='8A';
  a.analysis.perBar.activity[25]=0;
  assert.equal(pick(),null);
  a.analysis.perBar.activity[25]=.82;
  a.analysis.grid.beats[99]+=.18;assert.equal(pick(),null);
  const {r,calls}=await run(.5,true,true);
  assert.equal(r,null);assert.deepEqual(calls,['B','A']);
});

test('GrandMix · adapter le nombre de mesures au tempo et à la durée des prises disponibles',()=>{
  for(const [bpm,count] of [[85,24],[100,24],[110,32],[120,32],[140,32],[150,40],[180,48]]){
    const step=60/bpm,beats=Array.from({length:361},(_,i)=>i*step);
    const grid={beatBPM:bpm,tempoStatus:'stable',confidence:.92,beats,downbeats:beats.filter((_,i)=>!(i%4))};
    const a={durationSec:beats.at(-1),grid,key:{camelot:'8A',conf:.96}};
    const p=scratchProposal(a,a,finishState(),{grand:true,preferOverlap:true});
    assert.ok(p?.extended,bpm);
    assert.equal(p.beats.length-1,count,bpm);
    assert.ok(p.end-p.start>=12&&p.end-p.start<=17.75);
    assert.equal(p.end,beats.at(-1));
    assert.ok((count-8)*step<=Math.max(14,32*step)-.6);
  }
});

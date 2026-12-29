import test from 'node:test';
import assert from 'node:assert/strict';
import {gmWindow,donorStarts,mixSectionAt} from '../grandmix.js';
import {ULTRA,rankUltraDonors,ultraOps} from '../ultramix.js';

function track(key,sections=[],confidence=.89){
 const beats=Array.from({length:361},(_,i)=>i/2);
 const analysis={durationSec:180,audible:{start:0,end:180},key:{camelot:'6A',conf:.9},
  grid:{beatBPM:120,confidence:.95,pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>!(i%4))},
  perBar:{barLUFS:Array(90).fill(-14),activity:Array(90).fill(.55),phraseStrength:Array(90).fill(.1)}};
 if(sections.length)analysis.structure={version:'structure-v1',confidence,
  sections:sections.map(([startBar,endBar,label])=>({startBar,endBar,start:2*startBar,end:2*endBar,label,confidence}))};
 return {key,analysis};
}

test('GrandMix prefers a complete refrain without relaxing the handoff or the timing veto',()=>{
 const labels=[[43,51,'chorus']];
 const window=(t,accept)=>gmWindow(t.analysis,20,107,()=>0,100,accept);
 const plain=window(track('A')),a=track('A',labels);
 assert.equal(plain.startBar,45);
 const w=window(a);
 assert.equal(w.startBar,43);
 assert.equal(w.section,'chorus');
 assert.equal(w.w1,102);
 assert.equal(w.T,plain.T);
 assert.ok(window(a,w=>w.w0>=90).w0>=90);
 assert.deepEqual(window(track('A',labels,.58)),plain);
 assert.deepEqual(window(track('A',[[43,51,'unknown']])),plain);
 assert.equal(donorStarts(a.analysis,32)[0].bar,43);
 a.analysis.grid.source='ultra-local';
 assert.equal(mixSectionAt(a.analysis,43),null);
 assert.deepEqual(window(a),plain);
});

const chroma=pc=>Float32Array.from({length:1100*12},(_,i)=>Number(i%12===pc));
const sections=[[43,55,'verse'],[55,59,'break'],[59,67,'chorus'],[67,75,'verse'],[75,82,'drop']];
function plan(A,C,pc=0,maxEndGap=12){
 const B={key:'B'},ranked=rankUltraDonors(A,B,[C]);
 const options={earliest:30,exitLimit:155,sr:44100,count:1,prefs:{style:'performance'},
  aChroma:chroma(0),chromas:new Map([['C',chroma(pc)]]),maxEndGap};
 return ultraOps.ultraPlan({A,B,ranked,options,count:1}).result;
}

test('UltraMix uses a measured break, keeps the chorus melody and returns A for the drop',()=>{
 const a=track('A',sections),c=track('C',[[13,29,'verse']]);
 const p=plan(a,c);
 assert.ok(p.ok,p.why);
 assert.equal(p.startBar,43);
 assert.equal(p.resume,150);
 assert.equal(p.end,p.resume);
 assert.ok(p.T>=60&&p.cloudCalls<=ULTRA.maxCalls&&p.requestSec<=ULTRA.maxCloudSec);
 assert.equal(p.donors[0].from,26);
 assert.equal(p.blocks[3].scene,'respiration');
 assert.ok(!p.blocks[3].roles.includes('bass'));
 assert.equal(p.blocks[4].scene,'relance');
 assert.equal(p.blocks[4].landings[0].strength,.89);
 assert.ok(p.blocks.slice(4,6).every(b=>b.section==='chorus'&&!b.roles.includes('other')));
 assert.equal(p.blocks[4].out[0]+p.start,118);
 assert.equal(p.master,undefined);
 assert.equal(plan(a,c,6).ok,false);
 const tight=plan(a,c,0,1);
 assert.ok(tight.ok,tight.why);
 assert.equal(tight.resume,152);
});

test('uncertain or outdated structures give the same UltraMix as no labels',()=>{
 const a=track('A',sections,.61),c=track('C',[[13,29,'verse']],.61);
 const plain=plan(track('A'),track('C'));
 assert.ok(plain.ok,plain.why);
 assert.deepEqual(plan(a,c),plain);
 const obsolete=track('A',sections);
 obsolete.analysis.structure.version='old-grid';
 assert.deepEqual(plan(obsolete,track('C')),plain);
});

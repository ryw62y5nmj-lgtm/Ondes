import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planTransition,autoMixContractViolations,applyFixedSweep,SWEEP_PROFILES,chooseSweepProfile,sampleCurve} from '../engine.js';
import {gesturePairKey,requiredGestureSequence} from '../dj-fx-plan.js';
import {applyDjEffect} from '../effects.js';
import {chooseLocalGmPattern,localGmAccent,LOCAL_GM_PATTERNS,gmOps} from '../grandmix.js';
const song=(id,bpm=120,key='8A')=>{
 const duration=180,beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>i*60/bpm),nb=Math.ceil(duration*bpm/240);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},key:{camelot:key,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(nb).fill(.15),perBar:{barLUFS:Array(nb).fill(-14)},sections:[]};
};
test('Six profils physiquement distincts : rotation globale malgré les noms techniques, préparation et courbes continues',()=>{
 const recent=[],signatures=new Set();
 for(let i=0;i<6;i++){
  const p=chooseSweepProfile('filter-blend','constante',{},recent);
  assert.ok(!recent.some(v=>Number(v.split('|').at(-1))===p));
  const automation=[],effects=[],lead=applyFixedSweep(automation,effects,18,'filter-blend',p,false,.5,{preSec:6});
  assert.equal(automation.length,4);assert.deepEqual(automation[2].points,automation[3].points);
  assert.ok(lead.curves[0].points.at(-1).v===9000);
  assert.ok(effects.find(e=>e.type==='exitPrep').start<0);
  signatures.add(JSON.stringify(automation.map(o=>sampleCurve(o.points,18,2))));
  recent.push('filter-blend|'+p);
 }
 assert.equal(signatures.size,SWEEP_PROFILES.length);
});
test('Séquence de 18 transitions : diversité des profils, gestes, ordre et temps sans renoncer au contrat',()=>{
 const recentTechniques=[],recentProfiles=[],recentGesturePairs=[],positions=new Set(),profiles=new Set(),pairs=new Set();
 for(let i=0;i<18;i++){
  const bpm=[120,120,86,93,91.5,180,102.1,100.8,80][i%9],B=[120,120,93,86,180,91.5,100.8,102.1,88][i%9];
  const r=planTransition(song('a',bpm),song('b',B,i%5===4?'3A':'8A'),'equilibre',{fixedAutoMix:true,grandMix:true,recentTechniques,recentProfiles,recentGesturePairs});assert.ok(r.ok,r.reason);
  const p=r.plans[0],pair=gesturePairKey(p.djSequence);
  assert.deepEqual(autoMixContractViolations(p),[]);
  assert.notEqual(p.sweepProfile,Number(recentProfiles.at(-1)?.split('|').at(-1)));
  assert.notEqual(pair,recentGesturePairs.at(-1));assert.notEqual(pair.split('>').reverse().join('>'),recentGesturePairs.at(-1));
  assert.ok(p.djSequence.every(g=>g.type==='double-drop'||g.depth<=.70&&g.fadeSec>=.04));
  profiles.add(p.sweepProfile);pairs.add(pair.split('>').sort().join('>'));positions.add(p.djSequence.map(g=>Math.round(g.start/p.Lo*20)).join(','));
  recentTechniques.push(p.technique);recentProfiles.push(p.technique+'|'+p.sweepProfile);recentGesturePairs.push(pair);
 }
 assert.equal(profiles.size,6);assert.ok(pairs.size>=9,pairs.size);assert.ok(positions.size>=5,positions.size);
});
test('Phrasés locaux GrandMix: rotation et différences audibles sur PCM à volume contrôlé',()=>{
 const recent=[],sr=16000,T=12,beatT=Array.from({length:24},(_,i)=>i*.5);
 const A=Float32Array.from({length:sr*T},(_,i)=>.15*Math.sin(2*Math.PI*180*i/sr)+.06*Math.sin(2*Math.PI*440*i/sr));
 const B=Float32Array.from({length:sr*T},(_,i)=>{const t=i/sr,q=t%.5;return .25*Math.sin(2*Math.PI*2200*q)*Math.exp(-42*q)});
 const outputs=[];
 for(let k=0;k<3;k++){
  const pattern=chooseLocalGmPattern(recent);assert.ok(!recent.includes(pattern));recent.push(pattern);
  const r=gmOps.gmRecovery({sr,bsr:sr,L:A,R:A,bL:B,bR:B,beatT,donorBeats:beatT,playbackGain:1,joined:true,pattern});
  assert.ok(r.ok,r.why);assert.equal(r.L[0],A[0]);assert.equal(r.L.at(-1),A.at(-1));assert.ok(r.metrics.peakValid);outputs.push(r.L);
 }
 assert.equal(new Set(recent).size,LOCAL_GM_PATTERNS.length);
 for(let k=1;k<outputs.length;k++){let d=0;for(let i=0;i<A.length;i++)d+=Math.abs(outputs[k][i]-outputs[k-1][i]);assert.ok(d>1,'motifs réellement distincts')}
});
test('Les deux gestes ont une entrée et sortie adoucies, sans toucher la lecture hors geste',()=>{
 const sr=22050,T=19,L=Float32Array.from({length:sr*T},(_,i)=>.2*Math.sin(i*.07)),R=Float32Array.from(L,x=>-x);
 const recent=[];for(let k=0;k<6;k++){
  const g=requiredGestureSequence({align:true,Lo:18,beatSec:.5,seed:'a',sweepProfile:k,recentPairs:recent});
  assert.equal(g.length,2);recent.push(gesturePairKey(g));
  for(const p of g){
   const r=applyDjEffect(L,R,sr,p),i=Math.round(p.start*sr),j=Math.round((p.start+p.duration)*sr);
   assert.equal(r.L[i-1],L[i-1]);assert.equal(r.L[j],L[j]);assert.ok(Math.abs(r.L[i]-L[i])<.001);assert.ok(Math.abs(r.L[j-1]-L[j-1])<.001);
  }
 }
});

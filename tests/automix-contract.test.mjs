import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planTransition,autoMixContractViolations,energyRecoveryVariant,adaptRecoveryEnergy,crossedSweepVariant,TECHNIQUES,integrate,autoMixTargetDuration,fixedAutoMixTiming} from '../engine.js';
import {requiredGestureSequence,gesturePairKey,RHYTHMIC_GESTURES} from '../dj-fx-plan.js';
import {applyDjEffect} from '../effects.js';
import {chooseGrandMixVariant} from '../grandmix.js';
function song(id,bpm,key='8A',confidence=.95,duration=210){
 const bar=240/bpm,nb=Math.floor(duration/bar)+1,beats=Array.from({length:nb*4},(_,i)=>i*60/bpm);
 return {id,durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,pulsesPerBar:4,confidence,downbeats:beats.filter((_,i)=>i%4===0),beats,tempoStatus:'stable'},key:{camelot:key,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(nb).fill(.15),perBar:{barLUFS:Array(nb).fill(-14)},sections:[]};
}
const opts={fixedAutoMix:true,grandMix:true};
const pairs=[[45,45],[55,180],[60,160],[75,75],[80,80],[91.5,180],[106.1,90],[90,126],[120,120],[180,180],[210,67],[120,130,'3A'],[80,87,'3A'],[120,120,'3A']];
test('contrat AutoMix: toutes les propositions alignées durent 19–30s, balayent et comportent deux gestes',()=>{
 assert.ok(!TECHNIQUES['clean-blend']&&!TECHNIQUES['bass-swap']);
 for(const [a,b,key] of pairs){
  const x=song('a',a),y=song('b',b,key);
  const r=planTransition(x,y,'equilibre',opts);assert.ok(r.ok,a+' → '+b+': '+r.reason);
  for(const p of r.plans){
   assert.deepEqual(autoMixContractViolations(p),[],JSON.stringify([a,b,p.technique]));
   assert.ok(p.align&&p.fixedAutoMix&&p.T>=19&&p.T<=30&&p.spectralSweep&&!p.bands);
   assert.ok(p.Lo<p.T&&p.rate.points.at(-1)[1]===1);
   const wanted=p.overlapBars/p.tempo.k*240/p.tempo.tB;
   assert.ok(Math.abs(integrate(p.rate.points,p.Lo)-wanted)<.02,JSON.stringify([a,b,p.tempo,p.overlapBars,wanted,integrate(p.rate.points,p.Lo)]));
  }
 }
});
test('historique: rotation des techniques et des deux gestes réels sans répétition immédiate',()=>{
 const x=song('a',120),y=song('b',120),recentTechniques=[],recentGesturePairs=[],recentProfiles=[];
 for(let i=0;i<8;i++){
  const r=planTransition(x,y,'equilibre',{...opts,recentTechniques,recentGesturePairs,recentProfiles,djFxMode:'off'});assert.ok(r.ok,r.reason);
  const p=r.plans[0],pair=gesturePairKey(p.djSequence);
  assert.notEqual(p.technique,recentTechniques.at(-1));assert.notEqual(pair,recentGesturePairs.at(-1));
  assert.deepEqual(autoMixContractViolations(p),[]);
  recentTechniques.push(p.technique);recentGesturePairs.push(pair);recentProfiles.push(p.technique+'|'+p.sweepProfile);
 }
 assert.ok(new Set(recentTechniques).size>=6);assert.ok(new Set(recentGesturePairs).size>=6);
});
test('choix de geste préféré, dissonance et tempo variable: deux effets sans filtres DJ redondants',()=>{
 const grid=[0];for(let i=0;i<42;i++)grid.push(grid.at(-1)+.46+(i%2?.02:-.02));
 for(const mode of ['auto','off',...RHYTHMIC_GESTURES]){
  const p=requiredGestureSequence({mode,align:true,Lo:18,beatSec:.46,beatTimes:grid,seed:'a',recentPairs:['spinback>brake']});
  assert.equal(p.length,2,mode);assert.notEqual(p[0].type,p[1].type);
  if(RHYTHMIC_GESTURES.includes(mode))assert.ok(p.some(g=>g.type===mode));
  assert.ok(p[0].start+p[0].duration<=p[1].start);
  assert.ok(p.every(g=>grid.includes(g.start)&&RHYTHMIC_GESTURES.includes(g.type)));
 }
 const p=requiredGestureSequence({align:true,Lo:18,beatSec:.5,doubleDrop:{start:10,duration:2}});
 assert.equal(p.length,2);assert.equal(p[1].type,'double-drop');
});
test('les deux gestes modifient effectivement le signal, hors des zones il reste intact',()=>{
 const sr=22050,n=sr*19,L=Float32Array.from({length:n},(_,i)=>.3*Math.sin(i*.07)+.1*Math.sin(i*.11)),R=Float32Array.from(L,x=>-x);
 const seq=requiredGestureSequence({mode:'scratch',align:true,Lo:18,beatSec:.5,seed:'actuel'});
 const out=seq.reduce((v,g)=>applyDjEffect(v.L,v.R,sr,g),{L,R});
 for(const g of seq){const from=Math.round(g.start*sr),to=Math.round((g.start+g.duration)*sr);let diff=0;for(let i=from;i<to;i++)diff+=Math.abs(out.L[i]-L[i]);assert.ok(diff>1,g.type)}
 assert.deepEqual(out.L.slice(0,sr),L.slice(0,sr));assert.deepEqual(out.L.slice(-sr),L.slice(-sr));
});
test('repli énergétique: calage, balayage et deux gestes conservés; plan incomplet refusé',()=>{
 const p=planTransition(song('a',106.1),song('b',90),'equilibre',opts).plans.find(p=>energyRecoveryVariant(p));
 assert.ok(p);const r=energyRecoveryVariant(p);assert.ok(r.energyRecovery);assert.equal(r.technique,p.technique);
 assert.deepEqual(r.rate,p.rate);assert.deepEqual(r.djSequence,p.djSequence);assert.deepEqual(autoMixContractViolations(r),[]);
 assert.equal(crossedSweepVariant(p),null);assert.ok(autoMixContractViolations({...p,djSequence:[]}).length);
 const sr=8000,L=Float32Array.from({length:sr*20},(_,i)=>.15*Math.sin(i*.2)),B=Float32Array.from(L,x=>x*.5);
 assert.deepEqual(autoMixContractViolations(adaptRecoveryEnergy(r,L,L,0,B,B,sr)),[]);
});
test('GrandMix évite une association AutoMix + variante déjà jouée mais conserve la compatibilité',()=>{
 const input={harmonicOk:true,aligned:true,preferGroove:true,technique:'blend-eq'};
 const a=chooseGrandMixVariant(input),b=chooseGrandMixVariant({...input,comboHistory:Array(4).fill('blend-eq|'+a)});
 assert.notEqual(a,b);
 assert.ok(['percussion','drums'].includes(chooseGrandMixVariant({...input,harmonicOk:false,comboHistory:['blend-eq|percussion']})));
});

test('la durée adaptative augmente avec l’écart de tempo, dans les deux sens',()=>{
 assert.equal(autoMixTargetDuration(1),19.5);
 assert.equal(autoMixTargetDuration(1.4),autoMixTargetDuration(1/1.4));
 assert.ok(autoMixTargetDuration(1.4)>29);
 const short=fixedAutoMixTiming(18,9,1,1);
 const long=fixedAutoMixTiming(26,13,1.4,1);
 assert.ok(short.T>=19&&short.T<=21);
 assert.ok(long.T>=27&&long.T<=30);
 for(const [a,b] of [[90,126],[126,90]]){
  const r=planTransition(song('a',a),song('b',b),'equilibre',opts);
  assert.ok(r.ok,r.reason);
  assert.ok(r.plans[0].T>=27&&r.plans[0].T<=30);
  assert.deepEqual(autoMixContractViolations(r.plans[0]),[]);
 }
});

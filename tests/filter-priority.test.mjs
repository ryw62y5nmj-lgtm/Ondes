import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planTransition, sampleCurve} from '../engine.js';
import {deckProcess} from '../dsp.js';

// Grille déterministe d'une paire synthétique; les vérifications audio du moteur restent indépendantes.
function song(id,bpm=120,camelot='8A',duration=160){
  const bar=240/bpm,nb=Math.floor(duration/bar)+1;
  return {id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence:1,downbeats:Array.from({length:nb},(_,i)=>i*bar)},
    key:{camelot,conf:0.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(nb).fill(.15),
    perBar:{barLUFS:Array(nb).fill(-14)},sections:[]};
}
const a=song('a'),b=song('b');
const first=(A,B,intensity,options={})=>{
  const r=planTransition(A,B,intensity,options);assert.equal(r.ok,true,r.reason);return r.plans[0];
};
function swept(p){
  return p.automation.some(({target,points})=>{
    if(!/\.(lpfHz|hpfHz)$/.test(target))return false;
    const values=points.map(x=>x.v);
    const hi=Math.max(...values),lo=Math.min(...values);
    return hi/lo>=3&&(/hpfHz$/.test(target)?hi>=350:lo<=5000);
  });
}
test('AutoMix privilégie les variantes filtrées quand les tempos sont compatibles',()=>{
  for(const intensity of ['discret','equilibre','dj','long']){
    const p=first(a,b,intensity,{adaptive:true});
    assert.ok(['filter-blend','highpass-release','percussion-bridge'].includes(p.technique),intensity+': '+p.technique);
    assert.equal(swept(p),true,intensity+': '+p.technique);
  }
  const withStems=first(a,b,'dj',{adaptive:true,stemsLikely:true});
  assert.ok(['filter-blend','highpass-release','percussion-bridge'].includes(withStems.technique));
  assert.equal(swept(withStems),true);
});
test('l’apprentissage réordonne les choix admissibles et le choix manuel reste respecté',()=>{
  const p=first(a,b,'equilibre',{adaptive:true,learnBias:{'clean-blend':-2,'highpass-release':2}});
  assert.equal(p.technique,'highpass-release');
  assert.equal(first(a,b,'equilibre',{technique:'clean-blend'}).technique,'clean-blend');
  const next=first(a,b,'equilibre',{recentTechniques:['filter-sweep','filter-sweep']});
  assert.notEqual(next.technique,'filter-sweep');
});
test('tempos éloignés: conserve la sortie filtrée et sans étirement même après deux échos',()=>{
  const far=song('far',89);
  for(const recentTechniques of [[],['echo-out','echo-out']]){
    const p=first(a,far,'discret',{recentTechniques});
    assert.equal(p.technique,'echo-out');assert.equal(p.align,false);assert.ok(swept(p));
  }
});
test('repli filtré quand le titre est trop avancé pour une rampe de tempo, puis cut si nécessaire',()=>{
  for(const intensity of ['equilibre','discret']){
    const r=planTransition(a,b,intensity,{minStart:153.9});
    assert.equal(r.ok,true);assert.equal(r.plans[0].technique,'echo-out');
    assert.equal(r.plans[0].align,false);assert.ok(swept(r.plans[0]));
    assert.ok(r.plans.some(p=>p.technique==='cut'));
  }
  assert.equal(planTransition(a,b,'equilibre',{minStart:160}).ok,false);
});
test('le filtre passe-haut du plan atténue effectivement un grave dans le DSP sans IA',()=>{
  const p=first(a,b,'discret',{technique:'filter-sweep'});
  const hp=p.automation.find(c=>c.target==='A.hpfHz');assert.ok(hp);
  const sr=24000,hz=200,n=Math.ceil(p.Lo*sr),x=Float32Array.from({length:n},(_,i)=>0.3*Math.sin(2*Math.PI*80*i/sr));
  const y=deckProcess(x,x,sr,{hpfHz:sampleCurve(hp.points,p.T,hz)},hz,1,false,null,false).L;
  const rms=(arr,s,e)=>Math.sqrt(arr.subarray(s,e).reduce((sum,v)=>sum+v*v,0)/(e-s));
  const s=Math.floor(n*0.8),e=Math.floor(n*0.9);
  assert.ok(rms(y,s,e)<0.2*rms(x,s,e),'le balayage doit franchement retirer les graves');
});

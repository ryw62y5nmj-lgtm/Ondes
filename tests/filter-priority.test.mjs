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
test('AutoMix privilégie les balayages réels dans chaque intensité, même sans IA',()=>{
  for(const intensity of ['discret','equilibre','dj','long']){
    const p=first(a,b,intensity);
    assert.ok(swept(p),intensity+': '+p.technique);
  }
  assert.ok(swept(first(a,b,'dj',{stemsLikely:true})));
});
test('l’apprentissage réordonne les techniques filtrées et le choix manuel reste respecté',()=>{
  const p=first(a,b,'equilibre',{learnBias:{'clean-blend':5,'highpass-release':3}});
  assert.equal(p.technique,'highpass-release');
  assert.equal(first(a,b,'equilibre',{technique:'clean-blend'}).technique,'filter-blend');
  assert.equal(first(a,b,'equilibre',{technique:'bass-swap'}).technique,'filter-blend');
  const next=first(a,b,'equilibre',{recentTechniques:[p.technique,p.technique],learnBias:{'highpass-release':3}});
  assert.notEqual(next.technique,p.technique);assert.ok(swept(next));
});
test('tempos éloignés: conserve la sortie filtrée et sans étirement même après deux échos',()=>{
  const far=song('far',89);
  for(const recentTechniques of [[],['echo-out','echo-out']]){
    const p=first(a,far,'discret',{recentTechniques});
    assert.equal(p.technique,'echo-out');assert.equal(p.align,false);assert.ok(swept(p));
  }
});
test('repli filtré si la durée le permet, refus si moins de 10 secondes restent',()=>{
  for(const intensity of ['equilibre','discret']){
    const r=planTransition(a,b,intensity,{minStart:153.9});
    assert.equal(r.ok,false);
    const earlier=planTransition(a,b,intensity,{minStart:140});
    assert.equal(earlier.ok,true,earlier.reason);
    assert.ok(earlier.plans.every(p=>p.Lo>=10&&p.Lo<=30&&p.T<=30));
  }
  assert.equal(planTransition(a,b,'equilibre',{minStart:160}).ok,false);
});
test('durées bornées pour tous les styles et tempos',()=>{
  for(const bpm of [75,89,120,160,180])for(const intensity of ['discret','equilibre','dj','long']){
    const r=planTransition(song('a',bpm),song('b',bpm),intensity,{adaptive:true});
    assert.equal(r.ok,true,r.reason);
    assert.ok(r.plans.every(p=>p.Lo>=10&&p.Lo<=30&&p.T<=30));
  }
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

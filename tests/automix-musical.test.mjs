import test from 'node:test';
import assert from 'node:assert/strict';
import {planTransition,autoMixContractViolations,sampleCurve,integrate,energyRecoveryVariant,adaptRecoveryEnergy} from '../engine.js';
import {spectralDeck} from '../dsp.js';
import {STRUCTURE_VERSION} from '../music-structure.js';

function song(id,bpm=120,confidence=.95){
  const beats=Array.from({length:Math.floor(180*bpm/60)+1},(_,i)=>i*60/bpm);
  const downbeats=beats.filter((_,i)=>!(i%4)),bars=v=>downbeats.map(()=>v);
  return {id,durationSec:180,audible:{start:0,end:180},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence,beats,downbeats,tempoStatus:'stable'},
    key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:bars(.15),
    perBar:{barLUFS:bars(-14),activity:bars(.7),lowActivity:bars(.6),phraseStrength:bars(0)},sections:[]};
}
function first(a,b,opts={}){
  const r=planTransition(a,b,'equilibre',{fixedAutoMix:true,vocalOnly:true,...opts});
  assert.ok(r.ok,r.reason);
  const p=r.plans[0];
  assert.deepEqual(autoMixContractViolations(p),[]);
  return p;
}
const curve=(p,name)=>sampleCurve(p.automation.find(o=>o.target===name).points,p.T,200);

test('AutoMix · le passage à 70 Hz tombe sur les deux mesures après étirement et changement d’octave',()=>{
  for(const [x,y] of [[120,120],[119.3,122.4],[100,200],[184,92],[70,72]]){
    const a=song('a',x),b=song('b',y);
    const p=first(a,b,{grandMix:true}),t=p.sweepCues.bass;
    assert.ok(a.grid.downbeats.some(u=>Math.abs(u-p.exit.time-t*p.aRate.rA)<.002));
    assert.ok(b.grid.downbeats.some(u=>Math.abs(u-p.entry.time-integrate(p.rate.points,t))<.002));
    const cutoff=curve(p,'B.hpfHz');
    assert.ok(Math.abs(cutoff[Math.round(t*200)]-70)<.25);
    assert.deepEqual(cutoff,curve(p,'A.lpfHz'));
    assert.ok(cutoff.every((v,i)=>!i||v<=cutoff[i-1]&&v>.98*cutoff[i-1]));
    assert.ok(p.T>=19&&p.T<=30&&!p.djSequence.length);
  }
});

test('AutoMix · un grave entrant absent puis une reprise de phrase déplacent le son sans modifier les horloges',()=>{
  const a=song('a'),b=song('b'),normal=first(a,b);
  b.perBar.phraseStrength[8]=.9;
  assert.equal(first(a,b).sweepCues.bass,16);
  b.perBar.phraseStrength[8]=0;
  b.perBar.lowActivity[7]=0;
  const late=first(a,b);
  assert.equal(normal.sweepCues.bass,14);
  assert.equal(late.sweepCues.bass,16);
  for(const key of ['T','Lo','entry','exit','rate','clipStart','inputSpan'])assert.deepEqual(normal[key],late[key]);
  const sr=22050,n=Math.round(late.T*sr);
  const signal=Float32Array.from({length:n},(_,i)=>.3*Math.sin(2*Math.PI*70*i/sr));
  const render=p=>spectralDeck(signal,signal,sr,{hpfHz:curve(p,'B.hpfHz'),gain:curve(p,'B.gain')},200,1,'B').L;
  const early=render(normal),delayed=render(late);
  const rms=(x,t)=>Math.sqrt(x.slice(t*sr,(t+.25)*sr).reduce((sum,v)=>sum+v*v,0)/(.25*sr));
  assert.ok(rms(early,15)>.15&&rms(delayed,15)<.01);
  assert.ok(rms(delayed,16.5)>.15);
  assert.deepEqual(delayed.slice(-sr/2),early.slice(-sr/2));
  // L'énergie mesurée en secours prévaut si la piste en cours s'est éteinte.
  const weak=signal.map(x=>x*.015);
  const rescue=adaptRecoveryEnergy(energyRecoveryVariant(late),weak,weak,0,signal,signal,sr);
  assert.equal(rescue.sweepCues,null);
  assert.deepEqual(autoMixContractViolations(rescue),[]);
});

test('AutoMix · un couplet fiable avance les médiums, la grille incertaine garde le balayage initial',()=>{
  const a=song('a'),b=song('b');
  b.structure={version:STRUCTURE_VERSION,sections:[{startBar:4,endBar:12,label:'verse',confidence:.85,boundaryStrength:.8}]};
  const p=first(a,b);
  assert.equal(p.sweepCues.mid,8);
  assert.ok(Math.abs(curve(p,'B.hpfHz')[1600]-650)<.1);
  const soft=energyRecoveryVariant(p);
  assert.ok(soft);assert.deepEqual(autoMixContractViolations(soft),[]);
  assert.equal(soft.sweepCues.mid,8);
  const audio=new Float32Array(24*8000).fill(.1);
  const recovered=adaptRecoveryEnergy(soft,audio,audio,0,audio,audio,8000);
  assert.deepEqual(autoMixContractViolations(recovered),[]);
  assert.ok(Math.abs(curve(recovered,'A.lpfHz')[1600]-650)<.1);
  b.structure.sections[0].confidence=.4;
  assert.equal(first(a,b).sweepCues.mid,undefined);
  a.grid.confidence=.65;
  const unsure=first(a,b),legacy=first(a,b,{vocalOnly:false});
  assert.equal(unsure.sweepCues,undefined);
  assert.equal(legacy.sweepCues,undefined);
  assert.deepEqual(curve(unsure,'A.lpfHz'),curve(legacy,'A.lpfHz'));
});

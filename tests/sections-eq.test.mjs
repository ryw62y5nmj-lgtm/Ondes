import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyEdgeSections} from '../analysis.js';
import {transitionSectionProfile, autoIntensity, planTransition} from '../engine.js';

function section(startBar,endBar,lufs,repeatGroup,boundaryStrength=.7) {
  return {startBar,endBar,start:startBar*2,end:endBar*2,bars:endBar-startBar,
    lufs,repeatGroup,boundaryStrength};
}
function track(id,sections) {
  const downbeats=Array.from({length:81},(_,i)=>i*2);
  const beats=Array.from({length:321},(_,i)=>i*.5);
  return {id,durationSec:160,audible:{start:0,end:160},
    grid:{beatBPM:120,pulsesPerBar:4,downbeats,beats,confidence:.95,tempoStatus:'stable',stabilityCV:0},
    key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},
    perBar:{barLUFS:Array(80).fill(-14)},sections,novelty:Array(80).fill(.1)};
}

test('des bords calmes et distincts sont identifiés avec une confiance bornée',()=>{
  const s=[section(0,8,-22,0),section(8,40,-14,1),section(40,72,-14,1),section(72,80,-23,2)];
  const levels=Array.from({length:80},(_,i)=>i<8?-22:i>=72?-23:-14);
  const out=classifyEdgeSections(s,levels);
  assert.equal(out[0].label,'intro?');
  assert.equal(out.at(-1).label,'outro?');
  assert.equal(out[1].label,'unknown');
  assert.ok(out.every(x=>x.roleConfidence>=0&&x.roleConfidence<=1));
  assert.equal(s[0].label,undefined,'la classification ne modifie pas son entrée');
});
test('une section répétée au niveau constant reste incertaine',()=>{
  const s=[section(0,8,-14,1,.05),section(8,40,-14,1,.05),section(40,48,-14,1,.05)];
  const out=classifyEdgeSections(s,Array(48).fill(-14));
  assert.ok(out.every(x=>x.label==='unknown'));
});
test('une seule section ne peut pas être simultanément intro et outro',()=>{
  const out=classifyEdgeSections([section(0,8,-22,0)],Array(8).fill(-22));
  assert.equal(out[0].label,'unknown');
});
test('des bords courts et distincts peuvent être reconnus à niveau constant',()=>{
  const s=[section(0,8,-14,0),section(8,24,-14,1),section(24,40,-14,1),section(40,48,-14,2)];
  const out=classifyEdgeSections(s,Array(48).fill(-14));
  assert.equal(out[0].label,'intro?');
  assert.equal(out.at(-1).label,'outro?');
  const noRepeat=s.map((x,i)=>({...x,repeatGroup:i}));
  assert.ok(classifyEdgeSections(noRepeat,Array(48).fill(-14)).every(x=>x.label==='unknown'));
});
test('les décisions utilisent la confiance et restent compatibles avec les anciennes analyses',()=>{
  const intro={...section(0,8,-20,0),label:'intro?',roleConfidence:.3};
  const outro={...section(72,80,-20,2),label:'outro?',roleConfidence:.8};
  const a=track('A',[section(0,72,-14,1),outro]),b=track('B',[intro,section(8,80,-14,1)]);
  assert.equal(transitionSectionProfile(a,b).intro.seconds,0);
  assert.equal(transitionSectionProfile(a,b).outro.seconds,16);
  delete intro.roleConfidence;
  assert.equal(transitionSectionProfile(a,b).intro.seconds,16);
  assert.ok(autoIntensity(a,b).intensity);
});
test('le plan adaptatif propose une transition filtrée exploitable',()=>{
  const a=track('A',[section(0,72,-14,1),{...section(72,80,-20,2),label:'outro?',roleConfidence:.8}]);
  const b=track('B',[{...section(0,8,-20,0),label:'intro?',roleConfidence:.8},section(8,80,-14,1)]);
  const result=planTransition(a,b,'equilibre',{adaptive:true,entryMode:'dj'});
  assert.equal(result.ok,true);
  const p=result.plans[0];
  assert.equal(p.technique,'filter-blend');
  assert.ok(p.automation.some(x=>/\.(hpfHz|lpfHz)$/.test(x.target)));
  assert.ok(p.effects.some(x=>x.type==='lowpassIn'));
  assert.ok(p.effects.some(x=>x.type==='lowpassOut'));
  assert.ok(p.automation.every(x=>x.points.every(q=>Number.isFinite(q.t)&&Number.isFinite(q.v))));
});
test('une intro reconnue peut utiliser les trois bandes EQ',()=>{
  const a=track('A',[section(0,40,-14,1),section(40,80,-14,1)]);
  const b=track('B',[{...section(0,8,-20,0),label:'intro?',roleConfidence:.8},section(8,80,-14,1)]);
  const result=planTransition(a,b,'equilibre',{adaptive:true,entryMode:'dj'});
  assert.equal(result.ok,true);
  const p=result.plans[0];
  assert.equal(p.technique,'blend-eq');
  for(const band of ['gLow','gMid','gHigh']) {
    assert.ok(p.automation.some(x=>x.target==='A.'+band));
    assert.ok(p.automation.some(x=>x.target==='B.'+band));
  }
  assert.ok(p.effects.some(x=>x.type==='eqMidIn'));
});

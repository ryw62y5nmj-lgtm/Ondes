import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyseTrack,phraseBoundaries,SR} from '../analysis.js';

test('le changement de niveau et de grave est localisé sur la grille issue du PCM',()=>{
  const L=new Float32Array(SR*28);
  for(let beat=0;beat<56;beat++){
    const p=Math.round(beat*.5*SR),amp=beat>=20?1:.2;
    for(let n=0;n<.13*SR;n++){
      const t=n/SR;
      L[p+n]+=amp*((beat%4===0?.65:.45)*Math.exp(-t*40)*Math.sin(2*Math.PI*62*t)
        +(beat%2===1?.4*Math.exp(-t*80)*Math.sin(2*Math.PI*680*t):0));
    }
  }
  const {perBar,grid,structure}=analyseTrack({L,R:L});
  assert.equal(structure.version,'structure-v1');
  assert.ok(Number.isFinite(structure.confidence)&&structure.confidence>=0&&structure.confidence<=1);
  for(const key of ['activity','lowActivity','phraseStrength']){
    const xs=perBar[key];
    assert.equal(xs.length,grid.downbeats.length);
    assert.ok(xs.every(x=>Number.isFinite(x)&&x>=0&&x<=1));
  }
  const boundary=perBar.phraseStrength.indexOf(Math.max(...perBar.phraseStrength));
  assert.ok(Math.abs(grid.downbeats[boundary]-10)<.1);
  assert.ok(perBar.phraseStrength[boundary]>.6);
  assert.ok(perBar.lowActivity[boundary]>perBar.lowActivity[boundary-1]*3);
  assert.ok(perBar.activity[boundary]>perBar.activity[boundary-1]);
});

test('la nouveauté et la densité repèrent une frontière hors des multiples de quatre',()=>{
  const sec={barLU:Array(12).fill(-14),sections:[{startBar:5}],novelty:Array(12).fill(0)};
  sec.novelty[5]=.35;
  const rhythm=Array.from({length:12},(_,b)=>b<5?.1:.95);
  const a=phraseBoundaries(sec,rhythm,Array(12).fill(.4));
  assert.ok(a[5]>.6);
  assert.equal(a[4],0);assert.equal(a[8],0);
  assert.ok(a[5]>phraseBoundaries(sec,Array(12).fill(.5),Array(12).fill(.4))[5]);
});
test('un signal silencieux ne crée pas de frontière musicale ni de pic de grave',()=>{
  const L=new Float32Array(SR*10);
  const {perBar}=analyseTrack({L,R:L});
  for(const key of ['activity','lowActivity','phraseStrength'])assert.ok(perBar[key].every(x=>x===0));
  const sec={barLU:Array(12).fill(-120),sections:[{startBar:4}],novelty:Array(12).fill(.6)};
  assert.ok(phraseBoundaries(sec,Array(12).fill(0),Array(12).fill(0)).every(x=>x===0));
});

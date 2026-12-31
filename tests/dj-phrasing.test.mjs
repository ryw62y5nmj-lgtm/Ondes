import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseDjEntry} from '../dj-entry.js';
import {requiredGestureSequence} from '../dj-fx-plan.js';
import {renderScratchOut} from '../scratch-out.js';
import {scratchProposal,finishState} from '../scratch-transition.js';
import {planTransition} from '../engine.js';

const sr=12000;
function track(id,pace=.82){
  const beats=Array.from({length:361},(_,i)=>i/2);
  return {id,durationSec:180,audible:{start:0,end:180},peak:.7,
    loudness:{integratedLUFS:-14,hopSec:.1,momentary:Array(1800).fill(-14)},
    perBar:{barLUFS:Array(91).fill(-14),activity:Array(91).fill(pace),
      lowActivity:Array(91).fill(pace),phraseStrength:Array(91).fill(0)},
    sections:[],novelty:Array(91).fill(.15),key:{conf:.95,camelot:'8B'},
    grid:{beatBPM:120,confidence:.95,tempoStatus:'stable',pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>!(i%4))}};
}
const times=Array.from({length:9},(_,i)=>i*.5);
function input(gap){
  const L=Float32Array.from({length:sr*4},(_,i)=>{
    const q=(2*i/sr)%4,level=q>=gap&&q<gap+1?.052:.26;
    return level*Math.sin(2*Math.PI*820*i/sr);
  });
  const bL=Float32Array.from({length:sr*2},(_,i)=>.18*Math.sin(2*Math.PI*465*i/sr));
  return {L,R:L,bL,bR:bL,times,sr,autoPhrase:true,entryLocked:true};
}

test('À musique égale, les identifiants et le nom de fichier ne choisissent ni le motif ni sa position',()=>{
  function selection(a,b){
    const p=planTransition(a,b,'equilibre',{fixedAutoMix:true,adaptive:true}).plans[0];
    return {entry:p.djEntry,gestures:p.djSequence,sweep:p.sweepProfile,exit:p.exit.time};
  }
  const first=selection(track('a'),track('b'));
  assert.ok(first.entry&&first.gestures.length===2);
  assert.deepEqual(selection(track('nouveau'),track('renommé')),first);
});

test('Le motif se pose sur les deux creux audibles. Même source, même réponse une mesure plus tard',()=>{
  for(const gap of [.5,.75,1])for(const variant of [0,1,2]){
    const r=renderScratchOut({...input(gap),variant});
    assert.ok(r.ok,r.why);
    const [cut,scratch,again,answer]=r.events;
    assert.equal(cut.start,gap/2);
    assert.equal(again.start-cut.start,2);
    assert.equal(answer.start-scratch.start,2);
    assert.equal(cut.end,scratch.start);
    assert.equal(again.end,answer.start);
    for(const e of r.events.filter(e=>e.kind==='scratch')){
      assert.equal(e.source,scratch.source);
      assert.equal(e.src,scratch.src);
    }
    const a=sr*scratch.start,b=sr*answer.start,n=sr*(scratch.end-scratch.start);
    // Le bord de sortie du premier scratch rend la main au morceau,
    // celui de la seconde réponse peut enchaîner sur la boucle.
    const edge=Math.ceil(.005*sr);
    assert.deepEqual(r.L.slice(a+edge,a+n-edge),r.L.slice(b+edge,b+n-edge));
  }
});

test('Une seule mesure si la figure longue chevauche une nouvelle phrase. Un passage trop calme reste en fondu',()=>{
  const a=track('a'),b=track('b');
  assert.equal(scratchProposal(a,b,finishState()).beats.length,9);
  a.perBar.phraseStrength[89]=.94;
  assert.equal(scratchProposal(a,b,finishState()).beats.length,5);
  assert.equal(scratchProposal(track('a',.42),track('b',.40),finishState('2,0'),{grand:true}),null);
});

test('Une entrée de couplet reconnue ne devient pas une boucle pour les besoins de la rotation',()=>{
  const b=track('B');
  b.structure={version:'structure-v1',sections:[{label:'verse',confidence:.8,startBar:0,endBar:8}]};
  for(const mode of ['auto','grand'])for(const seed of ['1','2','3']){
    const p=chooseDjEntry({a:track('A'),b,mode,seed,aligned:true,beatTimes:times,
      recentEntries:['loop','cuts'],recentEntryVariant:1});
    assert.equal(p.family,'cuts');
    assert.notEqual(p.variant,1);
  }
});

test('Les gestes AutoMix privilégient la fin de mesure et les baisses de niveau au bon endroit dans A',()=>{
  const source=track('A');
  const opts={align:true,beatSec:.5,Lo:20,source,sourceTime:16,exitBar:8,sourceRate:.92,mode:'scratch'};
  source.grid.downbeats=source.grid.downbeats.map((t,i)=>16+(i-8)*2*opts.sourceRate);
  const initial=requiredGestureSequence(opts);
  assert.ok(initial.every(g=>Math.abs((g.start+g.duration)%2)<1e-6));
  const index=Math.round((16+.92*1.25-.2)/.1);
  source.loudness.momentary[index]=-22;
  source.loudness.momentary[index+5]=-21;
  const shifted=requiredGestureSequence({...opts,seed:'changé'});
  assert.equal(shifted[0].start,1);
  assert.deepEqual(shifted,requiredGestureSequence({...opts,seed:'encore'}));
});

test('Les repères de mots disponibles protègent les bords, puis le fondu prend le relais si tous sont occupés',()=>{
  const a=track('A'),b=track('B');
  const p=scratchProposal(a,b,finishState(),{wordCues:[{at:176.4,end:176.6,id:27},{at:19,end:19.2,id:11}]});
  assert.deepEqual(p.words,[[176.4,176.6]]);
  const sample=input(1);
  assert.equal(renderScratchOut(sample).events[0].start,.5);
  const protectedTake=renderScratchOut({...sample,words:[[.4,.6]]});
  assert.ok(protectedTake.ok);
  assert.notEqual(protectedTake.events[0].start,.5);
  const busy=renderScratchOut({...sample,words:[[.20,.7]]});
  assert.ok(!busy.ok);
  assert.match(busy.why,/mot/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {planDjFx,doubleDropCurves} from '../dj-fx-plan.js';
import {planTransition} from '../engine.js';

const opts={intensity:'dj',technique:'blend-eq',align:true,Lo:16,beatSec:.5,
  effects:[{type:'bass',start:7.8,end:8.2}],route:{kind:'natural'},seed:'a|b'};
test('gestes déterministes, bornés et désactivables',()=>{
  const a=planDjFx(opts);assert.deepEqual(a,planDjFx(opts));
  assert.ok(a.start>=opts.beatSec&&a.start+a.duration<8);
  assert.equal(planDjFx({...opts,mode:'off'}),null);
  assert.equal(planDjFx({...opts,align:false}),null);
  assert.equal(planDjFx({...opts,technique:'loop'}),null);
  assert.equal(planDjFx({...opts,route:{kind:'separate'}}),null);
  assert.equal(planDjFx({...opts,mode:'scratch'}).type,'scratch');
});
test('double relance échange les graves sur l’attaque',()=>{
  const cs=doubleDropCurves(8,16,2),get=k=>cs.find(c=>c.target===k).points;
  assert.equal(get('A.gLow').at(-1).v,0);
  assert.equal(get('B.gLow')[1].t,8);
  assert.equal(get('B.gLow').at(-1).v,1);
  assert.equal(doubleDropCurves(1,16,2),null);
});
function track(id,drop){
  const duration=160,beats=Array.from({length:321},(_,i)=>i*.5);
  return {id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM:120,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},
    key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(80).fill(.15),
    perBar:{barLUFS:Array.from({length:80},(_,i)=>i<drop?-21:-13),activity:Array(80).fill(.6),lowActivity:Array(80).fill(.6)},
    sections:[{label:'unknown',startBar:0,end:drop*2},{label:'unknown',startBar:drop,boundaryStrength:.9,end:duration}]};
}
test('le moteur prépare une double relance vérifiée sur deux grilles',()=>{
  const r=planTransition(track('a',70),track('b',8),'dj',{adaptive:true,entryMode:'dj',djFxMode:'double-drop'});
  assert.ok(r.ok,r.reason);
  const p=r.plans.find(p=>p.doubleDrop);
  assert.ok(p,'une relance commune doit être proposée');
  assert.equal(p.djFx,null);
  assert.ok(p.effects.some(e=>e.type==='doubleDrop'));
});

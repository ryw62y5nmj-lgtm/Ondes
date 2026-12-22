import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planTransition,autoOf,sampleCurve,viewCurve} from '../engine.js';
import {gmGains,incomingStage} from '../grandmix.js';
import {rateIntegral} from '../mix-clock.js';
function song(id,bpm=80){
  const beats=Array.from({length:321},(_,i)=>i*60/bpm),bar=240/bpm, duration=80*bar;
  return {id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>i%4===0),tempoStatus:'stable'},
    key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(80).fill(.15),
    perBar:{barLUFS:Array(80).fill(-14)},sections:[]};
}
const plan=(a,b,recentTechniques=[])=>planTransition(a,b,'equilibre',{adaptive:true,recentTechniques}).plans[0];
test('80 BPM : fin courte, pas de fausse rampe et équilibre des deux decks au milieu',()=>{
 const p=plan(song('a'),song('b'));
 assert.equal(p.technique,'filter-blend');
 assert.ok(p.T-p.Lo<=1.1,JSON.stringify({T:p.T,Lo:p.Lo}));
 assert.equal(p.holdBars,0);
 assert.ok(!p.effects.some(e=>e.type==='tempoBack'));
 const mid=Math.round(p.Lo*50),a=viewCurve(p,'A',p.T)[mid],b=viewCurve(p,'B',p.T)[mid];
 assert.ok(Math.abs(a-b)<.03,JSON.stringify({a,b}));
 for(const side of ['A','B'])assert.ok(autoOf(p,side+'.lpfHz').length>=3);
 assert.ok(viewCurve(p,'A',p.T).at(-1)<.001);
 assert.ok(viewCurve(p,'B',p.T).at(-1)>.999);
 assert.ok(Math.abs(rateIntegral(p.rate.points,p.T)-p.T)<.001);
});
test('variation des filtres au fil de trois enchaînements compatibles',()=>{
 const a=song('a'),b=song('b'),history=[];
 for(let i=0;i<3;i++){const p=plan(a,b,history);assert.notEqual(p.technique,history.at(-1));assert.ok(p.automation.some(x=>/\.(hpfHz|lpfHz)$/.test(x.target)));history.push(p.technique)}
});
test('GrandMix rythmique : aucune mélodie ni basse étrangère, batterie relayée',()=>{
 const W={nb:4,beat:.75,bar:3,T:12,beatT:Array.from({length:17},(_,i)=>i*.75)};
 const gm={v:2,...W,...incomingStage(W,'drums',8),donors:[{}],melodyRelease:{roles:['drums'],t:8,duration:2,bar:3}};
 const g=gmGains(gm,5);assert.ok(g.D[0].drums>.5);assert.equal(g.D[0].other,0);assert.equal(g.D[0].bass,0);assert.equal(g.A.other,1);assert.equal(g.A.bass,1);
 assert.equal(gmGains(gm,10).D[0].drums,0);
});

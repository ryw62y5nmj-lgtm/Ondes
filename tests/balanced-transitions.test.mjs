import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planTransition,autoOf,sampleCurve,viewCurve} from '../engine.js';
import {gmGains,incomingStage,joinedGrandMixWindow,grandMixHandoffEnd,buildGrandMix,gmOps,drumRelay} from '../grandmix.js';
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

test('GrandMix de huit mesures avec préambule disponible sans décaler son entrée',async()=>{
 const A=song('a',120),B=song('b',120),plan={exit:{time:100},clipStart:90,entry:{time:24},Lo:24,barSec:2,align:true,aRate:{rA:1},rate:{points:[[0,1],[25,1]]}};
 const handoff=grandMixHandoffEnd(plan),limit=handoff+3;
 const w=joinedGrandMixWindow(A,B,plan,{earliest:10,limit,handoff,maxBars:4,estimateSec:()=>1});
 assert.ok(w.ok,w.why);assert.ok(w.nb>=8);assert.ok(w.w0<=100);
 assert.ok(w.w1>=handoff);
 const sr=22050,n=150*sr,samples=Float32Array.from({length:n},(_,i)=>.1*Math.sin(440*2*Math.PI*i/sr)),buffer={sampleRate:sr,numberOfChannels:1,length:n,getChannelData:()=>samples};
 const engine={async call(m){if(m.op==='gmStretch')return {L:samples.slice(0,m.n),R:samples.slice(0,m.n),i0:0,align:{ok:true,afterMs:0,clockPreserved:true}};return gmOps[m.op](m)}};
 let calls=0;
 const r=await buildGrandMix({A:{key:'a',analysis:A,buffer},cands:[{key:'b',analysis:B,name:'B',load:async()=>buffer}],chroma:new Map([['a',Float32Array.from({length:1600*12},(_,i)=>i%12===1?1:0)],['b',Float32Array.from({length:1600*12},(_,i)=>i%12===6?1:0)]]),incomingKey:'b',incomingPlan:plan,earliest:10,limit,handoff,maxBars:4,estimateSec:()=>1,engine,separate:async(L,R)=>{calls++;return {drums:{L,R},bass:{L,R},other:{L,R},vocals:{L,R}}}});
 assert.ok(r.ok,r.why);assert.equal(calls,2);assert.ok(r.joined);assert.deepEqual(r.gm.melodyRelease.roles,['drums']);
 assert.ok(r.gm.donors[0].startSec>=0);assert.ok(r.gm.w0+r.gm.melodyRelease.t+r.gm.melodyRelease.duration<=handoff+.001);
 assert.equal(gmGains(r.gm,r.gm.melodyRelease.t+r.gm.melodyRelease.duration).D[0].drums,0);
 assert.equal(joinedGrandMixWindow(A,B,{...plan,entry:{time:0},Lo:8},{earliest:10,limit:108,handoff:106,maxBars:4,melodyOnly:true}).ok,false);
});
test('EQ basses : grave sortant adouci avant la bascule, entrant restauré avant fin',()=>{
 const p=plan(song('a'),song('b'));const a=sampleCurve(autoOf(p,'A.gLow'),p.T,100),b=sampleCurve(autoOf(p,'B.gLow'),p.T,100);
 assert.equal(a[0],1);assert.equal(b[0],0);
 assert.ok(a[Math.round(p.Lo*40)]<.95&&a[Math.round(p.Lo*40)]>.7);
 assert.equal(b[Math.round(p.Lo*40)],0);
 assert.ok(Math.abs(a[Math.round(p.Lo*60)])<1e-6);
 assert.equal(b.at(-1),1);assert.ok(p.effects.some(e=>e.type==='bassEQ'));
});

test('le relais batterie suit la montée de B, reste continu puis disparaît sans revenir',()=>{
 const p=plan(song('a'),song('b')),r=drumRelay(p);
 assert.ok(r&&r.start>0&&r.end>p.Lo*.5&&r.end<=p.Lo);
 assert.ok(r.end-r.start>=Math.min(p.beatSec,(p.Lo-(p.bDelay||0))*.25)-1e-8);
 assert.ok(Math.abs(grandMixHandoffEnd(p)-(p.exit.time+r.end*(p.aRate?.rA??1)))<1e-8);
 const pre=3,W={nb:8,beat:.75,bar:3,T:24,beatT:Array.from({length:33},(_,i)=>i*.75)};
 const gm={v:2,...W,...incomingStage(W,'drums',pre),donors:[{}],melodyRelease:{roles:['drums'],t:pre+r.start,duration:r.end-r.start,bar:3,relay:r.points.map(([t,v])=>[pre+t,v])}};
 const before=gmGains(gm,pre);assert.ok(before.D[0].drums>.9);
 let last=before.D[0].drums;
 for(let t=pre+r.start;t<=pre+r.end;t+=.01){
  const g=gmGains(gm,t);assert.ok(g.D[0].drums<=last+1e-8);assert.ok(Math.abs(g.D[0].drums+g.A.drums-1)<1e-8);last=g.D[0].drums;
 }
 assert.equal(gmGains(gm,pre+r.end+.02).D[0].drums,0);
 assert.equal(gmGains(gm,pre+r.end+.3).D[0].other,0);
});

test('rendu du relais réel : la batterie donneuse est présente quand B commence à monter',async()=>{
 const A=song('a'),B=song('b'),p=plan(A,B),sr=22050,n=125*sr;
 const mix={...p,exit:{time:99},clipStart:89,entry:{time:24},advanceSec:0,aRate:{rA:1}};
 const handoff=grandMixHandoffEnd(mix);
 const samples=Float32Array.from({length:n},(_,i)=>.1*Math.sin(440*2*Math.PI*i/sr)),buffer={sampleRate:sr,numberOfChannels:1,length:n,getChannelData:()=>samples};
 const engine={async call(m){if(m.op==='gmStretch')return {L:samples.slice(0,m.n),R:samples.slice(0,m.n),i0:0,align:{ok:true,afterMs:0,clockPreserved:true}};return gmOps[m.op](m)}};
 const r=await buildGrandMix({A:{key:'a',analysis:A,buffer},cands:[{key:'b',analysis:B,name:'B',load:async()=>buffer}],chroma:new Map([['a',Float32Array.from({length:1600*12},(_,i)=>i%12===1?1:0)],['b',Float32Array.from({length:1600*12},(_,i)=>i%12===6?1:0)]]),incomingKey:'b',incomingPlan:mix,earliest:10,limit:handoff+3.75,handoff,maxBars:4,estimateSec:()=>1,engine,separate:async(L,R)=>({drums:{L,R},bass:{L,R},other:{L,R},vocals:{L,R}})});
 assert.ok(r.ok,r.why);assert.ok(r.gm.nb>=8);assert.ok(r.gm.melodyRelease.relay?.length>2);
 assert.ok(r.L.every(Number.isFinite)&&r.R.every(Number.isFinite));
 const m=r.gm.melodyRelease;
 assert.ok(gmGains(r.gm,m.t).D[0].drums>.9);
 assert.ok(gmGains(r.gm,m.t+m.duration*.5).D[0].drums>0);
 assert.equal(gmGains(r.gm,m.t+m.duration+.001).D[0].drums,0);
 assert.ok(Math.abs(r.gm.w0+m.t+m.duration-handoff)<.012);
});

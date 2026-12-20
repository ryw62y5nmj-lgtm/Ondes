import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rateIntegral,incomingSourceAt} from '../mix-clock.js';
import {incomingMelodyAnchor} from '../grandmix.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test('intégrale exacte et continue des rampes de vitesse',()=>{
 const p=[[0,1.2],[2,1.2],[4,1],[8,1]];
 near(rateIntegral(p,-2),-2.4);near(rateIntegral(p,2),2.4);
 near(rateIntegral(p,3),3.55);near(rateIntegral(p,4),4.6);
 near(rateIntegral(p,10),10.6);
});
test('le préambule et la transition partagent la position de B',()=>{
 const plan={exit:{time:100},entry:{time:30},bDelay:1,aRate:{rA:1},rate:{points:[[0,1.2],[2,1.2],[4,1]]}};
 near(incomingSourceAt(plan,100),28.8);
 near(incomingSourceAt(plan,101),30);
 near(incomingSourceAt(plan,104),33.55);
 const beats=Array.from({length:801},(_,i)=>i*.5);
 const song={durationSec:400,audible:{start:0,end:400},grid:{beatBPM:120,confidence:1,pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>i%4===0)}};
 const a=incomingMelodyAnchor(song,song,{w0:90,w1:105,i0:180,nb:8},plan);
 assert.ok(a);near(a.t,incomingSourceAt(plan,90));
 assert.equal(incomingMelodyAnchor(song,song,{w0:90,w1:105}, {...plan,align:false}),null);
});


import {leadRatePoints,leadSourceOffset} from '../mix-clock.js';
test('préambule : intégrale progressive et raccord au tempo commun',()=>{
 const p=4,r=1.06,pts=leadRatePoints(p,r);
 near(leadSourceOffset(p,r,0),0);
 near(leadSourceOffset(p,r,p),p*(1+r)/2);
 assert.ok(Math.abs(leadSourceOffset(p,r,1)-1)>0);
 near(leadSourceOffset(p,r,6),p*(1+r)/2+2*r);
 near(pts.at(-1)[1],r);
});
import {leadElapsedAtSource} from '../mix-clock.js';
test('position et temps du préambule sont réciproques',()=>{
 for(const r of [.94,1,1.06])for(let t=0;t<=6;t+=.25)
   assert.ok(Math.abs(leadElapsedAtSource(6,r,leadSourceOffset(6,r,t))-t)<1e-8);
});
import {audioClockPosition} from '../mix-clock.js';
test('lecture suspendue et reprise suivent le temps audio',()=>{
 const at=t=>audioClockPosition(12,100,t,60);
 near(at(99),12);near(at(105),17);near(at(105),17);near(at(108),20);near(at(200),60);
});

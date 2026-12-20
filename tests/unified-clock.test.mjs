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

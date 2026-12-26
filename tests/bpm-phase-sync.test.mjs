import test from 'node:test';
import assert from 'node:assert/strict';
import {octaveTempoError,rhythmicResidual,phaseCorrectionPoints,synchronizedReserveScore} from '../engine.js';
import {rateIntegral} from '../mix-clock.js';

test('mesure BPM : seules les octaves correspondent, pas un rapport 3:2',()=>{
 for(const b of [30,60,120,240,480])assert.equal(octaveTempoError(b,120),0);
 assert.ok(octaveTempoError(80,120)>20);
 assert.equal(octaveTempoError(NaN,120),null);
});
test('les décalages de phase locaux ne disparaissent pas dans la moyenne des moitiés',()=>{
 const al={afterMs:0,afterFirstMs:2,afterSecondMs:-2,windows:[{ms:19,r:.8},{ms:-19,r:.8},{ms:50,r:.01}]};
 assert.equal(rhythmicResidual(al),19);
 assert.equal(rhythmicResidual({...al,windows:[]}),2);
});
test('une correction locale intègre la phase mesurée, de façon continue, bornée et sans altérer la rampe native',()=>{
 const base=[[0,1.02],[16,1.02],[18,1],[21,1]],windows=[{t:2,ms:0,r:.9},{t:6,ms:15,r:.9},{t:10,ms:-10,r:.9},{t:14,ms:6,r:.9}];
 const p=phaseCorrectionPoints(base,windows,16);assert.ok(p);
 for(const w of windows)assert.ok(Math.abs((rateIntegral(p,w.t)-rateIntegral(base,w.t))*1000-w.ms*1.02)<1e-8);
 assert.ok(p.every(([,r])=>Math.abs(r-1.02)<.025));
 assert.equal(p.at(-1)[1],1);
 assert.ok(Math.abs((rateIntegral(p,21)-rateIntegral(p,16))-(rateIntegral(base,21)-rateIntegral(base,16)))<1e-8);
 assert.equal(phaseCorrectionPoints(base,[{...windows[0],r:.1}],16),null);
 assert.equal(phaseCorrectionPoints(base,windows.map(w=>({...w,ms:w.ms*100})),16),null);
});
test('worker : mesurer le signal après avance imposée et non la phase originale',async()=>{
 let response;globalThis.self={postMessage:r=>response=r};await import('../engine-worker.js');
 const sr=22050,n=12*sr,pad=sr;
 const tone=offset=>Float32Array.from({length:n+pad},(_,i)=>{
   const t=i/sr-offset;if(t<0)return 0;const q=t%.5;
   return .5*Math.sin(2*Math.PI*100*q)*Math.exp(-25*q);
 });
 const A=tone(0),B=tone(.02),run=fixedAdvance=>{
   self.onmessage({data:{op:'prepare',sr,B:{L:B,R:B},startIn:0,outLen:n,rate:[[0,1],[20,1]],
     Lo:12,A:{L:A,R:A},fixedAdvance,align:true,maxShiftMs:40,xfSec:.03}});
   assert.ok(response.ok,response.error);return response.align;
 };
 const before=run(0),after=run(.02);
 assert.ok(before.ok&&after.ok);
 assert.ok(Math.abs(before.afterMs)>10);
 assert.ok(Math.abs(after.afterMs)<5);
 assert.equal(after.windows.length,4);
 assert.ok(rhythmicResidual(after)<5);
});
test('worker : récupérer un retard de grille supérieur à 40 ms uniquement si confirmé par les deux moitiés',async()=>{
 let response;globalThis.self={postMessage:r=>response=r};
 // Le module est déjà chargé, son gestionnaire reste sur l'objet self initial ;
 // réimporter avec une URL distincte pour ce test indépendant.
 await import('../engine-worker.js?phase-recovery');
 const sr=22050,n=10*sr;
 const tone=offset=>Float32Array.from({length:n+sr},(_,i)=>{
   const t=i/sr-offset;if(t<0)return 0;const q=t%.5;
   return .5*Math.sin(2*Math.PI*100*q)*Math.exp(-25*q);
 });
 const A=tone(0),B=tone(.065);
 self.onmessage({data:{op:'prepare',sr,B:{L:B,R:B},startIn:0,outLen:n,rate:[[0,1],[20,1]],
   Lo:10,A:{L:A,R:A},align:true,maxShiftMs:80,xfSec:.03}});
 assert.ok(response.ok,response.error);
 assert.ok(response.align.ok);
 assert.ok(Math.abs(response.advSamples/sr-.065)<.005);
 assert.ok(rhythmicResidual(response.align)<5);
});

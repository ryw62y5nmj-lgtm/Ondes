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

test('la dérive de moins de 0,4 % est corrigée par les ancrages et ne cumule plus 50 ms',async()=>{
 const {gridRatePoints}=await import('../engine.js');
 const A={downbeats:[0,2,4,6,8,10,12,14,16,18,20]};
 const B={downbeats:A.downbeats.map((v,i)=>v*1.001+i*i*.0003)};
 const points=gridRatePoints(A,B,0,0,10,1,1);
 assert.ok(points);
 for(let i=0;i<A.downbeats.length;i++)assert.ok(Math.abs(rateIntegral(points,A.downbeats[i])-B.downbeats[i])<1e-8);
});
test('les décalages de 54 et 93 ms sont corrigibles sans dépasser 8 % et sans fausser le retour au tempo natif',()=>{
 const base=[[0,1],[16,1],[20,1]];
 const windows=[{t:2,ms:0,r:.9},{t:6,ms:54,r:.9},{t:10,ms:-93,r:.9},{t:14,ms:1,r:.9}];
 const curve=phaseCorrectionPoints(base,windows,16);
 assert.ok(curve);
 assert.ok(curve.every(([,r])=>r>=.92&&r<=1.08));
 for(const w of windows)assert.ok(Math.abs((rateIntegral(curve,w.t)-rateIntegral(base,w.t))*1000-w.ms)<1e-7);
 assert.equal(curve.at(-1)[1],1);
});
test('un rapport de BPM extrême conserve une horloge de mesures commune dans les deux sens',async()=>{
 const {planTransition}=await import('../engine.js');
 const song=(id,bpm)=>{const beats=Array.from({length:641},(_,i)=>60*i/bpm),duration=beats.at(-1);return {
   id,durationSec:duration,audible:{start:0,end:duration},loudness:{integratedLUFS:-14},
   grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>i%4===0),tempoStatus:'stable'},
   sections:[],novelty:[],perBar:{}}};
 for(const [a,b] of [[45,210],[210,45],[91.5,160],[160,91.5],[80,113],[113,80],[90,105],[105,90]]){
   const r=planTransition(song('A',a),song('B',b),'equilibre',{adaptive:true});
   assert.ok(r.ok,r.reason);
   const p=r.plans[0];
   assert.ok(p.align);
   assert.ok(Math.abs(a*p.aRate.rA-b*p.tempo.k*p.rate.overlap)<.02,JSON.stringify([a,b,p.tempo,p.aRate,p.rate.overlap]));
   assert.ok(Math.abs(rateIntegral(p.rate.points,p.Lo)-p.overlapBars*240/(b*p.tempo.k))<.003);
   assert.equal(p.rate.points.at(-1)[1],1);
   assert.ok(p.T>=10&&p.T<=30);
   assert.ok(new Set(r.plans.map(q=>[q.exit.bar,q.entry.bar,q.overlapBars].join('|'))).size>1);
 }
});
test('worker : rend réellement un raccord avec un retard de grille de 95 ms et le recale sous 10 ms',async()=>{
 let response;globalThis.self={postMessage:r=>response=r};
 await import('../engine-worker.js?phase-large-shift');
 const sr=22050,n=12*sr;
 const tone=offset=>Float32Array.from({length:n+sr},(_,i)=>{
   const t=i/sr-offset;if(t<0)return 0;const q=t%.5;
   return .5*Math.sin(2*Math.PI*100*q)*Math.exp(-25*q);
 });
 const A=tone(0),B=tone(.095);
 self.onmessage({data:{op:'prepare',sr,B:{L:B,R:B},startIn:0,outLen:n,rate:[[0,1],[20,1]],
   Lo:12,A:{L:A,R:A},align:true,maxShiftMs:120,xfSec:.03}});
 assert.ok(response.ok,response.error);
 assert.ok(response.align.ok);
 assert.ok(Math.abs(response.advSamples/sr-.095)<.006);
 assert.ok(rhythmicResidual(response.align)<10);
});
test('worker : étirement WSOLA de deux tempos éloignés sur une pulsation commune',async()=>{
 const {adaptiveDeckRates}=await import('../engine.js');
 let response;globalThis.self={postMessage:r=>response=r};
 await import('../engine-worker.js?phase-extreme-bpm');
 const sr=22050,n=12*sr;
 const tone=bpm=>Float32Array.from({length:Math.ceil(24*sr)},(_,i)=>{
   const q=(i/sr)%(60/bpm);return .5*Math.sin(2*Math.PI*100*q)*Math.exp(-25*q);
 });
 const A=tone(80),B=tone(113);
 const {rA,rB}=adaptiveDeckRates({rate:80/113,mode:'ramp'});
 self.onmessage({data:{op:'stretchTest',sr,L:A,R:A,startIn:0,n:n+sr,rate:[[0,rA],[13,rA]]}});
 assert.ok(response.ok,response.error);
 const a={L:response.L,R:response.R};
 self.onmessage({data:{op:'prepare',sr,B:{L:B,R:B},startIn:0,outLen:n,rate:[[0,rB],[13,rB]],
   Lo:12,A:a,align:true,maxShiftMs:120,xfSec:.03}});
 assert.ok(response.ok,response.error);
 assert.ok(response.align.ok);
 assert.ok(rhythmicResidual(response.align)<10,JSON.stringify(response.align));
});

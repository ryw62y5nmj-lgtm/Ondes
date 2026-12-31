import test from 'node:test';
import assert from 'node:assert/strict';
import {gmOps} from '../grandmix.js';
import {PEAK_CEILING,estimatedTruePeak} from '../dsp.js';

const sr=8000,stepA=60/90.1,stepB=60/97;
const grid=step=>Array.from({length:13},(_,i)=>i*step);
function track(freq,step,level){
  return Float32Array.from({length:Math.round(12*sr*step)},(_,i)=>{
    const t=i/sr,q=t%step;
    const bed=.14*Math.sin(2*Math.PI*320*t)+.09*Math.sin(2*Math.PI*155*t);
    const kick=.56*Math.sin(2*Math.PI*freq*q)*Math.exp(-20*q);
    const snap=.35*Math.sin(i*i*312.823)*Math.exp(-52*q);
    return level*(bed+kick+snap);
  });
}
function play(A,B,gainB,family,variant,mono){
  const L=A.slice(),R=mono?L:L.slice(),bL=B.slice(),bR=mono?bL:bL.slice();
  const r=gmOps.gmRecovery({sr,bsr:sr,L,R,bL,bR,
    gainB,beatT:grid(stepA),donorBeats:grid(stepB),donorDownbeats:grid(stepB).filter((_,k)=>k%4===0),
    families:[family],variant});
  assert.ok(r.ok,family+' '+variant+' '+r.why);
  assert.equal(r.djEntry.family,family);
  assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING);
  assert.deepEqual(r.L,r.R);
  assert.deepEqual(L,A);assert.deepEqual(R,A);
  assert.deepEqual(bL,B);assert.deepEqual(bR,B);
  // Les silences entre les prises doivent restituer A à l’échantillon près.
  let prev=0;
  for(const event of r.djEntry.events){
    const a=Math.round(event.start*sr),b=Math.round(event.end*sr);
    assert.ok(prev<=a&&a<b&&b<=A.length);
    assert.deepEqual(r.L.subarray(prev,a+1),A.subarray(prev,a+1));
    assert.equal(r.L[b-1],A[b-1]);
    assert.ok(r.L.subarray(a,b).some((v,i)=>Math.abs(v-A[a+i])>.015));
    prev=b;
  }
  assert.deepEqual(r.L.subarray(prev),A.subarray(prev));
  return r;
}

test('GrandMix local corrige 9 dB une seule fois, y compris si les deux canaux désignent le même PCM',()=>{
  const gainB=10**(-9/20),A=track(60,stepA,.28),B=track(100,stepB,.28/gainB);
  const normal=B.map(v=>v*gainB);
  for(const family of ['cuts','loop','combo']){
    const ref=play(A,normal,1,family,1,false);
    for(const mono of [true,false]){
      const r=play(A,B,gainB,family,1,mono);
      assert.deepEqual(r.djEntry.events,ref.djEntry.events);
      assert.ok(r.L.every((v,i)=>Math.abs(v-ref.L[i])<1e-6),'gain incorrect '+family);
    }
  }
});

test('90,1 vers 97 BPM, les prises de B se referment avant la fin de leur audio',()=>{
  const A=track(60,stepA,.75),B=track(100,stepB,.75);
  for(const family of ['cuts','loop','combo']){
    // Chacune de ces figures comporte au moins un rappel d’un temps entier.
    const r=play(A,B,1,family,1,true);
    const full=r.djEntry.events.filter(e=>e.end-e.start>.9*stepB);
    assert.ok(full.length>0);
    for(const {start,end} of full){
      // Tolérer l'arrondi du détecteur d'attaques, mais aucun remplissage
      // de zéros après la dernière prise de son.
      assert.ok(end-start<=stepB+.004+1/sr);
      const from=Math.round(start*sr),to=Math.round(end*sr);
      for(let j=from+1;j<to;j++)assert.ok(r.L[j]!==0||r.L[j-1]!==0,'silence inséré entre B et A');
      assert.ok(Math.abs(r.L[to-2]-A[to-2])<.003,'retour progressif vers A');
    }
  }
});

test('Une boucle trop forte est corrigée sur B seul ou refusée si la correction ne suffit pas',()=>{
  const A=track(60,stepA,.2),B=track(100,stepB,.5);
  const r=play(A,B,1,'loop',1,true);
  assert.ok(r.djEntry.answerGain<1&&r.djEntry.answerGain>=10**(-5/20));
  assert.ok(r.metrics.bumpDb<=3&&r.metrics.holeDb>=-6);
  assert.ok(r.metrics.deltaDb>-20);
  // Même quand une autre prise est disponible, un dépassement important
  // ne doit ni écraser la dynamique ni contourner les limites de niveau.
  const hot=track(100,stepB,1);
  const refused=gmOps.gmRecovery({sr,bsr:sr,L:A,R:A,bL:hot,bR:hot,beatT:grid(stepA),
    donorBeats:grid(stepB),donorDownbeats:grid(stepB).filter((_,k)=>k%4===0),families:['loop']});
  assert.equal(refused.ok,false);
});

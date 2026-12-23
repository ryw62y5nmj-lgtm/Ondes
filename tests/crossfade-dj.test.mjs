import test from 'node:test';
import assert from 'node:assert/strict';
import {crossfadeCompensation} from '../crossfade.js';
import {limit} from '../dsp.js';
const sr=22050,hz=200,seconds=2;
const signal=f=>Float32Array.from({length:sr*seconds},(_,i)=>f(i/sr));
const a=signal(t=>.4*Math.sin(2*Math.PI*220*t));
const b=signal(t=>.4*Math.sin(2*Math.PI*317*t));
const ca=Float32Array.from({length:hz*seconds+1},(_,i)=>Math.cos(i/(hz*seconds)*Math.PI/2));
const cb=Float32Array.from({length:hz*seconds+1},(_,i)=>Math.sin(i/(hz*seconds)*Math.PI/2));
const run=(left,right=left)=>crossfadeCompensation({aL:a,aR:a,bL:left,bR:right,sr,seconds,curveA:ca,curveB:cb,hz});
test('signaux identiques : réduction de la bosse au milieu, extrémités intactes',()=>{
  const r=run(a);
  assert.ok(r.applied&&r.correlation>.99);
  assert.equal(r.curve[0],1);assert.equal(r.curve.at(-1),1);
  assert.ok(Math.abs(r.curve[hz]-Math.SQRT1_2)<.01);
  assert.ok(r.curve.every(v=>v>=Math.SQRT1_2-1e-6&&v<=1));
});
test('signaux indépendants ou opposés : aucun renforcement',()=>{
  assert.equal(run(b).applied,false);
  const r=run(Float32Array.from(a,v=>-v));
  assert.ok(r.correlation<-.99);assert.equal(r.applied,false);
});
test('silence, composante continue et données invalides restent neutres',()=>{
  assert.equal(run(new Float32Array(a.length)).applied,false);
  assert.equal(run(new Float32Array(a.length).fill(.3)).applied,false);
  const invalid=a.slice();invalid[0]=NaN;
  assert.equal(run(invalid).applied,false);
});
test('les canaux stéréo opposés restent corrélés entre les deux sources',()=>{
  const neg=Float32Array.from(a,v=>-v);
  const r=crossfadeCompensation({aL:a,aR:neg,bL:a,bR:neg,sr,seconds,curveA:ca,curveB:cb,hz});
  assert.ok(r.applied&&r.correlation>.99);
});
test('fondu de signaux identiques : niveau et mono préservés au milieu',()=>{
  const {curve}=run(a),i=hz,j=sr;
  const sample=a[j]*(ca[i]+cb[i])*curve[i];
  assert.ok(Math.abs(sample-a[j])<1e-6);
  const mono=(sample+sample)/2;
  assert.ok(Math.abs(mono-sample)<1e-9);
});
test('limiteur stéréo : crête bornée et attaque au même échantillon',()=>{
  const l=new Float32Array(sr),r=new Float32Array(sr);
  l[12000]=1.7;r[12000]=-.85;
  limit(l,r,sr,.89);
  assert.ok(l.every(v=>Math.abs(v)<=.890001));
  assert.ok(r.every(v=>Math.abs(v)<=.890001));
  assert.ok(l[12000]>0);
  assert.ok(Math.abs(r[12000]+l[12000]/2)<1e-6);
});

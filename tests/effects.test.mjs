import test from 'node:test';
import assert from 'node:assert/strict';
import {applyDjEffect,DJ_EFFECTS} from '../effects.js';

const sr=22050,n=sr*3;
const signal=f=>Float32Array.from({length:n},(_,i)=>f(i/sr));
const wave=signal(t=>0.4*Math.sin(2*Math.PI*440*t));
const plan={start:1,duration:1,beat:0.5,division:0.5};
const rms=(x,a,b)=>{
  let e=0;for(let i=Math.round(a*sr);i<Math.round(b*sr);i++)e+=x[i]**2;
  return Math.sqrt(e/Math.round((b-a)*sr));
};

test('invalides et profondeur nulle laissent les entrées intactes',()=>{
  assert.equal(applyDjEffect(wave,wave,sr,{...plan,type:'absent'}).L,wave);
  assert.equal(applyDjEffect(wave,wave,sr,{...plan,type:'gater',depth:0}).L,wave);
  assert.equal(applyDjEffect(wave,wave,sr,{...plan,type:'gater',beat:NaN}).L,wave);
});
test('tous les effets sont bornés, stéréo cohérente et sans mutation',()=>{
  const saved=wave.slice();
  for(const type of DJ_EFFECTS){
    const out=applyDjEffect(wave,wave,sr,{...plan,type});
    assert.deepEqual(out.L,out.R,type);
    assert.deepEqual(out.L.subarray(0,sr),wave.subarray(0,sr),type);
    assert.deepEqual(out.L.subarray(2*sr),wave.subarray(2*sr),type);
    assert.ok(out.L.every(Number.isFinite),type);
    assert.notDeepEqual(out.L,wave,type);
  }
  assert.deepEqual(wave,saved);
});
test('gater synchronisé sur la subdivision du temps',()=>{
  const out=applyDjEffect(wave,wave,sr,{...plan,type:'gater',duty:0.5}).L;
  assert.ok(rms(out,1.04,1.09)>0.2);
  assert.ok(rms(out,1.16,1.22)<0.001);
  assert.ok(rms(out,1.29,1.34)>0.2);
});
test('le balayage passe-bas atténue les aigus à la fermeture',()=>{
  const hi=signal(t=>0.4*Math.sin(2*Math.PI*6000*t));
  const down=applyDjEffect(hi,hi,sr,{...plan,type:'filter-down'}).L;
  assert.ok(rms(down,1.75,1.85)<rms(down,1.12,1.22)*0.4);
  const up=applyDjEffect(hi,hi,sr,{...plan,type:'filter-up'}).L;
  assert.ok(rms(up,1.75,1.85)>rms(up,1.12,1.22)*2);
});
test('scratch et spinback relisent la matière antérieure',()=>{
  const ramp=signal(t=>t/3);
  for(const type of ['scratch','spinback']){
    const out=applyDjEffect(ramp,ramp,sr,{...plan,type}).L;
    assert.ok(out[Math.round(1.05*sr)]<ramp[Math.round(1*sr)],type);
  }
});
test('roll répète une tranche et le frein ralentit',()=>{
  const ramp=signal(t=>t/3);
  const roll=applyDjEffect(ramp,ramp,sr,{...plan,type:'roll'}).L;
  assert.ok(Math.abs(roll[Math.round(1.05*sr)]-roll[Math.round(1.30*sr)])<0.0001);
  const brake=applyDjEffect(ramp,ramp,sr,{...plan,type:'brake'}).L;
  assert.ok(brake[Math.round(1.8*sr)]<ramp[Math.round(1.8*sr)]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {truePeak,gridRatePoints} from '../engine.js';
import {rateIntegral} from '../mix-clock.js';
import {voiceSpace,stemGains} from '../dsp.js';
import {localHarmonyReader} from '../grandmix.js';
import {localEvidence} from '../musical-policy.js';
import {preferRender} from '../transition-quality.js';

test('un temps aberrant ne supprime pas les ancrages voisins',()=>{
  const grid=beats=>({beats,downbeats:beats.filter((_,i)=>!(i%4)),confidence:.95});
  const a=Array.from({length:13},(_,i)=>i/2), b=a.slice();
  b[2]+=.08;b[6]+=.005;
  const pts=gridRatePoints(grid(a),grid(b),0,0,3,1,1);
  assert.ok(pts);
  for(let i=0;i<a.length;i++)
    assert.ok(Math.abs(rateIntegral(pts,a[i])-(i===2?a[i]:b[i]))<1e-8);
});

test('la chute après le raccord réduit la note',()=>{
  const track=activity=>({perBar:{activity}});
  const a=track([.8,.8,.8,.8]);
  assert.ok(localEvidence(a,track([.8,.8,.1,.1]),0,0,2,1).bonus <
    localEvidence(a,a,0,0,2,1).bonus);
});

test('harmonie locale en cache et absence de mesures',()=>{
  const a={grid:{downbeats:[0,2,4]}};
  const frames=p=>Float32Array.from({length:12*24},(_,i)=>+(i%12===p));
  assert.equal(localHarmonyReader(a,a,null,null),null);
  const same=localHarmonyReader(a,a,frames(1),frames(1));
  assert.equal(same(0,0,2,1),1);
  assert.equal(same(2,2,2,1),null);
  assert.ok(localHarmonyReader(a,a,frames(1),frames(4))(0,0,2,1)<0);
});

test('atténuation limitée aux instruments et à la zone séparée',()=>{
  const v={Tm:3,r:1,tC:3,beat:.5};
  const energy=x=>({vocals:Array(50).fill(x),otherMid:Array(50).fill(.01)});
  const curve=voiceSpace(v,{A:energy(.003),B:energy(0)},1,4);
  const g=t=>stemGains({...v,voiceSpace:curve},'A',t);
  assert.deepEqual(g(.9),stemGains(v,'A',.9));
  assert.ok(g(2).other<1&&g(2).other>=.78);
  assert.equal(g(2).vocals,1);
  assert.equal(g(2).bass,1);
  assert.ok(voiceSpace(v,{A:energy(0),B:energy(0)},1,4).every(x=>x===1));
});

test('GrandMix et pistes séparées comparés à seuils identiques',()=>{
  const plan=lu=>({verifier:{passed:true,loudness:{maxDevAfterLU:lu},energyHole:{sec:0}}});
  assert.equal(preferRender(plan(1),plan(.5)),true);
  assert.equal(preferRender(plan(1),{verifier:{passed:false}}),false);
  const worse=plan(1.1);worse.stemsUsed=true;worse.verifier.vocalClarity=1;
  assert.equal(preferRender(plan(1),worse),false);
});

test('crêtes du raccord, bords du tampon et canaux invalides',()=>{
  const peak=(...channels)=>truePeak({numberOfChannels:channels.length,getChannelData:i=>channels[i]});
  assert.equal(peak([0,0,0,0],[0,0,0,1.1]),1.1);
  assert.equal(peak([NaN,0]),Infinity);
  assert.equal(peak([0,Infinity]),Infinity);
  assert.ok(peak([0,.98,.98,0])>1);
});

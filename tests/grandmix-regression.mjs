import assert from 'node:assert/strict';
import {gmOps,gmGains,GM,tempoFit} from '../grandmix.js';
const gm={T:16,beat:.5,bar:2,nb:8,oT0:-.6,donors:[{name:'B'},{name:'C'}],stages:[{t0:0,t1:8,src:{other:0,drums:'A',bass:'A'}},{t0:8,t1:16,src:{other:0,drums:1,bass:1}}],cuts:[]};
for(const t0 of [0,8,16]){
  for(const role of ['other','drums','bass']){
    const pre=gmGains(gm,t0-1e-6),post=gmGains(gm,t0+1e-6);
    assert.ok(Math.abs(pre.A[role]-post.A[role])<1e-4);
    for(let i=0;i<2;i++)assert.ok(Math.abs(pre.D[i][role]-post.D[i][role])<1e-4);
  }
}
assert.equal(gmGains(gm,-.5).D[0].other,0);
assert.ok(gmGains(gm,-.09).D[0].other>0);
assert.equal(gmGains(gm,0).D[0].other,0.5);
assert.ok(gmGains(gm,.09).D[0].other>0.5);
assert.equal(gmGains(gm,.5).D[0].other,1);
for(let t=-1;t<17;t+=.01)for(const r of ['other','drums','bass']){
  const g=gmGains(gm,t);assert.ok(Math.abs(g.A[r]+g.D[0][r]+g.D[1][r]-1)<1e-7);
}
assert.ok(Math.abs(tempoFit({grid:{beatBPM:120}},{grid:{beatBPM:128}}).gap-(128/120-1))<1e-9);
assert.equal(tempoFit({grid:{beatBPM:120}},{grid:{beatBPM:240}}).k,.5);
assert.equal(tempoFit({grid:{beatBPM:NaN}},{grid:{beatBPM:120}}),null);
const sr=24000,clipT0=-1,n=Math.round((16+GM.tailSec-clipT0)*sr);
const O=new Float32Array(n),V=new Float32Array(n),I=new Float32Array(n);
for(let i=0;i<n;i++){const t=clipT0+i/sr,s=.18*Math.sin(2*Math.PI*440*i/sr)+.06*Math.sin(2*Math.PI*720*i/sr);O[i]=s;V[i]=s*.76;I[i]=s*(t>4&&t<12?1.15:.66);}
const input=()=>({sr,ceil:.891,gm,clipT0,IL:I.slice(),IR:I.slice(),VL:V.slice(),VR:V.slice(),oL:O.slice(),oR:O.slice()});
const b=gmOps.gmFinish(input());
console.log(b.metrics);
assert.ok(b.metrics.bumpBeforeDb>GM.maxBumpDb,'must reproduce pre-correction bump');
assert.ok(b.metrics.bumpDb<=GM.maxBumpDb,'corrected bump must pass level check');
assert.ok(b.metrics.levelPasses>0);
assert.ok(b.metrics.levelCutDb<0);
assert.ok(b.L.every(Number.isFinite));
assert.equal(b.L[0],O[0]);assert.equal(b.L.at(-1),O.at(-1));
console.log('GrandMix gain continuity, octave handling, level correction, and exact clip edges PASS');


import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gmGains,grandMixHandoffEnd,gmWindow,eligibleGrandMixDonor} from './grandmix.js';
import {planTransition} from './engine.js';
const gm={T:16,beat:.5,bar:2,nb:8,oT0:-.6,donors:[{},{}],stages:[
 {t0:0,t1:8,src:{other:0,drums:'A',bass:'A'}},
 {t0:8,t1:16,src:{other:1,drums:1,bass:1}}],cuts:[]};
test('les pistes se croisent progressivement et restent complémentaires',()=>{
 for(const t of [0,8,16]){
  const a=gmGains(gm,t-1e-6),b=gmGains(gm,t+1e-6);
  for(const r of ['other','drums','bass']){
   assert.ok(Math.abs(a.A[r]-b.A[r])<1e-4);
   for(let i=0;i<2;i++)assert.ok(Math.abs(a.D[i][r]-b.D[i][r])<1e-4);
  }
 }
 assert.ok(gmGains(gm,7.5).D[1].other>0);
 assert.ok(gmGains(gm,7.5).D[1].drums===0);
 for(let t=-1;t<17;t+=.01)for(const r of ['other','drums','bass']){
  const g=gmGains(gm,t);assert.ok(Math.abs(g.A[r]+g.D[0][r]+g.D[1][r]-1)<1e-7);
 }
});
test('le fondu filtré conserve ses extrémités',()=>{
 const song=id=>({id,durationSec:160,audible:{start:0,end:160},
 grid:{beatBPM:120,pulsesPerBar:4,confidence:1,downbeats:Array.from({length:81},(_,i)=>i*2)},
 key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(81).fill(.15),
 perBar:{barLUFS:Array(81).fill(-14)},sections:[]});
 const r=planTransition(song('a'),song('b'),'equilibre',{technique:'bass-down'});
 assert.equal(r.ok,true);
 const p=r.plans[0],g=p.automation.find(x=>x.target==='B.gain');
 assert.equal(g.points[0].v,0);assert.equal(g.points.at(-1).v,1);
});

test('GrandMix couvre le recouvrement entier, même avec tempo modifié',()=>{
 assert.equal(grandMixHandoffEnd({exit:{time:100},Lo:10,spectralSweep:true}),110);
 assert.equal(grandMixHandoffEnd({exit:{time:100},Lo:10,spectralSweep:true,aRate:{rA:1.05}}),110.5);
 const beats=Array.from({length:801},(_,i)=>i*.5);
 const a={grid:{beatBPM:120,confidence:1,pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>i%4===0)}};
 const end=grandMixHandoffEnd({exit:{time:300},Lo:10,spectralSweep:true});
 const w=gmWindow(a,30,end+5,()=>0,end);
 assert.equal(w.ok,true);assert.ok(w.w1>=end);
});

test('le titre entrant ne peut pas être utilisé deux fois au raccord',()=>{
 assert.equal(eligibleGrandMixDonor({key:'B'},'B'),false);
 assert.equal(eligibleGrandMixDonor({key:'C'},'B'),true);
 assert.equal(eligibleGrandMixDonor({key:'B'},null),true);
});
import {incomingMelodyAnchor} from './grandmix.js';
test('la mélodie entrante rejoint son point de lecture sur la grille',()=>{
 const beats=Array.from({length:801},(_,i)=>i*.5);
 const song={durationSec:400,audible:{start:0,end:400},grid:{beatBPM:120,confidence:1,pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>i%4===0)}};
 const a=incomingMelodyAnchor(song,song,{i0:80,nb:8,w0:40,w1:56},{exit:{time:50},entry:{time:30}});
 assert.equal(a.j,40);assert.equal(a.q,1);
 assert.equal(incomingMelodyAnchor(song,song,{i0:0,nb:8,w0:0,w1:16},{exit:{time:50},entry:{time:0}}),null);
});
test('la mélodie annoncée s’efface au relais',()=>{
 const m={...gm,melodyRelease:{donor:1,t:8,bar:2}};
 assert.equal(gmGains(m,8).D.reduce((s,d)=>s+d.other,0),0.75);
 assert.equal(gmGains(m,9).D[1].other,0);
});

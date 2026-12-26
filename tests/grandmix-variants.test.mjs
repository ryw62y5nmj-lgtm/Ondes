import test from 'node:test';
import assert from 'node:assert/strict';
import {GM_VARIANTS,chooseGrandMixVariant,incomingStage,gmGains,gmOps,joinedGrandMixWindow,grandMixHandoffEnd,drumRelay} from '../grandmix.js';
const W={nb:8,beat:.5,bar:2,T:16,beatT:Array.from({length:33},(_,i)=>i*.5)};
test('five distinct variants rotate across compatible songs without repeating',()=>{
  const history=[];
  for(let i=0;i<5;i++)history.push(chooseGrandMixVariant({harmonicOk:true,aligned:true,history}));
  assert.deepEqual(new Set(history),new Set(Object.keys(GM_VARIANTS)));
  for(const name of history){
    const gm={v:2,...W,...incomingStage(W,name,13),variant:name,donors:[{}],melodyRelease:{roles:GM_VARIANTS[name],t:13,duration:3,bar:2}};
    for(const role of ['other','drums','bass']){
      const g=gmGains(gm,6);
      assert.equal(g.D[0][role]>0,GM_VARIANTS[name].includes(role));
      assert.ok(Math.abs(g.A[role]+g.D[0][role]-1)<1e-8);
      assert.equal(gmGains(gm,16).D[0][role],0);
    }
    assert.equal(gmGains(gm,6).A.vocals,1);
  }
});
test('incompatible harmony never introduces bass or melody; unsafe rhythm is rejected',()=>{
  const history=[];
  for(let i=0;i<4;i++)history.push(chooseGrandMixVariant({aligned:true,history}));
  assert.deepEqual(new Set(history),new Set(['drums','percussion']));
  assert.equal(chooseGrandMixVariant({aligned:false,harmonicOk:false}),null);
  assert.equal(chooseGrandMixVariant({aligned:false,harmonicOk:true}),'melody');
  assert.equal(chooseGrandMixVariant({melodyOnly:true,harmonicOk:true,aligned:true}),'melody');
});
test('percussion replaces high drum frequencies without replacing the kick',()=>{
  const sr=8000,len=sr*4,t0=4;
  const tone=f=>Float32Array.from({length:len},(_,i)=>.1*Math.sin(2*Math.PI*f*i/sr));
  const low=tone(55),high=tone(1200),zero=new Float32Array(len);
  const stereo=x=>({L:x,R:x.slice()});
  const run=(variant,source,donor)=>gmOps.gmRender({sr,len,i0:0,clipT0:t0,
    gm:{v:2,...W,...incomingStage(W,variant,13),variant,donors:[{}],melodyRelease:{roles:['drums'],t:13,duration:3,bar:2}},
    A:{drums:stereo(source)},D:[{drums:stereo(donor)}],oL:source,oR:source,lev:{'0.drums':1}}).L;
  const rms=x=>Math.sqrt(x.slice(sr,len-sr).reduce((a,v)=>a+v*v,0)/(len-2*sr));
  assert.ok(rms(run('percussion',low,zero))>rms(low)*.95);
  assert.ok(rms(run('drums',low,zero))<rms(low)*.1);
  assert.ok(rms(run('percussion',zero,high))>rms(high)*.8);
});
function track(duration=200){
  const beats=Array.from({length:duration*2+1},(_,i)=>i*.5);
  return {durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:120,beats,downbeats:beats.filter((_,i)=>!(i%4)),pulsesPerBar:4,confidence:1}};
}
test('first-beat entry can get a full eight-bar rhythmic window and a continuous relay',()=>{
  const p={exit:{time:100},entry:{time:0},Lo:20,barSec:2,align:true,grandMixRequested:true,
    automation:[{target:'B.gain',points:[{t:0,v:0},{t:10,v:1},{t:20,v:1}]}]};
  const end=grandMixHandoffEnd(p);
  assert.equal(end,120);
  const w=joinedGrandMixWindow(track(),track(),p,{earliest:1,limit:123,handoff:end,estimateSec:()=>1});
  assert.ok(w.ok,w.why);assert.ok(w.nb>=8);assert.ok(w.w0>=100);assert.ok(w.w1>=end);
  assert.equal(drumRelay(p).points.at(-1)[1],0);
});
test('beat phase fallback keeps eight measures when the next downbeat cannot fit',()=>{
  const p={exit:{time:100.5},entry:{time:0},Lo:16,barSec:2,align:true};
  const w=joinedGrandMixWindow(track(),track(),p,{earliest:1,limit:117.3,handoff:116.5,estimateSec:()=>1});
  assert.ok(w.ok,w.why);assert.equal(w.nb,8);assert.equal(w.beatPhase,1);
  assert.equal(w.w0,100.5);assert.equal(w.w1,116.5);
});
test('last downbeat at the exact end of A does not require nonexistent trailing audio',()=>{
  const p={exit:{time:100},entry:{time:0},Lo:16,barSec:2,align:true,grandMixRequested:true,
    automation:[{target:'B.gain',points:[{t:0,v:0},{t:16,v:1}]}]};
  const end=grandMixHandoffEnd(p);
  const w=joinedGrandMixWindow(track(116),track(),p,{earliest:1,limit:116,handoff:end,estimateSec:()=>1});
  assert.ok(w.ok,w.why);assert.equal(w.nb,8);assert.equal(w.w1,116);assert.equal(w.endAtTrackEnd,true);
});

import {grandMixAlignmentOk,grandMixClockMap,incomingMelodyAnchor} from '../grandmix.js';
import {grandMixAudioTime,grandMixSourceTime,incomingSourceAt} from '../mix-clock.js';
test('un décalage opposé dans chaque moitié ne se masque pas par la moyenne',()=>{
  assert.equal(grandMixAlignmentOk({ok:true,afterMs:0,firstHalfMs:-15,secondHalfMs:15,firstHalfOk:true,secondHalfOk:true}),false);
  assert.equal(grandMixAlignmentOk({ok:true,afterMs:3,firstHalfMs:2,secondHalfMs:5,firstHalfOk:true,secondHalfOk:true}),true);
  assert.equal(grandMixAlignmentOk({ok:true,afterMs:0,firstHalfMs:0,secondHalfMs:0,firstHalfOk:false,secondHalfOk:true}),false);
});
test('les cinq modes suivent exactement la courbe tempo corrigée et la phase AutoMix',()=>{
  const plan={entry:{time:20},exit:{time:100},aRate:{rA:.9},advanceSec:.013,bDelay:0,rate:{points:[[0,1.1],[2,1.11],[8,1.01],[16,1]]}};
  const map=grandMixClockMap(plan,90,120,100,1);
  for(const [t,pos] of map)assert.ok(Math.abs(pos-incomingSourceAt(plan,t+100))<1e-8);
  assert.ok(map.every((p,i)=>!i||p[1]>map[i-1][1]));
});
test('clock d’affichage stable sans rampe de tempo ni aRate',()=>{
  const plan={exit:{time:100},aRate:null,clipStart:null,preSec:0};
  const clip={tStart:20,tClip:20};
  assert.equal(grandMixSourceTime(plan,clip,21,80,0),101);
  assert.equal(grandMixAudioTime(plan,clip,90,80,0),10);
  assert.equal(grandMixAudioTime(plan,clip,101,80,0),21);
});
test('un décalage mesuré de quelques ms au premier temps ne supprime pas GrandMix',()=>{
  const a=track(),b=track(),p={exit:{time:100},entry:{time:0},advanceSec:-.01,align:true,barSec:2};
  const w={w0:100,w1:116,beatT:W.beatT};
  const anchor=incomingMelodyAnchor(a,b,w,p);
  assert.ok(anchor);assert.ok(anchor.phaseError<.01);
});
import {grandMixTempoAllowed} from '../grandmix.js';
test('le plafond de déformation est symétrique et utilise les vitesses réellement jouées',()=>{
  assert.equal(grandMixTempoAllowed({gap:.4},null,.34),false);
  assert.equal(grandMixTempoAllowed({gap:1/1.4-1},null,.34),false);
  const p={grandMixRequested:true,aRate:{rA:1.18},rate:{points:[[0,.85],[20,.85],[22,1]]}};
  assert.equal(grandMixTempoAllowed({gap:.4},p,.34),true);
  assert.equal(grandMixTempoAllowed({gap:.4},{...p,aRate:{rA:1.4}},.34),false);
  assert.equal(grandMixTempoAllowed({gap:.4},{...p,aRate:{rA:1.4}},Infinity),true);
});

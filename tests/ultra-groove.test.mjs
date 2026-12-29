import test from 'node:test';
import assert from 'node:assert/strict';
import {guardUltraGroove} from '../ultra-groove.js';
import {placeUltraCue,playDrumMove,ultraDuck} from '../ultra-performance.js';
import {ultraGains,ultraOps} from '../ultramix.js';
import {ULTRA_FX,planUltraGestures,ultraWindow} from '../dj-fx-plan.js';

const sr=8000;
const stereo=f=>{
 const L=Float32Array.from({length:sr*8},(_,i)=>f(i/sr));
 return {L,R:L.slice()};
};
const b={out:Array.from({length:17},(_,i)=>i/2),roles:['drums','bass'],scene:'temps-fort',metrics:{intensity:.8}};
const beat=(reverse=false)=>stereo(t=>{
 const hi=!!(Math.floor(t*2)%2)!==reverse,x=t%.5;
 return x<.07?.3*Math.sin(2*Math.PI*(hi?1400:90)*x)*Math.exp(-x/.022):0;
});
const tone=t=>.08*Math.sin(2*Math.PI*55*t);
function check(bass,drums){
 const roles=[...b.roles];
 const proof=guardUltraGroove({b,A:{drums:beat(),bass:stereo(tone)},roles,
  warped:{drums,bass},sr,offset:0,gainA:1,levels:{bass:1}});
 return {roles,proof};
}
test('Groove · a reversed backbeat is refused even on a perfect quarter-note grid',()=>{
 assert.equal(check(stereo(tone),beat()).proof.opposed,false);
 assert.equal(check(stereo(tone),beat(true)).proof.opposed,true);
 assert.equal(check(stereo(tone),stereo(()=>0)).proof.opposed,false);
});
test('Groove · hold original bass for a 12 dB hole or surge, allow a syncopated rest',()=>{
 for(const gain of [.25,4]){
  const r=check(stereo(t=>tone(t)*(t>=4&&t<6?gain:1)),beat());
  assert.deepEqual(r.roles,['drums']);assert.ok(r.proof.weakBass.includes(8));
 }
 assert.deepEqual(check(stereo(t=>t>=4&&t<4.2?0:tone(t)),beat()).roles,b.roles);
});
test('Groove · exclusive bass handoff has no lengthy trough at 85 and 86 BPM',()=>{
 for(const bpm of [85,86]){
  const T=16*60/bpm;
  const blocks=[0,1,2].map(j=>({out:b.out.map(t=>t*T/8+j*T),roles:j===1?b.roles:['drums']}));
  for(const start of [T,2*T-.012]){
   let low=0;
   for(let i=0;i<200;i++){
    const {a,d}=ultraGains({blocks},start+i/10000);
    assert.equal(a.bass*d.bass,0);
    if(a.bass+d.bass<.3163)low++;
   }
   assert.ok(low<40,'more than 4 ms below -10 dB');
  }
 }
});
const only=type=>ULTRA_FX.filter(t=>t!==type);
const place=(type,opts={})=>placeUltraCue({cue:{type,anchor:8},b,voice:stereo(()=>0),native:beat(),
 drums:beat(),bass:stereo(tone),offset:0,sr,policy:{excluded:only(type)},...opts});
test('Groove · real landing required, double drop adds six hits and releases on the original downbeat',()=>{
 assert.equal(place('double-drop',{drums:stereo(t=>tone(t))}),null);
 assert.equal(place('double-drop',{bass:stereo(()=>0)}),null);
 const drums=beat(),original=drums.L.slice();
 const g=place('double-drop',{drums});
 assert.equal(g.anchor,8);assert.ok(playDrumMove({cue:g,b,drums,sr}));
 assert.equal(g.release,4);assert.equal(ultraDuck(g,4),0);
 assert.deepEqual(drums.L.subarray(4*sr),original.subarray(4*sr));
 for(const t of [3,3.25,3.5,3.625,3.75,3.875]){
  const i=Math.round(t*sr);
  assert.ok(drums.L.slice(i+40,i+220).some(x=>Math.abs(x)>.02));
 }
 const {a,d}=ultraGains({blocks:[b],gestures:[g]},4);
 assert.equal(a.drums+d.drums,1);assert.equal(a.bass+d.bass,1);
});
test('Groove · a false drop no longer swallows the entire preceding beat',()=>{
 const g=place('false-drop'),drums=beat();
 assert.ok(playDrumMove({cue:g,b,drums,sr}));
 assert.equal(ultraDuck(g,g.start+.3),0);
 assert.equal(ultraDuck(g,b.out[g.anchor]),1);
 assert.equal(ultraDuck(g,g.release),0);
});
test('Groove · a vocal chop must leave a simultaneous melody or a voiced pickup alone',()=>{
 const voice=stereo(t=>t<3||t>=4?.07*Math.sin(2*Math.PI*215*t):0);
 assert.equal(place('vocal-chop',{voice}).anchor,8);
 assert.equal(place('vocal-chop',{voice,b:{...b,replies:[{start:3.3,end:4}]}}),null);
 for(const type of ['scratch','spinback','brake','vocal-chop'])
  assert.equal(place(type,{voice:stereo(()=>.08)}),null);
});
test('Groove · a measured phrase end can carry a cut, an uncertain boundary cannot',()=>{
 const block={...b,allowExit:true,landings:[{},{},{},{},{strength:1,lift:1}]};
 const cue=place('cut',{b:block});
 assert.equal(cue.anchor,16);assert.equal(cue.end,b.out[16]);
 assert.notEqual(place('cut',{b:{...block,allowExit:false}}).anchor,16);
 const blocks=Array.from({length:8},(_,i)=>({...b,out:b.out.map(t=>t+8*i)}));
 for(let k=0;k<32;k++){
  const moves=planUltraGestures({blocks,expressive:true,seed:String(k),target:5});
  assert.ok(moves.filter(x=>['false-drop','double-drop'].includes(x.type)).length<=1);
  assert.ok(moves.every(x=>x.anchor%4===0));
  assert.equal(new Set(moves.map(g=>g.type)).size,moves.length);
 }
});

// Exercise a real chunk from separated inputs. The dry baseline retains A's
// original vocal, so the added reply must be confined to the measured rest.
test('Groove · the worker quotes only A during the rest, a continuous voice vetoes the edit',()=>{
 const drums=beat(),bass=stereo(tone),zero=stereo(()=>0);
 const buffer=x=>Float32Array.from([...new Float32Array(sr/2),...x,...new Float32Array(sr/2)]).buffer;
 const pack=(...stems)=>stems.flatMap(s=>[buffer(s.L),buffer(s.R)]);
 const block={...b,roles:['drums'],donor:'C',warpOut:b.out,warpSource:b.out.map(t=>t+.5)};
 const cell={bank:{key:'C'},sr,sampleCount:sr*9,offset:0,gain:1,blocks:[block]};
 const render=(gate,hasRest)=>{
  const voice=stereo(t=>hasRest&&t>=3&&t<4?0:.09*Math.sin(2*Math.PI*215*t));
  const native=stereo(t=>{const i=Math.round(t*sr);return voice.L[i]+drums.L[i]+bass.L[i]});
  const gestures=gate?[{type:'vocal-chop',...ultraWindow(b,'vocal-chop',8),variant:0}]:[];
  const plan={blocks:[block],donors:[cell.bank],start:.5,gestures,performance:{excluded:only('vocal-chop')}};
  return ultraOps.ultraChunk({...cell,plan,from:0,to:8,gainA:1,stemPCM:pack(voice,drums,bass,zero),originalPCM:pack(native)});
 };
 try{
  ultraOps.ultraInit({...cell,stemPCM:pack(drums,zero,zero)});
  const dry=render(false,true),wet=render(true,true),busy=render(true,false);
  assert.deepEqual(busy.appliedGestures,[]);
  assert.deepEqual(wet.appliedGestures.map(g=>g.technique),['vocal-chop']);
  assert.deepEqual(wet.L.slice(0,3*sr),dry.L.slice(0,3*sr));
  assert.deepEqual(wet.L.slice(4*sr),dry.L.slice(4*sr));
  assert.ok(wet.L.some((x,i)=>Math.abs(x-dry.L[i])>.01));
 }finally{ultraOps.ultraDispose()}
});

test('Groove · the vocal quotation stays optional across a set of rap performances',()=>{
 const blocks=['intro','montee','temps-fort','respiration','relance','retour'].map((scene,i)=>({
  ...b,scene,out:b.out.map(t=>t+8*i),layer:{donor:'D'}
 }));
 const plans=new Set();let chops=0;
 for(let i=0;i<30;i++){
  const opts={blocks,expressive:true,style:'performance',target:5,seed:'set-'+i};
  const cues=planUltraGestures(opts);
  assert.deepEqual(cues,planUltraGestures(opts));
  const names=cues.map(g=>g.type);
  if(names.includes('vocal-chop'))chops++;
  plans.add(names.join(','));
 }
 assert.ok(plans.size>20);
 assert.ok(chops>0&&chops<20);
});
test('Groove · a short vocal reply ends before the next lyric',()=>{
 const voice=stereo(t=>t<3.5||t>=4?.07*Math.sin(2*Math.PI*215*t):0);
 const cue=place('vocal-chop',{voice});
 assert.equal(cue.start,3.5);assert.equal(cue.end,4);
 assert.equal(cue.first,7);assert.equal(cue.last,8);
});

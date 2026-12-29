import test from 'node:test';
import assert from 'node:assert/strict';
import {readWordCues,wordPickup} from '../ultra-wordplay.js';
import {playDeckMove} from '../ultra-deck.js';
function tag(events){
  const u32=n=>[n>>>24,n>>>16&255,n>>>8&255,n&255], enc=new TextEncoder();
  const data=[3,...enc.encode('fra'),2,1,0];
  for(const [text,at] of events)data.push(...enc.encode(text),0,...u32(at));
  const frame=[...enc.encode('SYLT'),...u32(data.length),0,0,...data],n=frame.length;
  return Uint8Array.from([...enc.encode('ID3'),3,0,0,0,0,n>>>7,n&127,...frame]);
}
test('Wordplay uses local timed word boundaries, groups syllables and omits the text itself',()=>{
  const data=tag([[' Bon',1150],['jour',1250],[' toi',1410],[' bonjour',2190]]);
  const cues=readWordCues(data);
  assert.deepEqual(cues,[{id:0,at:1.15,end:1.41},{id:0,at:2.19,end:2.19}]);
  assert.equal(wordPickup(cues,1.5,2,.5),cues[0]);
  assert.equal(wordPickup(cues,5,5.5,.5),null);
  assert.deepEqual(readWordCues(data.subarray(0,data.length-2)),[]);
  assert.deepEqual(readWordCues(tag([[' mot',300],[' mot',50]])),[]);
});
test('V5 plays a measured word echo only on a matching pickup into a verified vocal rest',()=>{
  const sr=8000,grid=Array.from({length:17},(_,i)=>i*.5);
  const channel=()=>Float32Array.from({length:8*sr},(_,i)=>.045*Math.sin(i*.27));
  const bus={L:channel(),R:channel()},before=bus.L.slice();
  const voice={L:new Float32Array(8*sr),R:new Float32Array(8*sr)};
  for(let i=10000;i<11600;i++) voice.L[i]=voice.R[i]=.055*Math.sin(i*.15);
  const cue={type:'vocal-chop',first:3,last:4,variant:0,grid,performanceVersion:5};
  const cues=[{at:11.25,end:11.45,id:1},{at:12.18,end:12.4,id:1}];
  assert.ok(playDeckMove({cue,bus,voice,sr,wordCues:cues,sourceTime:10}));
  assert.equal(cue.technique,'word-echo');
  assert.deepEqual(bus.L.slice(0,12000),before.slice(0,12000));assert.deepEqual(bus.L.slice(16000),before.slice(16000));
  voice.L.fill(.02,12000,16000);
  assert.equal(playDeckMove({cue,bus,voice,sr,wordCues:cues,sourceTime:10}),false);
});

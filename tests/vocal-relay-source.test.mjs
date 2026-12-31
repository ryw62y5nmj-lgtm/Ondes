import test from 'node:test';
import assert from 'node:assert/strict';
import {incomingVoice,outgoingVoice} from '../vocal-source.js';

const sr=8000;
function fixture({seconds=32,mono=false,voiceGain=()=>1,bedGain=()=>1}={}){
  const n=sr*seconds;
  const vocal=Float32Array.from({length:n},(_,i)=>.1*Math.sin(2*Math.PI*520*i/sr)*voiceGain(i/sr));
  const bass=vocal.map((_,i)=>.12*Math.sin(2*Math.PI*62*i/sr)*bedGain(i/sr));
  const a=vocal.map((v,i)=>v+bass[i]),b=mono?a:vocal.map((v,i)=>.7*v+bass[i]);
  const buffer={sampleRate:sr,numberOfChannels:mono?1:2,length:n,getChannelData:i=>i?b:a};
  const calls=[];
  const separateAt=offset=>(L,R,rate,left)=>{
    const delta=Math.round(offset*sr);
    const v=vocal.slice(delta,delta+L.length),k=bass.slice(delta,delta+L.length);
    const z=new Float32Array(L.length);
    const pair=x=>({L:x,R:x.slice()});
    const stems={vocals:{L:v,R:v.map(x=>mono?x:x*.7)},bass:pair(k),drums:pair(z),other:pair(z.slice())};
    calls.push({L,R,rate,left,stems});
    return stems;
  };
  return {args:{buffer,separate:separateAt(16),proposal:{start:28,end:32}},calls,separateAt};
}

test('Fin de A · une seule séparation, vrai contexte, voix brute détachée du cache',async()=>{
  for(const mono of [true,false]){
    const {args,calls}=fixture({mono});
    const result=await outgoingVoice({...args,remaining:11});
    assert.ok(result);assert.equal(calls.length,1);
    const {L,R,rate,left,stems}=calls[0];
    assert.equal(rate,sr);assert.equal(left,11);
    assert.equal(result.offset,16);
    assert.deepEqual(L,args.buffer.getChannelData(0).slice(16*sr));
    assert.deepEqual(R,args.buffer.getChannelData(mono?0:1).slice(16*sr));
    assert.deepEqual(result.L,stems.vocals.L);assert.deepEqual(result.R,stems.vocals.R);
    assert.notEqual(result.L.buffer,result.R.buffer);
    structuredClone(result,{transfer:[result.L.buffer,result.R.buffer]});
    assert.equal(stems.vocals.L.length,16*sr);assert.equal(stems.vocals.R.length,16*sr);
    assert.equal(args.buffer.getChannelData(0).length,32*sr);
  }
});

test('Fin de A · marges de calage et limites du fichier respectées',async()=>{
  for(const [seconds,start,end,offset] of [[32,10,14,4],[32,.5,6.5,0],[32,26,31.5,16],[14,0,14,0]]){
    const {args,calls,separateAt}=fixture({seconds});
    const r=await outgoingVoice({...args,separate:separateAt(offset),proposal:{start,end}});
    assert.ok(r);assert.equal(calls.length,1);
    assert.equal(r.offset,offset);
    assert.ok(r.L.length>=14*sr&&r.L.length<=18*sr);
    assert.ok(r.offset>=0&&r.offset<=Math.max(0,start-.1));
    const stop=r.offset+r.L.length/sr;
    assert.ok(stop>=Math.min(seconds,end+.1)&&stop<=seconds);
  }
});

test('Sur 16 temps, les voix extérieures aux deux mesures de relais ne suffisent pas',async()=>{
  const proposal={start:24,end:32,beats:Array.from({length:17},(_,i)=>24+.5*i)};
  const edge=fixture({voiceGain:t=>t<26||t>=30?1:0});
  const middle=fixture({voiceGain:t=>t>=26&&t<30?1:0});
  assert.equal(await outgoingVoice({...edge.args,proposal}),null);
  assert.ok(await outgoingVoice({...middle.args,proposal}));
  assert.equal(edge.calls.length,1);assert.equal(middle.calls.length,1);
});

test('Fin de A · voix et accompagnement présents sur le relais lui-même',async()=>{
  for(const opts of [
    {voiceGain:t=>t<28?1:0},
    {voiceGain:t=>t<28?1:.01},
    {voiceGain:t=>t<28.05?1:0},
    {bedGain:t=>t<28?1:0},
    {bedGain:t=>t<28?1:.02}
  ]){
    const {args,calls}=fixture(opts);
    assert.equal(await outgoingVoice(args),null);
    assert.equal(calls.length,1);
  }
});

test('Fin de A · aucune nouvelle requête en cas de session annulée, de délai ou de séparation invalide',async()=>{
  const {args,calls}=fixture();
  for(const proposal of [undefined,{start:20,end:10},{start:-1,end:10},{start:26,end:33},{start:1,end:22}]){
    assert.equal(await outgoingVoice({...args,proposal}),null);
  }
  assert.equal(await outgoingVoice({...args,remaining:.1}),null);
  assert.equal(await outgoingVoice({...args,cancelled:()=>true}),null);
  assert.equal(calls.length,0);
  let stop=false;
  assert.equal(await outgoingVoice({...args,cancelled:()=>stop,separate:(...arg)=>{
    stop=true;return args.separate(...arg);
  }}),null);
  assert.equal(calls.length,1);
  for(const damage of [
    s=>{s.other.L[2]=NaN},
    s=>{s.drums.L.fill(.5)},
    (s,L,R)=>{s.vocals={L,R};s.bass.L.fill(0);s.bass.R.fill(0)},
    ()=>{throw Error('délai')}
  ]){
    assert.equal(await outgoingVoice({...args,separate:(...arg)=>{
      const s=args.separate(...arg);damage(s,...arg);return s;
    }}),null);
  }
  assert.equal(calls.length,5);
});

test('B · premier refrain fiable même tardif, repère relatif borné à la prise et choix initial inchangé',async()=>{
  const {args,calls,separateAt}=fixture({seconds:120});
  const analysis={grid:{beatBPM:120},structure:{version:'structure-v1',sections:[
    {label:'verse',start:0,end:32,confidence:.85},
    {label:'chorus',start:32,end:48,confidence:.45},
    {label:'chorus',start:72,end:95,confidence:.80,startBar:36,endBar:48},
    {label:'chorus',start:98,end:119,confidence:.91}
  ]}};
  const initial=structuredClone(analysis);
  const old=await incomingVoice({...args,analysis,separate:separateAt(0),wordCues:[{at:4}]});
  assert.equal(old.offset,0);assert.ok(!('chorus' in old));
  const r=await incomingVoice({...args,analysis,separate:separateAt(71.5),preferChorus:true,wordCues:[{at:4}]});
  assert.equal(r.offset,71.5);assert.deepEqual(r.chorus,[.5,16]);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].L,args.buffer.getChannelData(0).slice(71.5*sr,87.5*sr));
  assert.deepEqual(analysis,initial);
});

test('B · sans refrain fiable, le mode préféré garde le repérage standard sans faux marqueur',async()=>{
  const {args,calls}=fixture();
  const analysis={grid:{beatBPM:120},structure:{sections:[
    {label:'chorus',start:5,end:3,confidence:.95},
    {label:'chorus',start:10,end:15,confidence:.60},
    {label:'chorus',start:42,end:60,confidence:.92}
  ]}};
  const old=await incomingVoice({...args,analysis});
  const result=await incomingVoice({...args,analysis,preferChorus:true});
  assert.ok(result);assert.equal(result.offset,old.offset);assert.ok(!('chorus' in result));
  analysis.structure.sections.push({label:'chorus',start:24,end:30,confidence:.89});
  const atEnd=await incomingVoice({...args,analysis,preferChorus:true});
  assert.deepEqual(atEnd.chorus,[8,14]);assert.equal(atEnd.offset,16);
  assert.equal(calls.length,3);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=app.slice(app.indexOf('/* ---------- Export du clip'),app.indexOf('/* ---------- Événements'));
const sr=8000;
function audio(...channels){
  const data=channels.map(x=>Float32Array.from(x));
  return {sampleRate:sr,numberOfChannels:data.length,length:data[0].length,getChannelData:i=>data[i]};
}
async function render({kind='integrated',owner='u',uid='u',active=true,from=0,to=1,preSec=0,gainApplied=true,
                       prefix=audio([.25,-.25],[.5,-.5])}={}){
  const buffer=audio([.125,0,-.125]);
  const res={buffer,resume:12.25,plan:{preSec,grandMixIntegrated:kind==='integrated',grandMixJoined:kind==='joined'}};
  if(kind)res.grandMixPrepared={owner,i:from,j:to,kind,buffer:prefix,gainApplied};
  const S={cur:0,nextIdx:1,tracks:[{name:'A'},{name:'B'}],mix:{i:0,j:1,res}};
  const messages=[];
  const x=vm.createContext({S,P:{baseGain:.5},cacheUid:()=>uid,gmOn:()=>active,TextEncoder,Blob,
    clamp:(v,a,b)=>Math.max(a,Math.min(v,b)),status:(...args)=>messages.push(args)});
  vm.runInContext(section+'\nDL.save=async file=>{globalThis.file=file}',x);
  await x.exportClip();
  assert.equal(res.resume,12.25);
  assert.equal(res.buffer,buffer);
  assert.deepEqual(Array.from(buffer.getChannelData(0)),[.125,0,-.125]);
  if(!x.file){assert.equal(messages.at(-1)?.[1],true);return null}
  const zip=new DataView(await x.file.data.arrayBuffer());
  assert.equal(zip.getUint32(0,true),0x04034b50);
  const wav=new DataView(zip.buffer,30+zip.getUint16(26,true)+zip.getUint16(28,true),zip.getUint32(18,true));
  assert.equal(wav.getUint32(0),0x52494646);
  assert.equal(wav.getUint32(4,true),wav.byteLength-8);
  assert.equal(wav.getUint16(22,true),2);
  assert.equal(wav.getUint32(24,true),sr);
  assert.equal(wav.getUint32(40,true),wav.byteLength-44);
  return Array.from({length:(wav.byteLength-44)/2},(_,i)=>wav.getInt16(44+2*i,true));
}
const clip=[4096,4096,0,0,-4096,-4096];
test('WAV GrandMix intégré avec ou sans rampe, le préfixe stéréo précède exactement une fois le clip',async()=>{
  for(const preSec of [0,2/sr]){
    assert.deepEqual(await render({preSec}),[8192,16384,-8192,-16383,...clip]);
  }
  assert.deepEqual(await render({gainApplied:false}),[4096,8192,-4096,-8192,...clip]);
});
test('WAV sans préfixe intégré, aucune duplication des autres tampons',async()=>{
  for(const opts of [{kind:null},{prefix:null},{kind:'joined'},{kind:'local'}]){
    assert.deepEqual(await render(opts),clip);
  }
});
test('WAV GrandMix intégré inaccessible après changement de compte, de paire ou de mode',async()=>{
  for(const opts of [{owner:'autre'},{owner:null,uid:null},{active:false},{from:1},{to:0}]){
    assert.equal(await render(opts),null);
  }
});

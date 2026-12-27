import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refineStems,cloudSeparate,info} from '../stems.js';
const roles=['vocals','drums','bass','other'];
const n=4411,signal=f=>Float32Array.from({length:n},(_,i)=>f(i));
const bank=()=>Object.fromEntries(roles.map(k=>[k,{L:new Float32Array(n),R:new Float32Array(n)}]));
function checkSum(st,L,R){
  for(const ch of ['L','R'])for(let i=0;i<n;i++)
    assert.ok(Math.abs(roles.reduce((x,k)=>x+st[k][ch][i],0)-(ch==='L'?L:R)[i])<3e-7);
}
test('Résidu corrélé réduit dans les deux sens, batterie et basse stéréo préservées',()=>{
  for(const [a,b] of [['vocals','other'],['other','vocals']]){
    const st=bank(),x=signal(i=>.2*Math.sin(i*.11)),d=signal(i=>i%800===0?.6:0);
    st[a].L=x.slice();st[a].R=x.slice();
    st[b].L=signal(i=>.1*x[i]);st[b].R=st[b].L.slice();
    st.drums.L=d.slice();st.drums.R=d.slice();
    st.bass.L.fill(.08);st.bass.R.fill(-.05);
    const L=signal(i=>1.1*x[i]+d[i]+.08),R=signal(i=>1.1*x[i]+d[i]-.05);
    refineStems(st,L,R,44100);
    checkSum(st,L,R);
    assert.ok(Math.max(...st[b].L)<.012);
    assert.ok(Math.abs(st.drums.L[800]-.6)<1e-6&&Math.abs(st.bass.R[800]+.05)<1e-6);
  }
});
function response(count,scale){
  const stems=roles.slice(0,count).map(name=>({name,format:'pcm',bytes:n*4,scale}));
  const header=Buffer.from(JSON.stringify({n,stems})),len=Buffer.alloc(4);
  len.writeUInt32LE(header.length);
  const pcm=stems.map(({name})=>{
    const data=Buffer.alloc(n*4);
    for(let i=0;i<n;i++){
      data.writeInt16LE(name==='other'?8192:name==='drums'?8192:0,4*i);
      data.writeInt16LE(name==='other'?-8192:name==='drums'?-8192:0,4*i+2);
    }
    return data;
  });
  return new Response(Buffer.concat([Buffer.from('OND1'),len,header,...pcm]));
}
test('Une seule requête, quatre pistes directes ou trois anciennes, marge stéréo et contrôle du protocole',async t=>{
  const L=signal(()=>1.5),R=signal(()=>-1.5);
  let count=4,scale=1,calls=0;
  t.mock.method(globalThis,'fetch',async(_,args)=>{
    calls++;assert.equal(args.headers['X-Ondes-Qualite'],'haute-4');
    assert.equal(new DataView(args.body.buffer).getInt16(0,true),32767);
    return response(count,scale);
  });
  const run=()=>cloudSeparate(L,R,44100,null,{url:'https://example.invalid',token:'test',qual:'haute'});
  const st=await run();checkSum(st,L,R);assert.ok(info.cloud.direct);
  assert.ok(Math.abs(st.other.L[0]-.75)<1e-6&&L[0]===1.5);
  scale=2;const loud=await run();checkSum(loud,L,R);
  count=3;scale=undefined;const old=await run();checkSum(old,L,R);
  assert.ok(!info.cloud.direct&&old.other.L[0]>1);
  scale=-1;await assert.rejects(run,/Échelle/);
  assert.equal(calls,4);
});

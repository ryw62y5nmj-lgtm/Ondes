import test from 'node:test';
import assert from 'node:assert/strict';
import {stemBytes,stemCacheKey,evictionKeys,readStems,writeStems,clearStems,stemUsage,MAX_ENTRY_BYTES} from '../stem-cache.js';
const stems=n=>Object.fromEntries(['vocals','drums','bass','other'].map(k=>[k,{L:new Float32Array(n),R:new Float32Array(n)}]));
test('validation des quatre pistes stéréo',()=>{
  assert.equal(stemBytes(stems(10)),320);
  const a=stems(10);a.bass.R=new Float32Array(2);assert.equal(stemBytes(a),0);
  assert.equal(stemBytes({}),0);
});
test('clés séparées par utilisateur et empreinte',()=>{
  assert.notEqual(stemCacheKey('a','x'),stemCacheKey('b','x'));
  assert.notEqual(stemCacheKey('a','x'),stemCacheKey('a','y'));
  assert.equal(stemCacheKey(null,'x'),null);
});
test('éviction des entrées les moins récentes, remplacement sans double comptage',()=>{
  const meta=[{key:'a',at:3,bytes:5},{key:'b',at:1,bytes:5},{key:'c',at:2,bytes:5}];
  assert.deepEqual(evictionKeys(meta,5,'d',15),['b']);
  assert.deepEqual(evictionKeys(meta,5,'b',15),[]);
  assert.deepEqual(evictionKeys(meta,1,'d',100,2),['b','c']);
});
test('stockage absent ou entrée invalide : repli sans exception',async()=>{
  assert.equal(await readStems(null,'x',10),null);
  assert.equal(await writeStems('a','x',{}),false);
  assert.equal(await clearStems(null),false);
  if(typeof indexedDB==='undefined'){
    assert.equal(await readStems('a','x',10),null);
    assert.equal(await stemUsage('a'),null);
  }
  assert.ok(MAX_ENTRY_BYTES>0);
});

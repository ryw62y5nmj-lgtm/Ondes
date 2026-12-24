import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';
const source=readFileSync(new URL('../account.js',import.meta.url),'utf8');
const body=source.slice(source.indexOf('export async function pushLearning('),source.indexOf('export async function sharedModel(')).replace('export async function','async function');
function harness(uid='account-a'){
  const calls=[];
  const ctx=vm.createContext({
    currentUser:async()=>({id:uid}),UUID:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    sb:{from:table=>({upsert:async(rows,opts)=>{calls.push({table,rows:structuredClone(rows),opts});return {data:null}}})},
    fail:r=>{if(r.error)throw r.error;return r.data}
  });
  vm.runInContext(body+';this.push=pushLearning',ctx);return {push:ctx.push,calls};
}
test('partage sans audio, titre ni empreinte et lié au compte attendu',async()=>{
  const h=harness();await h.push([{id:randomUUID(),kind:'avis',ctx:'direct|proche',tech:'bass-down',v:1,pair:'secret',audio:new Float32Array(2),title:'privé'}],'account-a');
  const r=h.calls[0].rows[0];assert.deepEqual(Object.keys(r).sort(),['id','user_id','kind','ctx','tech','passed','v','pair','dominance_profile'].sort());
  assert.equal(r.user_id,'account-a');assert.equal(r.pair,'');assert.equal(r.v,1);assert.equal(r.dominance_profile,null);
});
test('un changement de compte bloque tout envoi',async()=>{
  const h=harness();await assert.rejects(h.push([{id:randomUUID(),kind:'avis',v:1}],'account-b'),/Compte changé/);assert.equal(h.calls.length,0);
});
test('lots bornés et événements invalides ignorés',async()=>{
  const h=harness();const n=await h.push([...Array.from({length:201},()=>({id:randomUUID(),kind:'mesure',passed:true})),{id:'bad',kind:'avis'}],'account-a');
  assert.equal(n,201);assert.deepEqual(h.calls.map(x=>x.rows.length),[200,1]);
});

test('profils de courbes bornés et réservés aux mesures',async()=>{
 const h=harness();await h.push([0,1,2,3,-1,'1'].map(dominanceProfile=>({id:randomUUID(),kind:'mesure',passed:true,dominanceProfile})).concat([{id:randomUUID(),kind:'avis',v:1,dominanceProfile:1}]),'account-a');
 assert.deepEqual(h.calls[0].rows.map(r=>r.dominance_profile),[0,1,2,null,null,null,null]);
});

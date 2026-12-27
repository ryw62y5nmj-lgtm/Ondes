import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {personalVoteBias} from '../transition-ranker.js';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
test('curseur conserve le rendu validé, ne déclenche pas de critique ni de séparation',()=>{
 const res={buffer:{},plan:{clipStart:100}},calls=[];
 const s=vm.createContext({S:{cur:0,nextIdx:1,mix:{i:0,j:1,res}},P:{srcA:{},sched:{kind:'mix'}},inMix:()=>false,ultraInside:()=>false,startTrack:(...x)=>calls.push(x),status(){}});
 vm.runInContext(app.slice(app.indexOf('function seekTo('),app.indexOf('function nextTrack('))+';this.seek=seekTo',s);
 s.seek(20);assert.equal(calls[0][2].mix,res);assert.equal(calls[0][2].seek,true);
 s.seek(101);assert.equal(calls[1][2].mix,undefined);assert.equal(calls[1][2].seek,true);
});
test('un premier avis change le score, doublons dédupliqués et contexte pondéré',()=>{
 const x={kind:'avis',tech:'filter-sweep',ctx:'direct|proche',pair:'a'.repeat(64)+':'+'b'.repeat(64),v:1};
 const vote=(rows,ctx=x.ctx)=>personalVoteBias(rows,ctx,x.tech);
 assert.ok(vote([x])>0);assert.equal(vote([x,x]),vote([x]));
 assert.ok(vote([x],'ramp|eloigne')<vote([x]));assert.ok(vote([x,{...x,v:-1}])<0);
});
test('import : pas de dialogue ni envoi sans opt-in',()=>{
 const body=app.slice(app.indexOf('async function enrichImportedAudio('),app.indexOf('const pendingTempo'));
 assert.doesNotMatch(body,/confirm\(/);assert.match(body,/!musicCloudEnabled\(\)/);
});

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

function grandSeekHarness(kind){
 const calls=[],nodes=[],pcm={duration:20,length:2000,sampleRate:100},mixPCM={duration:25,length:2500,sampleRate:100};
 const gain=()=>({gain:{value:1,cancelScheduledValues(){},setValueAtTime(...a){calls.push(['value',...a])},linearRampToValueAtTime(...a){calls.push(['ramp',...a])}},connect(){},disconnect(){}});
 const source=()=>{const n={connect(){},disconnect(){},start(...a){this.args=a},stop(t){this.stopAt=t}};nodes.push(n);return n};
 const plan={clipStart:100,exit:{time:105},preSec:5,aRate:{rA:1},technique:'classic',intensity:'equilibre'};
 const res={buffer:mixPCM,plan,resume:20},old={kind:'mix',j:1,plan,tStart:100,tClip:105,tSwap:125};
 const gm={w0:kind==='integrated'?0:80,variant:'percussion',placement:'before'};
 const oldSlot={idx:0,gm,metrics:{},clipT0:0,tG0:kind==='integrated'?100:80,
   audibleStart:kind==='integrated'?103:80,tG1:kind==='local'?95:120,src:kind==='integrated'?null:{buffer:pcm}};
 let owner='u',mode=true;
 const gms={sched:oldSlot,recentVariants:[],recentCombinations:[],recentPlacements:[],recentPatterns:[],recentVocalCuts:[]};
 const ctx={currentTime:0,sampleRate:100,createBufferSource:source,createGain:gain,resume:async()=>{}};
 const p={gen:0,srcA:source(),sched:old,startedAt:0,startPos:0,gateA:gain(),baseGain:1};
 const S={cur:0,nextIdx:1,mix:{i:0,j:1,res},tracks:[{analysis:{},buffer:{duration:150}},{analysis:{},buffer:{duration:150}}]};
 const sandbox=vm.createContext({S,P:p,GMS:gms,ctx,masterIn:{},paused:false,
   cacheUid:()=>owner,gmOn:()=>mode,ultraOn:()=>false,ultraInside:()=>false,inMix:()=>false,
   grid:x=>x,clamp:(x,a,b)=>Math.max(a,Math.min(b,x)),normGain:()=>1,ready:()=>true,ensureCtx:()=>ctx,
   advanceGeneration:()=>++p.gen,stopAll:()=>{gms.sched=null;p.sched=null},
   evictBuffers(){},status(t){calls.push(['status',t])},renderAll(){},renderGm(){},markPlayed(){},
   getBuffer:async i=>S.tracks[i].buffer,ensureNextBuffer:async()=>{},
   scheduleMix:()=>{const t=p.startedAt+100-p.startPos;p.sched={...old,tStart:t,tClip:t+5,tSwap:t+25};return true},
   prepareNext(){calls.push(['rebuild'])},onNativeEnded(){},
   scheduleGapless:async(j,_gen,opts)=>{p.sched={kind:'gapless',j,tSwap:p.startedAt+100-p.startPos,trimTail:opts.trimTail}},
   grandMixSourceTime:(_plan,clip,t,skip,t0)=>t<clip.tStart?skip+t-t0:100+t-clip.tStart,
   saveDiversity(){},learningUid:()=>owner,renderGmFeedback(){},ULTRA:{minListen:10}});
 const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
 vm.runInContext(section('function retainGrandMix(', 'function scheduleJoinedRecovery(')+section('async function startTrack(', 'async function ensureNextBuffer(')+section('function seekTo(', 'function nextTrack(')+';this.retain=retainGrandMix;this.restore=restoreGrandMix;this.seek=seekTo;',sandbox);
 const prepared=sandbox.retain(oldSlot,old,kind);
 return {sandbox,S,p,gms,ctx,calls,nodes,res,prepared,pcm,oldSlot,owner:v=>owner=v,mode:v=>mode=v,
   seek:async sec=>{sandbox.seek(sec);await new Promise(r=>setImmediate(r))}};
}
test('GrandMix intégré : déplacements avant AutoMix conservent le PCM, le placement et le compte à rebours',async()=>{
 const h=grandSeekHarness('integrated');
 for(const sec of [20,75,10,99]){
  h.ctx.currentTime+=1;await h.seek(sec);
  assert.equal(h.S.mix.res,h.res);assert.equal(h.gms.sched.gm,h.prepared.gm);
  assert.equal(h.gms.sched.prepared,h.prepared);
  assert.equal(h.gms.sched.audibleStart,h.p.sched.tStart+3);
  assert.equal(h.gms.sched.tG1,h.p.sched.tStart+20);
  assert.equal(h.gms.sched.sourceTime(h.gms.sched.audibleStart),0);
  assert.equal(h.gms.sched.src,null);
 }
 assert.equal(h.calls.filter(a=>a[0]==='rebuild').length,0);
});
test('GrandMix local et séparé : reprise à la position exacte du PCM, y compris au milieu du passage',async()=>{
 for(const kind of ['local','joined']){
  const h=grandSeekHarness(kind);await h.seek(60);
  assert.equal(h.gms.sched.src.buffer,h.pcm);assert.deepEqual(h.gms.sched.src.args,[h.gms.sched.tG0,0]);
  const first=h.gms.sched;h.ctx.currentTime+=5;await h.seek(88);
  assert.notEqual(h.gms.sched.src,first.src);assert.equal(h.gms.sched.src.buffer,h.pcm);
  assert.ok(Math.abs(h.gms.sched.src.args[1]-8)<1e-8);
  assert.ok(Math.abs(h.gms.sched.sourceTime(h.p.startedAt)-88)<1e-8);
  if(kind==='local')assert.equal(h.gms.sched.src.stopAt,h.gms.sched.tG1);
  else assert.equal(h.gms.sched.src.stopAt,h.p.sched.tStart);
  first.finish();assert.ok(h.gms.sched,'ancien callback sans effet');
  await h.seek(40);assert.equal(h.gms.sched.src.args[1],0);
  assert.equal(h.calls.filter(a=>a[0]==='rebuild').length,0);
 }
});
test('GrandMix local dépassé : retour en arrière restaure le même passage sans analyse',async()=>{
 const h=grandSeekHarness('local');await h.seek(97);assert.equal(h.gms.sched,null);assert.match(h.gms.note,/dépassé/);
 await h.seek(30);assert.equal(h.gms.sched.prepared,h.prepared);assert.equal(h.gms.sched.src.buffer,h.pcm);
});
test('GrandMix : une autre session ou un mode désactivé ne réutilise pas le passage',async()=>{
 for(const invalid of ['owner','mode']){
  const h=grandSeekHarness('joined');if(invalid==='owner')h.owner('other');else h.mode(false);
  await h.seek(40);assert.equal(h.gms.sched,null);
 }
});

test('GrandMix local avec lecture sans mélange : le raccord et le passage prêt survivent au curseur',async()=>{
 const h=grandSeekHarness('local');
 const old={kind:'gapless',j:1,tSwap:100,trimTail:true};
 h.p.sched=old;h.S.mix=null;
 const prepared=h.sandbox.retain(h.oldSlot,old,'local');
 await h.seek(88);
 assert.equal(h.p.sched.kind,'gapless');assert.equal(h.p.sched.trimTail,true);
 assert.equal(h.gms.sched.prepared,prepared);assert.equal(h.gms.sched.src.buffer,h.pcm);
 assert.ok(Math.abs(h.gms.sched.src.args[1]-8)<1e-8);
 assert.equal(h.calls.filter(a=>a[0]==='rebuild').length,0);
});

test('GrandMix : le préfixe de cuts et l’annonce avant AutoMix sont restaurés sans modifier son horloge',async()=>{
 const h=grandSeekHarness('integrated');
 const prefix={duration:4,length:400,sampleRate:100};
 Object.assign(h.prepared,{buffer:prefix,start:96,audibleOffset:-2,endOffset:25,clipT0:-2,gainApplied:true});
 h.gms.sched=null;h.p.baseGain=.4;
 assert.equal(h.sandbox.restore(h.prepared,h.p.sched),true);
 assert.equal(h.gms.sched.src.buffer,prefix);
 assert.deepEqual(h.gms.sched.src.args,[96,0]);assert.equal(h.gms.sched.src.stopAt,100);
 assert.equal(h.gms.sched.audibleStart,98);assert.equal(h.gms.sched.tG1,125);
 assert.ok(h.calls.some(c=>c[0]==='ramp'&&c[1]===1),'préfixe normalisé une fois seulement');
 await h.seek(97);
 assert.ok(Math.abs(h.gms.sched.src.args[1]-1)<.001);assert.equal(h.gms.sched.src.stopAt,h.p.sched.tStart);
 assert.equal(h.gms.sched.audibleStart,h.p.sched.tStart-2);assert.equal(h.gms.sched.tG1,h.p.sched.tSwap);
 assert.equal(h.calls.filter(c=>c[0]==='rebuild').length,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const code=app.slice(app.indexOf('async function prepareAce('),app.indexOf('function bindAce('));
function harness({fail=false,schedule=true,stale=false,accepted=true,decodeFirstFails=false,outOfOrder=false}={}){
 let decodes=0,jobCount=0,resolveSlow;
 const base={buffer:{getChannelData:()=>new Float32Array(20)},plan:{explanation:[]}},ac=new AbortController(),events=[];
 const data=new ArrayBuffer(64),metrics={score:.8,peakDb:-3,maxLoudnessDelta:.3,meanMs:5};
 const P={gen:1,sched:{kind:'mix',tStart:100}},S={tracks:[{id:1,analysis:{}},{id:2,analysis:{}}],mix:{res:base}};
 const context={
  P,S,aceConfigGeneration:0,aceActiveControllers:new Set(),ctx:{currentTime:0,sampleRate:22050,decodeAudioData:async()=>{if(decodeFirstFails&&++decodes===1)throw Error('bad audio');return {duration:12,sampleRate:22050,numberOfChannels:1,getChannelData:()=>new Float32Array(20)}},
    createBuffer:()=>({copyToChannel(){}})},
  aceEnabled:()=>true,aceSettings:()=>({quality:decodeFirstFails||outOfOrder?'high':'fast'}),makeAcePlan:()=>({seconds:8,model:'test',request:{}}),
  aceClient:()=>({generate:async()=>{if(fail)throw Error('offline');if(outOfOrder&&jobCount++===0)return new Promise(r=>resolveSlow=r);return data}}),aceSeed:()=>1,
  createEngine:()=>({call:async()=>({accepted,L:new Float32Array(20),R:new Float32Array(20),metrics}),terminate(){events.push('closed')}}),
  aceMessage:msg=>events.push(msg),diagnostic(){},renderAll(){},scheduleMix:()=>{events.push('schedule');return schedule},GMS:{sched:null},
  AbortController,setTimeout,clearTimeout,Date,
 };
 vm.createContext(context);vm.runInContext(code+';this.prepare=prepareAce',context);
 const enrich=Promise.resolve().then(()=>{if(stale){P.gen++;ac.abort()}});
 return {context,P,S,base,ac,events,enrich,releaseSlow:()=>resolveSlow?.(null)};
}
test('ACE orchestration keeps scheduled fallback when server fails, task is stale or validation rejects',async()=>{
 for(const option of [{fail:true},{stale:true},{accepted:false},{schedule:false}]){
  const h=harness(option);const original=h.P.sched;
  await h.context.prepare(h.base,0,1,1,h.ac.signal,h.enrich);
  assert.equal(h.S.mix.res,h.base);assert.equal(h.P.sched,original);
 }
});
test('ACE orchestration installs only a validated candidate and retains native DSP plan timing',async()=>{
 const h=harness();await h.context.prepare(h.base,0,1,1,h.ac.signal,h.enrich);
 assert.notEqual(h.S.mix.res,h.base);assert.equal(h.S.mix.res.plan.ace.score,.8);
 assert.equal(h.events.filter(x=>x==='schedule').length,1);assert.ok(h.events.includes('closed'));
});
test('Supabase session token is restricted to the configured Modal ACE-Step origin',async()=>{
 const code=app.slice(app.indexOf('function aceOfficialUrl()'),app.indexOf('function aceEnabled()'));
 const {AceClient,bridgeUrl}=await import('../ace-transition.js');
 let origin='https://jk593--ondes-acestep.us-east.modal.run',calls=0;
 const ctx=vm.createContext({SITE:{cloudAceUrl:origin},$:id=>({value:id==='aceUrl'?origin:'independent-private-token'}),
   A:{accessToken:async()=>{calls++;return 'supabase-session'}},bridgeUrl,AceClient});
 vm.runInContext(code+';this.client=aceClient',ctx);
 assert.equal((await ctx.client()).token,'supabase-session');
 origin='https://unrelated.example';
 assert.equal((await ctx.client()).token,'independent-private-token');
 origin='https://jk593--ondes-acestep.us-east.modal.run.attacker.example';
 assert.equal((await ctx.client()).token,'independent-private-token');
 assert.equal(calls,1);
});

test('a rejected first candidate does not discard the second valid candidate',async()=>{
 const h=harness({decodeFirstFails:true});await h.context.prepare(h.base,0,1,1,h.ac.signal,h.enrich);
 assert.notEqual(h.S.mix.res,h.base);assert.equal(h.events.filter(x=>x==='schedule').length,1);
});
test('origin is snapshotted while the session token is awaited',async()=>{
 const code=app.slice(app.indexOf('function aceOfficialUrl()'),app.indexOf('function aceEnabled()'));
 const {AceClient,bridgeUrl}=await import('../ace-transition.js');
 const trusted='https://jk593--ondes-acestep.us-east.modal.run';
 let url=trusted,resolve;const pending=new Promise(r=>resolve=r);
 const ctx=vm.createContext({SITE:{cloudAceUrl:trusted},$:id=>({value:id==='aceUrl'?url:'independent-token'}),
 A:{accessToken:()=>pending},bridgeUrl,AceClient});
 vm.runInContext(code+';this.client=aceClient',ctx);
 const client=ctx.client();url='https://unrelated.example';resolve('session-token');
 const result=await client;
 assert.equal(result.url,trusted);assert.equal(result.token,'session-token');
 assert.equal((await ctx.client()).token,'independent-token');
});

test('high-quality mode validates the first completed candidate instead of waiting for a slow job',async()=>{
 const h=harness({outOfOrder:true});const running=h.context.prepare(h.base,0,1,1,h.ac.signal,h.enrich);
 try{await new Promise(r=>setImmediate(r));assert.equal(h.events.filter(x=>x==='schedule').length,1)}
 finally{h.releaseSlow();await running}
 assert.notEqual(h.S.mix.res,h.base);
});

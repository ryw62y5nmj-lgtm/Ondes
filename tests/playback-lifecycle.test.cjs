const {readFileSync}=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const app=readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
function section(a,b){return app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)))}
function state(){
 const sandbox={AbortController,Promise,console,diagnostic(){},P:{gen:0},createEngine(){return {call(){return new Promise((resolve,reject)=>sandbox.reject=reject)},terminate(){sandbox.terminated=(sandbox.terminated||0)+1;sandbox.reject?.(Error('terminated'))}}}};
 vm.createContext(sandbox);vm.runInContext(section('let prepController=','let ctx=null')+';this.api={advanceGeneration,checkGeneration,queuePrep,preparationEngine,get signal(){return prepController.signal}}',sandbox);
 return sandbox;
}
test('changement manuel: annule le worker et ne lance pas un calcul périmé',async()=>{
 const s=state(),a=s.api;let events=[];
 const g=a.advanceGeneration('lecture');
 const old=a.queuePrep(g,async signal=>{const w=a.preparationEngine(g,signal);try{events.push('old');await w.call({op:'decks'})}finally{w.close()}});
 await Promise.resolve();
 const g2=a.advanceGeneration('suivant');const skipped=a.queuePrep(g2,async()=>events.push('skipped'));
 const g3=a.advanceGeneration('suivant');const newest=a.queuePrep(g3,async()=>events.push('new'));
 await Promise.allSettled([old,skipped,newest]);assert.deepEqual(events,['old','new']);assert.ok(s.terminated>=1);
});
test('les préparations ne se chevauchent pas même si un calcul natif termine tard',async()=>{
 const s=state(),a=s.api;let release;const events=[];
 const first=a.queuePrep(a.advanceGeneration('lecture'),async()=>{events.push('start');await new Promise(r=>release=r);events.push('end')});
 await Promise.resolve();const second=a.queuePrep(a.advanceGeneration('suivant'),async()=>events.push('next'));
 await Promise.resolve();assert.deepEqual(events,['start']);release();await Promise.all([first,second]);assert.deepEqual(events,['start','end','next']);
});
test('annulation du mix libère clip, préchauffage et entrant sans vider le résultat partagé',()=>{
 const s=vm.createContext({});vm.runInContext(section('function releaseFinishedMix(', '/* ---------- Choix')+';this.release=releaseFinishedMix',s);
 const called=[];const n=k=>({disconnect(){called.push(k)}});const res={buffer:{}};const sc={res,srcClip:n('clip'),cg:n('cg'),warm:n('warm'),warmGain:n('wg'),srcB:n('B'),gB:n('gB'),gateB:n('gateB')};
 s.release(sc,true);assert.deepEqual(called,['clip','cg','warm','wg']);assert.ok(res.buffer);assert.equal(sc.res,null);
 called.length=0;s.release(sc,false);assert.deepEqual(called,['clip','cg','warm','wg','B','gB','gateB']);
});
test('décodage série, déduplication et suppression des promesses terminées',async()=>{
 const s=vm.createContext({S:{tracks:[{id:1},{id:2}]},Promise,decodeTail:Promise.resolve()});let release;const calls=[];
 s.decodeTrackBuffer=t=>{calls.push(t.id);return t.id===1?new Promise(r=>release=r):Promise.resolve('b')};
 vm.runInContext(section('const pendingBuffers=new Map();','async function decodeTrackBuffer')+';this.get=getBuffer;this.pending=pendingBuffers',s);
 const a=s.get(0),b=s.get(0),c=s.get(1);await Promise.resolve();assert.deepEqual(calls,[1]);release('a');assert.deepEqual(await Promise.all([a,b,c]),['a','a','b']);assert.deepEqual(calls,[1,2]);assert.equal(s.pending.size,0);
});

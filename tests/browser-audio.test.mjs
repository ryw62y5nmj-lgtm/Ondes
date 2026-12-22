import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

// Worker réel et OfflineAudioContext. Aucun fichier musical ni accès au cloud.
const render=
async()=>{
 const {planTransition,createEngine,buildBest}=await import('./engine.js');
 const sr=22050,ctx=new OfflineAudioContext(2,sr,sr),worker=createEngine();
 const song=(id,bpm=120)=>{
  const bar=240/bpm,beats=Array.from({length:129},(_,i)=>i*bar/4),duration=bar*32;
  const buffer=ctx.createBuffer(2,Math.ceil(duration*sr),sr);
  const x=buffer.getChannelData(0);
  for(let i=0;i<x.length;i++){
    const t=i/sr,q=t%(60/bpm);
    x[i]=.33*Math.sin(q*2*Math.PI*100)*Math.exp(-18*q)+.07*Math.sin(2*Math.PI*(id==='a'?330:440)*t);
  }
  buffer.copyToChannel(x,1);
  return {buffer,analysis:{id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},
    key:{camelot:'8A',conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(32).fill(.15),
    perBar:{barLUFS:Array(32).fill(-14),activity:Array(32).fill(.6),lowActivity:Array(32).fill(.6)},
    sections:[{label:'intro?',startBar:0,end:bar*8},{label:'body',startBar:8,end:duration}]}};
 };
 let results=[];
 for(const [x,y,weak] of [[120,120,false],[86,75.6,false],[120,120,true],[120,89,false]]){
  const a=song('a',x),b=song('b',y);if(weak)b.analysis.grid.downbeats=[];
  const opts={adaptive:true,grandMix:true,entryMode:'dj'};
  const plans=planTransition(a.analysis,b.analysis,'equilibre',opts).plans;
  try{
   const r=await buildBest(ctx,worker,a,b,plans,{separate:()=>{throw Error('appel imprévu')}});
   const last=r.buffer.getChannelData(0).at(-1),ref=b.buffer.getChannelData(0)[Math.round(r.resume*sr)-1];
   results.push([x,y,r.plan.technique,r.plan.verifier.passed,r.plan.attempts,r.plan.verifier.align.afterMs,r.plan.verifier.truePeakDb,
     Math.abs(last-ref),r.buffer.getChannelData(0).every(Number.isFinite),r.plan.buildTotalMs,r.plan.qualityScore,
     r.plan.attemptLog.filter(p=>p.passed).length]);
  }catch(e){results.push([x,y,String(e),e.attemptLog?.slice(-2),e.stack])}
 }
 worker.terminate();return results;
}
const chrome=process.env.ONDES_CHROME||(process.env.GITHUB_ACTIONS==='true'&&process.platform==='linux'?'google-chrome':null);
test('Chrome • rendu audio, reprise native et amplitudes finies sur quatre raccords',
 {skip:chrome?false:'Définir ONDES_CHROME pour tester Web Audio',timeout:110000},async()=>{
  const profile=await mkdtemp(join(tmpdir(),'ondes-'));
  let resolve,reject;
  const done=new Promise((ok,fail)=>{resolve=ok;reject=fail});
  const modules=new Set(['analysis.js','engine.js','engine-worker.js','dsp.js','grandmix.js','mix-clock.js','musical-policy.js','transition-quality.js','fma-model.js','fma-ranker.js']);
  const server=createServer(async(req,res)=>{
    const file=new URL(req.url,'http://localhost').pathname.slice(1);
    if(!file){
      res.setHeader('content-type','text/html');
      res.end(`<script type="module">const post=x=>fetch('/result',{method:'POST',body:JSON.stringify(x)});(${render})().then(post,e=>post({error:String(e),stack:e.stack}));</script>`);
    }else if(file==='result'&&req.method==='POST'){
      let data='';for await(const chunk of req)data+=chunk;
      res.end('ok');try{resolve(JSON.parse(data))}catch(err){reject(err)}
    }else if(modules.has(file)){
      res.setHeader('content-type','text/javascript');
      try{res.end(await readFile(new URL('../'+file,import.meta.url)))}catch(err){res.writeHead(404).end();reject(err)}
    }else res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const child=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,
    'http://127.0.0.1:'+server.address().port+'/'],{stdio:['ignore','ignore','pipe']});
  let log='';child.stderr.on('data',d=>{log=(log+d).slice(-1800)});
  child.on('error',reject);child.once('exit',code=>reject(new Error('Chrome '+code+' '+log)));
  const timer=setTimeout(()=>reject(new Error('Délai Chrome dépassé '+log)),90000);
  try{
    const rows=await done;
    console.log('Rendus synthétiques',rows);
    assert.ok(Array.isArray(rows),JSON.stringify(rows));assert.equal(rows.length,4);
    for(const row of rows){
      assert.equal(row[3],true,JSON.stringify(row));assert.ok(row[6]<=0);
      assert.ok(row[7]<1e-5);assert.equal(row[8],true);
      assert.ok(Number.isFinite(row[9])&&row[9]>0);
      assert.ok(row[10]&&row[10].coverage>0);
      assert.ok(row[11]<=2);
    }
    assert.ok(['filter-blend','highpass-release','percussion-bridge','filter-sweep','bass-down','clean-blend','bass-swap','blend-eq'].includes(rows[0][2]),JSON.stringify(rows[0]));assert.equal(rows[2][2],'crossfade');
  }finally{
    clearTimeout(timer);server.close();server.closeAllConnections();
    if(child.pid&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
    await rm(profile,{force:true,recursive:true,maxRetries:5});
  }
});

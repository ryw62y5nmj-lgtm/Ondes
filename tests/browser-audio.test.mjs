import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

// Worker réel et OfflineAudioContext. Aucun fichier musical ni accès au cloud.
const render=
async()=>{
 const {planTransition,createEngine,buildBest,energyRecoveryVariant}=await import('./engine.js');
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
 for(const [x,y,weak,fixed] of [[120,120,false],[86,75.6,false],[120,120,'missing'],[120,89,false],[93.3,89.5,'low'],[106.1,90,'recovery'],[120,120,false,true],[91.5,180,false,true],[106.1,90,'recovery',true],[120,120,'entry',true]]){
  const a=song('a',x),b=song('b',y);if(weak==='missing')b.analysis.grid.downbeats=[];
  if(weak==='low'){a.analysis.grid.confidence=.18;a.analysis.grid.tempoStatus='uncertain';}if(weak==='recovery'){b.analysis.grid.confidence=.18;b.analysis.grid.tempoStatus='uncertain';}
  const opts={adaptive:true,fixedAutoMix:!!fixed,grandMix:weak!=='entry',entryMode:'dj'};
  const proposal=planTransition(a.analysis,b.analysis,'equilibre',opts);
  if(weak==='missing'){results.push([x,y,'no-grid',proposal.ok,proposal.code,proposal.plans?.length??0]);continue;}
  if(!proposal.ok){results.push([x,y,'unexpected-plan-refusal',false,proposal.code,proposal.reason]);continue;}
  const plans=weak==='recovery'?proposal.plans.map(energyRecoveryVariant).filter(Boolean):proposal.plans;
  try{
   const r=await buildBest(ctx,worker,a,b,plans,{requireAligned:true,requireMeasuredAlign:true,separate:()=>{throw Error('appel imprévu')}});
   const last=r.buffer.getChannelData(0).at(-1),ref=b.buffer.getChannelData(0)[Math.round(r.resume*sr)-1];
   results.push([x,y,r.plan.technique,r.plan.verifier.passed,r.plan.attempts,r.plan.verifier.align.afterMs,r.plan.verifier.truePeakDb,Math.abs(last-ref),r.buffer.getChannelData(0).every(Number.isFinite),r.plan.align,r.plan.verifier.align.measured,r.plan.T,r.plan.djSequence.length,!!r.plan.verifier.acceptedWithWarnings,r.plan.verifier.violations,r.plan.djEntry?.family??null]);
  }catch(e){results.push([x,y,String(e),e.attemptLog?.slice(-2),e.stack])}
 }
 worker.terminate();return results;
}
const chrome=process.env.ONDES_CHROME||(process.env.GITHUB_ACTIONS==='true'&&process.platform==='linux'?'google-chrome':null);
test('Chrome • rendu audio, reprise native et amplitudes finies sur raccords historiques et AutoMix strict, refus sans grille',
 {skip:chrome?false:'Définir ONDES_CHROME pour tester Web Audio',timeout:180000},async()=>{
  const profile=await mkdtemp(join(tmpdir(),'ondes-'));
  let resolve,reject;
  const done=new Promise((ok,fail)=>{resolve=ok;reject=fail});
  // Les nouveaux modules du moteur sont disponibles au navigateur sans liste à maintenir.
  const entries=await readdir(new URL('../',import.meta.url),{withFileTypes:true});
  const modules=new Set(entries.filter(e=>e.isFile()&&e.name.endsWith('.js')).map(e=>e.name));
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
  const timer=setTimeout(()=>reject(new Error('Délai Chrome dépassé '+log)),155000);
  try{
    const rows=await done;
    console.log('Rendus synthétiques',rows);
    assert.ok(Array.isArray(rows),JSON.stringify(rows));assert.equal(rows.length,10);
    assert.ok(['cuts','loop','combo'].includes(rows[9][15]),JSON.stringify(rows[9]));
    assert.equal(rows[6][15],null,'GrandMix garde sa propre entrée');
    assert.deepEqual(rows[2],[120,120,'no-grid',false,'GRILLE_INDISPONIBLE',0]);
    for(const [i,row] of rows.entries()){
      if(i===2)continue;
      if(i>=6){assert.ok(row[3]===true||row[13]===true,JSON.stringify(row));assert.ok(row[11]>=19&&row[11]<=30,JSON.stringify(row));assert.equal(row[12],2,JSON.stringify(row));}else assert.equal(row[3],true,JSON.stringify(row));assert.ok(row[6]<=0);
      assert.ok(row[7]<1e-5);assert.equal(row[8],true);assert.equal(row[9],true);assert.equal(row[10],true);
    }
    assert.ok(['filter-blend','highpass-release','percussion-bridge','filter-sweep','bass-down','blend-eq'].includes(rows[0][2]),JSON.stringify(rows[0]));
  }finally{
    clearTimeout(timer);server.close();server.closeAllConnections();
    if(child.pid&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
    await rm(profile,{force:true,recursive:true,maxRetries:5});
  }
});


import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile,mkdtemp,writeFile,rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {fitFmaRanker} from '../fma-ranker.js';

const [input,output='fma-results']=process.argv.slice(2);
if(!input)throw Error('Usage: node scripts/train-fma.mjs directory results-directory');
const manifest=JSON.parse(await readFile(join(input,'manifest.json'),'utf8'));
const {tracks}=manifest;
const safeFile=name=>/^[a-z0-9-]{1,80}\.mp3$/.test(name);
if(!Array.isArray(tracks)||tracks.some(t=>!/^[a-z0-9-]{1,60}$/.test(t.id)||!safeFile(t.audioFile||t.id+'.mp3')||(t.outAudioFile&&!safeFile(t.outAudioFile))))throw Error('Invalid manifest');
const {mkdir}=await import('node:fs/promises');await mkdir(output,{recursive:true});
// Atomic, serial snapshots preserve the most recent complete evidence even
// when Chrome or the runner stops during a write.
let serial=Promise.resolve(),sequence=0;
function checkpoint(name,value){
  const target=join(output,name),temp=target+'.tmp-'+process.pid+'-'+(++sequence);
  const contents=JSON.stringify(value,null,2)+'\n';
  const pending=serial.catch(()=>{}).then(async()=>{
    try{await writeFile(temp,contents);await rename(temp,target)}finally{await rm(temp,{force:true})}
  });
  serial=pending;return pending;
}
await checkpoint('attribution.json',manifest);
const profile=await mkdtemp(join(tmpdir(),'ondes-fma-'));
const allowed=new Set(tracks.flatMap(t=>[t.audioFile||t.id+'.mp3',t.outAudioFile].filter(Boolean)));
const modules=new Set(['engine.js','engine-worker.js','dsp.js','analysis.js','grandmix.js','mix-clock.js','musical-policy.js','transition-quality.js','fma-model.js','fma-ranker.js']);
const rows=[],errors=[];
const timeoutMs=Number(process.env.ONDES_TIMEOUT_MS)||25*60*1000;
const maxPairs=Number(process.env.ONDES_FMA_MAX_PAIRS)||Math.min(120,tracks.length*2);
if(!Number.isInteger(maxPairs)||maxPairs<1||maxPairs>120)throw Error('Invalid ONDES_FMA_MAX_PAIRS');
const allowedIds=new Set(tracks.map(t=>t.id)),analyzedIds=new Set();
let selection={analyzedIds:[]},timedOut=false;
function mergeSelection(summary={}){
  if(Array.isArray(summary.analyzedIds))for(const id of summary.analyzedIds)if(allowedIds.has(id))analyzedIds.add(id);
  selection={...selection,...summary,analyzedIds:[...analyzedIds]};
  return checkpoint('selection.json',selection);
}
await mergeSelection();
await checkpoint('measurements.json',[]);
await checkpoint('errors.json',[]);
let complete,fail;const done=new Promise((res,rej)=>{complete=res;fail=rej});
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname.slice(1);
    if(path==='result'&&req.method==='POST'){
      let data='';for await(const chunk of req){data+=chunk;if(data.length>100000)throw Error('Oversized result')}
      const value=JSON.parse(data);
      if(value.done){timedOut=!!value.timedOut;res.end('ok');complete();return}
      if(value.progress){
        const id=value.progress.analyzedId;
        if(!allowedIds.has(id))throw Error('Unknown analyzed track');
        await mergeSelection({analyzedIds:[id]});res.end('ok');return;
      }
      if(value.selection){await mergeSelection(value.selection);console.log('Selection',JSON.stringify(selection));res.end('ok');return}
      if(value.error){errors.push(value.error);console.log(value.error)}
      else{rows.push(value);console.log('Pair',rows.length,value.id,value.rows.map(r=>[r.tech,r.utility]))}
      await checkpoint('measurements.json',rows);
      await checkpoint('errors.json',errors);
      res.end('ok');return;
    }
    if(!path){res.setHeader('content-type','text/html');res.end('<script type="module" src="/scripts/fma-browser.mjs"></script>');return}
    if(path==='manifest'){res.setHeader('content-type','application/json');res.end(JSON.stringify(tracks));return}
    if(path==='scripts/fma-browser.mjs'||path==='scripts/fma-pairs.mjs'||modules.has(path)){
      res.setHeader('content-type','text/javascript');
      res.end(await readFile(new URL('../'+path,import.meta.url)));return;
    }
    if(allowed.has(path)){res.setHeader('content-type','audio/mpeg');res.end(await readFile(join(input,path)));return}
    res.writeHead(404).end();
  }catch(e){res.writeHead(500).end(String(e));fail(e)}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const chrome=process.env.ONDES_CHROME||'google-chrome';
const child=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port+'/?budget='+Math.floor(timeoutMs*.85)+'&pairs='+maxPairs],{stdio:['ignore','ignore','pipe']});
let log='';child.stderr.on('data',d=>{log=(log+d).slice(-2000)});
child.on('error',fail);child.once('exit',code=>fail(Error('Chrome '+code+' '+log)));
const timer=setTimeout(()=>fail(Error('Training timeout')),timeoutMs);
let failure=null;
try{
  await done;
}catch(error){
  failure=error;
  timedOut ||= String(error.message).includes('Training timeout');
  errors.push('Interrupted: '+String(error.message).slice(0,500));
}finally{
  clearTimeout(timer);server.close();server.closeAllConnections();
  if(child.pid&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
  await rm(profile,{force:true,recursive:true,maxRetries:5});
}
// Always emit completed measurements and explicit failure status. A failed
// batch never exports a drop-in model, even if it collected usable samples.
await mergeSelection();
await checkpoint('measurements.json',rows);
await checkpoint('errors.json',errors);
let model=fitFmaRanker(rows);
if(failure)model={...model,ready:false,reason:'Interrupted batch; evidence retained for resume'};
await checkpoint('campaign.json',{selection,timedOut,failed:!!failure,measured:rows.length,errors:errors.length});
await checkpoint('model.json',model);
if(model.ready)await writeFile(join(output,'fma-model.js'),'export const FMA_MODEL = Object.freeze('+JSON.stringify(model)+');\n');
else await rm(join(output,'fma-model.js'),{force:true});
console.log(JSON.stringify({pairs:rows.length,errors:errors.length,model,timedOut,failed:!!failure}));
if(failure)throw failure;

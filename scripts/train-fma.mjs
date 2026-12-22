import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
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
await writeFile(join(output,'attribution.json'),JSON.stringify(manifest,null,2));
const profile=await mkdtemp(join(tmpdir(),'ondes-fma-'));
const allowed=new Set(tracks.flatMap(t=>[t.audioFile||t.id+'.mp3',t.outAudioFile].filter(Boolean)));
const modules=new Set(['engine.js','engine-worker.js','dsp.js','analysis.js','grandmix.js','mix-clock.js','musical-policy.js','transition-quality.js','fma-model.js','fma-ranker.js']);
const rows=[],errors=[];
const timeoutMs=Number(process.env.ONDES_TIMEOUT_MS)||25*60*1000;
const maxPairs=Number(process.env.ONDES_FMA_MAX_PAIRS)||Math.min(120,tracks.length*2);
if(!Number.isInteger(maxPairs)||maxPairs<1||maxPairs>120)throw Error('Invalid ONDES_FMA_MAX_PAIRS');
let selection=null,timedOut=false;
let complete,fail;const done=new Promise((res,rej)=>{complete=res;fail=rej});
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname.slice(1);
    if(path==='result'&&req.method==='POST'){
      let data='';for await(const chunk of req){data+=chunk;if(data.length>100000)throw Error('Oversized result')}
      const value=JSON.parse(data);
      if(value.done){timedOut=!!value.timedOut;res.end('ok');complete();return}
      if(value.selection){selection=value.selection;console.log('Selection',JSON.stringify(selection));await writeFile(join(output,'selection.json'),JSON.stringify(selection,null,2));res.end('ok');return}
      if(value.error){errors.push(value.error);console.log(value.error)}
      else{rows.push(value);console.log('Pair',rows.length,value.id,value.rows.map(r=>[r.tech,r.utility]))}
      await writeFile(join(output,'measurements.json'),JSON.stringify(rows,null,2));
      await writeFile(join(output,'errors.json'),JSON.stringify(errors,null,2));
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
try{
  await done;
  await writeFile(join(output,'measurements.json'),JSON.stringify(rows,null,2));
  await writeFile(join(output,'errors.json'),JSON.stringify(errors,null,2));
  const model=fitFmaRanker(rows);
  await writeFile(join(output,'campaign.json'),JSON.stringify({selection,timedOut,measured:rows.length,errors:errors.length},null,2)+'\n');
  await writeFile(join(output,'model.json'),JSON.stringify(model,null,2)+'\n');
  if(model.ready)await writeFile(join(output,'fma-model.js'),'export const FMA_MODEL = Object.freeze('+JSON.stringify(model)+');\n');
  console.log(JSON.stringify({pairs:rows.length,errors:errors.length,model}));
}finally{
  clearTimeout(timer);server.close();server.closeAllConnections();
  if(child.pid&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
  await rm(profile,{force:true,recursive:true,maxRetries:5});
}

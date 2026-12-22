import {readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {fitFmaRanker} from '../fma-ranker.js';
const [inventory,output,...roots]=process.argv.slice(2);
if(!inventory||!output||!roots.length)throw Error('Usage: node scripts/aggregate-catalog.mjs inventory output batch-results [previous-results...]');
async function find(dir,name){
  const files=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const path=join(dir,entry.name);
    if(entry.isDirectory())files.push(...await find(path,name));
    else if(entry.name===name)files.push(path);
  }
  return files;
}
async function json(path){return JSON.parse(await readFile(path,'utf8'))}
async function optional(path,fallback){try{return await json(path)}catch(e){if(e.code==='ENOENT')return fallback;throw e}}
const planned=new Map();
for(const f of (await readdir(inventory)).filter(n=>/^batch-\d+\.json$/.test(n)))
  for(const track of await json(join(inventory,f)))planned.set(track.id,track);
const sourceReport=await json(join(inventory,'inventory-report.json'));
const analyzed=new Set(),prepared=new Map(),skip=new Map(),measurements=new Map(),duplicateIds=new Set(),sha=new Map(),reports=[];
for(const root of roots){
  for(const file of await find(root,'attribution.json')){
    const dir=join(file,'..'),manifest=await json(file),selection=await optional(join(dir,'selection.json'),{});
    const result=await optional(join(dir,'campaign.json'),{});
    const rows=await optional(join(dir,'measurements.json'),[]);
    for(const t of manifest.tracks||[]){
      if(!t.sha256)continue;
      prepared.set(t.id,t);
      const old=sha.get(t.sha256);
      if(old&&old!==t.id){duplicateIds.add(old);duplicateIds.add(t.id)}
      else sha.set(t.sha256,t.id);
    }
    for(const t of manifest.skipped||[])skip.set(t.id,t.reason);
    for(const id of selection.analyzedIds||[])analyzed.add(id);
    for(const row of rows)if(row.measurementSchema===2&&typeof row.id==='string'&&!measurements.has(row.id))measurements.set(row.id,row);
    reports.push({batch:basename(dir),analyzed:selection.analyzedIds?.length||0,measured:rows.length,timedOut:result.timedOut??null,errors:result.errors??null});
  }
}
const usable=[...measurements.values()].filter(p=>{
  const [a,b]=p.id.split(':');
  return analyzed.has(a)&&analyzed.has(b)&&!duplicateIds.has(a)&&!duplicateIds.has(b);
});
const model=fitFmaRanker(usable);
const missing=[...planned.values()].filter(t=>!analyzed.has(t.id)).map(t=>({...t,reason:skip.get(t.id)||'Not analyzed: retry pending or failed batch'}));
const report={inventory:sourceReport,planned:planned.size,prepared:[...planned.keys()].filter(id=>prepared.has(id)).length,
  analyzed:[...planned.keys()].filter(id=>analyzed.has(id)).length,missing:missing.length,measuredPairs:measurements.size,
  usablePairs:usable.length,duplicateRecordingIds:[...duplicateIds],reports,model};
await mkdir(output,{recursive:true});
await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
await writeFile(join(output,'model.json'),JSON.stringify(model,null,2));
await writeFile(join(output,'measurements.json'),JSON.stringify(usable));
await writeFile(join(output,'retry-tracks.json'),JSON.stringify(missing));
await writeFile(join(output,'attribution.json'),JSON.stringify({dataset:'catalogues',tracks:[...prepared.values()]}));
if(model.ready)await writeFile(join(output,'fma-model.js'),'export const FMA_MODEL = Object.freeze('+JSON.stringify(model)+');\n');
console.log(JSON.stringify({planned:report.planned,prepared:report.prepared,analyzed:report.analyzed,missing:report.missing,measuredPairs:report.measuredPairs,usablePairs:report.usablePairs,model}));

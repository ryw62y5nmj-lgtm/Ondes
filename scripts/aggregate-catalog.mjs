import {readdir,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {fitFmaRanker} from '../fma-ranker.js';

const [inventory,output,...roots]=process.argv.slice(2);
if(!inventory||!output||!roots.length)throw Error('Usage: node scripts/aggregate-catalog.mjs inventory output batch-results [previous-results...]');

const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value);
const validTrackId=value=>typeof value==='string'&&/^[a-z0-9-]{1,60}$/.test(value);
async function find(dir,name){
  const files=[];
  for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const path=join(dir,entry.name);
    if(entry.isDirectory())files.push(...await find(path,name));
    else if(entry.isFile()&&entry.name===name)files.push(path);
  }
  return files;
}
async function json(path){return JSON.parse(await readFile(path,'utf8'))}
async function optional(path,fallback,issues){
  try{return await json(path)}catch(error){
    if(error.code!=='ENOENT')issues.push({file:basename(path),reason:String(error.message).slice(0,200)});
    return fallback;
  }
}
async function writeJson(path,value){return writeFile(path,JSON.stringify(value,null,2)+'\n')}

const planned=new Map(),plannedBatch=new Map(),batches=new Map();
for(const f of (await readdir(inventory)).filter(n=>/^batch-\d{3}\.json$/.test(n)).sort()){
  const batch=f.slice(6,-5),tracks=await json(join(inventory,f));
  if(!Array.isArray(tracks)||!tracks.length)throw Error('Invalid inventory batch '+batch);
  batches.set(batch,tracks.map(t=>t.id));
  for(const t of tracks){
    if(!validTrackId(t.id)||planned.has(t.id))throw Error('Duplicate or invalid inventory track '+t.id);
    planned.set(t.id,t);plannedBatch.set(t.id,batch);
  }
}
const sourceReport=await json(join(inventory,'inventory-report.json'));
if(!planned.size||sourceReport.tracks!==planned.size)throw Error('Inventory count does not match batch files');

const analyzed=new Set(),prepared=new Map(),skip=new Map(),measurements=new Map();
const hashToTracks=new Map(),trackHashes=new Map(),reports=[],artifactIssues=[],seenEvidence=new Set(),attempts=new Map();
const evidenceDir=join(output,'evidence');
await mkdir(evidenceDir,{recursive:true});

function validMeasurement(row,byId,localAnalyzed){
  if(row?.measurementSchema!==2||typeof row.id!=='string')return false;
  const ids=row.id.split(':');
  if(ids.length!==2||ids[0]===ids[1]||!ids.every(id=>localAnalyzed.has(id)&&byId.has(id))||plannedBatch.get(ids[0])!==plannedBatch.get(ids[1]))return false;
  if(!Array.isArray(row.artists)||row.artists.length!==2||row.artists[0]===row.artists[1])return false;
  if(!ids.every((id,i)=>typeof planned.get(id)?.artistId==='string'&&row.artists[i]===planned.get(id).artistId))return false;
  if(!Array.isArray(row.rows)||row.rows.length<3||new Set(row.rows.map(r=>r?.tech)).size!==row.rows.length)return false;
  return row.rows.every(r=>typeof r?.ctx==='string'&&typeof r.tech==='string'&&
    typeof r.passed==='boolean'&&Number.isFinite(r.planScore)&&Number.isFinite(r.utility)&&r.utility>=0&&r.utility<=1&&
    (r.passed||r.utility===0));
}
for(const root of roots){
  for(const file of await find(root,'attribution.json')){
    const dir=join(file,'..'),issues=[];
    const manifest=await optional(file,null,issues);
    const selection=await optional(join(dir,'selection.json'),{},issues);
    const result=await optional(join(dir,'campaign.json'),{},issues);
    const rawRows=await optional(join(dir,'measurements.json'),[],issues);
    const runStatus=await optional(join(dir,'run-status.json'),{},issues);
    const errors=await optional(join(dir,'errors.json'),[],issues);
    const earlierIssues=await optional(join(dir,'issues.json'),[],issues);
    if(Array.isArray(earlierIssues))for(const issue of earlierIssues)if(issue&&typeof issue==='object')issues.push(issue);
    if(!manifest||!Array.isArray(manifest.tracks)){
      artifactIssues.push({batch:basename(dir),reason:'Missing or invalid attribution',issues});
      continue;
    }
    const byId=new Map();
    for(const t of manifest.tracks){
      if(!planned.has(t?.id)||!validHash(t.sha256)){
        issues.push({reason:'Unplanned track or missing audio hash',id:t?.id??null});continue;
      }
      const original=planned.get(t.id);
      if(t.catalog!==original.catalog||t.artistId!==original.artistId||t.licenseUrl!==original.licenseUrl){
        issues.push({reason:'Attribution does not match inventory',id:t.id});continue;
      }
      // Preserve exact planned rights and credits, plus derived audio provenance.
      const hash=t.sha256.toLowerCase(),track={...original,sha256:hash};
      for(const field of ['duration','audioFile','outAudioFile','windows'])if(t[field]!==undefined)track[field]=t[field];
      byId.set(t.id,track);
    }
    const skipped=Array.isArray(manifest.skipped)?manifest.skipped.filter(s=>planned.has(s?.id)).map(s=>({id:s.id,reason:String(s.reason??'Excluded').slice(0,250)})):[];
    const localAnalyzed=new Set((Array.isArray(selection?.analyzedIds)?selection.analyzedIds:[]).filter(id=>byId.has(id)));
    const rows=(Array.isArray(rawRows)?rawRows:[]).filter(row=>validMeasurement(row,byId,localAnalyzed));
    const rejectedRows=Array.isArray(rawRows)?rawRows.length-rows.length:0;
    if(rejectedRows)issues.push({reason:'Measurement lacked valid local analysis/provenance or verifier evidence',count:rejectedRows});
    // A previous aggregate carries normalized raw sample evidence. Hash the
    // normalized document so duplicate imports/resumes never multiply rows.
    const normalizedManifest={dataset:'catalogues',tracks:[...byId.values()].sort((a,b)=>a.id.localeCompare(b.id)),skipped:skipped.sort((a,b)=>a.id.localeCompare(b.id))};
    const normalizedSelection={analyzedIds:[...localAnalyzed].sort()};
    const normalizedResult={timedOut:typeof result?.timedOut==='boolean'?result.timedOut:null,failed:typeof result?.failed==='boolean'?result.failed:null,measured:rows.length,errors:Number.isInteger(result?.errors)?result.errors:null};
    const normalizedStatus={batch:typeof runStatus?.batch==='string'&&batches.has(runStatus.batch)?runStatus.batch:null,
      mode:typeof runStatus?.mode==='string'?runStatus.mode:null,stage:typeof runStatus?.stage==='string'?runStatus.stage:null,
      exitCode:Number.isInteger(runStatus?.exitCode)?runStatus.exitCode:null};
    const normalizedErrors=(Array.isArray(errors)?errors:[]).map(e=>String(e).slice(0,500));
    const evidence={manifest:normalizedManifest,selection:normalizedSelection,result:normalizedResult,rows,runStatus:normalizedStatus,errors:normalizedErrors,issues};
    const evidenceId=createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
    if(seenEvidence.has(evidenceId))continue;
    seenEvidence.add(evidenceId);
    const evidenceFolder=join(evidenceDir,evidenceId);
    await mkdir(evidenceFolder,{recursive:true});
    await writeJson(join(evidenceFolder,'attribution.json'),evidence.manifest);
    await writeJson(join(evidenceFolder,'selection.json'),evidence.selection);
    await writeJson(join(evidenceFolder,'campaign.json'),evidence.result);
    await writeJson(join(evidenceFolder,'measurements.json'),evidence.rows);
    await writeJson(join(evidenceFolder,'run-status.json'),evidence.runStatus);
    await writeJson(join(evidenceFolder,'errors.json'),evidence.errors);
    await writeJson(join(evidenceFolder,'issues.json'),evidence.issues);
    for(const [id,t] of byId){
      prepared.set(id,t);
      if(!hashToTracks.has(t.sha256))hashToTracks.set(t.sha256,new Set());
      hashToTracks.get(t.sha256).add(id);
      if(!trackHashes.has(id))trackHashes.set(id,new Set());
      trackHashes.get(id).add(t.sha256);
    }
    for(const t of skipped)skip.set(t.id,t.reason);
    for(const id of localAnalyzed)analyzed.add(id);
    // Newer roots win if a pair really was recomputed. A duplicate import
    // cannot increase the number of measured pairs.
    for(const row of rows)measurements.set(row.id,row);
    const representedBatches=new Set([...byId.keys(),...skipped.map(s=>s.id)].map(id=>plannedBatch.get(id)));
    if(normalizedStatus.batch)representedBatches.add(normalizedStatus.batch);
    for(const batch of representedBatches){
      attempts.set(batch,(attempts.get(batch)||0)+1);
    }
    reports.push({evidence:evidenceId,batches:[...representedBatches].sort(),analyzed:localAnalyzed.size,measured:rows.length,rejectedRows,
      timedOut:normalizedResult.timedOut,errors:normalizedResult.errors,runStatus:normalizedStatus});
    if(issues.length)artifactIssues.push({evidence:evidenceId,issues});
  }
}
const duplicateIds=new Set(),conflictingIds=new Set();
for(const ids of hashToTracks.values())if(ids.size>1)for(const id of ids)duplicateIds.add(id);
for(const [id,hashes] of trackHashes)if(hashes.size>1)conflictingIds.add(id);
// Ambiguous source content across resumes is not dependable coverage until a
// new inventory/campaign isolates the changed source; no stale measurement fits.
for(const id of conflictingIds){analyzed.delete(id);skip.set(id,'Source audio hash changed across runs; review source and start a fresh inventory')}
const usable=[...measurements.values()].filter(p=>{
  const [a,b]=p.id.split(':');
  return analyzed.has(a)&&analyzed.has(b)&&!duplicateIds.has(a)&&!duplicateIds.has(b);
});
const passingPairs=usable.filter(p=>p.rows.some(r=>r.passed)).length;
const model=fitFmaRanker(usable);
const missing=[...planned.values()].filter(t=>!analyzed.has(t.id)).map(t=>({...t,batch:plannedBatch.get(t.id),reason:skip.get(t.id)||'Not analyzed: retry pending or failed batch'}));
const usableByBatch=new Map();
for(const pair of usable){
  const batch=plannedBatch.get(pair.id.split(':')[0]);
  usableByBatch.set(batch,(usableByBatch.get(batch)||0)+1);
}
const batchCoverage=[...batches].map(([batch,ids])=>({
  batch,planned:ids.length,prepared:ids.filter(id=>prepared.has(id)).length,
  analyzed:ids.filter(id=>analyzed.has(id)).length,
  usablePairs:usableByBatch.get(batch)||0,attempts:attempts.get(batch)||0
}));
const retryBatches=batchCoverage.filter(b=>b.analyzed<b.planned||b.usablePairs===0).map(b=>b.batch);
const coverageComplete=missing.length===0;
const releaseEligible=coverageComplete&&retryBatches.length===0&&model.ready&&passingPairs>0;
const bySource={};
for(const [id,t] of planned){
  const source=bySource[t.catalog]??={planned:0,prepared:0,analyzed:0,missing:0};
  source.planned++;if(prepared.has(id))source.prepared++;if(analyzed.has(id))source.analyzed++;else source.missing++;
}
const report={inventory:sourceReport,planned:planned.size,prepared:prepared.size,
  analyzed:analyzed.size,missing:missing.length,measuredPairs:measurements.size,
  usablePairs:usable.length,passingPairs,coverageComplete,releaseEligible,
  bySource,batchCoverage,retryBatches,duplicateRecordingIds:[...duplicateIds].sort(),
  conflictingRecordingIds:[...conflictingIds].sort(),reports,artifactIssues,model};
await writeJson(join(output,'report.json'),report);
await writeJson(join(output,'model.json'),model);
await writeJson(join(output,'measurements.json'),usable);
await writeJson(join(output,'retry-tracks.json'),missing);
await writeJson(join(output,'retry-batches.json'),retryBatches);
await writeJson(join(output,'attribution.json'),{dataset:'catalogues',tracks:[...prepared.values()]});
// Even a statistically improved partial candidate must not look ready to
// publish; keep its fit in model.json for review but no drop-in source file.
const modelPath=join(output,'fma-model.js');
if(releaseEligible)await writeFile(modelPath,'export const FMA_MODEL = Object.freeze('+JSON.stringify(model)+');\n');
else await rm(modelPath,{force:true});
console.log(JSON.stringify({planned:report.planned,prepared:report.prepared,analyzed:report.analyzed,missing:report.missing,
  measuredPairs:report.measuredPairs,usablePairs:report.usablePairs,passingPairs,coverageComplete,releaseEligible,retryBatches:retryBatches.length,model}));

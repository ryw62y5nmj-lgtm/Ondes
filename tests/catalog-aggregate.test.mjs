import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access,readdir,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const track=id=>({id,catalog:id.startsWith('fma')?'fma':'commons',artistId:'artist-'+id,
  licenseUrl:'https://creativecommons.org/licenses/by/4.0/'});
const hash=c=>c.repeat(64);
const prepared=(t,c)=>({...t,sha256:hash(c)});
const pair=(a,b)=>({id:a.id+':'+b.id,measurementSchema:2,artists:[a.artistId,b.artistId],rows:
  ['crossfade','beatmatch','loop'].map((tech,i)=>({tech,ctx:'aligned|compatible',planScore:.5,utility:i===0?.8:0,passed:i===0}))});
async function json(dir,name,body){await mkdir(dir,{recursive:true});await writeFile(join(dir,name),JSON.stringify(body));}
async function read(dir,name){return JSON.parse(await readFile(join(dir,name),'utf8'));}
const run=(inv,out,...roots)=>execFileSync(process.execPath,['scripts/aggregate-catalog.mjs',inv,out,...roots]);

test('catalogue reports coverage, missing tracks, and excludes duplicate recordings',async()=>{
  const root=await mkdtemp(join(process.cwd(),'tmp-catalog-'));
  const inv=join(root,'inventory'), earlier=join(root,'earlier'), latest=join(root,'latest'), out=join(root,'result');
  const tracks=['fma-1','fma-2','wc-3','wc-4','fma-5'].map(track);
  try{
    await json(inv,'batch-000.json',tracks);
    await json(inv,'inventory-report.json',{tracks:5});
    await json(earlier,'attribution.json',{tracks:[prepared(tracks[0],'a'),prepared(tracks[1],'b')]});
    await json(earlier,'selection.json',{analyzedIds:['fma-1','fma-2']});
    await json(earlier,'measurements.json',[pair(tracks[0],tracks[1])]);
    await json(latest,'attribution.json',{tracks:[prepared(tracks[2],'a'),prepared(tracks[3],'c')]});
    await json(latest,'selection.json',{analyzedIds:['wc-3','wc-4']});
    await json(latest,'measurements.json',[pair(tracks[0],tracks[1]),pair(tracks[2],tracks[3])]);
    run(inv,out,earlier,latest);
    const report=await read(out,'report.json');
    assert.equal(report.planned,5);assert.equal(report.analyzed,4);assert.equal(report.missing,1);
    assert.equal(report.measuredPairs,2);assert.equal(report.usablePairs,0);assert.equal(report.model.ready,false);
    assert.deepEqual(new Set(report.duplicateRecordingIds),new Set(['fma-1','wc-3']));
    assert.equal((await read(out,'retry-tracks.json'))[0].id,'fma-5');
    assert.deepEqual(await read(out,'retry-batches.json'),['000']);
    assert.equal(report.coverageComplete,false);assert.equal(report.releaseEligible,false);
    assert.equal(report.bySource.fma.analyzed,2);
    assert.equal(report.bySource.commons.analyzed,2);
    await assert.rejects(access(join(out,'fma-model.js')));
  }finally{await rm(root,{recursive:true,force:true});}
});

test('cumulative normalized evidence survives repeated resumes without double counting',async()=>{
  const root=await mkdtemp(join(process.cwd(),'tmp-catalog-'));
  const inv=join(root,'inventory'), a=join(root,'batch-000'), b=join(root,'batch-001'), first=join(root,'first'), second=join(root,'second'), third=join(root,'third');
  const [a1,a2,b1,b2]=['fma-1','fma-2','wc-3','wc-4'].map(track);
  try{
    await json(inv,'batch-000.json',[a1,a2]);await json(inv,'batch-001.json',[b1,b2]);
    await json(inv,'inventory-report.json',{tracks:4});
    await json(a,'attribution.json',{tracks:[prepared(a1,'a'),prepared(a2,'b')]});
    await json(a,'selection.json',{analyzedIds:[a1.id,a2.id,'not-in-inventory']});
    await json(a,'measurements.json',[pair(a1,a2),pair(a1,b1)]);
    await json(a,'campaign.json',{timedOut:false,errors:0});
    await json(a,'run-status.json',{batch:'000',mode:'pilot',stage:'complete',exitCode:0});
    run(inv,first,a);
    assert.equal((await read(first,'report.json')).passingPairs,1);
    assert.deepEqual(await read(first,'retry-batches.json'),['001']);
    await json(b,'attribution.json',{tracks:[prepared(b1,'c'),prepared(b2,'d')]});
    await json(b,'selection.json',{analyzedIds:[b1.id,b2.id]});
    await json(b,'measurements.json',[pair(b1,b2)]);
    await json(b,'run-status.json',{batch:'001',mode:'train',stage:'complete',exitCode:0});
    run(inv,second,join(first,'evidence'),a,b);
    const secondReport=await read(second,'report.json');
    assert.equal(secondReport.coverageComplete,true);
    assert.equal(secondReport.usablePairs,2);
    assert.equal(secondReport.passingPairs,2);
    assert.deepEqual(secondReport.retryBatches,[]);
    assert.equal(secondReport.reports.length,2);
    assert.equal(secondReport.artifactIssues.length,1);
    run(inv,third,join(second,'evidence'));
    const thirdReport=await read(third,'report.json');
    assert.equal(thirdReport.usablePairs,2);
    assert.equal(thirdReport.reports.length,2);
    assert.equal(thirdReport.artifactIssues.length,1);
    assert.equal((await readdir(join(third,'evidence'))).length,2);
    // Four titles are complete coverage, but too few independent pairs to
    // authorize a model candidate.
    assert.equal(thirdReport.releaseEligible,false);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('changed recording hashes and unverified measurement rows cannot silently train',async()=>{
  const root=await mkdtemp(join(process.cwd(),'tmp-catalog-'));
  const inv=join(root,'inventory'), earlier=join(root,'earlier'), latest=join(root,'latest'), out=join(root,'result');
  const a=track('fma-1'),b=track('fma-2');
  try{
    await json(inv,'batch-000.json',[a,b]);await json(inv,'inventory-report.json',{tracks:2});
    await json(earlier,'attribution.json',{tracks:[prepared(a,'a'),prepared(b,'b')]});
    await json(earlier,'selection.json',{analyzedIds:[a.id,b.id]});
    await json(earlier,'measurements.json',[pair(a,b)]);
    await json(latest,'attribution.json',{tracks:[prepared(a,'c'),prepared(b,'b')]});
    await json(latest,'selection.json',{analyzedIds:[a.id,b.id]});
    const invalid=pair(a,b);invalid.rows[0].passed=false; // utility remains positive, invalid
    await json(latest,'measurements.json',[invalid]);
    run(inv,out,earlier,latest);
    const report=await read(out,'report.json');
    assert.deepEqual(report.conflictingRecordingIds,[a.id]);
    assert.equal(report.analyzed,1);assert.equal(report.usablePairs,0);
    assert.equal(report.coverageComplete,false);
    assert.match((await read(out,'retry-tracks.json'))[0].reason,/hash changed/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('partial preparation or malformed artifact is reported without erasing usable evidence',async()=>{
  const root=await mkdtemp(join(process.cwd(),'tmp-catalog-'));
  const inv=join(root,'inventory'), valid=join(root,'valid'), failed=join(root,'failed'), malformed=join(root,'broken'), out=join(root,'result');
  const a=track('fma-1'),b=track('fma-2'),c=track('wc-1');
  try{
    await json(inv,'batch-000.json',[a,b]);await json(inv,'batch-001.json',[c]);await json(inv,'inventory-report.json',{tracks:3});
    await json(valid,'attribution.json',{tracks:[prepared(a,'a'),prepared(b,'b')]});
    await json(valid,'selection.json',{analyzedIds:[a.id,b.id]});await json(valid,'measurements.json',[pair(a,b)]);
    await json(failed,'attribution.json',{tracks:[],skipped:[{id:c.id,reason:'Preparation did not finish'}]});
    await json(failed,'run-status.json',{batch:'001',mode:'train',stage:'audio_tools',exitCode:1});
    await mkdir(malformed);await writeFile(join(malformed,'attribution.json'),'{truncated');
    run(inv,out,valid,failed,malformed);
    const report=await read(out,'report.json');
    assert.equal(report.usablePairs,1);assert.equal(report.missing,1);
    assert.deepEqual(report.retryBatches,['001']);
    assert.equal(report.artifactIssues.length,1);
    assert.equal(report.reports.find(r=>r.batches.includes('001')).runStatus.exitCode,1);
    assert.equal((await read(out,'retry-tracks.json'))[0].reason,'Preparation did not finish');
  }finally{await rm(root,{recursive:true,force:true});}
});

test('interrupted Chrome preserves monotone analysis checkpoints and signals failure',async()=>{
  const root=await mkdtemp(join(process.cwd(),'tmp-catalog-'));
  const input=join(root,'input'),out=join(root,'result'),fake=join(root,'fake-chrome.mjs');
  try{
    await json(input,'manifest.json',{tracks:[track('fma-1'),track('fma-2')]});
    await writeFile(fake,`#!/usr/bin/env node
const origin=new URL(process.argv.at(-1)).origin;
const post=async x=>{
  const r=await fetch(origin+'/result',{method:'POST',body:JSON.stringify(x)});
  if(!r.ok)throw Error('POST failed');
};
await post({progress:{analyzedId:'fma-1'}});
await post({progress:{analyzedId:'fma-2'}});
await post({selection:{analyzedIds:['fma-1']}});
process.exit(7);
`);
    await chmod(fake,0o700);
    assert.throws(()=>execFileSync(process.execPath,['scripts/train-fma.mjs',input,out],{
      env:{...process.env,TMPDIR:root,ONDES_CHROME:fake,ONDES_TIMEOUT_MS:'10000'},stdio:'pipe'}),error=>{
        assert.match(String(error.stderr),/Chrome 7/);return true;
      });
    assert.deepEqual((await read(out,'selection.json')).analyzedIds,['fma-1','fma-2']);
    const result=await read(out,'campaign.json');
    assert.equal(result.failed,true);assert.equal(result.measured,0);
    assert.equal((await read(out,'model.json')).ready,false);
    await assert.rejects(access(join(out,'fma-model.js')));
  }finally{await rm(root,{recursive:true,force:true});}
});

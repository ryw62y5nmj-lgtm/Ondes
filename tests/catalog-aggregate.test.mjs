import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('catalogue reports coverage, missing tracks, and excludes duplicate recordings',async()=>{
  const root=await mkdtemp(join(process.cwd(),'tmp-catalog-'));
  const inv=join(root,'inventory'), earlier=join(root,'earlier'), latest=join(root,'latest'), out=join(root,'result');
  const tracks=['fma-1','fma-2','wc-3','wc-4','fma-5'].map(id=>({id,catalog:id.startsWith('fma')?'fma':'commons'}));
  async function json(dir,name,body){await mkdir(dir,{recursive:true});await writeFile(join(dir,name),JSON.stringify(body));}
  try{
    await json(inv,'batch-000.json',tracks);
    await json(inv,'inventory-report.json',{tracks:5});
    await json(earlier,'attribution.json',{tracks:[{...tracks[0],sha256:'duplicate'},{...tracks[1],sha256:'unique-a'}]});
    await json(earlier,'selection.json',{analyzedIds:['fma-1','fma-2']});
    await json(earlier,'measurements.json',[{id:'fma-1:fma-2',measurementSchema:2}]);
    await json(latest,'attribution.json',{tracks:[{...tracks[2],sha256:'duplicate'},{...tracks[3],sha256:'unique-b'}]});
    await json(latest,'selection.json',{analyzedIds:['wc-3','wc-4']});
    await json(latest,'measurements.json',[{id:'fma-1:fma-2',measurementSchema:2},{id:'wc-3:wc-4',measurementSchema:2}]);
    execFileSync(process.execPath,['scripts/aggregate-catalog.mjs',inv,out,earlier,latest]);
    const report=JSON.parse(await readFile(join(out,'report.json'),'utf8'));
    assert.equal(report.planned,5);assert.equal(report.analyzed,4);assert.equal(report.missing,1);
    assert.equal(report.measuredPairs,2);assert.equal(report.usablePairs,0);assert.equal(report.model.ready,false);
    assert.deepEqual(new Set(report.duplicateRecordingIds),new Set(['fma-1','wc-3']));
    assert.equal(JSON.parse(await readFile(join(out,'retry-tracks.json'),'utf8'))[0].id,'fma-5');
  }finally{await rm(root,{recursive:true,force:true});}
});

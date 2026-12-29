import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {STRUCTURE_VERSION,detectMusicStructure} from '../music-structure.js';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const importer=app.slice(app.indexOf('let musicCloudController='),app.indexOf('const pendingBuffers='));
const cacheVersion=app.match(/const CACHE_VER='([^']+)'/)[1];
const file={type:'audio/wav',name:'test.wav',arrayBuffer:async()=>new ArrayBuffer(8)};
function cached(){
  const profile=(a,b,c)=>[a,b,c].flatMap(v=>Array(8).fill(v));
  return {duration:48,peaks:[.7,.5],analysis:{
    version:'v9-tempo13',durationSec:48,grid:{beatBPM:120,confidence:.9,downbeats:Array.from({length:24},(_,i)=>i*2)},
    sections:[0,8,16].map(startBar=>({startBar,endBar:startBar+8,boundaryStrength:.8})),
    perBar:{barLUFS:profile(-28,-11,-24),activity:profile(.2,.9,.3),lowActivity:profile(.15,.96,.24)},
    musicIntelligence:{analysis:{bpm:120,tempo_confidence:2},tags:{artist:'Test'}}
  }};
}
function harness(local,account){
  const events=[];
  const s=vm.createContext({
    CACHE_VER:cacheVersion,STRUCTURE_VERSION,S:{tracks:[],nextId:1,cur:-1},P:{},setTimeout,
    $:()=>({setAttribute(){},removeAttribute(){}}),ensureCtx(){},cleanName:x=>x,status(){},
    sha256:async()=> 'hash',readBpmTag(){},readWordCues(){return []},localAudioTags(){},embeddedCover(){},renderQueue(){},
    renderAll(){},showIdle(){},warmPlaylistChroma(){},buttons(){},releaseTrackAssets(){},
    ls:()=> 'no',accountActive:()=>true,
    detectMusicStructure:a=>{events.push('detect');return detectMusicStructure(a)},
    cacheGet:async key=>{events.push('get '+key);return structuredClone(local)},
    cachePut:async(key,r)=>{events.push('put '+key);local=structuredClone(r)},
    A:{readAnalysis:async()=>{events.push('account');return structuredClone(account)},
      writeAnalysis:async()=>events.push('write account'),accessToken:async()=>events.push('token')},
    getEngine:()=>events.push('engine'),analyseFile:async()=>{events.push('analyse');return cached()},
    fetch:async()=>events.push('fetch')
  });
  vm.runInContext(importer,s);
  return {events,stored:()=>local,async load(){
    s.S.tracks=[];
    await s.addFiles([file]);
    await vm.runInContext('musicEnrichmentTail',s);
    assert.equal(s.S.tracks[0]?.status,'ok');
    return s.S.tracks[0];
  }};
}

test('Structure · mise à niveau locale unique sans analyser le fichier ni modifier le compte',async()=>{
  for(const from of ['mémoire','compte']){
    const entry=cached();
    if(from==='compte')entry.analysis.structure={version:'old',sections:[]};
    const h=from==='mémoire'?harness(entry):harness(null,entry);
    const track=await h.load();
    assert.equal(track.from,from);
    const structure=detectMusicStructure(entry.analysis);
    assert.ok(structure.sections.length);
    assert.deepEqual(track.analysis.structure,structure);
    assert.deepEqual(h.stored(),{...entry,analysis:{...entry.analysis,structure}});
    assert.equal((await h.load()).from,'mémoire');
    assert.deepEqual(h.events,['get v9-13:hash',...(from==='compte'?['account']:[]),'detect','put v9-13:hash','get v9-13:hash']);
  }
});

test('Structure · une carte vide valide et un cache incomplet restent lisibles hors ligne',async()=>{
  for(const current of [true,false]){
    const entry=cached();
    delete entry.analysis.musicIntelligence;
    if(current)entry.analysis.structure={version:STRUCTURE_VERSION,confidence:0,sections:[]};
    else delete entry.analysis.perBar;
    const h=harness(entry);
    assert.equal((await h.load()).analysis.grid.beatBPM,120);
    assert.deepEqual(h.events,['get v9-13:hash']);
  }
});

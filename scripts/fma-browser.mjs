import {createEngine,buildTransition} from '../engine.js';
import {scoreVerifiedTransition} from '../transition-quality.js';
import {selectFmaPairs} from './fma-pairs.mjs';

const sr=22050,ctx=new OfflineAudioContext(2,sr,sr),worker=createEngine();
const params=new URL(location.href).searchParams;
const budgetMs=Number(params.get('budget'))||2400000,start=performance.now();
const expired=()=>performance.now()-start>budgetMs;
const response=await fetch('/manifest');
if(!response.ok)throw Error('Manifest unavailable');
const tracks=await response.json();
const post=async data=>{const r=await fetch('/result',{method:'POST',body:JSON.stringify(data)});if(!r.ok)throw Error('Result upload failed')};
const buffers=new Map(),analyses=new Map();
async function load(t,side='in'){
  const file=side==='out'&&t.outAudioFile?t.outAudioFile:t.audioFile||t.id+'.mp3';
  if(buffers.has(file)){
    const buffer=buffers.get(file);buffers.delete(file);buffers.set(file,buffer);
    return {buffer,analysis:analyses.get(file)};
  }
  const res=await fetch('/'+file);if(!res.ok)throw Error('Missing audio');
  const buffer=await ctx.decodeAudioData(await res.arrayBuffer());
  let analysis=analyses.get(file);
  if(!analysis){
    const L=buffer.getChannelData(0).slice(),R=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1)).slice();
    const result=await worker.call({op:'analyse',L,R,name:file},[L.buffer,R.buffer]);
    analysis=result.analysis;analyses.set(file,analysis);
  }
  buffers.set(file,buffer);if(buffers.size>4)buffers.delete(buffers.keys().next().value);
  return {buffer,analysis};
}
try{
  const catalog=[];
  for(const track of tracks){
    if(expired())break;
    try{
      const {analysis}=await load(track);
      const outAnalysis=track.outAudioFile?(await load(track,'out')).analysis:analysis;
      catalog.push({...track,analysis,outAnalysis});
      // Persist each fully analyzed track as soon as both windows are ready.
      // A hard timeout/browser crash must not erase completed audio work.
      await post({progress:{analyzedId:track.id}});
    }catch(error){await post({error:'Analyse '+track.id+' '+String(error)})}
  }
  const maxPairs=Math.min(Number(params.get('pairs'))||tracks.length*2,120);
  const {queue,summary}=selectFmaPairs(catalog,{maxPairs});
  await post({selection:{...summary,analyzedIds:catalog.map(t=>t.id)}});
  for(const {a,b,id,ctx:context,plans} of queue){
    if(expired())break;
    try{
      const A=await load(a,'out'),B=await load(b),rows=[];
      for(const plan of plans){
        if(expired())throw Error('Budget de calcul atteint');
        // Measure EVERY admissible technique so both shortlists are evaluated on
        // the same evidence, including techniques a learned bias might promote.
        const rendered=await buildTransition(ctx,worker,A,B,plan);
        const v=rendered.plan.verifier,quality=v.passed?scoreVerifiedTransition(rendered.plan).adjustedScore:0;
        rows.push({ctx:context,tech:plan.technique,planScore:plan.scores.total??0,utility:quality,passed:v.passed,violations:v.violations});
      }
      await post({id,measurementSchema:2,artists:[a.artistId,b.artistId],rows});
    }catch(error){await post({error:id+' '+String(error)})}
  }
}catch(error){
  await post({error:'Campagne '+String(error)});
}finally{
  worker.terminate();await post({done:true,timedOut:expired()});
}

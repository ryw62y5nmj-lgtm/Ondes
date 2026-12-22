import {planTransition,createEngine,buildTransition,pairContext} from '../engine.js';
import {prescreenTransitionCandidates,scoreVerifiedTransition} from '../transition-quality.js';
const tracks=await (await fetch('/manifest')).json();
const sr=22050,ctx=new OfflineAudioContext(2,sr,sr),worker=createEngine();
const post=async data=>{const r=await fetch('/result',{method:'POST',body:JSON.stringify(data)});if(!r.ok)throw Error('Result upload failed')};
const cache=new Map();
async function load(t){
  if(cache.has(t.id))return cache.get(t.id);
  const res=await fetch('/'+t.id+'.mp3');if(!res.ok)throw Error('Missing audio');
  const buffer=await ctx.decodeAudioData(await res.arrayBuffer());
  const L=buffer.getChannelData(0).slice(),R=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1)).slice();
  const result=await worker.call({op:'analyse',L,R,name:t.id},[L.buffer,R.buffer]);
  const track={buffer,analysis:result.analysis};
  cache.set(t.id,track);if(cache.size>4)cache.delete(cache.keys().next().value);
  return track;
}
const max=Number(new URL(location.href).searchParams.get('pairs'))||tracks.length*2;
// Pair within independent artist buckets; genre mix from manifest, deterministic rotations.
const hash=s=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};
const groups=[tracks.filter(t=>hash(t.artistId)%5>=2),tracks.filter(t=>hash(t.artistId)%5<2)];
let count=0;
try{
  for(const group of groups){
    for(let shift=1;shift<=Math.min(2,group.length-1);shift++)for(let i=0;i<group.length;i++){
      if(count++>=max)break;
      const a=group[i],b=group[(i+shift)%group.length],id=a.id+':'+b.id;
      try{
        const A=await load(a),B=await load(b),c=pairContext(A.analysis,B.analysis),context=c.mode+'|'+c.harm;
        const p=planTransition(A.analysis,B.analysis,'equilibre',{adaptive:true,entryMode:'dj',catalogLearning:false});
        const plans=prescreenTransitionCandidates(p.plans||[],6);
        const distinct=[...new Map(plans.slice().reverse().map(x=>[x.technique,x])).values()].reverse().slice(0,4);
        const rows=[];
        for(const plan of distinct){
          const rendered=await buildTransition(ctx,worker,A,B,plan);
          const v=rendered.plan.verifier,quality=v.passed?scoreVerifiedTransition(rendered.plan).adjustedScore:0;
          rows.push({ctx:context,tech:plan.technique,planScore:plan.scores.total??0,utility:quality});
        }
        await post({id,artists:[a.artistId,b.artistId],rows});
      }catch(error){await post({error:id+' '+String(error)})}
    }
  }
}finally{worker.terminate();await post({done:true})}

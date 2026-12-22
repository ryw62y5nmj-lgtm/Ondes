import {pairContext,pairScore,planTransition} from '../engine.js';
import {prescreenTransitionCandidates} from '../transition-quality.js';
import {fmaArtistInValidation} from '../fma-ranker.js';

// One actual plan per admissible technique, in the engine's own shortlist order.
export function plansForFmaPair(a,b){
  const result=planTransition(a,b,'equilibre',{adaptive:true,entryMode:'dj',catalogLearning:false});
  const unique=new Map();
  for(const plan of prescreenTransitionCandidates(result.plans||[],12)){
    if(!unique.has(plan.technique))unique.set(plan.technique,plan);
  }
  return [...unique.values()];
}
const compare=(a,b)=>a.score===b.score?a.id.localeCompare(b.id):b.score-a.score;
function selectGroup(tracks,target,maxPerArtist,makePlans){
  const byContext=new Map(),seen=new Map(),selected=[];
  let inspected=0;
  for(const a of tracks)for(const b of tracks){
    if(a.artistId===b.artistId||a.id===b.id)continue;
    const c=pairContext(a.outAnalysis||a.analysis,b.analysis);
    // Release and non-aligned routes have at most two admissible techniques.
    // They cannot test a change in which TWO techniques are shortlisted.
    if(c.mode==='echo')continue;
    const ctx=c.mode+'|'+c.harm,score=pairScore(a.outAnalysis||a.analysis,b.analysis);
    if(!Number.isFinite(score))continue;
    const item={id:a.id+':'+b.id,a,b,ctx,score};
    if(!byContext.has(ctx))byContext.set(ctx,[]);
    byContext.get(ctx).push(item);
  }
  const queues=[...byContext.entries()].sort(([a],[b])=>a.localeCompare(b))
    .map(([,entries])=>entries.sort(compare));
  // Rotate across musical contexts; cap artist reuse, with deterministic tie breaks.
  // Stop when we have enough plans rather than rendering random unusable pairs.
  let progress=true;
  while(selected.length<target&&progress){
    progress=false;
    for(const queue of queues){
      if(selected.length>=target)break;
      while(queue.length){
        progress=true;
        const item=queue.shift(),{a,b}=item;
        if((seen.get(a.artistId)||0)>=maxPerArtist||(seen.get(b.artistId)||0)>=maxPerArtist)continue;
        inspected++;
        const plans=makePlans(a.outAnalysis||a.analysis,b.analysis);
        if(plans.length<3)continue;
        selected.push({...item,plans});
        seen.set(a.artistId,(seen.get(a.artistId)||0)+1);
        seen.set(b.artistId,(seen.get(b.artistId)||0)+1);
        break;
      }
    }
  }
  return {selected,inspected,contexts:Object.fromEntries([...new Set(selected.map(x=>x.ctx))].map(ctx=>[ctx,selected.filter(x=>x.ctx===ctx).length]))};
}

export function selectFmaPairs(tracks,{maxPairs=120,maxPerArtist=8,makePlans=plansForFmaPair}={}){
  if(!Number.isInteger(maxPairs)||maxPairs<1||!Number.isInteger(maxPerArtist)||maxPerArtist<1)throw Error('Invalid pair budget');
  const valid=tracks.filter(t=>t.analysis?.grid?.beatBPM>0&&typeof t.artistId==='string'&&t.artistId);
  const train=selectGroup(valid.filter(t=>!fmaArtistInValidation(t.artistId)),Math.ceil(maxPairs*.6),maxPerArtist,makePlans);
  const validation=selectGroup(valid.filter(t=>fmaArtistInValidation(t.artistId)),Math.floor(maxPairs*.4),maxPerArtist,makePlans);
  // Interleave to acquire evidence from both artist partitions before a time limit.
  const queue=[];
  for(let i=0;i<Math.max(train.selected.length,validation.selected.length);i++){
    if(train.selected[i])queue.push(train.selected[i]);
    if(validation.selected[i])queue.push(validation.selected[i]);
  }
  const summary={tracks:valid.length,train:train.selected.length,validation:validation.selected.length,
    considered:train.inspected+validation.inspected,trainContexts:train.contexts,validationContexts:validation.contexts};
  return {queue,summary};
}

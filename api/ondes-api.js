import {analyseFile,planTransition,buildBest,pairScore} from '../engine.js?v=2612231800';
import {buildGrandMix} from '../grandmix.js?v=2612231400';
import {fitRanker,scoreRanker} from '../transition-ranker.js?v=2612210300';
export const API_VERSION='2.0.0-alpha';
export {analyseFile,planTransition,buildBest,buildGrandMix,fitRanker,scoreRanker};
export function searchLibrary(tracks,query='',reference=null){
 const q=query.trim().toLocaleLowerCase('fr');
 return tracks.filter(t=>[t.title,t.artist,t.name,t.file?.name].filter(Boolean).join(' ').toLocaleLowerCase('fr').includes(q))
 .map(track=>({track,score:reference&&track.analysis?pairScore(reference,track.analysis):null}))
 .sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0));
}
export async function separate(...args){const m=await import('../stems.js');return m.cloudSeparate(...args)}
export async function feedback(...args){const m=await import('../account.js');return m.pushLearning(...args)}
export async function sharedModel(){const m=await import('../account.js');return m.sharedModel()}

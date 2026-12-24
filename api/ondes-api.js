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
export async function searchMetadata(query,{signal}={}){
 if(typeof query!=='string'||query.trim().length<2||query.length>150)throw new Error('Recherche invalide');
 const url=new URL('https://musicbrainz.org/ws/2/recording');
 url.search=new URLSearchParams({query:query.trim(),fmt:'json',limit:'10'});
 const r=await fetch(url,{signal,headers:{Accept:'application/json'}});
 if(!r.ok)throw new Error('Recherche indisponible : '+r.status);
 const data=await r.json();return (data.recordings||[]).map(x=>({id:x.id,title:x.title,artist:(x['artist-credit']||[]).map(a=>a.name).join(' / '),durationMs:x.length??null}));
}

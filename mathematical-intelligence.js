const finite=x=>typeof x==='number'&&Number.isFinite(x);
const unit=x=>Math.max(0,Math.min(1,x));
const series=x=>Array.isArray(x)?x.map(v=>finite(v)?v:null):[];
export function musicalSignature(a={}){
 return {version:3,durationSec:finite(a.durationSec)?a.durationSec:null,bpm:finite(a.grid?.beatBPM)?a.grid.beatBPM:null,
 key:a.key?.camelot||null,beats:series(a.grid?.beats),downbeats:series(a.grid?.downbeats),
 activity:series(a.perBar?.activity),lowActivity:series(a.perBar?.lowActivity),lufs:series(a.perBar?.barLUFS),phrase:series(a.perBar?.phraseStrength)};
}
export const SCORE_WEIGHTS=Object.freeze({rhythm:25,harmony:20,collision:20,energy:15,spectrum:10,diversity:5,learning:5});
export function mathematicalScore(metrics={}){
 let sum=0,weight=0;
 for(const [k,w] of Object.entries(SCORE_WEIGHTS))if(finite(metrics[k])){sum+=w*unit(metrics[k]);weight+=w;}
 return {score:weight?100*sum/weight:null,coverage:weight/100};
}
export function signatureCompatibility(a,b){
 const x=musicalSignature(a),y=musicalSignature(b),metrics={};
 if(x.bpm>0&&y.bpm>0){const ratio=x.bpm/y.bpm;metrics.rhythm=unit(1-Math.min(...[.5,1,2].map(k=>Math.abs(Math.log2(ratio/k))))*4);}
 return mathematicalScore(metrics);
}

// Local acoustic proxies, not source-separated vocal measurements.
export function acousticCompatibility(a,b){
 const mean=(xs)=>{const v=(xs||[]).filter(finite);return v.length?v.reduce((s,x)=>s+unit(x),0)/v.length:null;};
 const x=musicalSignature(a),y=musicalSignature(b),metrics={};
 const xa=mean(x.activity.slice(-8)),ya=mean(y.activity.slice(0,8)),xl=mean(x.lowActivity.slice(-8)),yl=mean(y.lowActivity.slice(0,8));
 if(xa!==null&&ya!==null)metrics.collision=1-xa*ya;
 if(xl!==null&&yl!==null)metrics.spectrum=1-xl*yl;
 const overlap=spectralOverlap(a?.perBar?.spectrum?.slice(-8),b?.perBar?.spectrum?.slice(0,8));
 if(overlap!==null)metrics.spectrum=1-overlap;
 return metrics;
}

 // Contextual criteria are omitted when evidence is unavailable.
export function contextualCompatibility(technique,recent=[],observations=[]){
 const metrics={};
 if(typeof technique!=='string'||!technique)return metrics;
 const history=Array.isArray(recent)?recent.slice(-6):[];
 if(history.length)metrics.diversity=1-history.filter(t=>t===technique).length/history.length;
 const measured=(Array.isArray(observations)?observations:[]).filter(o=>o?.tech===technique&&typeof o.passed==='boolean');
 if(measured.length)metrics.learning=(2+measured.filter(o=>o.passed).length)/(4+measured.length);
 return metrics;
}

export function spectralOverlap(a,b){
 const mean=rows=>{const valid=(Array.isArray(rows)?rows:[]).filter(r=>Array.isArray(r)&&r.length===24&&r.every(v=>finite(v)&&v>=0));if(!valid.length)return null;const p=Array.from({length:24},(_,i)=>valid.reduce((s,r)=>s+r[i],0));const total=p.reduce((s,v)=>s+v,0);return total>0?p.map(v=>v/total):null;};
 const x=mean(a),y=mean(b);return x&&y?unit(x.reduce((s,v,i)=>s+Math.min(v,y[i]),0)):null;
}

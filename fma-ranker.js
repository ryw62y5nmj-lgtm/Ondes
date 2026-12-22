// A separate model for measured transition quality, independent of user votes.
export const FMA_VERSION=1;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const key=(ctx,tech)=>ctx+'|'+tech;
const hash=s=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};
export const fmaArtistInValidation=artist=>hash(artist)%5<2;
const valid=r=>typeof r?.ctx==='string'&&typeof r.tech==='string'&&
  Number.isFinite(r.planScore)&&Number.isFinite(r.utility)&&r.utility>=0&&r.utility<=1;
export function fmaBias(model,ctx,tech){
  const cell=model?.cells?.[key(ctx,tech)];
  return model?.version===FMA_VERSION&&model.ready&&cell?.n>=5&&Number.isFinite(cell.delta)?
    clamp(cell.delta,-.15,.15):0;
}
function fit(pairs){
  const cells={};
  for(const p of pairs){
    const average=p.rows.reduce((s,r)=>s+r.utility,0)/p.rows.length;
    for(const r of p.rows){
      const k=key(r.ctx,r.tech),c=cells[k]??={n:0,sum:0};
      c.n++;c.sum+=r.utility-average;
    }
  }
  return Object.fromEntries(Object.entries(cells).map(([k,c])=>[k,{n:c.n,delta:clamp(c.sum/(c.n+10),-.15,.15)}]));
}
function evaluate(pairs,model){
  let base=0,learned=0;
  for(const p of pairs){
    const utility=m=>Math.max(...p.rows.slice().sort((a,b)=>
      (b.planScore+fmaBias(m,b.ctx,b.tech))-(a.planScore+fmaBias(m,a.ctx,a.tech))).slice(0,2).map(r=>r.utility));
    base+=utility(null);learned+=utility(model);
  }
  return {baseline:base/pairs.length,learned:learned/pairs.length};
}
export function fitFmaRanker(input){
  const pairs=(Array.isArray(input)?input:[]).filter(p=>
    Array.isArray(p?.artists)&&p.artists.length===2&&p.artists.every(a=>typeof a==='string'&&a)&&
    p.artists[0]!==p.artists[1]&&Array.isArray(p.rows)&&p.rows.length>=3&&p.rows.every(valid)&&
    new Set(p.rows.map(r=>r.tech)).size===p.rows.length);
  const train=[],test=[],seen=new Set();
  for(const p of pairs){
    if(typeof p.id!=='string'||seen.has(p.id))continue;
    seen.add(p.id);
    // Group by artist so that no recording from an artist used for training leaks to validation.
    const groups=p.artists.map(fmaArtistInValidation);
    if(groups[0]!==groups[1])continue;
    (groups[0]?test:train).push(p);
  }
  const distinct=group=>new Set(group.flatMap(p=>p.artists)).size;
  const report={version:FMA_VERSION,ready:false,source:'FMA automatic verifier',train:train.length,validation:test.length,trainArtists:distinct(train),validationArtists:distinct(test),count:pairs.length};
  if(train.length<30||test.length<20||report.trainArtists<8||report.validationArtists<6)return {...report,reason:'Insufficient independent pairs'};
  const cells=fit(train),candidate={version:FMA_VERSION,ready:true,cells};
  const metrics=evaluate(test,candidate);
  if(metrics.learned<metrics.baseline+.01)return {...report,metrics,reason:'No improvement over existing prescreen'};
  return {...report,metrics,ready:true,cells,reason:'Improves held-out automatic utility; listening validation still required'};
}

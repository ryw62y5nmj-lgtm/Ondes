/* Local musical structure estimation — no stems, external services or trained model.
 * Sections are beat-grid-relative hypotheses, not lyric or vocal recognition.
 * All outputs are plain JSON and intentionally separate from legacy DSP sections. */
export const STRUCTURE_VERSION='structure-v1';
const clamp=x=>Math.max(0,Math.min(1,Number.isFinite(x)?x:0));
const round=x=>+clamp(x).toFixed(3);
const finite=x=>Number.isFinite(x);
const nums=a=>Array.from(a||[]).filter(finite);
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const median=a=>{let b=nums(a).sort((a,b)=>a-b);return b.length?(b[(b.length-1)>>1]+b[b.length>>1])/2:0};
const quantile=(a,q)=>{let b=nums(a).sort((a,b)=>a-b);return b.length?b[Math.floor(q*(b.length-1))]:0};
const slice=(a,s)=>nums(a?.slice(s.startBar,s.endBar));
const positive=(x,scale)=>clamp(x/scale);
const similarity=(a,b)=>{
  if(!a?.length||a.length!==b?.length)return null;
  let aa=0,bb=0,ab=0;
  for(let i=0;i<a.length;i++){if(!finite(a[i])||!finite(b[i]))return null;aa+=a[i]**2;bb+=b[i]**2;ab+=a[i]*b[i]}
  return aa>1e-12&&bb>1e-12?clamp(ab/Math.sqrt(aa*bb)):null;
};
// Compare ordered relative positions of 4 sub-phrases; do not infer recurrence
// on loudness alone. Entire tracks with little contrast remain ambiguous.
function profile(a,s){
  const out=[];for(let i=0;i<4;i++){
    const from=s.startBar+Math.floor(i*s.bars/4),to=Math.max(from+1,s.startBar+Math.floor((i+1)*s.bars/4));
    const avg=xs=>{let v=xs?.slice(from,to).filter(x=>Array.isArray(x)&&x.every(finite));if(!v?.length)return null;
      return v[0].map((_,k)=>mean(v.map(row=>row[k]).filter(finite)))};
    out.push([avg(a.spectrum),avg(a.chroma)]);
  }return out;
}
function sequenceSimilarity(a,b){
  let out=[];for(let i=0;i<4;i++){const sp=similarity(a[i][0],b[i][0]),ch=similarity(a[i][1],b[i][1]);
    if(sp!==null&&ch!==null)out.push(.55*sp+.45*ch);else if(sp!==null)out.push(sp);else if(ch!==null)out.push(ch)}
  return out.length>=3?mean(out):null;
}
function empty(){return {version:STRUCTURE_VERSION,confidence:0,sections:[]}}
export function detectMusicStructure(analysis){
  const a=analysis?.perBar||analysis||{},legacy=analysis?.sections;
  const lu=a.barLUFS||[],act=a.activity||[],low=a.lowActivity||[];
  const n=lu.length;
  if(n<4||!Array.isArray(legacy)||!legacy.length||!Array.isArray(analysis?.grid?.downbeats)||analysis.grid.downbeats.length<n)return empty();
  const bars=analysis.grid.downbeats;
  if(!finite(bars[0])||!finite(analysis.durationSec)||analysis.durationSec<=bars[0])return empty();
  const time=b=>b<bars.length?bars[b]:Math.min(analysis.durationSec,bars.at(-1)+(bars.at(-1)-bars.at(-2)));
  const coverage=nums(lu).length/n;
  if(coverage<.8||nums(act).length<n*.75||nums(low).length<n*.75)return empty();
  if(quantile(lu,.9)<-65)return empty();
  // Use DSP novelty boundaries unchanged unless a strong independently measured
  // phrase contrast reveals an overlooked internal break/drop. Keep >=4 bars.
  const base=legacy.filter(s=>Number.isInteger(s.startBar)&&Number.isInteger(s.endBar)&&s.startBar>=0&&s.endBar<=n&&s.endBar>s.startBar).sort((x,y)=>x.startBar-y.startBar);
  if(!base.length)return empty();
  let sections=[];
  for(const s of base){
    const cuts=[s.startBar];
    for(let b=s.startBar+4;b<=s.endBar-4;b++){
      if(b-cuts.at(-1)<4||!(a.phraseStrength?.[b]>=.43))continue;
      const diff=x=>Math.abs(mean(nums(x.slice(b-3,b)))-mean(nums(x.slice(b,b+3))));
      if(diff(lu)>=4&&(diff(low)>=.32||diff(act)>=.32))cuts.push(b);
    }
    cuts.push(s.endBar);
    for(let j=0;j<cuts.length-1;j++){
      let b=cuts[j],e=cuts[j+1],start=time(b),end=Math.min(analysis.durationSec,time(e));
      if(!finite(start)||!finite(end)||end<=start||sections.at(-1)?.endBar>b)continue;
      let st={startBar:b,endBar:e,start:+start.toFixed(3),end:+end.toFixed(3),bars:e-b,
        repeatGroup:cuts.length===2?s.repeatGroup:-1,
        boundaryStrength:Math.max(clamp(b===s.startBar?s.boundaryStrength:0),clamp(a.phraseStrength?.[b]),clamp(analysis.novelty?.[b])),
        edgeConfidence:cuts.length===2?clamp(s.roleConfidence):0,edgeLabel:cuts.length===2?s.label:null};
      st.lufs=median(slice(lu,st));st.activity=median(slice(act,st));st.low=median(slice(low,st));
      st._profile=profile(a,st);sections.push(st);
    }
  }
  if(!sections.length)return empty();
  const refLU=median(lu.filter(x=>finite(x)&&x>-65)),refAct=median(act),refLow=median(low);
  const spanLU=Math.max(4,quantile(lu,.85)-quantile(lu,.15)),spanAct=Math.max(.22,quantile(act,.85)-quantile(act,.15)),spanLow=Math.max(.22,quantile(low,.85)-quantile(low,.15));
  const energy=s=>.45*(s.lufs-refLU)/spanLU+.3*(s.activity-refAct)/spanAct+.25*(s.low-refLow)/spanLow;
  // Bound recurrence search (including exceptionally fragmented mixes) so
  // enrichment of cached tracks stays cheap and does not block playback.
  const recurrence=sections.map(()=>[]);
  for(let i=0;i<sections.length&&sections.length<=160;i++)for(let j=i+2;j<sections.length;j++){
    const s=sections[i],t=sections[j];
    if(Math.min(s.bars,t.bars)/Math.max(s.bars,t.bars)<.55||Math.min(s.bars,t.bars)<4)continue;
    const sameGroup=Number.isInteger(s.repeatGroup)&&s.repeatGroup>=0&&s.repeatGroup===t.repeatGroup;
    const seq=sequenceSimilarity(s._profile,t._profile),coherent=Math.abs(s.lufs-t.lufs)<4&&Math.abs(s.activity-t.activity)<.28&&Math.abs(s.low-t.low)<.28;
    // A broad-band spectrum alone may be similar for an entire song; require
    // independent DSP clustering, or a very high sequential match plus novelty.
    if(coherent&&(sameGroup?(seq===null||seq>=.78):(i>0&&j<sections.length-1&&seq!==null&&seq>=.965&&Math.min(s.boundaryStrength,t.boundaryStrength)>=.24))){
      const strength=clamp(sameGroup?.72+.28*(seq??.65):.65+.25*seq);recurrence[i].push([j,strength]);recurrence[j].push([i,strength]);
    }
  }
  const rec=recurrence.map(v=>v.length?Math.max(...v.map(x=>x[1])):0);
  const grid=analysis.grid.confidence; // Poor tempo/meter = less reliable alignment.
  const align=finite(grid)?.55+.45*clamp(grid):.85;
  const result=sections.map((s,i)=>{
    const prev=sections[i-1],next=sections[i+1],e=energy(s),p=prev?energy(prev):e,q=next?energy(next):e;
    const labels=[],add=(label,score,evidence)=>{labels.push({label,score:clamp(score),evidence})};
    const edge=i===0||i===sections.length-1;
    const boundary=Math.max(s.boundaryStrength*.9,next?.boundaryStrength||0);
    if(edge&&sections.length>1&&s.bars<=Math.max(32,n*.34)&&!rec[i]){
      const first=i===0,role=first?'intro':'outro',adj=first?next:prev;
      const programEdge=first?s.startBar===0:s.endBar>=n-1;
      const relative=positive((adj.lufs-s.lufs)/6,1),lessRhythm=positive(adj.activity-s.activity,.45),lessLow=positive(adj.low-s.low,.45);
      if(programEdge){
        const inferred=.25*relative+.18*lessRhythm+.16*lessLow+.13*positive(boundary,.45)+.13*positive(-e,.55)+.05;
        const legacy=s.edgeLabel===role+'?'?s.edgeConfidence:0;
        add(role,Math.max(inferred,legacy*.96),['edge','contrast',...(legacy?['legacy-edge']:[])]);
      }
    }
    if(!edge){
      const lossLU=positive(Math.min(prev.lufs,next.lufs)-s.lufs,6),lossAct=positive(Math.min(prev.activity,next.activity)-s.activity,.4),lossLow=positive(Math.min(prev.low,next.low)-s.low,.45);
      if(s.bars<=Math.max(24,n*.25)&&lossLow>.25&&lossAct>.2&&Math.max(lossLU,lossLow)>.5){
        add('break',.25*lossLU+.26*lossAct+.26*lossLow+.14*positive(boundary,.45)+.11,['rhythmic-reduction','low-end-reduction','two-sided-contrast']);
      }
    }
    if(prev&&i<sections.length-1&&s.bars>=4){
      const gainLU=positive(s.lufs-prev.lufs,6),gainAct=positive(s.activity-prev.activity,.4),gainLow=positive(s.low-prev.low,.45);
      if(gainLow>.5&&gainAct>.3&&gainLU>.3&&e>-.05&&p<-.14&&s.boundaryStrength>=.22)
        add('drop',.27*gainLow+.22*gainAct+.2*gainLU+.18*positive(s.boundaryStrength,.48)+.09,['low-end-return','rhythmic-return','boundary']);
    }
    // Relative intensity compared to *another* recurring motif, not merely
    // loudness. This avoids assigning chorus to every repeated instrumental loop.
    let contrast=0,opposing=0;
    if(rec[i])for(let j=0;j<sections.length;j++){
      if(j===i||!rec[j]||recurrence[i].some(pair=>pair[0]===j))continue;
      let delta=e-energy(sections[j]);if(Math.abs(delta)>Math.abs(contrast)){contrast=delta;opposing=rec[j]}
    }
    if(rec[i]&&opposing&&Math.abs(contrast)>=.19&&s.bars>=4){
      const intensity=positive(Math.abs(contrast),.6),position=!edge?.1:0;
      add(contrast>0?'chorus':'verse',.31*rec[i]+.16*opposing+.27*intensity+.13*positive(boundary,.4)+position,['non-adjacent-repetition','contrasting-repeated-motif']);
      // A repeated but rhythmically distinct peak can instead be a drop; retain
      // both hypotheses so ambiguity reduces confidence rather than hiding it.
    }
    if(!edge&&sections.length>=5&&s.bars>=4&&!rec[i]&&s.bars<=Math.max(24,n*.27)&&rec[i-1]&&rec[i+1]&&!labels.some(x=>x.label==='break'&&x.score>=.75)){
      const novelty=positive(Math.min(s.boundaryStrength,next.boundaryStrength),.45),different=positive(Math.max(Math.abs(e-p),Math.abs(e-q)),.55);
      const seqP=sequenceSimilarity(s._profile,prev._profile),seqN=sequenceSimilarity(s._profile,next._profile);
      const spectral=seqP!==null&&seqN!==null?positive(1-Math.max(seqP,seqN),.2):0;
      if(novelty>=.4&&(different>=.35||spectral>=.5))
        add('bridge',.27*novelty+.21*different+.22*spectral+.19*Math.min(rec[i-1],rec[i+1])+.1,['unique-between-repeated-motifs','contrast']);
    }
    labels.sort((a,b)=>b.score-a.score);const best=labels[0],margin=best?best.score-(labels[1]?.score||0):0;
    let confidence=best?Math.min(.92,best.score)*align*(.82+.18*positive(margin,.22)):0;
    if(s.bars<4)confidence*=.75;
    if(sections.length<3)confidence*=.8;
    if(margin<.08)confidence*=.8;
    const label=confidence>=.56?best.label:'unknown';
    return {startBar:s.startBar,endBar:s.endBar,start:s.start,end:s.end,label,confidence:label==='unknown'?Math.min(.55,round(confidence)):round(confidence),
      boundaryStrength:round(s.boundaryStrength),repeatGroup:Number.isInteger(s.repeatGroup)?s.repeatGroup:-1,
      evidence:label==='unknown'?['insufficient-distinct-evidence']:best.evidence};
  });
  return {version:STRUCTURE_VERSION,confidence:round(result.reduce((sum,s)=>sum+(s.endBar-s.startBar)*(s.label==='unknown'?0:s.confidence),0)/Math.max(n,1)),sections:result};
}
export function structureSectionAt(analysis,bar){
  if(!finite(bar)||analysis?.structure?.version!==STRUCTURE_VERSION||!Array.isArray(analysis.structure.sections))return null;
  return analysis.structure.sections.find(s=>s.startBar<=bar&&bar<s.endBar)||null;
}
export function structureBoundary(analysis,bar){
  const s=structureSectionAt(analysis,bar);
  return s&&s.startBar===bar&&s.label!=='unknown'&&finite(s.confidence)&&s.confidence>=.65?round(s.confidence*s.boundaryStrength):0;
}

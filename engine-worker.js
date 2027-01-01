import {renderVocalDj} from './vocal-dj.js?v=2701010002';
/* Onde V9 — worker : analyse, étirement de tempo à rampe (WSOLA), calage, mesures. Aucun Math.random. */
import {analyseTrack,onsetFeatures,loudness,FRAME_RATE,SR} from './analysis.js?v=2612292400';
import {estimatedTruePeak,stretch,strongOnsets,limit,deckARaw,deckProcess,spectralDeck} from './dsp.js?v=2612292400';
import {ultraOps} from './ultramix.js?v=2701010002';
import {planTransition,grandMixGrid,CONFIG} from './engine.js?v=2701010002';
import {localDrumSwap} from './drum-local.js?v=2612312000';
import {renderDjEntry} from './dj-entry.js?v=2612312300';
import {grandMixHandoffEnd,joinedGrandMixWindow,gmOps} from './grandmix.js?v=2612312402';
import {rateIntegral} from './mix-clock.js?v=2612272000';
import {applyDjEffect} from './effects.js?v=2612270400';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0;

/* Étirement (WSOLA avec verrouillage des attaques), filtres et limiteur : voir dsp.js */
function makeRate(points){ // points : [[t,rate],…] linéaire par morceaux
  return t=>{if(t<=points[0][0])return points[0][1];for(let i=1;i<points.length;i++){if(t<=points[i][0]){const a=points[i-1],b=points[i],q=(t-a[0])/Math.max(1e-9,b[0]-a[0]);return a[1]+(b[1]-a[1])*q}}return points[points.length-1][1]}
}
function stretchOrCopy(L,R,sr,start,n,points){
  if(points.every(([,r])=>Math.abs(r-1)<1e-9)&&Number.isInteger(start)&&start>=0&&start+n<=Math.min(L.length,R.length))
    return {L:L.slice(start,start+n),R:R.slice(start,start+n),native:true};
  return stretch(L,R,sr,start,n,makeRate(points),strongOnsets(L,R,sr));
}
const inPos=rateIntegral; // intégrale exacte, horloge commune AutoMix / GrandMix

/* ---------- Enveloppes d'attaques et décalage entre deux signaux ---------- */
function toMono22(L,R,sr,from,to){
  const ratio=sr/SR,nOut=Math.max(0,Math.floor((to-from)/ratio)),out=new Float32Array(nOut);
  for(let i=0;i<nOut;i++){const a=from+i*ratio,b=a+ratio;let i0=Math.floor(a),i1=Math.max(i0+1,Math.ceil(b)),s=0,c=0;for(let k=i0;k<i1&&k<L.length;k++){if(k>=0){s+=0.5*(L[k]+R[k]);c++}}out[i]=c?s/c:0}
  return out;
}
function kickSnareEnv(mono){
  const f=onsetFeatures(mono),n=f.N,e=new Float64Array(n);
  const q=a=>{const s=Float64Array.from(a).sort();return s[Math.floor(0.95*(s.length-1))]||1};
  const qk=q(f.kick),qs=q(f.snare);
  for(let i=0;i<n;i++)e[i]=f.kick[i]/qk+f.snare[i]/qs;
  return e;
}
function xlag(a,b,M,i0,i1){ // retard de b par rapport à a, en trames, avec interpolation parabolique
  const n=Math.min(a.length,b.length);i0=Math.max(0,i0);i1=Math.min(n,i1);let ea=0,eb=0;
  for(let i=i0;i<i1;i++){ea+=a[i]*a[i];eb+=b[i]*b[i]}
  if(ea<1e-9||eb<1e-9||i1-i0<20)return {lag:0,r:0};
  const R=[];let bi=0,bv=-Infinity;
  for(let l=-M;l<=M;l++){let s=0,aa=0,bb=0;for(let i=i0;i<i1;i++){const j=i+l;if(j>=0&&j<n){s+=a[i]*b[j];aa+=a[i]*a[i];bb+=b[j]*b[j]}}const v=s/Math.sqrt(aa*bb+1e-12);R.push(v);if(v>bv){bv=v;bi=l+M}}
  let frac=0;if(bi>0&&bi<R.length-1){const y0=R[bi-1],y1=R[bi],y2=R[bi+1],d=y0-2*y1+y2;if(d<0)frac=clamp(0.5*(y0-y2)/d,-0.5,0.5)}
  return {lag:bi-M+frac,r:bv};
}
function measureAlign(aL,aR,bL,bR,sr,fromS,toS,maxShiftMs=40){
  const ma=toMono22(aL,aR,sr,fromS,toS),mb=toMono22(bL,bR,sr,fromS,toS);
  if(ma.length<SR*2)return {ms:0,msFirst:0,msSecond:0,r:0,ok:false};
  const ea=kickSnareEnv(ma),eb=kickSnareEnv(mb),n=Math.min(ea.length,eb.length),M=Math.max(1,Math.min(40,Math.floor(maxShiftMs*FRAME_RATE/1000))),ms=l=>l*1000/FRAME_RATE;
  {const E=Math.round(0.25*FRAME_RATE);for(let i=0;i<n;i++)if(i<E||i>=n-E){ea[i]=0;eb[i]=0}} // bords exclus : le début brutal des deux extraits ferait une fausse attaque commune qui tire le calage vers zéro
  const all=xlag(ea,eb,M,0,n),h1=xlag(ea,eb,M,0,n>>1),h2=xlag(ea,eb,M,n>>1,n);
  // Deux moitiés seules peuvent masquer une dérive locale ou une erreur qui
  // s'inverse en cours de fondu. Mesurer aussi quatre zones indépendantes.
  const windows=[];
  if(n>=8*FRAME_RATE)for(let q=0;q<4;q++){
    const from=Math.floor(n*q/4),to=Math.floor(n*(q+1)/4),v=xlag(ea,eb,M,from,to);
    // Une attaque isolée (syncope, caisse claire décalée, swing) ne
    // prouve pas une dérive de tempo. Le pic doit être reproduit dans
    // les sous-fenêtres indépendantes. Les mesures brutes restent visibles.
    const parts=[];
    for(let j=0;j<3;j++){
      const lo=Math.floor(from+(to-from)*j/3),hi=Math.floor(from+(to-from)*(j+1)/3);
      if(hi-lo<Math.round(.8*FRAME_RATE))continue;
      const p=xlag(ea,eb,M,lo,hi);if(p.r>=.25)parts.push(p);
    }
    const lagMs=ms(v.lag),support=parts.filter(p=>Math.abs(ms(p.lag)-lagMs)<=15).length;
    const corroborated=parts.length<2||support>=2;
    windows.push({t:(from+to)/2/FRAME_RATE,ms:lagMs,r:corroborated?v.r:Math.min(v.r,.34),rawR:v.r,support,corroborated});
  }
  return {ms:ms(all.lag),msFirst:ms(h1.lag),msSecond:ms(h2.lag),r:all.r,rFirst:h1.r,rSecond:h2.r,ok:all.r>0.12,windows};
}

/* ---------- Biquad Butterworth 2e ordre (RBJ), cascade ×2 = Linkwitz-Riley 24 dB/oct ---------- */
function biquad(x,type,fc,sr){
  const w=2*Math.PI*fc/sr,c=Math.cos(w),s=Math.sin(w),al=s/(2*0.70710678),a0=1+al;
  let b0,b1,b2;
  if(type==='lp'){b0=(1-c)/2;b1=1-c;b2=(1-c)/2}else{b0=(1+c)/2;b1=-(1+c);b2=(1+c)/2}
  const a1=-2*c,a2=1-al;b0/=a0;b1/=a0;b2/=a0;const A1=a1/a0,A2=a2/a0,y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<x.length;i++){const v=x[i],o=b0*v+b1*x1+b2*x2-A1*y1-A2*y2;x2=x1;x1=v;y2=y1;y1=o;y[i]=o}return y;
}
const lr4=(x,type,fc,sr)=>biquad(biquad(x,type,fc,sr),type,fc,sr);
function rmsDb(x,blk){const n=Math.floor(x.length/blk),o=new Float32Array(n);for(let b=0;b<n;b++){let s=0;for(let i=b*blk;i<(b+1)*blk;i++)s+=x[i]*x[i];o[b]=10*Math.log10(s/blk+1e-12)}return o}

function stemReport(A,B,sr,Lo){
  const blk=Math.round(sr*0.1),n=Math.min(A.L.length,B.L.length),aM=new Float32Array(n),bM=new Float32Array(n);
  for(let i=0;i<n;i++){aM[i]=0.5*(A.L[i]+A.R[i]);bM[i]=0.5*(B.L[i]+B.R[i])}
  const aLow=rmsDb(lr4(aM,'lp',150,sr),blk),bLow=rmsDb(lr4(bM,'lp',150,sr),blk);
  const aAll=rmsDb(aM,blk),bAll=rmsDb(bM,blk),aHi=rmsDb(lr4(aM,'hp',1500,sr),blk),bHi=rmsDb(lr4(bM,'hp',1500,sr),blk);
  const mx=a=>Math.max(...a);const ma=mx(aLow),mb=mx(bLow);let both=0;
  for(let i=0;i<aLow.length;i++)if(aLow[i]>ma-15&&bLow[i]>mb-15)both++;
  // part des aigus (>1,5 kHz) dans l'énergie de A, au début puis à la fin de A audible
  const ratio=(hi,all,i)=>Math.pow(10,(hi[i]-all[i])/10);
  const aLast=(()=>{let k=aAll.length-1;const m0=mx(aAll);while(k>0&&aAll[k]<m0-30)k--;return k})();
  const bFirst=(()=>{let k=0;const m0=mx(bAll);while(k<bAll.length-1&&bAll[k]<m0-30)k++;return k})();
  return {bassOverlapSec:+(both*0.1).toFixed(2),aHighShareStart:+ratio(aHi,aAll,2).toFixed(3),aHighShareEnd:+ratio(aHi,aAll,Math.max(2,aLast-2)).toFixed(3),
    bHighShareStart:+ratio(bHi,bAll,Math.min(bAll.length-1,bFirst+2)).toFixed(3),bLowStartSec:+(bLow.findIndex(v=>v>mb-15)*0.1).toFixed(2),aLowEndSec:+((()=>{let k=aLow.length-1;while(k>0&&aLow[k]<ma-15)k--;return (k+1)*0.1})()).toFixed(2)};
}

/* Limiteur à anticipation, couplé aux deux canaux : plafond en dBFS, attaque 3 ms vers l'arrière, relâchement 80 ms. */
function peaksOf(L,R,n=1400){const p=new Float32Array(n);for(let i=0;i<n;i++){let m=0;const from=Math.floor(i*L.length/n),to=Math.floor((i+1)*L.length/n);for(let j=from;j<to;j++){const v=(Math.abs(L[j])+Math.abs(R[j]))/2;if(v>m)m=v}p[i]=m}return p}

self.onmessage=e=>{
  const m=e.data;
  try{
    if(m.op==='scratchOut'){
      const r=renderVocalDj(m);
      if(r.ok)self.postMessage({id:m.id,...r,rendered:true},[r.L.buffer,r.R.buffer,...(r.echo?[r.echo.L.buffer,r.echo.R.buffer]:[])]);
      else self.postMessage({id:m.id,ok:true,rendered:false,why:r.why});
    }else if(m.op==='peak'){
      self.postMessage({id:m.id,ok:true,peak:estimatedTruePeak(m.data)});
    }else if(m.op==='plan'){
      const {a,b,inten,options,timing}=m;
      if(timing)options.grandMixFeasible=p=>{
        const handoff=grandMixHandoffEnd(p),limit=Math.min(a.durationSec,handoff+240/a.grid.beatBPM+1.25);
        const estimateSec=(_,sec)=>(timing.override>0?timing.override:Math.max(12,10+timing.rate*sec))+Math.min(CONFIG.buildBudgetMs/1000,Math.max(8,timing.base));
        return joinedGrandMixWindow(grandMixGrid(a,p.exit.time,p,true),grandMixGrid(b,p.entry.time,p,true),p,
          {earliest:timing.earliest,limit,handoff,estimateSec,maxBars:8,melodyOnly:false,allowShort:true,beforeRequired:true});
      };
      self.postMessage({id:m.id,ok:true,plan:planTransition(a,b,inten,options)});
    }else if(m.op==='analyse'){
      const a=analyseTrack({L:m.L,R:m.R,id:m.name||null,referenceBpm:m.referenceBpm});
      self.postMessage({id:m.id,ok:true,analysis:a,peaks:peaksOf(m.L,m.R)});
    }else if(m.op==='prepare'){
      const sr=m.sr,n=m.outLen,pad=Math.round(Math.max(.08,(m.maxShiftMs||40)/1000+.015)*sr),pts=m.rate;
      const st=stretchOrCopy(m.B.L,m.B.R,sr,m.startIn,n+pad,pts);
      // calage : retard de B sur A mesuré sur le signal réellement étiré, dans la zone de superposition
      const wFrom=0,wTo=Math.min(m.A.L.length,Math.round(m.Lo*sr),st.L.length);
      let align={ok:false,beforeMs:0,afterMs:0,firstHalfMs:0,secondHalfMs:0,r:0},adv=0;
      if(m.align&&wTo>sr*2){
        const b=measureAlign(m.A.L,m.A.R,st.L,st.R,sr,wFrom,wTo,m.maxShiftMs);
        align={ok:b.ok,beforeMs:b.ms,firstHalfMs:b.msFirst,secondHalfMs:b.msSecond,r:b.r,afterMs:b.ms,windows:b.windows};
        // décalage appliqué : milieu entre les deux moitiés quand les deux sont mesurables (l'erreur maximale sur tout le recouvrement est alors minimale),
        // sinon le retard global ; la corrélation globale est dominée par la moitié la plus percussive et laisserait l'autre moitié décalée
        const sh=(b.rFirst>0.12&&b.rSecond>0.12)?(b.msFirst+b.msSecond)/2:b.ms;
        if(b.ok&&Math.abs(sh)<=m.maxShiftMs&&(Math.abs(sh)<=40||b.rFirst>=.3&&b.rSecond>=.3&&Math.abs(b.msFirst-b.msSecond)<=15)){adv=Math.round(sh*sr/1000)}
      }
      if(Number.isFinite(m.fixedAdvance))adv=Math.round(m.fixedAdvance*sr);
      const L=new Float32Array(n),R=new Float32Array(n);
      for(let i=0;i<n;i++){const k=i+adv;if(k>=0&&k<st.L.length){L[i]=st.L[k];R[i]=st.R[k]}}
      if(m.align&&wTo>sr*2&&adv!==0){
        const b2=measureAlign(m.A.L,m.A.R,L,R,sr,wFrom,wTo,m.maxShiftMs);
        // Une avance imposée par GrandMix doit être vérifiée sur le signal
        // réellement décalé, pas sur la corrélation antérieure.
        align.ok=b2.ok;align.r=b2.r;align.afterMs=b2.ms;align.afterFirstMs=b2.msFirst;align.afterSecondMs=b2.msSecond;align.windows=b2.windows;
      }
      // raccord avec la lecture native de B (taux 1 en fin de clip) : recherche du meilleur point de reprise + fondu enchaîné
      // position d'entrée atteinte en fin de clip : départ + ∫ taux dt (secondes → échantillons) ; avancer B de adv échantillons de sortie (taux final = 1) ajoute adv
      const nominal=m.startIn+inPos(pts,n/sr)*sr+adv;
      const xf=Math.round(m.xfSec*sr),tolS=Math.round(0.012*sr),len=m.B.L.length;
      let resume=Math.round(nominal);
      if(st.native)align.joinCorr=1;
      else if(resume-xf-tolS>0&&resume+tolS<len){
        let best=-2,bl=0;const k0=n-xf;
        for(let lag=-tolS;lag<=tolS;lag++){let num=0,ea=0,eb=0;for(let j=0;j<xf;j+=2){const x=0.5*(L[k0+j]+R[k0+j]),y=0.5*(m.B.L[resume+lag-xf+j]+m.B.R[resume+lag-xf+j]);num+=x*y;ea+=x*x;eb+=y*y}const r=num/Math.sqrt(ea*eb+1e-12);if(r>best){best=r;bl=lag}}
        resume+=bl;
        for(let j=0;j<xf;j++){const q=(j+0.5)/xf,ws=0.5-0.5*Math.cos(q*Math.PI),wc=1-ws,k=n-xf+j,s=resume-xf+j;L[k]=L[k]*wc+m.B.L[s]*ws;R[k]=R[k]*wc+m.B.R[s]*ws}
        align.joinCorr=+best.toFixed(3);
      }
      self.postMessage({id:m.id,ok:true,L,R,resume,align,advSamples:adv},[L.buffer,R.buffer]);
    }else if(m.op==='limit'){
      const red=limit(m.L,m.R,m.sr,m.ceil);
      self.postMessage({id:m.id,ok:true,L:m.L,R:m.R,maxReductionDb:+(20*Math.log10(red)).toFixed(2)},[m.L.buffer,m.R.buffer]);
    }else if(m.op==='decks'){
      // platines du clip, rendues ici plutôt que par des nœuds WebAudio automatisés (même résultat sur iPhone et sur ordinateur)
      const p=m.p,sr=m.sr,n=m.n,out={},tr=[];
      const rawStems=(st,f)=>st?Object.fromEntries(Object.entries(st).map(([k,v])=>[k,f(v)])):null;
      if(m.A){
        // sortie travaillée : les « lead » échantillons qui précèdent le clip sont traités dans la même passe, puis séparés
        const lead=m.A.lead|0,withLead=(x,y)=>{if(!lead)return y;const o={L:new Float32Array(lead+y.L.length),R:new Float32Array(lead+y.R.length)};o.L.set(x.L.subarray(0,lead));o.R.set(x.R.subarray(0,lead));o.L.set(y.L,lead);o.R.set(y.R,lead);return o};
        const fx=(p.djSequence?.length?p.djSequence:[p.djFx]).filter(x=>x?.side==='A').map(x=>({...x,start:x.start+lead/sr}));
        const gesture=v=>fx.reduce((out,x)=>applyDjEffect(out.L,out.R,sr,x),v);
        const raw=gesture(withLead(m.A,deckARaw(m.A,m.A.off,sr,n,p)));
        const sA=rawStems(m.stemsA,v=>gesture(withLead(v,deckARaw(v,m.A.off,sr,n,p))));
        const d=p.spectralSweep?spectralDeck(raw.L,raw.R,sr,m.cvA,m.hz,p.gainA,'A',lead):deckProcess(raw.L,raw.R,sr,m.cvA,m.hz,p.gainA,p.bands||!!lead&&!!(m.cvA.gLow||m.cvA.gMid||m.cvA.gHigh),p.bandsHz,m.wantPre,sA,m.vox&&sA?{...m.vox,side:'A',off:lead}:null);
        const cut=x=>x.slice(lead);
        out.A={L:cut(d.L),R:cut(d.R)};tr.push(out.A.L.buffer,out.A.R.buffer);
        if(lead){out.Alead={L:d.L.slice(0,lead),R:d.R.slice(0,lead)};tr.push(out.Alead.L.buffer,out.Alead.R.buffer)}
        if(d.pre){out.Apre={L:cut(d.pre[0]),R:cut(d.pre[1])};tr.push(out.Apre.L.buffer,out.Apre.R.buffer)}}
      if(m.B){const d=p.spectralSweep?spectralDeck(m.B.L,m.B.R,sr,m.cvB,m.hz,p.gainB,'B'):deckProcess(m.B.L,m.B.R,sr,m.cvB,m.hz,p.gainB,p.bands,p.bandsHz,false,m.stemsB||null,m.vox&&m.stemsB?{...m.vox,side:'B',off:0}:null);out.B={L:d.L,R:d.R};tr.push(d.L.buffer,d.R.buffer)}
      if(p.djEntry&&p.spectralSweep&&out.A&&out.B){
        // A.off exclut la rampe précédant le raccord. Les deux sources sont
        // déjà calées, sans les filtres ni les gains appliqués aux sorties.
        const {L,R,off}=m.A,A={L:L.subarray(off),R:R.subarray(off)};
        const beats=p.djEntry.beatTimes.slice(0,5);
        const donorBeats=p.djEntry.drumGrid;
        const swap=p.djEntry.tryDrums&&localDrumSwap({...A,bL:m.B.L,bR:m.B.R,sr,bsr:sr,beats,source:beats,
          donorBeats,donorDownbeats:donorBeats?.filter((_,i)=>i%4===0)});
        if(swap){
          // Un seul bus de graves pendant l'échange. Rendre la main au
          // balayage existant sur les deux canaux avant la mesure suivante.
          for(const c of ['L','R'])for(let i=swap.start;i<swap.end;i++){
            const t=clamp(Math.min((i-swap.start)/(.01*sr),(swap.end-1-i)/(.025*sr)),0,1),w=t*t*(3-2*t);
            out.A[c][i]+=w*(p.gainA*swap.mix[c][i-swap.start]-out.A[c][i]);
            out.B[c][i]*=1-w;
          }
          out.djEntry={family:'drumSwap',beatTimes:beats,start:beats[0],end:beats[4],localDrums:true};
        }else if(renderDjEntry({entry:p.djEntry,A,B:m.B,outA:out.A,outB:out.B,sr,gainA:p.gainA,gainB:p.gainB}))
          out.djEntry=p.djEntry;
      }
      self.postMessage({id:m.id,ok:true,...out},tr);
    }else if(m.op==='stems'){
      self.postMessage({id:m.id,ok:true,report:stemReport(m.A,m.B,m.sr,m.Lo)});
    }else if(m.op==='level'){
      // mise à niveau d'un titre trop faible dont la crête bloque le gain : gain, limiteur à anticipation (plafond −1 dBFS), mesure du niveau
      // intégré ; si le limiteur a mangé une partie du gain, deuxième passe avec un gain corrigé (jamais au-delà de gMax)
      const n=m.L.length,L0=m.L,R0=m.R;
      const run=g=>{const L=new Float32Array(n),R=new Float32Array(n);for(let i=0;i<n;i++){L[i]=L0[i]*g;R[i]=R0[i]*g}const red=limit(L,R,m.sr,m.ceil,0);return {L,R,red,lufs:loudness(L,R,m.sr).integratedLUFS,g}};
      let r=run(m.g);
      if(r.lufs<m.target-0.5&&r.g<m.gMax*0.995){const g2=Math.min(m.gMax,r.g*10**((m.target-r.lufs)/20));if(g2>r.g*1.02)r=run(g2)}
      self.postMessage({id:m.id,ok:true,peak:estimatedTruePeak(r.L,r.R),L:r.L,R:r.R,gain:+r.g.toFixed(4),lufs:r.lufs,maxReductionDb:+(20*Math.log10(r.red)).toFixed(2)},[r.L.buffer,r.R.buffer]);
    }else if(m.op==='loudness'){
      const l=loudness(m.L,m.R,m.sr);
      self.postMessage({id:m.id,ok:true,momentary:Array.from(l.momentary),integrated:l.integratedLUFS});
    }else if(m.op==='tempo'){
      // tempo mesuré sur un extrait (déjà à 22 050 Hz côté appelant ou rééchantillonné ici)
      const ratio=m.sr/SR,n=Math.floor(m.L.length/ratio),L=new Float32Array(n),R=new Float32Array(n);
      for(let i=0;i<n;i++){const a=i*ratio,i0=Math.floor(a),i1=Math.min(m.L.length,Math.ceil(a+ratio));let sl=0,sr2=0,c=0;for(let k=i0;k<Math.max(i1,i0+1)&&k<m.L.length;k++){sl+=m.L[k];sr2+=m.R[k];c++}L[i]=c?sl/c:0;R[i]=c?sr2/c:0}
      const a=analyseTrack({L,R,id:'seg'});
      self.postMessage({id:m.id,ok:true,beatBPM:a.grid.beatBPM,pulseBPM:a.grid.pulseBPM,ppb:a.grid.pulsesPerBar,conf:a.grid.confidence});
    }else if(m.op==='stretchTest'){
      const st=stretchOrCopy(m.L,m.R,m.sr,m.startIn,m.n,m.rate);
      self.postMessage({id:m.id,ok:true,L:st.L.slice(),R:st.R.slice()});
    }else if(Object.prototype.hasOwnProperty.call(ultraOps,m.op)){
      const r=ultraOps[m.op](m),tr=r.transfer||[];delete r.transfer;self.postMessage({id:m.id,ok:true,...r},tr);
    }else if(Object.prototype.hasOwnProperty.call(gmOps,m.op)){ // GrandMix (grandmix.js)
      const r=gmOps[m.op](m),tr=r.transfer||[];delete r.transfer;
      self.postMessage(m.op==='gmRecovery'?{id:m.id,...r,recoveryOk:r.ok,ok:true}:{id:m.id,ok:true,...r},tr);
    }else{throw new Error('Opération audio inconnue')}
  }catch(err){self.postMessage({id:m.id,ok:false,error:String(err?.message||err),stack:String(err?.stack||'')})}
};








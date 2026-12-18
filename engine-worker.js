/* Onde V9 — worker : analyse, étirement de tempo à rampe (WSOLA), calage, mesures. Aucun Math.random. */
import {analyseTrack,onsetFeatures,loudness,FRAME_RATE,SR} from './analysis.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0;

/* ---------- Étirement WSOLA à rapport variable ----------
 rateAt(t) = vitesse de lecture de l'entrée (1 = tempo natif ; >1 = plus rapide). Fenêtre 70 ms, recouvrement 75 %, tolérance ±12 ms,
 recherche grossière sur signal décimé ×4 puis affinage à pleine fréquence. Le critère est la ressemblance avec la continuation naturelle du bloc précédent. */
function stretch(inL,inR,sr,startIn,n,rateAt){
  const N=2*Math.round(0.07*sr/2),Hs=N/4,tol=Math.round(0.012*sr),D=4,len=inL.length;
  const win=new Float32Array(N);for(let i=0;i<N;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*(i+0.5)/N);
  const dl=Math.floor(len/D),m=new Float32Array(dl);
  for(let i=0;i<dl;i++){let s=0;for(let j=0;j<D;j++)s+=inL[i*D+j]+inR[i*D+j];m[i]=s/(2*D)}
  const outL=new Float32Array(n+N),outR=new Float32Array(n+N),ws=new Float32Array(n+N);
  const add=(pos,o)=>{for(let i=0;i<N;i++){const k=pos+i;if(k<0||k>=len)continue;const w=win[i];outL[o+i]+=inL[k]*w;outR[o+i]+=inR[k]*w;ws[o+i]+=w}};
  let nominal=startIn,prev=Math.round(startIn);add(prev,0);
  const Nc=N>>1,Ncd=Nc/D|0;
  for(let o=Hs;o<n;o+=Hs){
    nominal+=Hs*rateAt((o-Hs/2)/sr);
    const c0=Math.round(nominal),t0=prev+Hs;let chosen=c0;
    if(t0+N<len&&c0-tol>0&&c0+tol+N<len){
      const td=Math.round(t0/D);let et=0;for(let j=0;j<Ncd;j++)et+=m[td+j]*m[td+j];
      let best=-2,bc=c0;
      for(let c=c0-tol;c<=c0+tol;c+=D){const cd=Math.round(c/D);let num=0,ec=0;for(let j=0;j<Ncd;j++){const x=m[cd+j];num+=x*m[td+j];ec+=x*x}const r=num/Math.sqrt(et*ec+1e-12);if(r>best){best=r;bc=c}}
      // affinage pleine fréquence autour du meilleur candidat grossier
      let bf=-2;chosen=bc;
      let et2=0;for(let j=0;j<Nc;j++){const x=0.5*(inL[t0+j]+inR[t0+j]);et2+=x*x}
      for(let c=bc-D;c<=bc+D;c++){let num=0,ec=0;for(let j=0;j<Nc;j+=2){const x=0.5*(inL[c+j]+inR[c+j]),y=0.5*(inL[t0+j]+inR[t0+j]);num+=x*y;ec+=x*x}const r=num/Math.sqrt(et2*ec/2+1e-12);if(r>bf){bf=r;chosen=c}}
    }else chosen=clamp(c0,0,Math.max(0,len-N-1));
    add(chosen,o);prev=chosen;
  }
  for(let i=0;i<n;i++){const w=Math.max(ws[i],1e-4);outL[i]/=w;outR[i]/=w}
  return {L:outL.subarray(0,n),R:outR.subarray(0,n)};
}
function makeRate(points){ // points : [[t,rate],…] linéaire par morceaux
  return t=>{if(t<=points[0][0])return points[0][1];for(let i=1;i<points.length;i++){if(t<=points[i][0]){const a=points[i-1],b=points[i],q=(t-a[0])/Math.max(1e-9,b[0]-a[0]);return a[1]+(b[1]-a[1])*q}}return points[points.length-1][1]}
}
function inPos(points,t){ // ∫ rate dt, pas de 2 ms
  const r=makeRate(points);let s=0;const h=0.002;for(let x=0;x<t;x+=h)s+=r(x+Math.min(h,t-x)/2)*Math.min(h,t-x);return s;
}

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
  for(let l=-M;l<=M;l++){let s=0;for(let i=i0;i<i1;i++){const j=i+l;if(j>=0&&j<n)s+=a[i]*b[j]}const v=s/Math.sqrt(ea*eb);R.push(v);if(v>bv){bv=v;bi=l+M}}
  let frac=0;if(bi>0&&bi<R.length-1){const y0=R[bi-1],y1=R[bi],y2=R[bi+1],d=y0-2*y1+y2;if(d<0)frac=clamp(0.5*(y0-y2)/d,-0.5,0.5)}
  return {lag:bi-M+frac,r:bv};
}
function measureAlign(aL,aR,bL,bR,sr,fromS,toS){
  const ma=toMono22(aL,aR,sr,fromS,toS),mb=toMono22(bL,bR,sr,fromS,toS);
  if(ma.length<SR*2)return {ms:0,msFirst:0,msSecond:0,r:0,ok:false};
  const ea=kickSnareEnv(ma),eb=kickSnareEnv(mb),n=Math.min(ea.length,eb.length),M=10,ms=l=>l*1000/FRAME_RATE;
  const all=xlag(ea,eb,M,0,n),h1=xlag(ea,eb,M,0,n>>1),h2=xlag(ea,eb,M,n>>1,n);
  return {ms:ms(all.lag),msFirst:ms(h1.lag),msSecond:ms(h2.lag),r:all.r,rFirst:h1.r,rSecond:h2.r,ok:all.r>0.12};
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
function limit(L,R,sr,ceil){
  const n=L.length,att=Math.exp(-1/(0.003*sr)),rel=Math.exp(-1/(0.08*sr)),env=new Float32Array(n);let g=1,maxRed=1;
  for(let i=n-1;i>=0;i--){const pk=Math.max(Math.abs(L[i]),Math.abs(R[i])),t=pk>ceil?ceil/pk:1;g=Math.min(t,1-(1-g)*att);env[i]=g}
  g=1;for(let i=0;i<n;i++){g=Math.min(env[i],1-(1-g)*rel);L[i]*=g;R[i]*=g;if(g<maxRed)maxRed=g}
  return maxRed;
}
function peaksOf(L,R,n=1400){const p=new Float32Array(n),step=Math.max(1,Math.floor(L.length/n));for(let i=0;i<n;i++){let m=0;for(let j=i*step;j<Math.min(L.length,(i+1)*step);j++){const v=(Math.abs(L[j])+Math.abs(R[j]))/2;if(v>m)m=v}p[i]=m}return p}

self.onmessage=e=>{
  const m=e.data;
  try{
    if(m.op==='analyse'){
      const a=analyseTrack({L:m.L,R:m.R,id:m.name||null});
      self.postMessage({id:m.id,ok:true,analysis:a,peaks:peaksOf(m.L,m.R)});
    }else if(m.op==='prepare'){
      const sr=m.sr,n=m.outLen,pad=Math.round(0.08*sr),pts=m.rate,rateAt=makeRate(pts);
      const st=stretch(m.B.L,m.B.R,sr,m.startIn,n+pad,rateAt);
      // calage : retard de B sur A mesuré sur le signal réellement étiré, dans la zone de superposition
      const wFrom=0,wTo=Math.min(m.A.L.length,Math.round(m.Lo*sr),st.L.length);
      let align={ok:false,beforeMs:0,afterMs:0,firstHalfMs:0,secondHalfMs:0,r:0},adv=0;
      if(m.align&&wTo>sr*2){
        const b=measureAlign(m.A.L,m.A.R,st.L,st.R,sr,wFrom,wTo);
        align={ok:b.ok,beforeMs:b.ms,firstHalfMs:b.msFirst,secondHalfMs:b.msSecond,r:b.r,afterMs:b.ms};
        // décalage appliqué : milieu entre les deux moitiés quand les deux sont mesurables (l'erreur maximale sur tout le recouvrement est alors minimale),
        // sinon le retard global ; la corrélation globale est dominée par la moitié la plus percussive et laisserait l'autre moitié décalée
        const sh=(b.rFirst>0.12&&b.rSecond>0.12)?(b.msFirst+b.msSecond)/2:b.ms;
        if(b.ok&&Math.abs(sh)<=m.maxShiftMs){adv=Math.round(sh*sr/1000)}
      }
      const L=new Float32Array(n),R=new Float32Array(n);
      for(let i=0;i<n;i++){const k=i+adv;if(k>=0&&k<st.L.length){L[i]=st.L[k];R[i]=st.R[k]}}
      if(align.ok&&adv!==0){
        const b2=measureAlign(m.A.L,m.A.R,L,R,sr,wFrom,wTo);align.afterMs=b2.ms;align.afterFirstMs=b2.msFirst;align.afterSecondMs=b2.msSecond;
      }
      // raccord avec la lecture native de B (taux 1 en fin de clip) : recherche du meilleur point de reprise + fondu enchaîné
      // position d'entrée atteinte en fin de clip : départ + ∫ taux dt (secondes → échantillons) ; avancer B de adv échantillons de sortie (taux final = 1) ajoute adv
      const nominal=m.startIn+inPos(pts,n/sr)*sr+adv;
      const xf=Math.round(m.xfSec*sr),tolS=Math.round(0.012*sr),len=m.B.L.length;
      let resume=Math.round(nominal);
      if(resume-xf-tolS>0&&resume+tolS<len){
        let best=-2,bl=0;const k0=n-xf;
        for(let lag=-tolS;lag<=tolS;lag++){let num=0,ea=0,eb=0;for(let j=0;j<xf;j+=2){const x=0.5*(L[k0+j]+R[k0+j]),y=0.5*(m.B.L[resume+lag-xf+j]+m.B.R[resume+lag-xf+j]);num+=x*y;ea+=x*x;eb+=y*y}const r=num/Math.sqrt(ea*eb+1e-12);if(r>best){best=r;bl=lag}}
        resume+=bl;
        for(let j=0;j<xf;j++){const q=(j+0.5)/xf,wc=Math.cos(q*Math.PI/2),ws=Math.sin(q*Math.PI/2),k=n-xf+j,s=resume-xf+j;L[k]=L[k]*wc+m.B.L[s]*ws;R[k]=R[k]*wc+m.B.R[s]*ws}
        align.joinCorr=+best.toFixed(3);
      }
      self.postMessage({id:m.id,ok:true,L,R,resume,align,advSamples:adv},[L.buffer,R.buffer]);
    }else if(m.op==='limit'){
      const red=limit(m.L,m.R,m.sr,m.ceil);
      self.postMessage({id:m.id,ok:true,L:m.L,R:m.R,maxReductionDb:+(20*Math.log10(red)).toFixed(2)},[m.L.buffer,m.R.buffer]);
    }else if(m.op==='stems'){
      self.postMessage({id:m.id,ok:true,report:stemReport(m.A,m.B,m.sr,m.Lo)});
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
      const st=stretch(m.L,m.R,m.sr,m.startIn,m.n,makeRate(m.rate));
      self.postMessage({id:m.id,ok:true,L:st.L.slice(),R:st.R.slice()});
    }
  }catch(err){self.postMessage({id:m.id,ok:false,error:String(err&&err.stack||err)})}
};

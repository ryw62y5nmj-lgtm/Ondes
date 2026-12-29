/* Onde V9 — Phase 1 : analyse musicale locale (JS pur, aucune dépendance, aucun Math.random).
 * Entrée  : audio stéréo à 22 050 Hz (le navigateur le produit avec OfflineAudioContext(2, n, 22050)).
 * Sortie  : objet TrackAnalysis (voir spec §7). Toute constante réglable est dans CFG.
 * Limites assumées (Phase 1) : méta-structure « backbeat » (caisse claire sur 2 et 4) ; pas de tonalité, pas de voix, pas de stems. */
import {detectMusicStructure} from './music-structure.js?v=2612292400';
export const SR=22050;
/* minKickDelta : seuil calibré UNIQUEMENT sur signaux synthétiques (accent 0,95/0,70 → 0,044 ; sans accent → 0,003). À recalibrer sur de vrais titres. */
export const CFG={
  hop:128,nfft:1024,bands:24,fMin:30,fMax:9000,
  kickBins:[2,7],snareHz:[215,5000],
  pulseBpmRange:[55,230],acfBpmRange:[55,230],
  dpTightness:100,
  hitWindowFrac:0.18,
  meter:{candidates:[4,8],minConfidence:0.3,minKickDelta:0.02},
  fade:{refLevelLU:2,audibleFloorLU:45,minFadeSec:3,minTailSec:0.5,holdSec:1.5,minDepthLU:12},
  sections:{kernelBars:4,minGapBars:4,threshSigma:0.5},
  mix:{exitMinFrac:0.45,entryMaxFrac:0.35,maxCandidates:16}
};
const HOP=CFG.hop,NFFT=CFG.nfft,FPS=SR/HOP;
export const FRAME_RATE=FPS;
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:0;
const std=a=>{const m=mean(a);return Math.sqrt(mean(a.map(v=>(v-m)**2)))};
const median=a=>{if(!a.length)return 0;const s=Float64Array.from(a).sort();const n=s.length;return n%2?s[(n-1)/2]:(s[n/2-1]+s[n/2])/2};
const quantile=(a,p)=>{if(!a.length)return 0;const s=Float64Array.from(a).sort();return s[Math.min(s.length-1,Math.floor(p*(s.length-1)))]};

/* ---------- FFT (complex, in place, radix-2) ---------- */
const fftCache=new Map();
export function makeFFT(n){
  if(fftCache.has(n))return fftCache.get(n);
  const levels=Math.round(Math.log2(n)),cos=new Float64Array(n/2),sin=new Float64Array(n/2),rev=new Uint32Array(n);
  for(let i=0;i<n/2;i++){cos[i]=Math.cos(2*Math.PI*i/n);sin[i]=Math.sin(2*Math.PI*i/n)}
  for(let i=0;i<n;i++){let r=0;for(let b=0;b<levels;b++)if(i&(1<<b))r|=1<<(levels-1-b);rev[i]=r}
  const f=(re,im)=>{
    for(let i=0;i<n;i++){const j=rev[i];if(j>i){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
    for(let size=2;size<=n;size<<=1){const half=size>>1,step=n/size;
      for(let i=0;i<n;i+=size)for(let j=i,k=0;j<i+half;j++,k+=step){
        const l=j+half,tr=re[l]*cos[k]+im[l]*sin[k],ti=im[l]*cos[k]-re[l]*sin[k];
        re[l]=re[j]-tr;im[l]=im[j]-ti;re[j]+=tr;im[j]+=ti}}
  };
  fftCache.set(n,f);return f;
}

/* ---------- Loudness ITU-R BS.1770-4 (stéréo, filtres K recalculés pour la fréquence d'échantillonnage) ---------- */
function kFilters(sr){
  const f0=1681.974450955533,G=3.999843853973347,Q=0.7071752369554196;
  let K=Math.tan(Math.PI*f0/sr);const Vh=10**(G/20),Vb=Vh**0.4996667741545416;let a0=1+K/Q+K*K;
  const s1={b:[(Vh+Vb*K/Q+K*K)/a0,2*(K*K-Vh)/a0,(Vh-Vb*K/Q+K*K)/a0],a:[2*(K*K-1)/a0,(1-K/Q+K*K)/a0]};
  const f1=38.13547087602444,Q1=0.5003270373253953;K=Math.tan(Math.PI*f1/sr);a0=1+K/Q1+K*K;
  const s2={b:[1,-2,1],a:[2*(K*K-1)/a0,(1-K/Q1+K*K)/a0]};
  return [s1,s2];
}
export function loudness(L,R,sr=SR){
  const sub=Math.round(sr/10),nSub=Math.floor(L.length/sub),p=new Float64Array(nSub),F=kFilters(sr);
  for(const x of [L,R]){
    const z=[[0,0],[0,0]];
    for(let j=0;j<nSub;j++){let acc=0;
      for(let i=j*sub,e=i+sub;i<e;i++){let v=x[i];
        for(let s=0;s<2;s++){const f=F[s],zz=z[s],y=f.b[0]*v+zz[0];zz[0]=f.b[1]*v-f.a[0]*y+zz[1];zz[1]=f.b[2]*v-f.a[1]*y;v=y}
        acc+=v*v}
      p[j]+=acc/sub}}
  const lufs=v=>-0.691+10*Math.log10(Math.max(v,1e-12));
  const nM=Math.max(0,nSub-3),mp=new Float64Array(nM),M=new Float32Array(nM);
  for(let j=0;j<nM;j++){mp[j]=(p[j]+p[j+1]+p[j+2]+p[j+3])/4;M[j]=lufs(mp[j])}
  const abs=[];for(let j=0;j<nM;j++)if(M[j]>=-70)abs.push(mp[j]);
  const rel=abs.length?lufs(mean(abs))-10:-70,gated=[];for(let j=0;j<nM;j++)if(M[j]>=-70&&M[j]>=rel)gated.push(mp[j]);
  const I=gated.length?lufs(mean(gated)):-70;
  // court terme (3 s) pour l'arc d'énergie
  const nS=Math.max(0,nSub-29),S=new Float32Array(nS);let acc=0;for(let j=0;j<30&&j<nSub;j++)acc+=p[j];
  for(let j=0;j<nS;j++){if(j>0)acc+=p[j+29]-p[j-1];S[j]=lufs(acc/30)}
  return {integratedLUFS:+I.toFixed(2),relativeGateLUFS:+rel.toFixed(2),momentary:M,shortTerm:S,blockPower:p,hopSec:0.1};
}

/* ---------- Caractéristiques spectrales (STFT) ---------- */
export function onsetFeatures(mono){return features(mono)}
function features(mono){
  const N=Math.floor(mono.length/HOP)+1,nb=CFG.bands,win=new Float64Array(NFFT);
  for(let i=0;i<NFFT;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/NFFT);
  const edges=[];for(let b=0;b<=nb;b++)edges.push(CFG.fMin*(CFG.fMax/CFG.fMin)**(b/nb));
  const binOf=f=>Math.round(f*NFFT/SR),bandLo=[],bandHi=[];
  for(let b=0;b<nb;b++){let lo=binOf(edges[b]),hi=binOf(edges[b+1]);lo=Math.max(1,lo);hi=Math.max(hi,lo+1);bandLo.push(lo);bandHi.push(hi)}
  const k0=CFG.kickBins[0],k1=CFG.kickBins[1],s0=binOf(CFG.snareHz[0]),s1=binOf(CFG.snareHz[1]);
  const fft=makeFFT(NFFT),re=new Float64Array(NFFT),im=new Float64Array(NFFT);
  const logB=new Float32Array(N*nb),kick=new Float64Array(N),snare=new Float64Array(N),prev=new Float64Array(NFFT/2+1);
  for(let i=0;i<N;i++){
    const c=i*HOP-NFFT/2;
    for(let k=0;k<NFFT;k++){const idx=c+k;re[k]=(idx>=0&&idx<mono.length?mono[idx]:0)*win[k];im[k]=0}
    fft(re,im);
    let kf=0,sf=0;
    for(let k=1;k<=NFFT/2;k++){
      const lm=Math.log1p(30*Math.hypot(re[k],im[k])),d=lm-prev[k];prev[k]=lm;
      if(d>0){if(k>=k0&&k<=k1)kf+=d;else if(k>=s0&&k<=s1)sf+=d}
    }
    kick[i]=kf/(k1-k0+1);snare[i]=sf/(s1-s0+1);
    for(let b=0;b<nb;b++){let m=0;for(let k=bandLo[b];k<bandHi[b];k++)m+=Math.hypot(re[k],im[k]);logB[i*nb+b]=Math.log1p(30*m/(bandHi[b]-bandLo[b]))}
  }
  // onset large bande : flux par bande normalisé par sa moyenne
  const onset=new Float64Array(N),bm=new Float64Array(nb);
  for(let i=1;i<N;i++)for(let b=0;b<nb;b++)bm[b]+=Math.max(0,logB[i*nb+b]-logB[(i-1)*nb+b]);
  for(let b=0;b<nb;b++)bm[b]=bm[b]/N+1e-9;
  for(let i=1;i<N;i++){let s=0;for(let b=0;b<nb;b++)s+=Math.max(0,logB[i*nb+b]-logB[(i-1)*nb+b])/bm[b];onset[i]=s/nb}
  return {N,logB,kick,snare,onset,nb};
}
function prepOnset(o){
  const n=o.length,out=new Float64Array(n),w=Math.round(FPS);let acc=0;
  for(let i=0;i<n;i++){acc+=o[i];if(i>=2*w+1)acc-=o[i-2*w-1];const cnt=Math.min(i+1,2*w+1);out[i]=Math.max(0,o[i]-acc/cnt)}
  const sd=std(out)||1;for(let i=0;i<n;i++)out[i]/=sd;
  const cl=quantile(out,0.995)*1.5||1;for(let i=0;i<n;i++)out[i]=Math.min(out[i],cl);
  return out;
}

/* ---------- Tempo (autocorrélation, candidats d'octave) ---------- */
function acf(x){
  const n=x.length;let m=1;while(m<2*n)m<<=1;const fft=makeFFT(m),re=new Float64Array(m),im=new Float64Array(m),mu=mean(x);
  for(let i=0;i<n;i++)re[i]=x[i]-mu;fft(re,im);
  for(let i=0;i<m;i++){re[i]=re[i]*re[i]+im[i]*im[i];im[i]=0}
  fft(re,im);const out=new Float64Array(Math.min(n,Math.ceil(FPS*60/CFG.acfBpmRange[0]*4.2)));
  if(re[0]>1e-12)for(let i=0;i<out.length;i++)out[i]=(re[i]/re[0])*n/(n-i);
  return out;
}
const acAt=(ac,l)=>{if(l<1||l>=ac.length-1)return 0;const i=Math.floor(l),f=l-i;return ac[i]*(1-f)+ac[i+1]*f};
function tempoCandidates(onset){
  const ac=acf(onset),out=[];
  for(let bpm=CFG.acfBpmRange[0];bpm<=CFG.acfBpmRange[1];bpm+=0.1){const l=FPS*60/bpm;
    out.push({bpm:+bpm.toFixed(1),acf:acAt(ac,l),enh:acAt(ac,l)+0.5*acAt(ac,2*l)+0.25*acAt(ac,4*l)})}
  return out;
}
function bestPulse(cands){
  let best=null;for(const c of cands)if(c.bpm>=CFG.pulseBpmRange[0]&&c.bpm<CFG.pulseBpmRange[1]&&(!best||c.enh>best.enh))best=c;
  return best;
}

/* ---------- Suivi de pulsations par programmation dynamique (Ellis 2007) ---------- */
function dpPulses(onset,T,tight=CFG.dpTightness){
  const N=onset.length,sc=new Float64Array(N),bk=new Int32Array(N).fill(-1),lo=Math.max(1,Math.round(T/2)),hi=Math.round(2*T);
  const o=new Float64Array(N);for(let i=0;i<N;i++)o[i]=(onset[Math.max(0,i-1)]+2*onset[i]+onset[Math.min(N-1,i+1)])/4;
  for(let t=0;t<N;t++){let best=-Infinity,bi=-1;
    for(let d=lo;d<=hi;d++){const p=t-d;if(p<0)break;const c=sc[p]-tight*Math.log(d/T)**2;if(c>best){best=c;bi=p}}
    if(bi>=0&&best>0){sc[t]=o[t]+best;bk[t]=bi}else{sc[t]=o[t];bk[t]=-1}}
  let end=N-1,bs=-Infinity;for(let t=Math.max(0,N-Math.round(1.5*T)-1);t<N;t++)if(sc[t]>bs){bs=sc[t];end=t}
  const fr=[];for(let t=end;t>=0;t=bk[t]){fr.push(t);if(bk[t]<0)break}
  fr.reverse();
  // raffinement sous-trame (interpolation parabolique sur l'onset brut)
  return fr.map(t=>{const a=onset[Math.max(0,t-1)],b=onset[t],c=onset[Math.min(N-1,t+1)],den=a-2*b+c;return t+(den<0?clamp(0.5*(a-c)/den,-0.5,0.5):0)});
}
const frameTime=f=>f*HOP/SR;
function fitCurve(times,win=32){ // débit local par régression linéaire (secondes par pulsation)
  const n=times.length,curve=[];
  for(let s=0;s+8<=n;s+=Math.max(4,win>>2)){const e=Math.min(n,s+win);let sx=0,sy=0,sxx=0,sxy=0,m=e-s;
    for(let k=s;k<e;k++){sx+=k;sy+=times[k];sxx+=k*k;sxy+=k*times[k]}
    const slope=(m*sxy-sx*sy)/(m*sxx-sx*sx);curve.push({t:(times[s]+times[e-1])/2,bpm:60/slope})}
  return curve;
}

/* ---------- Structure métrique « backbeat » ---------- */
function z(a){const m=mean(a),s=std(a)||1;return a.map(v=>(v-m)/s)}
function pearson(x,y){const n=x.length,mx=mean(x),my=mean(y);let a=0,b=0,c=0;for(let i=0;i<n;i++){a+=(x[i]-mx)*(y[i]-my);b+=(x[i]-mx)**2;c+=(y[i]-my)**2}return b>1e-9&&c>1e-9?a/Math.sqrt(b*c):0}
function meterInference(pulseT,kickE,snareE,T,referenceBpm=null,pulseBpm=null){
  const n=pulseT.length,rad=Math.max(2,Math.round(CFG.hitWindowFrac*T)),K=[],S=[];
  const near=(env,t)=>{const c=Math.round(t*SR/HOP);let m=0;for(let i=Math.max(0,c-rad);i<=Math.min(env.length-1,c+rad);i++)if(env[i]>m)m=env[i];return m};
  for(const t of pulseT){K.push(near(kickE,t));S.push(near(snareE,t))}
  const kq=quantile(K,0.9)||1,sq=quantile(S,0.9)||1;for(let i=0;i<n;i++){K[i]/=kq;S[i]/=sq}
  // la caisse claire déborde dans la bande des graves : on retire de K la part expliquée par S (régression sur toutes les pulsations)
  {const mk=mean(K),ms=mean(S);let cv=0,vs=0;for(let i=0;i<n;i++){cv+=(K[i]-mk)*(S[i]-ms);vs+=(S[i]-ms)**2}const beta=vs>1e-9?Math.max(0,cv/vs):0;for(let i=0;i<n;i++)K[i]-=beta*S[i]}
  const res={};
  // gabarit : caisse claire sur les temps 2 et 4 de la mesure, rien ailleurs. B=8 : pas 2 et 6. B=4 : pas 1 et 3.
  for(const B of CFG.meter.candidates){
    const ps=new Array(B).fill(0),pk=new Array(B).fill(0),cn=new Array(B).fill(0);
    for(let i=0;i<n;i++){ps[i%B]+=S[i];pk[i%B]+=K[i];cn[i%B]++}
    const sP=ps.map((v,i)=>v/Math.max(1,cn[i])),kP=z(pk.map((v,i)=>v/Math.max(1,cn[i]))),snareAt=B===8?[2,6]:[1,3],scores=[];
    for(let r0=0;r0<B;r0++){const tpl=new Array(B).fill(0);for(const p of snareAt)tpl[(r0+p)%B]=1;scores.push(pearson(sP,tpl)+0.15*kP[r0])}
    const order=scores.map((v,i)=>[v,i]).sort((a,b)=>b[0]-a[0]);
    res[B]={start:order[0][1],score:order[0][0],margin:order[0][0]-order[1][0],sP:z(sP),kP,kRaw:pk.map((v,i)=>v/Math.max(1,cn[i]))};
  }
  const Bs=CFG.meter.candidates,localPick=Bs.reduce((a,b)=>res[b].score>res[a].score?b:a);
  const supported=Number.isFinite(referenceBpm)&&referenceBpm>=35&&referenceBpm<=240&&Number.isFinite(pulseBpm)?Bs.find(b=>Math.abs(pulseBpm*4/b/referenceBpm-1)<.035&&res[b].score>=.35&&res[b].score>=res[localPick].score-.25):null;
  const pick=supported??localPick,r=res[pick],other=Math.max(...Bs.filter(b=>b!==pick).map(b=>res[b].score));
  const confidence=clamp(0.5*clamp(r.score/0.9)+0.25*clamp(r.margin/0.4)+0.25*clamp(supported!=null?1:(r.score-other)/0.4));
  const kd=r.kRaw[r.start]-r.kRaw[(r.start+pick/2)%pick];
  return {pulsesPerBar:confidence>=CFG.meter.minConfidence?pick:null,start:r.start,halfBarAmbiguous:kd<CFG.meter.minKickDelta,kickDelta:+kd.toFixed(3),confidence:+confidence.toFixed(3),score8:+res[8].score.toFixed(2),score4:+res[4].score.toFixed(2),profileSnare:r.sP.map(v=>+v.toFixed(2)),profileKick:r.kP.map(v=>+v.toFixed(2))};
}

/* ---------- Fades et zone audible ---------- */
function fadeAnalysis(Mraw,hop,dur){
  const n=Mraw.length;if(n<20)return {audible:{start:0,end:dur},fadeIn:null,fadeOut:null,endType:'unknown',refLU:-23};
  // maintien de crête centré (±0,75 s) : le « momentary » d'un morceau percussif oscille de 10 à 20 LU entre deux coups
  const hw=Math.round(CFG.fade.holdSec/hop/2),M=new Float32Array(n);
  for(let i=0;i<n;i++){let m=-200;for(let j=Math.max(0,i-hw);j<=Math.min(n-1,i+hw);j++)if(Mraw[j]>m)m=Mraw[j];M[i]=m}
  const mid=Array.from(M.slice(Math.floor(n*0.2),Math.floor(n*0.8))),ref=median(mid);
  let a=0;while(a<n-1&&M[a]<ref-CFG.fade.audibleFloorLU)a++;
  let e=n-1;while(e>0&&M[e]<ref-CFG.fade.audibleFloorLU)e--;
  let f0=a;while(f0<n-1&&M[f0]<ref-CFG.fade.refLevelLU)f0++;
  let f1=n-1;while(f1>0&&M[f1]<ref-CFG.fade.refLevelLU)f1--;
  const t=i=>(i+1)*hop,audibleStart=a*hop,audibleEnd=Math.min(dur,t(e));
  const outLen=audibleEnd-t(f1),inLen=(f0)*hop-audibleStart;
  const fadeOut=outLen>=CFG.fade.minFadeSec&&ref-M[e]>=CFG.fade.minDepthLU?{start:+t(f1).toFixed(2),end:+audibleEnd.toFixed(2),depthLU:+(ref-M[e]).toFixed(1)}:null;
  const fadeIn=inLen>=CFG.fade.minFadeSec&&ref-M[a]>=CFG.fade.minDepthLU?{start:+audibleStart.toFixed(2),end:+(f0*hop).toFixed(2),depthLU:+(ref-M[a]).toFixed(1)}:null;
  const endType=fadeOut?'fade':outLen>=CFG.fade.minTailSec?'tail':'cut';
  return {audible:{start:+audibleStart.toFixed(2),end:+audibleEnd.toFixed(2)},fadeIn,fadeOut,endType,refLU:+ref.toFixed(2),endLen:+outLen.toFixed(2)};
}

/* ---------- Sections (matrice d'auto-similarité par mesure + nouveauté en damier) ---------- */
function sectionAnalysis(bars,F,blockPower,hopSec,fades){
  const nb=F.nb,nBar=bars.length-1;
  const vec=[],barLU=[];
  for(let b=0;b<nBar;b++){
    const f0=Math.max(0,Math.round(bars[b]*SR/HOP)),f1=Math.max(f0+1,Math.min(F.N,Math.round(bars[b+1]*SR/HOP))),v=new Float64Array(nb);
    for(let i=f0;i<f1;i++)for(let k=0;k<nb;k++)v[k]+=F.logB[i*nb+k];
    for(let k=0;k<nb;k++)v[k]/=(f1-f0);vec.push(v);
    const j0=Math.floor(bars[b]/hopSec),j1=Math.min(blockPower.length,Math.max(j0+1,Math.floor(bars[b+1]/hopSec)));let p=0;for(let j=j0;j<j1;j++)p+=blockPower[j];
    barLU.push(-0.691+10*Math.log10(Math.max(1e-12,p/Math.max(1,j1-j0))));
  }
  if(nBar<8)return {sections:[],novelty:[],barLU:barLU.map(v=>+v.toFixed(2))};
  const mu=new Float64Array(nb),sd=new Float64Array(nb);
  for(const v of vec)for(let k=0;k<nb;k++)mu[k]+=v[k]/nBar;
  for(const v of vec)for(let k=0;k<nb;k++)sd[k]+=(v[k]-mu[k])**2/nBar;
  const zv=vec.map(v=>Float64Array.from(v,(x,k)=>(x-mu[k])/(Math.sqrt(sd[k])||1)));
  const sim=(i,j)=>{let d=0,a=0,b=0;for(let k=0;k<nb;k++){d+=zv[i][k]*zv[j][k];a+=zv[i][k]**2;b+=zv[j][k]**2}return d/Math.sqrt(a*b+1e-9)};
  const S=Array.from({length:nBar},()=>new Float64Array(nBar));for(let i=0;i<nBar;i++)for(let j=i;j<nBar;j++){S[i][j]=S[j][i]=sim(i,j)}
  const w=CFG.sections.kernelBars,nov=new Float64Array(nBar);
  for(let i=1;i<nBar;i++){let acc=0,nrm=0;
    for(let a=-w;a<w;a++)for(let b=-w;b<w;b++){const x=i+a,y=i+b;if(x<0||y<0||x>=nBar||y>=nBar)continue;
      const g=Math.exp(-((a+0.5)**2+(b+0.5)**2)/(2*(w/2)**2)),sg=((a>=0)===(b>=0))?1:-1;acc+=sg*g*S[x][y];nrm+=g}
    nov[i]=Math.max(0,acc/(nrm||1))}
  const th=mean(nov)+CFG.sections.threshSigma*std(nov),peaks=[];
  for(let i=1;i<nBar-1;i++)if(nov[i]>=th&&nov[i]>=nov[i-1]&&nov[i]>=nov[i+1])peaks.push(i);
  const bounds=[0];for(const p of peaks)if(p-bounds[bounds.length-1]>=CFG.sections.minGapBars)bounds.push(p);
  if(nBar-bounds[bounds.length-1]<CFG.sections.minGapBars&&bounds.length>1)bounds.pop();
  bounds.push(nBar);
  const sections=[];
  for(let s=0;s+1<bounds.length;s++){const b0=bounds[s],b1=bounds[s+1],v=new Float64Array(nb);
    for(let b=b0;b<b1;b++)for(let k=0;k<nb;k++)v[k]+=zv[b][k]/(b1-b0);
    sections.push({startBar:b0,endBar:b1,start:+bars[b0].toFixed(3),end:+bars[b1].toFixed(3),bars:b1-b0,lufs:+mean(barLU.slice(b0,b1)).toFixed(2),boundaryStrength:+nov[b0].toFixed(3),_v:v,repeatGroup:-1})}
  let g=0;const cosv=(a,b)=>{let d=0,x=0,y=0;for(let k=0;k<nb;k++){d+=a[k]*b[k];x+=a[k]**2;y+=b[k]**2}return d/Math.sqrt(x*y+1e-9)};
  for(const s of sections){if(s.repeatGroup>=0)continue;s.repeatGroup=g;for(const t of sections)if(t.repeatGroup<0&&cosv(s._v,t._v)>0.8)t.repeatGroup=g;g++}
  sections.forEach(s=>delete s._v);
  return {sections:classifyEdgeSections(sections,barLU,fades),novelty:Array.from(nov,v=>+v.toFixed(3)),barLU:barLU.map(v=>+v.toFixed(2))};
}

// Indices relatifs au titre. Une section calme ou un fondu seul ne suffit pas
// à identifier avec certitude une intro ou un outro.
export function classifyEdgeSections(sections,barLU,{fadeIn,fadeOut}={}){
  if(!Array.isArray(sections)||!sections.length)return [];
  const result=sections.map(s=>({...s,label:'unknown',roleConfidence:0}));
  if(result.length<2||!barLU?.length)return result;
  for(const [idx,role,fade] of [[0,'intro?',fadeIn],[result.length-1,'outro?',fadeOut]]){
    const s=result[idx],first=idx===0;
    const others=result.filter((_,i)=>i!==idx);
    // Une section répétée dans le corps du titre ressemble davantage à un
    // couplet ou un refrain. Le niveau du corps est mesuré sans la section testée.
    const repeated=s.repeatGroup!=null&&s.repeatGroup>=0&&others.some(q=>q.repeatGroup===s.repeatGroup);
    const body=median(others.map(q=>q.lufs).filter(Number.isFinite));
    if(!Number.isFinite(s.lufs)||!others.some(q=>Number.isFinite(q.lufs)))continue;
    const levels=barLU.slice(Math.max(0,s.startBar),s.endBar).filter(Number.isFinite);
    if(levels.length<2)continue;
    const span=Math.min(3,Math.max(1,Math.floor(levels.length/2)));
    const slope=first?mean(levels.slice(-span))-mean(levels.slice(0,span)):
      mean(levels.slice(0,span))-mean(levels.slice(-span));
    const boundary=first?result[1].boundaryStrength:s.boundaryStrength;
    const overlap=fade&&Number.isFinite(fade.start)&&Number.isFinite(fade.end)&&fade.end>fade.start
      ?clamp((Math.min(s.end,fade.end)-Math.max(s.start,fade.start))/(fade.end-fade.start)):0;
    const quiet=clamp((body-s.lufs)/5),trend=clamp(slope/4);
    const boundaryEvidence=clamp((boundary||0)/0.35);
    // Une courte section unique, séparée d'un corps qui se répète, peut
    // être une intro ou un outro même si son niveau reste constant.
    const bodyGroups=new Set(others.filter(q=>q.repeatGroup>=0&&
      others.some(r=>r!==q&&r.repeatGroup===q.repeatGroup)).map(q=>q.repeatGroup));
    const shortEdge=levels.length<=Math.max(8,0.75*median(others.map(q=>q.bars||0)))&&
      levels.length<=0.25*barLU.length;
    const structure=(!repeated&&shortEdge&&bodyGroups.size>0)?0.26*boundaryEvidence:0;
    let confidence=0.42*quiet+0.18*trend+0.18*boundaryEvidence+
      0.22*overlap+(repeated?0:0.12)+structure;
    if(repeated)confidence-=0.12;
    if(levels.length>32&&levels.length>barLU.length*0.35)confidence*=0.75;
    s.roleConfidence=+clamp(confidence).toFixed(3);
    if(s.roleConfidence>=0.55)s.label=role;
  }
  return result;
}

// Repères locaux relatifs au titre. Le grave spectral ne permet pas de distinguer
// une basse d’une grosse caisse. Aucune séparation de pistes dans cette analyse.
function measureActivity(bars,F,onset,sec){
  const n=sec.barLU.length,attacks=[],lows=[],spectrum=[],round=x=>+clamp(x).toFixed(3);
  if(!n)return {activity:[],lowActivity:[],phraseStrength:[]};
  const reference=quantile(onset,0.98),level=quantile(sec.barLU,0.85);
  const lowBands=Math.max(1,Math.floor(F.nb*Math.log(150/CFG.fMin)/Math.log(CFG.fMax/CFG.fMin)));
  for(let b=0;b<n;b++){
    const start=Math.max(0,Math.round(bars[b]*FPS)),end=Math.min(F.N,Math.round(bars[b+1]*FPS));
    let power=0,count=0,last=-Infinity;const bands=new Float64Array(F.nb);
    for(let i=start;i<end;i++){
      if(reference>0&&i>0&&i+1<F.N&&i-last>=0.06*FPS&&onset[i]>0.5*reference&&
          onset[i]>onset[i-1]&&onset[i]>=onset[i+1]){
        count+=clamp(onset[i]/reference);last=i;
      }
      for(let k=0;k<F.nb;k++){const p=Math.expm1(F.logB[i*F.nb+k])**2;bands[k]+=p;if(k<lowBands)power+=p;}
    }
    const frames=Math.max(1,end-start);
    const total=bands.reduce((a,b)=>a+b,0);spectrum.push(total>0?Array.from(bands,v=>+(v/total).toFixed(5)):null);
    attacks.push(count*FPS/frames);
    lows.push(Math.sqrt(power/frames));
  }
  const paceRef=Math.max(1,quantile(attacks,0.9)),lowRef=Math.max(1e-6,quantile(lows,0.9));
  const energy=sec.barLU.map(lu=>clamp((lu+70)/20)*clamp(1+(lu-level)/24));
  const activity=attacks.map((v,b)=>round(energy[b]*(0.35+0.65*clamp(v/paceRef))));
  const lowActivity=lows.map((v,b)=>round(clamp((sec.barLU[b]+70)/20)*v/lowRef));
  const phraseStrength=phraseBoundaries(sec,activity,lowActivity);
  return {activity,lowActivity,phraseStrength,spectrum};
}

// Compare deux mesures de part et d’autre de la frontière et retient les
// maxima locaux. Un silence ou une grille régulière seuls ne créent pas de phrase.
export function phraseBoundaries(sec,activity,lowActivity){
  const levels=sec.barLU,n=levels.length,starts=new Set(sec.sections.map(s=>s.startBar));
  const raw=levels.map((lu,b)=>{
    if(!b)return 0;
    const change=xs=>Math.abs(mean(xs.slice(Math.max(0,b-2),b))-mean(xs.slice(b,b+2)));
    const shape=clamp((sec.novelty[b]||0)/0.45);
    const contrast=0.4*clamp(change(levels)/8)+0.35*change(activity)+0.25*change(lowActivity);
    const audible=clamp((Math.max(lu,levels[b-1])+70)/20);
    return audible*clamp(0.5*shape+0.75*contrast+(starts.has(b)?0.18*shape:0));
  });
  return raw.map((v,b)=>v>=0.18&&v>=raw[b-1]&&v>(raw[b+1]||0)?+v.toFixed(3):0);
}

/* ---------- API ---------- */

/* ---------- Tonalité (chroma accordé + profils de Krumhansl-Kessler et Temperley) : estimation globale, jamais utilisée pour transposer ---------- */
const KK_MAJ=[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],KK_MIN=[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
const TP_MAJ=[0.748,0.060,0.488,0.082,0.670,0.460,0.096,0.715,0.104,0.366,0.057,0.400],TP_MIN=[0.712,0.084,0.474,0.618,0.049,0.460,0.105,0.747,0.404,0.067,0.133,0.330]; // Temperley (Kostka-Payne)
const NOTES_FR=['Do','Do♯','Ré','Mi♭','Mi','Fa','Fa♯','Sol','La♭','La','Si♭','Si'];
export const camelotOf=(pc,minor)=>{const rel=minor?(pc+3)%12:pc;return (((rel*7)+7)%12+1)+(minor?'A':'B')};
export function keyOf(mono,bars=[],localChroma=null){
  // 1) pics spectraux interpolés (fenêtre 4096 à 22 050 Hz, 40 Hz – 3,5 kHz : les basses portent souvent la tonique en rap) ; 2) accordage estimé (beaucoup de samples ne sont pas en La 440) ;
  // 3) chroma pondéré (chaque pic réparti sur les deux demi-tons voisins, sous-harmoniques 2 à 4 ajoutées) ; 4) profils Krumhansl-Kessler et Temperley combinés.
  const N=4096,hop=2048,fft=makeFFT(N),re=new Float64Array(N),im=new Float64Array(N),win=new Float64Array(N);
  for(let i=0;i<N;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/N);
  const k0=Math.ceil(40*N/SR),k1=Math.floor(3500*N/SR),peaks=[],frameBars=[];let frames=0,bar=-1;
  for(let st=0;st+N<=mono.length;st+=hop){
    let e=0;for(let i=0;i<N;i++){const v=mono[st+i]*win[i];re[i]=v;im[i]=0;e+=v*v}
    if(e<1e-6)continue;
    fft(re,im);
    const mag=new Float64Array(k1+2);let mx=0;for(let k=k0-1;k<=k1+1;k++){mag[k]=Math.hypot(re[k],im[k]);if(mag[k]>mx)mx=mag[k]}
    const fr=[];
    for(let k=k0;k<=k1;k++){const m=mag[k];if(m>mag[k-1]&&m>=mag[k+1]&&m>mx*0.03){
      const a=Math.log(mag[k-1]+1e-12),b=Math.log(m),c=Math.log(mag[k+1]+1e-12),d=0.5*(a-c)/(a-2*b+c||1e-12);
      fr.push((k+clamp(d,-0.5,0.5))*SR/N,Math.log(m/(mx*0.03)))}}
    while(bar+1<bars.length&&bars[bar+1]<=(st+N/2)/SR)bar++;
    peaks.push(Float32Array.from(fr));frameBars.push(bar);frames++;
  }
  if(!frames)return null;
  // accordage : écart moyen (circulaire) des pics au demi-ton tempéré le plus proche
  let cx=0,cy=0;for(const fr of peaks)for(let i=0;i<fr.length;i+=2){const m=12*Math.log2(fr[i]/440),ph=2*Math.PI*(m-Math.round(m));cx+=fr[i+1]*Math.cos(ph);cy+=fr[i+1]*Math.sin(ph)}
  const tune=Math.atan2(cy,cx)/(2*Math.PI); // en demi-tons, entre −0,5 et 0,5
  const chroma=new Float64Array(12);
  const barChroma=bars.map(()=>new Float64Array(12));
  for(let pi=0;pi<peaks.length;pi++){const fr=peaks[pi],f=new Float64Array(12);let sum=0;
    for(let i=0;i<fr.length;i+=2){
      for(const [h,wh] of [[1,1],[2,0.6],[3,0.36],[4,0.22]]){
        const m=12*Math.log2(fr[i]/h/440)-tune+69,base=Math.floor(m),q=m-base,w=fr[i+1]*wh;
        if(fr[i]/h<38)continue;
        const c0=((base%12)+12)%12,c1=(c0+1)%12,w0=Math.cos(q*Math.PI/2)**2;f[c0]+=w*w0;f[c1]+=w*(1-w0);sum+=w}}
    if(sum>0){let mf=0;for(let c=0;c<12;c++)if(f[c]>mf)mf=f[c];for(let c=0;c<12;c++){chroma[c]+=f[c]/mf;if(frameBars[pi]>=0)barChroma[frameBars[pi]][c]+=f[c]/mf}}}
  if(localChroma)for(const row of barChroma){const total=row.reduce((a,b)=>a+b,0);localChroma.push(total>0?Array.from(row,v=>+(v/total).toFixed(5)):null)}
  const cs=Array.from(chroma,v=>v/frames),corr=(a,b)=>{const ma=mean(a),mb=mean(b);let x=0,y=0,z=0;for(let i=0;i<12;i++){x+=(a[i]-ma)*(b[i]-mb);y+=(a[i]-ma)**2;z+=(b[i]-mb)**2}return y>0&&z>0?x/Math.sqrt(y*z):0};
  const rot=(p,pc)=>p.map((_,i)=>p[(i-pc+12)%12]);
  const sc=[];for(let pc=0;pc<12;pc++)for(const minor of [false,true]){
    const r=0.5*corr(cs,rot(minor?KK_MIN:KK_MAJ,pc))+0.5*corr(cs,rot(minor?TP_MIN:TP_MAJ,pc));sc.push({pc,minor,r})}
  sc.sort((a,b)=>b.r-a.r);const b0=sc[0],b1=sc.find(x=>x.pc!==b0.pc||x.minor!==b0.minor);
  // confiance : corrélation absolue du meilleur profil ET écart avec le concurrent le plus proche (hors relative et voisines directes, qui se confondent facilement)
  const rival=sc.find(x=>!(x.pc===b0.pc&&x.minor===b0.minor)&&!(x.minor!==b0.minor&&(x.pc===(b0.minor?(b0.pc+3)%12:(b0.pc+9)%12)))&&!((x.pc-b0.pc+12)%12===7||(x.pc-b0.pc+12)%12===5)&&x.minor===b0.minor)||b1;
  const conf=clamp(0.6*clamp((b0.r-0.45)/0.4)+0.4*clamp((b0.r-rival.r)/0.15));
  return {pc:b0.pc,minor:b0.minor,name:NOTES_FR[b0.pc]+(b0.minor?' min.':' maj.'),camelot:camelotOf(b0.pc,b0.minor),corr:+b0.r.toFixed(3),conf:+conf.toFixed(2),tuningCents:Math.round(tune*100),second:{name:NOTES_FR[b1.pc]+(b1.minor?' min.':' maj.'),corr:+b1.r.toFixed(3)}};
}
// Une seule grille : les débuts de mesure doivent être des temps du même
// tableau. Auparavant seules les mesures étaient extrapolées en arrière,
// laissant l'intro sans temps correspondant ; GrandMix pouvait choisir la
// bonne mesure mais indexer la mauvaise pulsation au moment d'étirer B.
export function completeBeatGrid(pulses,ppb,mStart,pulsePeriod){
  const beats=[],downbeats=[];
  const step=ppb/4;
  if(!Array.isArray(pulses)||!pulses.length||!Number.isInteger(step)||step<1||!Number.isInteger(mStart))return {beats,downbeats,extrapolatedBeats:0};
  const first=((mStart%step)+step)%step;
  const isDown=i=>((i-mStart)%ppb+ppb)%ppb===0;
  let extrapolatedBeats=0;
  const period=pulsePeriod*step,t0=pulses[first];
  if(Number.isFinite(t0)&&Number.isFinite(period)&&period>0){
    // Calcul par multiples entiers pour éviter la dérive due aux arrondis.
    const n=Math.floor((t0+1e-8)/period);
    for(let k=n;k>0;k--){
      const t=+(Math.max(0,t0-k*period)).toFixed(4);
      beats.push(t);if(isDown(first-k*step))downbeats.push(t);
      extrapolatedBeats++;
    }
  }
  for(let i=first;i<pulses.length;i+=step){
    const t=+pulses[i].toFixed(4);
    if(!Number.isFinite(t)||t<0||t<=(beats.at(-1)??-1))continue;
    beats.push(t);if(isDown(i))downbeats.push(t);
  }
  return {beats,downbeats,extrapolatedBeats};
}

export function analyseTrack({L,R,sampleRate=SR,id=null,referenceBpm=null}){
  if(sampleRate!==SR)throw new Error('analyseTrack attend 22050 Hz (voir en-tête)');
  const dur=L.length/SR,mono=new Float32Array(L.length);for(let i=0;i<L.length;i++)mono[i]=0.5*(L[i]+R[i]);
  const loud=loudness(L,R,SR),F=features(mono),onset=prepOnset(F.onset);
  const fades=fadeAnalysis(loud.momentary,0.1,dur);
  const cands=tempoCandidates(onset);
  // candidat -> vérificateur : plusieurs pulsations plausibles (pics d'ACF et leurs octaves) sont suivies par programmation dynamique ;
  // on garde celle qui donne la grille la plus régulière ET la structure de mesure la plus nette (caisse claire sur 2 et 4).
  // Combine the full-band onset evidence with low-frequency and snare envelopes.
  // Local maxima, rather than many adjacent grid points, represent distinct hypotheses.
  const kickCands=tempoCandidates(prepOnset(F.kick)),snareCands=tempoCandidates(prepOnset(F.snare));
  const nearestPeaks=(arr)=>arr.filter((c,i)=>i===0||i===arr.length-1||(c.enh>=arr[i-1].enh&&c.enh>arr[i+1].enh)).sort((x,y)=>y.enh-x.enh).slice(0,5);
  const peaks=[...nearestPeaks(cands),...nearestPeaks(kickCands).slice(0,3),...nearestPeaks(snareCands).slice(0,3)];
  const evidence=cands.map((c,i)=>0.70*c.enh+0.20*kickCands[i].enh+0.10*snareCands[i].enh);
  const pulseCands=[];for(const p of peaks)for(const m of [1,0.5,2]){const bpm=p.bpm*m;if(bpm>=CFG.pulseBpmRange[0]&&bpm<CFG.pulseBpmRange[1]&&!pulseCands.some(x=>Math.abs(x/bpm-1)<0.03))pulseCands.push(bpm)}
  if(!pulseCands.length)pulseCands.push(120);
  // Cap the number of costly dynamic-programming trials, keeping the strongest evidence.
  const acfAt=bpm=>evidence[Math.max(0,Math.min(evidence.length-1,Math.round((bpm-CFG.acfBpmRange[0])*10)))];
  pulseCands.sort((a,b)=>acfAt(b)-acfAt(a));pulseCands.splice(12);
  if(Number.isFinite(referenceBpm)&&referenceBpm>=35&&referenceBpm<=240)for(const m of [1,2,.5]){const v=referenceBpm*m;if(v>=55&&v<230&&!pulseCands.some(x=>Math.abs(x/v-1)<.01))pulseCands.push(v)}
  const maxEnh=Math.max(1e-9,...evidence);
  const onsetRef=quantile(onset,0.98);
  const events=[];let last=-Infinity;
  for(let i=1;i<onset.length-1;i++)if(onset[i]>=onsetRef*0.65&&onset[i]>onset[i-1]&&onset[i]>=onset[i+1]){
    if(i-last<FPS*0.055){if(onset[i]>onset[last]){events[events.length-1]=i;last=i}}else{events.push(i);last=i}
  }
  const pulseEvidence=(pulses,T)=>{
    if(!onsetRef||!pulses.length)return 0;
    const rad=Math.max(2,Math.round(T*0.10));let s=0;
    for(const t of pulses){const c=Math.round(t*FPS);let peak=0;for(let i=Math.max(0,c-rad);i<=Math.min(onset.length-1,c+rad);i++)peak=Math.max(peak,onset[i]);s+=clamp(peak/onsetRef)}
    const precision=s/pulses.length;let hit=0,j=0;
    for(const ev of events){while(j+1<pulses.length&&Math.abs(pulses[j+1]*FPS-ev)<Math.abs(pulses[j]*FPS-ev))j++;if(Math.abs(pulses[j]*FPS-ev)<=rad)hit++}
    const recall=hit/Math.max(1,events.length);
    return 2*precision*recall/Math.max(1e-9,precision+recall);
  };
  const trial=bpm=>{
    let T=FPS*60/bpm,fr=dpPulses(onset,T);const mi0=median(fr.slice(1).map((v,i)=>v-fr[i]));if(mi0>0){T=mi0;fr=dpPulses(onset,T)}
    const pulses=fr.map(frameTime),ints=pulses.slice(1).map((v,i)=>v-pulses[i]),rough=median(ints)||60/bpm;
    const hit=ints.filter(v=>Math.abs(v/rough-1)<0.15).length/Math.max(1,ints.length),curve=fitCurve(pulses),curveRates=curve.map(c=>c.bpm).filter(v=>Number.isFinite(v)&&v>0),cv=curveRates.length?std(curveRates)/(mean(curveRates)||1):1;
    // Multi-pulse regression avoids ±one frame quantization of a single beat interval.
    let mi=curveRates.length?60/median(curveRates):rough;
    // Sur une grille stable, confirmer la pente sur de longs intervalles répartis dans le titre.
    if(cv<0.008&&pulses.length>=32){
      const span=Math.min(96,Math.floor(pulses.length/2)),periods=[];
      for(let j=span;j<pulses.length;j++){
        const step=(pulses[j]-pulses[j-span])/span;
        if(Math.abs(step/mi-1)<0.01)periods.push(step);
      }
      if(periods.length>=(pulses.length-span)*0.75)mi=0.75*mi+0.25*median(periods);
    }
    const meter=meterInference(pulses,F.kick,F.snare,T,referenceBpm,60/mi);
    const support=clamp(acfAt(60/mi)/maxEnh);
    const observed=pulseEvidence(pulses,T);
    const score=0.10*hit+0.10*clamp(1-cv*20)+0.18*meter.confidence+0.32*support+0.30*observed;
    return {bpm,pulses,mi,hit,curve,cv,meter,T,score,support,observed};
  };
  const trials0=pulseCands.map(trial).sort((x,y)=>y.score-x.score),trials=[];
  for(const t of trials0)if(!trials.some(u=>Math.abs(u.mi/t.mi-1)<0.01&&u.meter.pulsesPerBar===t.meter.pulsesPerBar))trials.push(t);
  const best=selectTempoConsensus(trials,referenceBpm),octRel=(a,b)=>[0.25,0.5,1,2,4].some(m=>Math.abs(a/b/m-1)<0.03),alt=trials.find(t=>!octRel(60/t.mi,60/best.mi));
  const {pulses,mi,hit,curve,cv,meter,T}=best,pulseBpm=60/mi;
  const ppb=meter.pulsesPerBar,beatEvery=ppb?ppb/4:1;
  // contrôle du temps fort : en 4 temps, le kick doit dominer le temps 1 et la caisse claire / le clap les temps 2 et 4.
  // Si la grille place le clap sur 1 et 3 (mesure décalée d'un ou plusieurs temps), le début de mesure est déplacé.
  let mStart=meter.start,dbShift=0;
  if(ppb&&ppb%4===0){
    const K=[0,0,0,0],S=[0,0,0,0];
    for(let i=meter.start;i<pulses.length;i+=beatEvery){const q=((i-meter.start)/beatEvery)%4,k=Math.round(pulses[i]*FPS);let mk=0,ms=0;for(let d=-3;d<=3;d++){mk=Math.max(mk,F.kick[k+d]||0);ms=Math.max(ms,F.snare[k+d]||0)}K[q]+=mk;S[q]+=ms}
    const nk=K.map(v=>v/(Math.max(...K)||1)),ns=S.map(v=>v/(Math.max(...S)||1)),sc=q=>nk[q]+0.5*(ns[(q+1)%4]+ns[(q+3)%4])-0.5*(ns[q]+ns[(q+2)%4]);
    let bq=0;for(let q=1;q<4;q++)if(sc(q)>sc(bq))bq=q;
    if(bq&&sc(bq)-sc(0)>0.3){mStart=meter.start+bq*beatEvery;dbShift=bq}
  }
  const {beats,downbeats,extrapolatedBeats}=completeBeatGrid(pulses,ppb,mStart,mi);
  const beatBpm=ppb?pulseBpm*4/ppb*1:pulseBpm,bars=downbeats.slice();
  if(ppb&&bars.length)bars.push(+(bars[bars.length-1]+mi*ppb).toFixed(4));
  const sec=ppb?sectionAnalysis(bars,F,loud.blockPower,loud.hopSec,fades):{sections:[],novelty:[],barLU:[]};
  const local=measureActivity(bars,F,onset,sec);
  // points de mix
  const fullEnd=fades.fadeOut?fades.fadeOut.start:fades.audible.end,exits=[],entries=[],nB=bars.length-1;
  const nvMax=Math.max(...sec.novelty,1e-6);
  for(let b=1;b<nB;b++){const t=bars[b];if(!ppb)break;
    const nv=sec.novelty[b]||0,anchor=local.phraseStrength[b]||0;
    const aln=Math.max(anchor,b%8===0?1:(b%4===0?0.5:0));
    const boundary=anchor>=0.4?'changement musical détecté':b%8===0?'cycle de 8 mesures':b%4===0?'cycle de 4 mesures':'début de mesure';
    if(t>=CFG.mix.exitMinFrac*dur&&t<=fades.audible.end-2*mi*ppb){
      const beforeFade=t<=fullEnd;
      exits.push({time:t,bar:b,barsBefore:b,beforeFadeOut:beforeFade,score:+(0.45*nv/nvMax+0.3*aln+0.25*(beforeFade?1:0)).toFixed(3),reasons:[boundary,beforeFade?'niveau plein':'dans le fade-out']});
    }
    if(t<=CFG.mix.entryMaxFrac*dur&&t>=fades.audible.start-0.01){
      entries.push({time:t,bar:b,barsAvailable:nB-b,score:+(0.45*nv/nvMax+0.3*aln+0.25*(1-t/(CFG.mix.entryMaxFrac*dur))).toFixed(3),reasons:[boundary]});
    }
  }
  if(ppb&&bars.length){entries.push({time:bars[0],bar:0,barsAvailable:nB,score:0.5,reasons:['première mesure']})}
  const top=(a)=>a.sort((x,y)=>y.score-x.score).slice(0,CFG.mix.maxCandidates);
  const octave=[0.5,1,2].map(m=>({bpm:+(beatBpm*m).toFixed(2),factor:m}));
  const margin=best.score-(alt?alt.score:0);
  // A regular grid alone is not proof: require rhythmic evidence and clear separation
  // from competing non-octave hypotheses. Octave ambiguity is reported separately.
  const beatOf=t=>60/t.mi*(t.meter.pulsesPerBar?4/t.meter.pulsesPerBar:1);
  const octaveRival=trials.find(t=>t!==best&&Math.abs(beatOf(t)/beatBpm-1)>0.03&&octRel(beatOf(t),beatBpm));
  const octaveMargin=octaveRival?best.score-octaveRival.score:1;
  const conf=clamp(Math.min(clamp(maxEnh/0.55),0.20*hit+0.15*clamp(1-cv*20)+0.20*meter.confidence+0.25*best.observed+0.20*clamp(margin/0.2)));
  const tempoStatus=events.length<3||maxEnh<0.08?'unknown':conf>=0.76&&octaveMargin>=0.08&&cv<0.015?'stable':cv>=0.015&&conf>=0.55?'variable':'uncertain';
  const chroma=[],key=keyOf(mono,bars,chroma);
  const analysis={
    version:'v9-tempo13',id,durationSec:+dur.toFixed(3),
    audible:fades.audible,fadeIn:fades.fadeIn,fadeOut:fades.fadeOut,endType:fades.endType,endLenSec:fades.endLen,
    loudness:{integratedLUFS:loud.integratedLUFS,relativeGateLUFS:loud.relativeGateLUFS,refMomentaryLUFS:fades.refLU,
      momentary:Array.from(loud.momentary,v=>+v.toFixed(1)),hopSec:0.1},
    grid:{source:'dsp',pulses:pulses.map(v=>+v.toFixed(4)),pulseBPM:+pulseBpm.toFixed(3),pulsesPerBar:ppb,beatBPM:+beatBpm.toFixed(3),
      beats,downbeats,extrapolatedBeats,downbeatShift:dbShift,tempoCurve:curve.map(c=>({t:+c.t.toFixed(2),bpm:+(c.bpm*(ppb?4/ppb:1)).toFixed(2)})),stabilityCV:+cv.toFixed(5),hitRate:+hit.toFixed(3),
      tempoMargin:+(best.score-(alt?alt.score:0)).toFixed(3),tempoAltPulseBPM:alt?+(60/alt.mi).toFixed(2):null,octaveCandidates:octave,trials:trials.map(t=>({pulseBPM:+(60/t.mi).toFixed(2),hit:+t.hit.toFixed(3),cv:+t.cv.toFixed(4),meterConf:t.meter.confidence,acfSupport:+t.support.toFixed(2),ppb:t.meter.pulsesPerBar,score:+t.score.toFixed(3)})),acfTop:cands.slice().sort((a,b)=>b.acf-a.acf).filter((c,i,all)=>all.every((d,j)=>j>=i||Math.abs(d.bpm-c.bpm)>3||d.acf<c.acf)).slice(0,5),
      meter,confidence:+conf.toFixed(3),tempoStatus,octaveMargin:+octaveMargin.toFixed(3),observedPulseRate:+best.observed.toFixed(3)},
    perBar:{barLUFS:sec.barLU,...local,chroma},
    sections:sec.sections,novelty:sec.novelty,
    mixPoints:{exits:top(exits),entries:top(entries)},
    key,stems:{status:'none'},profile:{percussive:null,gridStable:cv<0.01&&hit>0.9,speech:false,liveLike:cv>=0.01}
  };
  analysis.structure=detectMusicStructure(analysis);
  return analysis;
}


// Choose a complete locally measured grid, never multiply displayed BPM alone.
export function selectTempoConsensus(trials,referenceBpm){
 const valid=trials.filter(t=>Number.isFinite(t.mi)&&t.mi>0&&Number.isFinite(60/t.mi)&&Number.isFinite(t.score)&&t.meter);
 const initial=valid.reduce((top,t)=>!top||t.score>top.score?t:top,null);if(!initial)return initial;
 // Prefer an independently supported octave over an unstable near tie.
 const stable=valid.filter(t=>t.meter.pulsesPerBar&&t.hit>=.9&&t.cv<=.025&&
   t.score>=initial.score-.035&&t.observed>=initial.observed+.08&&
   t.meter.confidence>=initial.meter.confidence&&
   [.5,2].some(k=>Math.abs(t.mi/initial.mi*k-1)<.025))
   .sort((a,b)=>b.score-a.score)[0];
 const best=selectLocalOctave(valid,stable||initial);if(!Number.isFinite(referenceBpm)||referenceBpm<35||referenceBpm>240)return best;
 const bpm=t=>60/t.mi*(t.meter.pulsesPerBar?4/t.meter.pulsesPerBar:1);
 const gap=Math.abs(bpm(best)/referenceBpm-1);
 if(gap<.035)return best;
 const octave=[.5,2].some(f=>Math.abs(bpm(best)*f/referenceBpm-1)<.035);
 const margin=octave?.22:.04;
 return valid.filter(t=>t.meter.pulsesPerBar&&
   (!Number.isFinite(best.observed)||Number.isFinite(t.observed))&&
   (!Number.isFinite(best.cv)||Number.isFinite(t.cv))&&
   (!Number.isFinite(t.cv)||t.cv<=.09)&&
   (!Number.isFinite(t.observed)||!Number.isFinite(best.observed)||t.observed>=Math.max(0,best.observed-(octave?.12:.08)))&&Math.abs(bpm(t)/referenceBpm-1)<.035&&t.score>=best.score-margin&&t.hit>=(octave?.65:.85)&&(!Number.isFinite(t.cv)||!Number.isFinite(best.cv)||t.cv<=Math.max(.06,best.cv*1.5))).sort((a,b)=>b.score-a.score)[0]||best;
}

// Resolve extreme octave ambiguity only using an independently measured complete grid.
export function selectLocalOctave(trials,best){
 const bpm=t=>60/t.mi*(t.meter.pulsesPerBar?4/t.meter.pulsesPerBar:1);
 const b=bpm(best);if(b>=65&&b<=185)return best;
 if(!Number.isFinite(best.observed)||!Number.isFinite(best.meter.confidence))return best;
 return trials.filter(t=>t!==best&&t.meter.pulsesPerBar&&bpm(t)>=65&&bpm(t)<=185&&[.5,2,4].some(f=>Math.abs(b*f/bpm(t)-1)<.035)&&t.score>=best.score-.06&&t.hit>=.8&&t.observed>=best.observed-.025&&t.meter.confidence>=Math.max(.5,best.meter.confidence+.05)&&Number.isFinite(t.cv)&&t.cv<=Math.max(.025,best.cv*1.25)).sort((a,b)=>b.score-a.score)[0]||best;
}

import {makeFFT} from './analysis.js?v=2612292400';
/* Ondes — traitements audio du worker, identiques sur tous les navigateurs (aucun nœud WebAudio automatisé) :
   étirement WSOLA avec verrouillage des attaques, filtres à variable d'état, platines A/B, limiteur à anticipation. Aucun Math.random. */
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

/* ---------- Attaques fortes (kick, clap, caisse claire) ----------
 Blocs de ~3 ms ; montée d'énergie (large bande et dérivée, qui accentue les aigus) d'au moins 6 dB sur la moyenne des 24 ms précédentes,
 bloc à moins de 18 dB du maximum local (2 s). Écart minimal 90 ms : les roulements de charleston ne sont pas retenus. */
export function strongOnsets(L,R,sr){
  const B=Math.max(32,Math.round(0.003*sr)),nb=Math.floor(L.length/B),e0=new Float64Array(nb),e1=new Float64Array(nb);
  let prev=0;
  for(let b=0;b<nb;b++){let s0=0,s1=0;for(let i=b*B;i<(b+1)*B;i++){const x=0.5*(L[i]+R[i]);s0+=x*x;const d=x-prev;s1+=d*d;prev=x}e0[b]=s0/B+1e-12;e1[b]=s1/B+1e-12}
  const W=Math.round(2/(B/sr)),loc=new Float64Array(nb);
  { // maximum local sur ±1 s (par blocs de W/2, approximation suffisante)
    const h=Math.max(1,W>>1),nc=Math.ceil(nb/h),cm=new Float64Array(nc);
    for(let c=0;c<nc;c++){let m=0;for(let b=c*h;b<Math.min(nb,(c+1)*h);b++)if(e0[b]>m)m=e0[b];cm[c]=m}
    for(let b=0;b<nb;b++){const c=(b/h)|0;loc[b]=Math.max(cm[c],c>0?cm[c-1]:0,c+1<nc?cm[c+1]:0)}
  }
  const out=[],strength=[],minGap=Math.round(0.09*sr/B);let last=-1e9;
  for(let b=8;b<nb;b++){
    let m0=0,m1=0;for(let k=b-8;k<b;k++){m0+=e0[k];m1+=e1[k]}m0/=8;m1/=8;
    const rise=Math.max(10*Math.log10(e0[b]/m0),10*Math.log10(e1[b]/m1));
    if(rise>=6&&10*Math.log10(e0[b]/loc[b])>-18){
      if(b-last>=minGap){out.push(b*B);strength.push(rise);last=b}
      else if(rise>strength[strength.length-1]){out[out.length-1]=b*B;strength[strength.length-1]=rise;last=b}
    }
  }
  return Int32Array.from(out);
}

/* ---------- Étirement WSOLA à rapport variable ----------
 Fenêtre 70 ms, recouvrement 75 %, tolérance ±12 ms ; le critère est la ressemblance avec la continuation naturelle du bloc précédent.
 Verrouillage des attaques : quand une attaque forte entre dans la fenêtre, le bloc est placé pour qu'elle tombe exactement à son instant théorique,
 puis les blocs suivants prolongent le même passage tant qu'ils la contiennent (toutes les copies de l'attaque coïncident : pas de « flam », pas d'attaque doublée). */
export function stretch(inL,inR,sr,startIn,n,rateAt,onsets=null,clock=null){
  const N=2*Math.round(0.07*sr/2),Hs=N/4,tol=Math.max(4,Math.round((clock?.maxShiftSec??0.012)*sr)),D=4,len=inL.length;
  const win=new Float32Array(N);for(let i=0;i<N;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*(i+0.5)/N);
  const dl=Math.floor(len/D),m=new Float32Array(dl);
  for(let i=0;i<dl;i++){let s=0;for(let j=0;j<D;j++)s+=inL[i*D+j]+inR[i*D+j];m[i]=s/(2*D)}
  const outL=new Float32Array(n+N),outR=new Float32Array(n+N),ws=new Float32Array(n+N);
  const add=(pos,o)=>{if(clock?.trace)clock.trace.push([pos,o]);for(let i=0;i<N;i++){const k=pos+i;if(k<0||k>=len)continue;const w=win[i];outL[o+i]+=inL[k]*w;outR[o+i]+=inR[k]*w;ws[o+i]+=w}};
  let nominal=startIn,prev=Math.round(startIn);add(prev,0);
  const Nc=N>>1,Ncd=Nc/D|0;
  let oi=0,lockTau=-1,locks=0,skipped=0;
  const ons=onsets||new Int32Array(0);
  for(let o=Hs;o<n;o+=Hs){
    nominal=clock?.positionAt?clock.positionAt(o/sr):nominal+Hs*rateAt((o-Hs/2)/sr);
    const c0=Math.round(nominal),t0=prev+Hs;let chosen=c0,done=false;
    if(lockTau>=0){
      if(o<=lockTau+Hs&&t0>=0&&t0+N<len&&Math.abs(t0-c0)<=2*tol){chosen=t0;done=true}else lockTau=-1;
    }
    if(!done&&ons.length){
      const r=Math.max(0.25,rateAt(o/sr));
      while(oi<ons.length&&o+(ons[oi]-c0)/r<o)oi++; // attaques déjà passées
      if(oi<ons.length){
        const tau=o+(ons[oi]-c0)/r; // instant de sortie théorique de l'attaque
        if(tau<o+N){
          const c=Math.round(ons[oi]-(tau-o));
          if(c>=0&&c+N<len&&Math.abs(c-c0)<=tol){chosen=c;done=true;lockTau=tau;locks++}else skipped++;
          oi++;
        }
      }
    }
    if(!done){
      if(t0+N<len&&c0-tol>0&&c0+tol+N<len){
        const td=Math.round(t0/D);let et=0;for(let j=0;j<Ncd;j++)et+=m[td+j]*m[td+j];
        let best=-2,bc=c0;
        for(let c=c0-tol;c<=c0+tol;c+=D){const cd=Math.round(c/D);let num=0,ec=0;for(let j=0;j<Ncd;j++){const x=m[cd+j];num+=x*m[td+j];ec+=x*x}const r=num/Math.sqrt(et*ec+1e-12);if(r>best){best=r;bc=c}}
        let bf=-2;chosen=bc;
        let et2=0;for(let j=0;j<Nc;j++){const x=0.5*(inL[t0+j]+inR[t0+j]);et2+=x*x}
        for(let c=bc-D;c<=bc+D;c++){let num=0,ec=0;for(let j=0;j<Nc;j+=2){const x=0.5*(inL[c+j]+inR[c+j]),y=0.5*(inL[t0+j]+inR[t0+j]);num+=x*y;ec+=x*x}const r=num/Math.sqrt(et2*ec/2+1e-12);if(r>bf){bf=r;chosen=c}}
      }else chosen=clamp(c0,0,Math.max(0,len-N-1));
    }
    add(chosen,o);prev=chosen;
  }
  for(let i=0;i<n;i++){const w=ws[i];if(w>1e-12){outL[i]/=w;outR[i]/=w}} // pas de plancher : au tout début, une seule fenêtre (poids minuscule) restitue exactement l'entrée, sans fondu parasite
  return {L:outL.subarray(0,n),R:outR.subarray(0,n),locks,skipped};
}

/* ---------- Filtres à variable d'état (topologie TPT) ----------
 Deux étages Butterworth en cascade = Linkwitz-Riley 24 dB/oct, comme avant. La fréquence peut changer à chaque échantillon sans « zipper » ni craquement,
 à la différence des BiquadFilterNode automatisés, dont le comportement varie selon le moteur du navigateur (Safari/iPhone ≠ Chrome). */
const K2=Math.SQRT2;
export function svf(x,y,type,fcAt,sr,stages=2){
  const n=x.length,s1=new Float64Array(stages),s2=new Float64Array(stages),blk=32,ny=0.45*sr;
  let gA=Math.tan(Math.PI*clamp(fcAt(0),10,ny)/sr);
  for(let b=0;b<n;b+=blk){
    const e=Math.min(n,b+blk),gB=Math.tan(Math.PI*clamp(fcAt(e),10,ny)/sr);
    for(let i=b;i<e;i++){
      const g=gA+(gB-gA)*(i-b)/blk,a1=1/(1+g*(g+K2)),a2=g*a1,a3=g*a2;let v=x[i];
      for(let s=0;s<stages;s++){
        const v3=v-s2[s],v1=a1*s1[s]+a2*v3,v2=s2[s]+a2*s1[s]+a3*v3;s1[s]=2*v1-s1[s];s2[s]=2*v2-s2[s];
        v=type==='lowpass'?v2:v-K2*v1-v2;
      }
      y[i]=v;
    }
    gA=gB;
  }
  return y;
}
// Filtre à phase nulle (aller puis retour, possible car la transition est calculée à l'avance) : aucun décalage de phase,
// donc « signal − bande filtrée » reste exact et un gain de 1 rend le son d'origine au bit près.
export function zpf(x,type,fc,sr,stages=2){const n=x.length,a=svf(x,new Float32Array(n),type,()=>fc,sr,stages);a.reverse();const b=svf(a,new Float32Array(n),type,()=>fc,sr,stages);return b.reverse()}
const curveAt=(c,hz)=>c?(i,sr)=>{const p=i/sr*hz,k=Math.floor(p);if(k<=0)return c[0];if(k>=c.length-1)return c[c.length-1];const q=p-k;return c[k]+(c[k+1]-c[k])*q}:null;
function cubic(x,p){const i=Math.floor(p),t=p-i,x0=x[i-1]||0,x1=x[i]||0,x2=x[i+1]||0,x3=x[i+2]||0;return x1+0.5*t*(x2-x0+t*(2*x0-5*x1+4*x2-x3+t*(3*(x1-x2)+x3-x0)))}

/* Matière brute de A dans le temps du clip : lecture simple, boucle (raccords en fondu de 12 ms qui finissent pile sur le point de bouclage), ou frein (vitesse variable, interpolation cubique). */
export function deckARaw(seg,off,sr,n,p){
  const L=new Float32Array(n),R=new Float32Array(n),endA=Math.round((p.Lo+0.02)*sr),fo=Math.round(0.005*sr);
  const steps=p.loop?.steps;
  const staged=Array.isArray(steps)&&steps.length>0&&steps.length<=16&&
    Number.isFinite(p.loop.start)&&p.loop.start>=0&&Number.isFinite(p.loop.len)&&p.loop.len>0&&
    steps.every(s=>Number.isFinite(s?.len)&&s.len>0&&s.len<=p.loop.len+1e-6&&
      Number.isInteger(s.repeats)&&s.repeats>0&&s.repeats<=64);
  if(staged){
    const stop=Math.min(n,endA),start=Math.min(stop,Math.round(p.loop.start*sr));
    for(let i=0;i<start;i++){L[i]=seg.L[off+i]||0;R[i]=seg.R[off+i]||0}
    let pos=start,last=null;
    // Chaque étape garde une copie de la matière réellement jouée, y compris
    // les jonctions des étapes précédentes. Le préfixe sert au fondu avant saut.
    const capture=len=>{
      const size=Math.max(1,Math.min(Math.round(len*sr),Math.max(1,off+pos)));
      const xf=Math.min(Math.round(0.012*sr),size>>2);
      const l=new Float32Array(size+xf),r=new Float32Array(size+xf);
      for(let j=0;j<size+xf;j++){
        const k=pos-size-xf+j;
        l[j]=k>=0?L[k]:(seg.L[off+k]||0);
        r[j]=k>=0?R[k]:(seg.R[off+k]||0);
      }
      return {size,xf,l,r};
    };
    const repeat=(v,limit)=>{
      const {size,xf,l,r}=v;
      for(let u=0;u<xf;u++){
        const i=pos-xf+u;if(i<0)continue;
        const w=0.5-0.5*Math.cos(Math.PI*(u+0.5)/xf);
        L[i]=L[i]*(1-w)+l[u]*w;R[i]=R[i]*(1-w)+r[u]*w;
      }
      const count=Math.min(size,limit-pos);
      if(count>0){L.set(l.subarray(xf,xf+count),pos);R.set(r.subarray(xf,xf+count),pos);pos+=count}
    };
    for(const step of steps){
      if(pos>=stop)break;
      last=capture(step.len);
      for(let j=0;j<step.repeats&&pos<stop;j++)repeat(last,stop);
    }
    // Les quelques millisecondes après Lo restent raccordées au dernier tour.
    while(last&&pos<stop)repeat(last,stop);
  }else if(p.loop){
    const iS=Math.round(p.loop.start*sr),Ls=Math.max(1,Math.round(p.loop.len*sr)),L0=off+iS-Ls,xf=Math.min(Math.round(0.012*sr),Ls>>2);
    for(let i=0;i<Math.min(n,endA);i++){const k=i<iS?off+i:L0+((i-iS)%Ls);L[i]=seg.L[k]||0;R[i]=seg.R[k]||0}
    for(let sm=iS;sm<Math.min(n,endA);sm+=Ls){ // le passage qui précède chaque point de bouclage glisse vers ce qui précède le début de la boucle
      for(let u=0;u<xf;u++){const i=sm-xf+u;if(i<0)continue;const w=0.5-0.5*Math.cos(Math.PI*(u+0.5)/xf),k=L0-xf+u;L[i]=L[i]*(1-w)+(seg.L[k]||0)*w;R[i]=R[i]*(1-w)+(seg.R[k]||0)*w}
    }
  }else if(p.brake){
    const bs=p.brake.start,bd=p.brake.dur,cv=new Float32Array(128);for(let i=0;i<128;i++)cv[i]=Math.max(0.03,(1-i/127)**1.7);
    const rate=t=>{if(t<=bs)return 1;const q=(t-bs)/bd*127;if(q>=127)return cv[127];const k=Math.floor(q);return cv[k]+(cv[k+1]-cv[k])*(q-k)};
    let pos=0;
    for(let i=0;i<n;i++){if(pos>=endA)break;L[i]=cubic(seg.L,off+pos);R[i]=cubic(seg.R,off+pos);pos+=rate((i+0.5)/sr)}
  }else{
    for(let i=0;i<Math.min(n,endA);i++){L[i]=seg.L[off+i]||0;R[i]=seg.R[off+i]||0}
  }
  // A est coupé à la fin de son rôle : 5 ms de fondu plutôt qu'une marche
  let last=n-1;for(;last>=0;last--)if(L[last]!==0||R[last]!==0)break;
  for(let j=0;j<fo&&last-j>=0;j++){const w=j/fo;L[last-j]*=w;R[last-j]*=w}
  return {L,R};
}

/* Une platine : passe-haut → passe-bas (balayages) → 3 bandes éventuelles → gain. Renvoie aussi le signal avant gain (envoi d'écho/réverbération). */
/* Volume de chaque piste séparée (0 à 1) à l'instant t du clip, pour le sortant (A) ou l'entrant (B). v = plan des pistes :
   tVa : la voix du sortant est partie (fondu d'un temps avant) → le sortant continue en instrumental ;
   tP…tC : « percussions seules » (tonalités éloignées) : mélodies et basses coupées, seules les batteries jouent ;
   tC : batterie et basse du sortant coupées net, basse (et mélodies si pause) de l'entrant ;
   tVb : la voix de l'entrant arrive (fondu d'un temps) ; sans pause, les mélodies se croisent autour de Tm. */
export function stemGains(v,side,t){
  const dn=(t,a,b)=>t<=a?1:t>=b?0:0.5+0.5*Math.cos(Math.PI*(t-a)/(b-a)),up=(t,a,b)=>1-dn(t,a,b),A=side==='A',bt=v.beat||0.5,cut=0.015,xc=0.03;
  if(v.smoothMix)return {vocals:A?dn(t,v.Tm-v.r,v.Tm):up(t,v.Tm,v.Tm+v.r),other:1,drums:1,bass:1};
  if(v.script==='drop'){
    // Dépouillement et relance : le sortant perd ses mélodies (fondu d'une mesure) puis sa basse (sur un temps fort) et ne garde que
    // sa batterie et sa voix jusqu'au cut ; l'entrant ne fait entendre qu'une piste d'appel (mélodies, ou batterie si les tonalités
    // s'opposent), filtrée par la technique ; silence pendant le cut ; puis les 4 pistes de l'entrant d'un coup sur le temps fort.
    const k=dn(t,v.tCut,v.tCut+cut),rel=up(t,v.Lo,v.Lo+cut);
    if(A){const m=dn(t,v.sO,v.sOe),ko=v.keepOther||0;return {vocals:(v.keepVox===false?m:1)*k,other:(ko+(1-ko)*m)*k,drums:k,bass:dn(t,v.sB,v.sB+xc)*k}}
    const rs=v.bRun||'other';return {vocals:rel,other:rs==='other'?Math.max(k,rel):rel,drums:rs==='drums'?Math.max(k,rel):rel,bass:rel};
  }
  if(v.script==='vocal'){
    // Voix de l'entrant en avance : le sortant passe en instrumental (sa voix s'éteint en fin de phrase), puis la voix de l'entrant
    // arrive seule par-dessus (sur l'instrumental du sortant, ou sur sa seule batterie si les tonalités s'opposent) ; à la fin du
    // recouvrement, tout l'entrant d'un coup sur le temps fort. Si l'entrant n'a pas de voix à cet endroit, sa piste d'appel est
    // ses mélodies ou sa batterie (choisi d'après les pistes séparées).
    const k=dn(t,v.Lo,v.Lo+cut),rel=up(t,v.Lo,v.Lo+cut),lead=v.bLead||'vocals',vin=up(t,v.tVo-Math.min(bt*0.25,0.12),v.tVo+Math.max(0.25,bt*0.75));
    if(A){const m=v.clash?dn(t,v.tVo-xc,v.tVo):1;return {vocals:dn(t,v.tVa-Math.min(bt/2,0.2),v.tVa)*k,other:m*k,drums:k,bass:m*k}}
    return {vocals:lead==='vocals'?Math.max(vin,rel):rel,other:lead==='other'?Math.max(vin,rel):rel,drums:lead==='drums'?Math.max(vin,rel):rel,bass:rel};
  }
  const tVa=v.tVa??v.Tm,tVb=v.tVb??v.Tm,tC=v.tC,br=v.tP!=null;
  const cl=v.clash&&!br; // tonalités éloignées sans pause : mélodies échangées net sur Tm, jamais superposées
  if(A)return {vocals:dn(t,tVa-bt,tVa),other:br?dn(t,v.tP-xc,v.tP):cl?dn(t,v.Tm-xc,v.Tm):dn(t,v.Tm-v.r,v.Tm+v.r),drums:dn(t,tC,tC+cut),bass:br?dn(t,v.tP-xc,v.tP):dn(t,tC,tC+cut)};
  return {vocals:up(t,tVb,tVb+bt),other:br?up(t,tC,tC+xc):cl?up(t,v.Tm,v.Tm+xc):up(t,v.Tm-v.r,v.Tm+v.r),drums:1,bass:up(t,tC,tC+cut)};
}
/* Platine. Avec les 4 pistes séparées et un plan de passage (vox.tC connu), « transition par pistes » ; sinon, découpage en 3 bandes. */
// Partition spectrale à phase linéaire par overlap-add (fenêtres Hann).
// Les masques sont complémentaires, A(f)+B(f)=1 ; aucun autre EQ ni
// transfert de graves n'est superposé. L'origine commune des trames
// reste celle du début du mélange, même avec la préparation de A.
export function spectralDeck(L,R,sr,cv,hz,gain,side,origin=0){
  const n=Math.min(L.length,R.length),N=sr>32000?8192:4096,H=N>>1,fft=makeFFT(N);
  const win=Float64Array.from({length:N},(_,i)=>Math.sin(Math.PI*(i+.5)/N));
  const mask=new Float64Array(N),re=new Float64Array(N),im=new Float64Array(N),out=[new Float32Array(n),new Float32Array(n)],src=[L,R];
  const f=curveAt(side==='A'?cv.lpfHz:cv.hpfHz,hz),g=curveAt(cv.gain,hz);
  // Même grille physique et mêmes masques pour les deux platines.
  const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
  for(let center=origin+Math.floor((-origin-H)/H)*H;center<n+H;center+=H){
    const from=center-H,fc=f(Math.max(0,center),sr),width=Math.max(sr/N*1.25,fc*.095);
    const top=smooth((20000-fc)/2000),bottom=smooth((fc-25)/20);
    const i0=Math.max(0,-from),i1=Math.min(N,n-from);
    if(i1<=i0)continue;
    for(let k=0;k<=H;k++){
      const lo=(1-smooth((k*sr/N-(fc-width))/(2*width)))*bottom;
      const low=1-(1-lo)*top; // neutre à 20 kHz ; B entièrement ouvert à 25 Hz
      mask[k]=mask[(N-k)%N]=side==='A'?low:1-low;
    }
    for(let c=0;c<2;c++){
      re.fill(0);im.fill(0);
      for(let j=i0;j<i1;j++)re[j]=src[c][from+j]*win[j];
      fft(re,im);
      for(let k=0;k<N;k++){re[k]*=mask[k];im[k]*=-mask[k]}
      fft(re,im);
      for(let j=i0;j<i1;j++)out[c][from+j]+=re[j]*win[j]/N;
    }
  }
  for(let i=0;i<n;i++){const m=gain*(g?g(i,sr):1);out[0][i]*=m;out[1][i]*=m}
  return {L:out[0],R:out[1],pre:null};
}
export function deckProcess(L,R,sr,cv,hz,gain,bands,bandsHz,wantPre,stems=null,vox=null){
  if(stems&&vox&&vox.tC!=null&&stems.vocals&&stems.drums&&stems.bass)return deckProcessStems(L,R,sr,cv,hz,gain,bandsHz,wantPre,stems,vox);
  return deckProcessBands(L,R,sr,cv,hz,gain,bands,bandsHz,wantPre,stems,vox);
}
/* Transition par pistes (séparation IA) : chaque piste a sa propre enveloppe, les bandes d'égalisation de la technique ne servent plus
   (elles imitaient une séparation), sauf le grave de l'entrant qui reste fermé jusqu'à l'échange des basses (kick et basse : une seule à la fois).
   - voix : une seule à la fois (le sortant s'éteint juste avant le passage, l'entrant apparaît juste après) ;
   - mélodies (« autres » + reste exact = original − voix − batterie − basse) : croisées, ou coupe nette si les tonalités sont éloignées ;
   - batterie : celle de l'entrant arrive en avance (sans son grave), celle du sortant est coupée net sur le temps de l'échange ;
   - basse : coupe nette du sortant et arrivée de l'entrant au même instant.
   Les filtres (passe-haut, passe-bas), le gain et la sortie travaillée du sortant s'appliquent à la somme. Hors des zones actives : signal d'origine exact. */
function deckProcessStems(L,R,sr,cv,hz,gain,bandsHz,wantPre,stems,vox){
  const n=L.length,fHp=curveAt(cv.hpfHz,hz),fLp=curveAt(cv.lpfHz,hz),gc=curveAt(cv.gain,hz),isA=vox.side==='A';
  const gl=!isA?curveAt(cv.gLow,hz):null,leadLo=isA?curveAt(cv.leadLow,hz):null,leadHi=isA?curveAt(cv.leadHigh,hz):null;
  const vs=Math.round(vox.off||0),tC=vox.tC,cut=0.015,side=isA?'A':'B';
  const dn=(t,a,b)=>t<=a?1:t>=b?0:0.5+0.5*Math.cos(Math.PI*(t-a)/(b-a)),tt=i=>(i-vs)/sr;
  // enveloppes échantillonnées tous les 2 ms (identiques à stemGains, qui sert aussi à l'affichage)
  const st2=Math.max(1,Math.round(0.002*sr)),nE=Math.ceil(n/st2)+1,E={vocals:new Float32Array(nE),other:new Float32Array(nE),drums:new Float32Array(nE),bass:new Float32Array(nE)};
  for(let j=0;j<nE;j++){const g=stemGains(vox,side,tt(j*st2));E.vocals[j]=g.vocals;E.other[j]=g.other;E.drums[j]=g.drums;E.bass[j]=g.bass}
  const at=(a,i)=>{const p=i/st2,j=Math.floor(p),q=p-j;return j>=nE-1?a[nE-1]:a[j]+(a[j+1]-a[j])*q};
  const eV=i=>at(E.vocals,i),eH=i=>at(E.other,i),eD=i=>at(E.drums,i),eB=i=>at(E.bass,i);
  const active=i=>(fHp&&fHp(i,sr)>25)||(fLp&&fLp(i,sr)<18000)||(gl&&gl(i,sr)<0.999)||(isA&&tt(i)>=tC)||(leadLo&&leadLo(i,sr)<0.999)||(leadHi&&leadHi(i,sr)<0.999)||eV(i)<0.999||eH(i)<0.999||eD(i)<0.999||eB(i)<0.999;
  let first=-1,last=-1;const st=Math.max(1,Math.round(0.005*sr));for(let i=0;i<n;i+=st)if(active(i)){if(first<0)first=i;last=i}
  const X=Math.round(0.15*sr),mix=new Float32Array(n);
  if(first>=0){const a0=Math.max(0,first-X),b1=Math.min(n,last+st+X);for(let i=0;i<n;i++){let m=0;if(i>=first&&i<=last+st)m=1;else if(i<first&&i>=a0)m=0.5-0.5*Math.cos(Math.PI*(i-a0)/Math.max(1,first-a0));else if(i>last+st&&i<b1)m=0.5+0.5*Math.cos(Math.PI*(i-last-st)/Math.max(1,b1-last-st));mix[i]=m}}
  const dry=[L,R],[F1,F2]=bandsHz||[250,2500];
  // Voix résiduelle : là où la voix séparée est retirée, une part de la voix reste dans les autres pistes (fuite de la séparation).
  // Égaliseur dynamique : les médiums (300 Hz – 3,5 kHz) du reste baissent en suivant l'enveloppe de la voix retirée (−6 dB au plus).
  let duck=null;
  {let need=false;for(let j=0;j<nE;j++)if(E.vocals[j]<0.999){need=true;break}
   const depth=1-Math.pow(10,-(vox.duckDb??0)/20);
   if(need&&depth>0&&first>=0){const vL=stems.vocals.L,vR=stems.vocals.R,env=new Float32Array(n),aA=Math.exp(-1/(0.005*sr)),aR=Math.exp(-1/(0.12*sr));let e=0;
     for(let i=0;i<n;i++){const a=0.5*(Math.abs(vL[i])+Math.abs(vR[i]));e=a>e?aA*e+(1-aA)*a:aR*e+(1-aR)*a;env[i]=e}
     const smp=[];for(let i=0;i<n;i+=256)if(env[i]>1e-4)smp.push(env[i]);smp.sort((a,b)=>a-b);const ref=smp.length?smp[Math.floor(0.95*(smp.length-1))]:0;
     if(ref>1e-3){duck=new Float32Array(n);for(let i=0;i<n;i++){const g=1-eV(i);if(g>0)duck[i]=depth*g*Math.min(1,env[i]/(0.5*ref))}}}}
  const ch=[0,1].map(c=>{
    const k=c?'R':'L',x=dry[c],v=stems.vocals[k],d=stems.drums[k],b=stems.bass[k],y=Float32Array.from(x);
    if(first<0)return y;
    const h=new Float32Array(n);for(let i=0;i<n;i++)h[i]=x[i]-v[i]-d[i]-b[i];
    if(duck){const bp=zpf(zpf(h,'highpass',300,sr,1),'lowpass',3500,sr,1);for(let i=0;i<n;i++)if(duck[i])h[i]-=bp[i]*duck[i]}
    for(let i=0;i<n;i++)y[i]=v[i]*eV(i)+h[i]*eH(i)+d[i]*eD(i)+b[i]*eB(i);
    // une seule basse à la fois, quelle que soit la piste qui porte du grave (kick, basse, nappes, reste de séparation) :
    // graves du sortant coupés à l'échange, graves de l'entrant selon la courbe d'échange de la technique
    // séparation des graves à 4 pôles (Linkwitz-Riley : les deux moitiés se recomposent sans creux) — le kick à 60 Hz est atténué d'environ 50 dB
    // graves à phase nulle : son d'origine exact tant que le gain vaut 1 (l'ancienne séparation creusait 6 dB vers 250 Hz) ; coupés, environ −44 dB à 60 Hz
    const lpz=zpf(y,'lowpass',F1,sr);
    for(let i=0;i<n;i++){const g=isA?dn(tt(i),tC,tC+cut):(gl?gl(i,sr):1);if(g<1)y[i]-=(1-g)*lpz[i]}
    if(fHp)svf(y,y,'highpass',i=>fHp(i,sr),sr);
    if(fLp)svf(y,y,'lowpass',i=>fLp(i,sr),sr);
    return y});
  let pre=null;
  if(wantPre)pre=ch.map((x,c)=>{const o=new Float32Array(n),d=dry[c];for(let i=0;i<n;i++)o[i]=d[i]+(x[i]-d[i])*mix[i];return o});
  if(first>=0&&(leadLo||leadHi))for(const x of ch){ // sortie travaillée par bandes (graves et aigus adoucis), sur la somme
    const lo=zpf(x,'lowpass',F1,sr),hi=zpf(x,'highpass',F2,sr);
    for(let i=0;i<n;i++)x[i]+=lo[i]*((leadLo?leadLo(i,sr):1)-1)+hi[i]*((leadHi?leadHi(i,sr):1)-1)
  }
  for(let c=0;c<2;c++){const x=ch[c],d=dry[c];for(let i=0;i<n;i++){const m=mix[i];x[i]=(d[i]+(x[i]-d[i])*m)*(gc?gc(i,sr):1)*gain}}
  return {L:ch[0],R:ch[1],pre};
}
function deckProcessBands(L,R,sr,cv,hz,gain,bands,bandsHz,wantPre,stems=null,vox=null){
  // Les filtres ne sont jamais neutres pour la phase (un passe-haut à 20 Hz ou la somme des 3 bandes décale les basses) :
  // tant que tous les réglages sont au neutre, le signal passe sans filtre ; on bascule vers la version filtrée en 150 ms avant le premier
  // mouvement, et on revient au signal direct 150 ms après le dernier. Les raccords avec la lecture native (début et fin du clip) sont ainsi exacts.
  const n=L.length,fHp=curveAt(cv.hpfHz,hz),fLp=curveAt(cv.lpfHz,hz),gc=curveAt(cv.gain,hz);
  const gl=bands?curveAt(cv.gLow,hz):null,gm=bands?curveAt(cv.gMid,hz):null,gh=bands?curveAt(cv.gHigh,hz):null;
  const gmBase=bands&&cv.gMidBase?curveAt(cv.gMidBase,hz):null;
  // fondu de la voix séparée (une seule voix à la fois) : compte comme un réglage actif
  const vs=vox?Math.round(vox.off||0):0,T0=vox?vox.Tm-vox.r:0,T1=vox?vox.Tm:0,T2=vox?vox.Tm+vox.r:0;
  const voxG=vox&&stems?(i=>{const t=(i-vs)/sr;if(vox.side==='A')return t<=T0?1:t>=T1?0:0.5+0.5*Math.cos(Math.PI*(t-T0)/(T1-T0));return t<=T1?0:t>=T2?1:0.5-0.5*Math.cos(Math.PI*(t-T1)/(T2-T1))}):null;
  const active=i=>(fHp&&fHp(i,sr)>25)||(fLp&&fLp(i,sr)<18000)||(gl&&gl(i,sr)<0.999)||(gm&&gm(i,sr)<0.999)||(gh&&gh(i,sr)<0.999)||(voxG&&voxG(i)<0.999);
  let first=-1,last=-1;const st=Math.max(1,Math.round(0.005*sr));for(let i=0;i<n;i+=st)if(active(i)){if(first<0)first=i;last=i}
  const X=Math.round(0.15*sr),mix=new Float32Array(n);
  if(first>=0){const a0=Math.max(0,first-X),b1=Math.min(n,last+st+X);for(let i=0;i<n;i++){let m=0;if(i>=first&&i<=last+st)m=1;else if(i<first&&i>=a0)m=0.5-0.5*Math.cos(Math.PI*(i-a0)/Math.max(1,first-a0));else if(i>last+st&&i<b1)m=0.5+0.5*Math.cos(Math.PI*(i-last-st)/Math.max(1,b1-last-st));mix[i]=m}}
  const dry=[L,R];let ch=[L,R].map(x=>Float32Array.from(x));
  // Pistes séparées (expérimental) : seule la piste voix est utilisée. Le reste (instruments = original − voix) est exact par construction :
  // instruments + voix redonnent l'original au bit près, donc graves, aigus, filtres et raccords restent ceux du mélange normal.
  // Les 3 bandes s'appliquent aux deux parties ; seule différence : dans les médiums, la voix suit toute la courbe (passage des voix)
  // et les instruments seulement la moitié de la baisse (en dB). L'ancienne version donnait la batterie à la courbe des aigus :
  // le grave du kick échappait à l'échange des basses et le contrôle « deux basses simultanées » refusait le rendu.
  const useStems=!!(stems&&stems.vocals&&bands&&first>=0);
  let voc=null;
  if(useStems)voc=[0,1].map(c=>{const v=stems.vocals[c?'R':'L'],y=new Float32Array(n);for(let i=0;i<n;i++)y[i]=v[i];return y});
  const parts=useStems?[ch,voc]:[ch];
  if(useStems)for(let c=0;c<2;c++){const x=ch[c],v=voc[c];for(let i=0;i<n;i++)x[i]-=v[i]}   // ch devient « instruments »
  if(first>=0)for(const P of parts)for(const x of P){
    if(fHp)svf(x,x,'highpass',i=>fHp(i,sr),sr);
    if(fLp)svf(x,x,'lowpass',i=>fLp(i,sr),sr);
  }
  let pre=null;
  if(wantPre){pre=[0,1].map(c=>{const o=new Float32Array(n),d=dry[c],x=ch[c],v=voc?voc[c]:null;for(let i=0;i<n;i++){const y=v?x[i]+v[i]:x[i];o[i]=d[i]+(y-d[i])*mix[i]}return o})}
  if(bands&&first>=0){
    const [F1,F2]=bandsHz||[250,2500],k=()=>F1,k2=()=>F2;
    // Une seule voix à la fois (pistes séparées) : les instruments gardent les médiums « de base » de la technique (sans le passage des voix) ;
    // la voix suit les mêmes bandes, multipliées par son propre fondu : celle du sortant s'éteint juste avant le passage, celle de l'entrant
    // n'apparaît qu'après. Sans information de passage, ancien réglage : voix = courbe complète, instruments = moitié de la baisse.
    const baseMid=vox?.smoothMix&&gm?i=>gm(i,sr):gmBase?i=>gmBase(i,sr):vox?()=>1:null;
    parts.forEach((P,pi)=>{
      const mid=useStems&&vox?(pi===0?baseMid:(i=>(baseMid?baseMid(i):1)*voxG(i))):pi===0&&useStems?(gm?i=>Math.sqrt(gm(i,sr)):null):(gm?i=>gm(i,sr):null);
      const lowG=useStems&&vox&&pi===1?(i=>(gl?gl(i,sr):1)*voxG(i)):(gl?i=>gl(i,sr):null),highG=useStems&&vox&&pi===1?(i=>(gh?gh(i,sr):1)*voxG(i)):(gh?i=>gh(i,sr):null);
      for(const x of P){
        const lo=svf(x,new Float32Array(n),'lowpass',k,sr),hi1=svf(x,new Float32Array(n),'highpass',k,sr),md=svf(hi1,new Float32Array(n),'lowpass',k2,sr),hi=svf(x,new Float32Array(n),'highpass',k2,sr);
        for(let i=0;i<n;i++)x[i]=lo[i]*(lowG?lowG(i):1)+md[i]*(mid?mid(i):1)+hi[i]*(highG?highG(i):1);
      }
    });
    if(useStems)for(let c=0;c<2;c++){const x=ch[c],v=voc[c];for(let i=0;i<n;i++)x[i]+=v[i]}
  }
  for(let c=0;c<2;c++){const x=ch[c],d=dry[c];for(let i=0;i<n;i++){const m=mix[i];x[i]=(d[i]+(x[i]-d[i])*m)*(gc?gc(i,sr):1)*gain}}
  return {L:ch[0],R:ch[1],pre};
}

/* ---------- Limiteur ----------
 1) étage lent : la moitié (en dB) de la réduction nécessaire, lissée sur ~1,2 s (le niveau descend doucement là où le mélange est trop chaud) ;
 2) étage rapide à anticipation 5 ms et retour 200 ms : le gain atteint sa valeur avant la crête et ne module pas l'onde des basses
    (l'ancien limiteur, attaque 3 ms / retour 80 ms, suivait presque chaque coup de 808 et pouvait faire grésiller). */
function slidingMin(a,w){ // minimum sur [i, i+w-1] (van Herk / Gil-Werman)
  const n=a.length,f=new Float32Array(n),b=new Float32Array(n),out=new Float32Array(n);
  for(let i=0;i<n;i++)f[i]=i%w===0?a[i]:Math.min(f[i-1],a[i]);
  for(let i=n-1;i>=0;i--)b[i]=(i%w===w-1||i===n-1)?a[i]:Math.min(b[i+1],a[i]);
  for(let i=0;i<n;i++){const j=Math.min(n-1,i+w-1);out[i]=Math.min(b[i],f[j])}
  return out;
}
// Estimation 4× des crêtes inter-échantillons, Catmull-Rom (pas un compteur BS.1770 certifié).
// Les extrémités et les données non finies sont aussi contrôlées.
export const PEAK_CEILING=10**(-1/20);
export function estimatedTruePeak(...channels){
  let peak=0;
  for(const x of channels){
    for(let i=0;i<x.length;i++){
      const b=x[i];if(!Number.isFinite(b))return Infinity;
      peak=Math.max(peak,Math.abs(b));
      if(i+1>=x.length)continue;
      const a=x[Math.max(0,i-1)],c=x[i+1],d=x[Math.min(x.length-1,i+2)];
      for(let k=1;k<4;k++){
        const t=k*.25,v=b+.5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(-a+3*b-3*c+d)));
        if(!Number.isFinite(v))return Infinity;
        peak=Math.max(peak,Math.abs(v));
      }
    }
  }
  return peak;
}
export function bufferTruePeak(buffer){
  return estimatedTruePeak(...Array.from({length:buffer.numberOfChannels},(_,c)=>buffer.getChannelData(c)));
}
// slowFrac : part de la réduction confiée à l'étage lent (0,5 pour les clips de transition ; 0 pour la mise à niveau d'un titre :
// l'étage lent baisserait tout le passage et mangerait le gain voulu — mesuré : −16,1 LUFS au lieu de −14,8 pour +6 dB)
export function limit(L,R,sr,ceil,slowFrac=0.5){
  const n=L.length,need=new Float32Array(n);
  for(let i=0;i<n;i++){const pk=Math.max(Math.abs(L[i]),Math.abs(R[i]));need[i]=pk>ceil?ceil/pk:1}
  // étage lent (blocs de 10 ms)
  const B=Math.round(0.01*sr),nb=Math.ceil(n/B),blk=new Float32Array(nb);
  for(let b=0;b<nb;b++){let m=1;for(let i=b*B;i<Math.min(n,(b+1)*B);i++)if(need[i]<m)m=need[i];blk[b]=Math.log(m)}
  const H=60,mn=new Float32Array(nb);for(let b=0;b<nb;b++){let m=0;for(let k=Math.max(0,b-H);k<=Math.min(nb-1,b+H);k++)if(blk[k]<m)m=blk[k];mn[b]=m}
  const slow=new Float32Array(nb);for(let b=0;b<nb;b++){let s=0,c=0;for(let k=Math.max(0,b-H);k<=Math.min(nb-1,b+H);k++){s+=mn[k];c++}slow[b]=Math.exp(slowFrac*s/c)}
  const gs=i=>{const p=i/B-0.5,k=Math.floor(p);if(k<0)return slow[0];if(k>=nb-1)return slow[nb-1];return slow[k]+(slow[k+1]-slow[k])*(p-k)};
  const req=new Float32Array(n);for(let i=0;i<n;i++){const g=gs(i);req[i]=Math.min(1,need[i]/g)}
  // étage rapide
  const la=Math.max(1,Math.round(0.005*sr)),w=la+1,mnf=slidingMin(req,w),rel=Math.exp(-1/(0.2*sr)),r=new Float32Array(n);
  let g=1;for(let i=0;i<n;i++){g=Math.min(mnf[i],1-(1-g)*rel);r[i]=g}
  let acc=0,maxRed=1;const q=new Float32Array(w);for(let i=0;i<w;i++)q[i]=1;acc=w;
  for(let i=0;i<n;i++){acc+=r[i]-q[i%w];q[i%w]=r[i];const gf=Math.min(1,acc/w)*gs(i);L[i]*=gf;R[i]*=gf;if(gf<maxRed)maxRed=gf}
  const peak=estimatedTruePeak(L,R);
  if(!Number.isFinite(peak))throw new Error('Signal audio non fini');
  if(peak>ceil){const g=ceil/peak;for(let i=0;i<n;i++){L[i]*=g;R[i]*=g}maxRed*=g}
  return maxRed;
}

/* ---------- Mesure de craquements ----------
 Résidu d'un prédicteur linéaire d'ordre 2 (dérivée seconde) : un craquement est un pic très au-dessus du niveau local du résidu (fenêtre 20 ms),
 isolé (moins de 0,6 ms) — une attaque de batterie, elle, élève le résidu sur plusieurs millisecondes. Renvoie le nombre de pics par seconde. */
export function clickRate(L,R,sr,from=0,to=L.length){
  const W=Math.round(0.02*sr),iso=Math.max(2,Math.round(0.0006*sr));let cnt=0;
  const d=new Float32Array(to-from);for(let i=from+2;i<to;i++){const x=0.5*(L[i]+R[i]),x1=0.5*(L[i-1]+R[i-1]),x2=0.5*(L[i-2]+R[i-2]);d[i-from]=Math.abs(x-2*x1+x2)}
  let e=0;for(let i=0;i<Math.min(W,d.length);i++)e+=d[i]*d[i];
  for(let i=W;i<d.length-W;i++){e+=d[i]*d[i]-d[i-W]*d[i-W];const rms=Math.sqrt(Math.max(e,1e-20)/W);
    if(d[i]>8*rms&&d[i]>1e-3){let wide=0;for(let k=i-3*iso;k<=i+3*iso;k++)if(k!==i&&Math.abs(k-i)>iso&&d[k]>4*rms)wide++;if(!wide){cnt++;i+=iso}}}
  return cnt/((to-from)/sr);
}


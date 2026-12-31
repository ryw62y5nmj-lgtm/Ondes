// Courtes phrases déjà sélectionnées par le moteur, côté worker uniquement.
// Estimation percussive prudente : le signal tonal reste sur sa platine.
import {makeFFT} from './analysis.js?v=2612292400';

// Les deux bandes n'ont pas besoin de culminer simultanément (kick / clap).
// Exiger au moins trois impacts et un motif qui se répète. Le calage entre
// les deux titres, plus précis, reste contrôlé séparément par GrandMix.
function impacts(low,high,step){
  const lo=Math.max(...low),hi=Math.max(...high);
  if(!(Math.min(lo,hi)>.0005*Math.max(lo,hi)))return null;
  const env=low.map((x,i)=>Math.max(x/lo,high[i]/hi));
  const hits=[],gap=Math.round(.09/step),rise=Math.round(.045/step);
  for(let i=0;i<env.length-1;i++){
    if(env[i]<.08||env[i]<(env[i-1]??0)||env[i]<=env[i+1])continue;
    if(i>=rise&&env[i]<3*Math.min(env[i-rise],env[i-rise+1]))continue;
    const prev=hits.at(-1);
    if(i-prev<gap){if(env[i]>env[prev])hits.pop();else continue}
    hits.push(i);
  }
  if(hits.length<3||hits.filter(i=>high[i]>=.05*hi).length<2||!hits.some(i=>low[i]>=.12*lo))return null;
  // Mesurer plusieurs intervalles à la fois pour ne pas accumuler
  // l'erreur d'arrondi des trames STFT sur la dernière frappe.
  for(let a=0;a<Math.min(3,hits.length-2);a++)for(let b=hits.length-1;b>a+1;b--){
    const span=hits[b]-hits[a];
    const maxSteps=Math.min(2*(b-a),span*step/.16);
    for(let steps=Math.max(2,Math.ceil(span*step/.92));steps<=maxSteps;steps++){
      const period=span/steps,tol=Math.max(1.25,Math.min(.03/step,period*.08));
      const regular=hits.filter(i=>{
        const offset=i-hits[a];
        return Math.abs(offset-Math.round(offset/period)*period)<=tol;
      });
      if(regular.length>=Math.max(3,.8*hits.length))return regular;
    }
  }
  return null;
}

export function isolatedDrums(L,R,sr){
  const len=L?.length;
  if(!Number.isFinite(sr)||sr<8000||sr>96000||len!==R?.length||!Number.isInteger(len)||len<sr||len>sr*8)return null;
  const n=2**Math.round(Math.log2(.046*sr)),half=n/2,hop=n/4,step=hop/sr;
  const count=Math.ceil(len/hop)+3,cols=half+1,fft=makeFFT(n);
  const win=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n));
  const re=new Float64Array(n),im=new Float64Array(n),power=new Float32Array(count*cols);
  // L + iR dans une seule FFT. Additionner les cases conjuguées donne
  // l'énergie stéréo, y compris si L et R sont en opposition de phase.
  const transform=f=>{
    const start=(f-3)*hop;
    for(let i=0;i<n;i++){
      const j=start+i;
      re[i]=j<0||j>=len?0:L[j]*win[i];
      im[i]=j<0||j>=len?0:R[j]*win[i];
    }
    fft(re,im);
  };
  let total=0;
  for(let f=0;f<count;f++){
    transform(f);
    for(let k=1;k<=half;k++){
      const p=re[k]**2+im[k]**2+re[n-k]**2+im[n-k]**2;
      power[f*cols+k]=p;total+=p;
    }
  }
  if(!Number.isFinite(total)||total<1e-7*len*n)return null;
  const low=new Float32Array(count),high=new Float32Array(count),mask=new Float32Array(power.length);
  const kick=Math.floor(175*n/sr),bright=Math.ceil(700*n/sr),d=Math.round(.065/step);
  let retained=0;
  for(let f=0;f<count;f++){
    const at=f*cols;
    // Un fond temporel robuste sur ±130 ms. Aux extrémités, mesurer
    // vers l'intérieur au lieu de confondre le bord avec une attaque.
    const ref=i=>(i<2||i>count-3?2*f-i:i)*cols;
    const a=ref(f-2*d),b=ref(f-d),c=ref(f+d),e=ref(f+2*d);
    let hi=0,hi2=0;
    for(let k=1;k<half;k++){
      const p=power[at+k];
      if(p<1e-12)continue;
      const x=power[a+k],y=power[b+k],z=power[c+k],w=power[e+k];
      const bed=.5*(x+y+z+w-Math.min(x,y,z,w)-Math.max(x,y,z,w));
      if(p<=1.8*bed)continue;
      let g=(p-1.8*bed)/(p+1.8*bed);
      // Un pic spectral étroit reste au morceau original. Sur le kick,
      // la brièveté du grave prime sur la largeur de bande.
      if(k>kick){
        const l=Math.max(0,k-4),r=Math.min(half,k+4);
        const flank=(power[at+l]+power[at+k-2]+power[at+Math.min(half,k+2)]+power[at+r])*.25;
        g*=flank/(flank+.18*p);
      }
      const q=p*g*g;
      mask[at+k]=g;retained+=q;
      if(k<=kick)low[f]+=q;
      if(k>=bright){hi+=q;hi2+=q*q}
    }
    if(hi*hi>9*hi2)high[f]=hi;
  }
  // Ne pas confondre les harmoniques d'une basse hachée avec une
  // cymbale, ni les fuites graves de syllabes isolées avec un kick.
  const sum=x=>x.reduce((s,p)=>s+p,0);
  if(!(retained>.05*total&&sum(low)>.025*total&&sum(high)>.002*total))return null;
  const hits=impacts(low,high,step);
  if(!hits)return null;
  const outL=new Float32Array(len),outR=new Float32Array(len);
  let h=0;
  for(let f=0;f<count;f++){
    while(h+1<hits.length&&hits[h+1]<=f+1)h++;
    const t=(f-hits[h])*step;
    if(t<-.023||t>.14)continue;
    const gain=Math.min(1,(.14-t)/.08);
    transform(f);
    for(let k=0;k<n;k++){
      const g=gain*mask[f*cols+Math.min(k,n-k)];
      re[k]*=g;im[k]*=-g;
    }
    fft(re,im);
    // FFT inverse par conjugaison. À 75 % de recouvrement, la somme
    // des quatre fenêtres de Hann au carré vaut toujours 3/2.
    const start=(f-3)*hop;
    for(let i=Math.max(0,-start);i<Math.min(n,len-start);i++){
      const w=win[i]/(1.5*n);
      outL[start+i]+=w*re[i];outR[start+i]-=w*im[i];
    }
  }
  return {L:outL,R:outR};
}

// Les transitoires restent à leur hauteur d'origine. Changer de temps
// à mi-distance entre deux attaques, avec une courte jonction stéréo.
export function localDrumSwap({L,R,bL,bR,sr,bsr,beats,source}){
  if(sr!==bsr||![5,9].includes(beats?.length)||source?.length!==beats.length)return null;
  const valid=(grid,n)=>grid[0]>=0&&grid.at(-1)*sr<=n+1&&grid.every((t,i)=>Number.isFinite(t)&&
    (!i||t-grid[i-1]>.23&&t-grid[i-1]<1.1));
  if(!valid(beats,Math.min(L.length,R.length))||!valid(source,Math.min(bL.length,bR.length)))return null;
  const start=Math.round(beats[0]*sr),end=Math.round(beats.at(-1)*sr);
  const target=beats.map(t=>Math.round(t*sr)-start),input=source.map(t=>Math.round(t*sr));
  if(target.some((t,k)=>k&&Math.abs((input[k]-input[k-1])/(t-target[k-1])-1)>.14))return null;
  const n=end-start;
  // Conserver du contexte de chaque côté pour le masque spectral.
  const part=(x,y,i,j)=>{
    const origin=Math.max(0,i-Math.round(.16*sr)),stop=j+Math.round(.16*sr);
    const drums=isolatedDrums(x.subarray(origin,stop),y.subarray(origin,stop),sr);
    return drums&&{...drums,origin};
  };
  const A=part(L,R,start,end);if(!A)return null;
  const B=part(bL,bR,input[0],input.at(-1));if(!B)return null;
  const onset=(d,at)=>{
    const centre=at-d.origin,r=Math.round(sr*.042),block=Math.round(.004*sr);
    let peak=.0001,pos=null;
    for(let i=centre-r;i<centre+r;i+=block){
      if(i<0||i+block>d.L.length)continue;
      let e=0;
      for(let j=i;j<i+block;j++)e+=d.L[j]**2+d.R[j]**2;
      if(e/block>peak){peak=e/block;pos=(i-centre)/sr}
    }
    return pos;
  };
  let pairs=0;
  for(let k=0;k<target.length-1;k++){
    const a=onset(A,target[k]+start),b=onset(B,input[k]);
    if(a==null||b==null)continue;
    if(Math.abs(a-b)>.020)return null;
    pairs++;
  }
  if(pairs<Math.max(3,(target.length-1)/2))return null;
  const mix={L:L.slice(start,end),R:R.slice(start,end)};
  const edge=Math.round(.006*sr),smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  let pa=0,pb=0;
  for(const c of ['L','R']){
    const x=A[c].subarray(start-A.origin,end-A.origin),y=B[c],out=mix[c];
    for(let k=0;k<target.length-1;k++){
      const lo=target[k],hi=target[k+1],mid=(hi+lo)>>1;
      const a=input[k]-B.origin-lo,b=input[k+1]-B.origin-hi;
      for(let i=lo;i<hi;i++){
        const w=smooth((i-mid+edge)/(2*edge));
        const v=(1-w)*(y[i+a]??0)+w*(y[i+b]??0);
        out[i]=v;pa+=x[i]**2;pb+=v*v;
      }
    }
  }
  const gain=Math.sqrt(pa/pb);
  if(!(gain>=.4&&gain<=2.5))return null;
  let original=0,delta=0,peak=0,bump=-Infinity,hole=Infinity;
  for(let k=0;k<target.length-1;k++){
    let p=0,q=0;
    for(const c of ['L','R']){
      const x=A[c],out=mix[c],raw=c==='L'?L:R;
      for(let i=target[k];i<target[k+1];i++){
        const a=raw[start+i],weight=smooth(i/(.01*sr))*smooth((n-1-i)/(.025*sr));
        const v=a+weight*(gain*out[i]-x[start+i-A.origin]);
        out[i]=v;p+=a*a;q+=v*v;delta+=(v-a)**2;peak=Math.max(peak,Math.abs(v));
      }
    }
    const change=10*Math.log10((q+1e-12)/(p+1e-12));
    original+=p;bump=Math.max(bump,change);hole=Math.min(hole,change);
  }
  if(!(peak<.90&&bump<=3&&hole>=-4&&delta>.002*original))return null;
  return {mix,start,end,pairs,bump,hole,deltaDb:10*Math.log10(delta/original)};
}

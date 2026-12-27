/* Effets DJ hors ligne. Temps en secondes du tampon stéréo, beat = durée
   d'un temps en secondes. Les deux canaux partagent la même horloge.
   applyDjEffect ne modifie jamais les entrées. */
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const smooth=t=>0.5-0.5*Math.cos(Math.PI*clamp(t,0,1));
const finite=(x,fallback)=>Number.isFinite(x)?x:fallback;

export const DJ_EFFECTS=Object.freeze([
  'gater','cut','roll','filter-up','filter-down','scratch','spinback','brake'
]);

/**
 * Applique un effet sur [start, start+duration[.
 * depth (0..1) dose le mélange avec le signal sec.
 * division exprime la période en temps (1/4 = double croche).
 * duty (0..1) règle la partie ouverte du gater/cut.
 * filter-up ouvre un passe-bas, filter-down le ferme. mode:'highpass'
 * permet les mêmes balayages en passe-haut.
 * scratch inverse puis réavance sur un fragment antérieur de division temps.
 * spinback repart en arrière avec accélération, brake ralentit la lecture.
 * roll répète le fragment qui précède start. Les effets sont bornés au tampon.
 * Une demande invalide renvoie les entrées intactes.
 */
export function applyDjEffect(L,R,sr,plan){
  if(!(L instanceof Float32Array)||!(R instanceof Float32Array)||L.length!==R.length||
     !Number.isFinite(sr)||sr<=0||!plan||!DJ_EFFECTS.includes(plan.type)||
     !Number.isFinite(plan.start)||!Number.isFinite(plan.duration)||plan.duration<=0||
     !Number.isFinite(plan.beat)||plan.beat<=0)return {L,R};
  const n=L.length,start=clamp(Math.round(plan.start*sr),0,n),
    end=clamp(Math.round((plan.start+plan.duration)*sr),0,n),
    depth=clamp(finite(plan.depth,1),0,1);
  if(end<=start||depth===0)return {L,R};
  const outL=new Float32Array(L),outR=new Float32Array(R),len=end-start,
    beat=plan.beat*sr,period=Math.max(2,Math.round(beat*clamp(finite(plan.division,0.5),0.0625,32))),
    edge=Math.max(1,Math.min(Math.round(sr*clamp(finite(plan.fadeSec,.02),.005,.09)),Math.floor(len/3))),
    wet=i=>depth*Math.min(smooth((i+1)/edge),smooth((len-i)/edge));
  const mix=(i,l,r,w)=>{const k=start+i;outL[k]=L[k]+w*(l-L[k]);outR[k]=R[k]+w*(r-R[k])};
  if(plan.type==='gater'||plan.type==='cut'){
    const duty=clamp(finite(plan.duty,plan.type==='gater'?0.55:0.75),0,1),
      open=Math.round(period*duty),fade=Math.max(1,Math.min(Math.round(sr*clamp(finite(plan.edgeSec,.004),.002,.015)),Math.floor(open/2),Math.floor((period-open)/2)));
    for(let i=0;i<len;i++){
      const p=i%period;
      const g=open===period?1:open===0?0:p<open?
        Math.min(smooth((p+1)/fade),smooth((open-p)/fade)):0;
      const k=start+i;mix(i,L[k]*g,R[k]*g,wet(i));
    }
  }else if(plan.type==='filter-up'||plan.type==='filter-down'){
    const hp=plan.mode==='highpass',up=plan.type==='filter-up',
      lo=hp?30:180,hi=Math.min(sr*0.42,hp?8000:18000);
    if(hi<=lo)return {L,R};
    let a=0,sl1=0,sl2=0,sr1=0,sr2=0,step=0;
    for(let i=0;i<len;i++){
      // Interpolation du coefficient par blocs de 32 échantillons.
      if(i%32===0){
        const q=clamp((i+Math.min(32,len-i))/Math.max(1,len-1),0,1),
          f=lo*Math.pow(hi/lo,up?q:1-q),target=1-Math.exp(-2*Math.PI*f/sr);
        if(i===0){const f0=up?lo:hi;a=1-Math.exp(-2*Math.PI*f0/sr)}
        step=(target-a)/Math.min(32,len-i);
      }
      a+=step;const k=start+i,l=L[k],r=R[k];
      sl1+=a*(l-sl1);sr1+=a*(r-sr1);
      const l1=hp?l-sl1:sl1,r1=hp?r-sr1:sr1;
      sl2+=a*(l1-sl2);sr2+=a*(r1-sr2);
      mix(i,hp?l1-sl2:sl2,hp?r1-sr2:sr2,wet(i));
    }
  }else{
    const span=Math.min(start,period);
    if((plan.type==='roll'||plan.type==='scratch'||plan.type==='spinback')&&span<2)return {L,R};
    const read=(x,p)=>{
      if(p<0||p>=n)return 0;
      const k=Math.floor(p),q=p-k;
      return x[k]+((x[k+1]??x[k])-x[k])*q;
    };
    for(let i=0;i<len;i++){
      let p;
      if(plan.type==='roll')p=start-span+(i%span);
      else if(plan.type==='scratch'){
        const phase=(i%(2*span))/span;
        p=start-span*(phase<=1?phase:2-phase);
      }else if(plan.type==='spinback'){
        const q=i/Math.max(1,len-1);p=start-span*q*q;
      }else{
        const q=i/Math.max(1,len-1);p=start+len*(q-q*q/2);
      }
      let l=read(L,p),r=read(R,p);
      if(plan.type==='roll'){
        // Raccord court à chaque répétition, prélevé en fin de fragment.
        const phase=i%span,xf=Math.max(1,Math.min(Math.round(sr*clamp(finite(plan.edgeSec,.008),.004,.016)),Math.floor(span/4)));
        if(phase<xf){
          const w=smooth((phase+1)/xf),prev=start-xf+phase;
          l=read(L,prev)*(1-w)+l*w;r=read(R,prev)*(1-w)+r*w;
        }
      }
      mix(i,l,r,wet(i));
    }
  }
  return {L:outL,R:outR};
}

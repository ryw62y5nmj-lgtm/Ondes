// Mesure sur les signaux alignés réellement rendus. La compensation ne
// renforce jamais une opposition de phase et reste neutre aux deux extrémités.
export function crossfadeCompensation({aL,aR,aOffset=0,bL,bR,bOffset=0,
    sr,seconds,gainA=1,gainB=1,curveA,curveB,hz=200}) {
  const neutral=()=>({curve:null,correlation:0,applied:false});
  if(!(sr>0&&seconds>0&&hz>0)||!curveA?.length||!curveB?.length||
      !aL||!aR||!bL||!bR||aOffset<0||bOffset<0)return neutral();
  const count=Math.min(Math.floor(seconds*sr),aL.length-aOffset,aR.length-aOffset,
    bL.length-bOffset,bR.length-bOffset);
  if(count<sr*.25)return neutral();
  // Moyennes séparées par canal pour écarter une composante continue.
  let aa=0,bb=0,ab=0,frames=0;
  const sa=[0,0],sb=[0,0];
  for(let i=0;i<count;i+=11){
    for(let ch=0;ch<2;ch++){
      const a=(ch?aR:aL)[aOffset+i],b=(ch?bR:bL)[bOffset+i];
      if(!Number.isFinite(a)||!Number.isFinite(b))return neutral();
      aa+=a*a;bb+=b*b;ab+=a*b;sa[ch]+=a;sb[ch]+=b;
    }
    frames++;
  }
  for(let ch=0;ch<2;ch++){
    aa-=sa[ch]*sa[ch]/frames;bb-=sb[ch]*sb[ch]/frames;ab-=sa[ch]*sb[ch]/frames;
  }
  if(aa/(2*frames)<1e-10||bb/(2*frames)<1e-10)return neutral();
  const correlation=Math.max(-1,Math.min(1,ab/Math.sqrt(aa*bb)));
  // La zone de 0 à 0,2 reste en puissance constante. Au-delà, la
  // compensation rapproche le fondu d'une loi linéaire pour les signaux liés.
  const weight=Math.max(0,Math.min(1,(correlation-.2)/.4));
  if(!weight)return {curve:null,correlation,applied:false};
  const curve=new Float32Array(Math.max(curveA.length,curveB.length)).fill(1);
  aa*=gainA*gainA;bb*=gainB*gainB;ab*=gainA*gainB*weight;
  for(let i=0;i<curve.length;i++){
    const t=i/hz;if(t<=0||t>=seconds)continue;
    const ga=curveA[Math.min(i,curveA.length-1)],gb=curveB[Math.min(i,curveB.length-1)];
    const base=ga*ga*aa+gb*gb*bb,actual=base+2*ga*gb*ab;
    if(base>0&&actual>0)curve[i]=Math.max(Math.SQRT1_2,Math.min(1,Math.sqrt(base/actual)));
  }
  return {curve,correlation,applied:true};
}

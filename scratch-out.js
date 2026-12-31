// Final autonome sur la grille mesurée de A. Les cuts citent l'entrée de B.
// Chaque scratch déplace une seule tête de lecture stéréo sur un son capturé.
import {estimatedTruePeak,PEAK_CEILING,strongOnsets,zpf} from './dsp.js?v=2612292400';

const fail=why=>({ok:false,why});
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
function smooth(t){t=clamp(t,0,1);return t*t*(3-2*t)}
// Une seule question/réponse, reprise au même endroit dans la mesure
// suivante. Sur quatre temps, les deux réponses se suivent à un temps d'écart.
// Le premier appui et l'espace avant le rappel restent à la platine A.
const figures={8:[1,.5,.75],4:[.5,.75,1]};
function score(beats,variant,percussive){
  const events=[],step=beats===8?4:1;
  let pos=beats===8?6:2.5;
  const q=figures[beats][variant],cut=beats===8&&!percussive?.5:.25;
  const hand=beats===8?.5:.25;
  // Enchaîner la prise et la réponse sans réintroduire un bout de mot
  // entre elles. Si un seul quart de temps reste avant la boucle, le jouer
  // en entier dans le retour de main, sur les deux réponses.
  const gap=pos-(q+step+cut+hand);
  for(const offset of [0,step]){
    events.push({q:q+offset,d:cut,kind:'cut'});
    events.push({q:q+offset+cut,d:hand+(gap===.25?.25:0),kind:'scratch'});
  }
  for(const d of beats===8?[.5,.5,.25,.25]:[.5,.25,.25]){
    events.push({q:pos,d,kind:'loop'});pos+=d;
  }
  events.push({q:pos,d:beats-pos,kind:'scratch'});
  return events;
}

// Évaluer les deux emplacements ensemble. Une tenue dans le médium
// (parole, chant, instrument) coûte plus cher à masquer qu'un bref accent.
// L'historique ne départage que des écarts de niveau peu perceptibles.
function placeFigure(a,sr,times,preferred,percussive,words){
  const beats=times.length-1,at=clock(times,sr,a.L.length,score(beats,0,false));
  const mid=x=>zpf(zpf(x,'highpass',260,sr),'lowpass',Math.min(3400,sr*.4),sr);
  const band={L:mid(a.L),R:mid(a.R)};
  const levels=Array.from({length:beats*4},(_,i)=>{
    const start=at(i/4),end=at((i+1)/4),split=Math.round((start+end)/2);
    return .65*Math.min(rms(band,start,split),rms(band,split,end))+.35*rms(band,start,end);
  });
  const costs=figures[beats].map((_,v)=>{
    const events=score(beats,v,percussive);
    // Seules les frontières entre le son direct et le motif peuvent
    // couper un mot en deux. Ignorer les jointures internes du motif.
    if(words?.length){
      for(let i=0;i<events.length;i++){
        const {q,d}=events[i];
        const edges=[];
        if(!i||events[i-1].q+events[i-1].d<q)edges.push(q);
        if(events[i+1]?.q>q+d)edges.push(q+d);
        if(edges.some(pos=>{
          const t=at(pos)/sr;
          return words.some(([start,end])=>start+.025<t&&t<end-.025);
        }))return Infinity;
      }
    }
    const spans=events.slice(0,4).map(({q,d})=>
      levels.slice(4*q,4*(q+d)).reduce((sum,x)=>sum+x,0)/(4*d));
    return spans.reduce((s,x)=>s+x,0)/4+.6*Math.max(...spans);
  });
  const best=Math.min(...costs);
  if(!Number.isFinite(best))return -1;
  return costs[preferred]<=best*1.08+1e-6?preferred:costs.indexOf(best);
}

// Conserver tous les appuis de A tant qu'on le réentend. Sur la partie où
// seule la boucle tourne, répartir l'écart de durée du dernier geste, qui
// prépare la pulsation de B. Ni le début de boucle ni le relais ne bougent.
function clock(times,sr,length,phrase,bBeat){
  const beats=times.length-1,loop=phrase[4].q,final=phrase.at(-1);
  const grid=q=>{
    if(q===beats)return length;
    const k=Math.floor(q);
    return sr*(times[k]+(q-k)*(times[k+1]-times[k]));
  };
  const natural=length-grid(final.q);
  const shift=bBeat?natural-clamp(final.d*bBeat*sr,.88*natural,1.12*natural):0;
  return q=>q===beats?length:Math.round(grid(q)+shift*clamp((q-loop)/(final.q-loop),0,1));
}
function rms({L,R},from=0,to=L.length){
  let sum=0;
  for(let i=from;i<to;i++)sum+=L[i]*L[i]+R[i]*R[i];
  return Math.sqrt(sum/(2*(to-from)));
}

// Pour le cut, prendre la première attaque franche. Pour le disque, préférer
// une syllabe ou une frappe qui porte encore après 50 ms de déplacement.
function pickCue(x,sr,sustain){
  const step=Math.round(.008*sr),n=x.L.length;
  const levels=[];
  for(let i=0;i+step<=n;i+=step)levels.push(rms(x,i,i+step));
  let best=0,start=0;
  for(let i=0;i+8<levels.length;i++){
    const attack=(levels[i]+levels[i+1]+levels[i+2])/3;
    const tail=(levels[i+4]+levels[i+6]+levels[i+8])/3;
    const body=((levels[i+12]||0)+(levels[i+16]||0)+(levels[i+20]||0))/3;
    const score=sustain?Math.sqrt(attack*(tail+.6*body))+.24*attack:attack+.15*tail;
    if(score>best){best=score;start=i}
  }
  if(!sustain)for(let i=0;i<start;i++){
    if((levels[i]+levels[i+1]+levels[i+2])/3>best*.62){start=i;break}
  }
  return {x,score:best,at:Math.max(1,start*step-(sustain?0:Math.round(.002*sr)))};
}
function scratchCue({L,R},sr){
  // La pointe de vitesse ne dépasse pas 2,1×. Atténuer avant rééchantillonnage
  // le haut du spectre qui se replierait et éviter de faire glisser le sub.
  const prepare=x=>zpf(zpf(x.subarray(0,2*sr),'highpass',115,sr,1),'lowpass',sr*.205,sr);
  return pickCue({L:prepare(L),R:prepare(R)},sr,true);
}
function cubic(x,pos){
  const i=Math.floor(pos),t=pos-i,a=x[i-1],b=x[i],c=x[i+1],d=x[i+2];
  return b+.5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(-a+3*b-3*c+d)));
}
function scratch({x,at},n,sr,shape){
  const L=new Float32Array(n),R=new Float32Array(n);
  // Une double passe sur un temps lent, une seule si deux allers-retours
  // dureraient chacun moins d'un dixième de seconde.
  if(n>.46*sr)shape=2;
  else if(shape===2&&n<.20*sr)shape=0;
  const strokes=shape===2?[0,.25,.5,.75,1]:[0,.5,1];
  for(let j=0;j<strokes.length-1;j+=2){
    const first=Math.round(strokes[j]*n),turn=Math.round(strokes[j+1]*n),last=Math.round(strokes[j+2]*n);
    const reach=Math.min(x.L.length-at-3,Math.round(.29*sr),1.24*Math.min(turn-first,last-turn));
    for(let i=first;i<last;i++){
      const forward=i<turn,d=forward?turn-first:last-turn;
      const t=forward?(i-first)/d:(last-i)/d;
      const pos=at+reach*smooth(t),speed=6*t*(1-t)*reach/d;
      // Fermer au point mort et, sur le chirp, juste avant le changement de sens.
      const gate=smooth(speed/.31)*(shape===1?1-smooth((t-.72)/.13):1);
      L[i]=gate*cubic(x.L,pos);R[i]=gate*cubic(x.R,pos);
    }
  }
  return {L,R};
}

export function renderScratchOut({L,R,bL,bR,sr,times,variant=0,bBeat,autoPhrase=false,words,entryLocked=false,percussive=false}={}){
  if(!Number.isInteger(sr)||sr<4000||sr>192000||![0,1,2].includes(variant)||
      ![L,R,bL,bR].every(x=>x instanceof Float32Array)||L.length!==R.length||
      bL.length!==bR.length||bL.length<.09*sr)return fail('audio insuffisant');
  if(!(Array.isArray(times)||ArrayBuffer.isView(times))||![5,9].includes(times.length)||times[0]!==0||
      Math.abs(times.at(-1)*sr-L.length)>1.01)return fail('grille incomplète');
  for(let k=1;k<times.length;k++){
    const d=times[k]-times[k-1];
    if(!Number.isFinite(times[k])||!(d>=.16&&d<=1.6))return fail('temps non valide');
  }
  const a={L,R},b={L:bL.subarray(0,2*sr),R:bR.subarray(0,2*sr)};
  // Le lecteur a déjà affiné l'attaque de B dans le PCM. La chercher de
  // nouveau risquerait de sélectionner un contretemps simplement plus fort.
  const cue=entryLocked?{x:b,at:0,score:rms(b,0,Math.round(.06*sr))}:pickCue(b,sr,false);
  const level=rms(a);
  if(!Number.isFinite(level+rms(b))||level<.0001||cue.score<Math.max(.0005,level*.035))
    return fail('aucune attaque exploitable');
  const srcA=scratchCue(a,sr),srcB=scratchCue(b,sr);
  const best=srcA.score>srcB.score?srcA:srcB;
  if(best.score<Math.max(.0005,level*.04))return fail('prise de scratch trop faible');
  const out={L:L.slice(),R:R.slice()},events=[],beats=times.length-1;
  if(autoPhrase)variant=placeFigure(a,sr,times,variant,percussive,words);
  if(variant<0)return fail('aucun emplacement sans couper un mot');
  const phrase=score(beats,variant,percussive);
  // Conserver le même timbre sur les trois retours du disque. B intervient
  // à la place de A seulement si la prise de A est trop faible.
  const reply=srcA.score>=best.score*.44?srcA:srcB;
  const period=Number.isFinite(bBeat)&&bBeat>=.16&&bBeat<=1.6?bBeat:null;
  const sample=clock(times,sr,L.length,phrase,period);
  const attacks=strongOnsets(b.L,b.R,sr);
  // La dernière mesure et la première pulsation sont déjà normalisées par
  // titre. N'intervenir qu'au-delà de 4 dB d'écart local, de 3 dB au plus.
  const tail=rms(a,sample(beats-4));
  const head=rms(b,0,Math.min(b.L.length,Math.round((period||times[1])*sr)));
  const arrival=clamp(head,tail/10**(.2),tail*10**(.2));
  let entryGain=head>0?clamp(arrival/head,10**(-.15),10**(.15)):1;
  if(entryGain>1)entryGain=Math.min(entryGain,Math.max(1,(PEAK_CEILING-.003)/estimatedTruePeak(b.L,b.R)));
  let loopGain;
  for(let i=0;i<phrase.length;i++){
    const {kind,q,d}=phrase[i],first=sample(q),last=i===phrase.length-1;
    const direct=kind!=='scratch';
    const span=sample(q+d)-first;
    const n=direct?Math.min(span,b.L.length-cue.at):span;
    if(kind==='loop'&&n<span)return fail('prise trop courte pour la boucle');
    const source=direct?cue:reply;
    const take=direct?{L:b.L.subarray(cue.at,cue.at+n),R:b.R.subarray(cue.at,cue.at+n)}:
      scratch(source,n,sr,last?2:0);
    const power=rms(take);
    if(!(power>1e-5))return fail('prise silencieuse');
    const local=.65*level+.35*clamp(rms(a,first,first+n),level*.65,level*1.35);
    const target=last?arrival:kind==='loop'?Math.sqrt(tail*arrival):local;
    const safe=(PEAK_CEILING-.003)/estimatedTruePeak(take.L,take.R);
    let gain=Math.min(1.95,target*(direct?1:.91)/power,safe);
    // Même prise et même volume à chaque tour, y compris les doubles croches.
    if(kind==='loop'){
      loopGain??=gain;
      gain=Math.min(loopGain,safe);
    }
    if(gain*power<.12*level)return fail('réponse inaudible');
    // Une source à la fois sur les deux canaux. Le dernier geste se referme
    // directement sur le silence, sans laisser repasser A avant le départ de B.
    const linkedIn=events.at(-1)?.end===first/sr;
    const linkedOut=last||sample(phrase[i+1].q)===first+n;
    const edge=Math.max(2,Math.min(.004*sr,n/5));
    // Couper avant une deuxième frappe très proche de la relance (flam).
    // La prise reste à hauteur native et le temps suivant ne se décale pas.
    const next=direct&&attacks.find(p=>p>cue.at+n-Math.min(.026*sr,n*.22)&&p<cue.at+n);
    const stop=next?next-cue.at:n;
    const release=percussive&&kind==='loop' ? .5*stop : edge;
    const attack=direct?Math.max(2,.0015*sr):edge;
    for(let k=0;k<n;k++){
      const up=smooth(k/attack),down=smooth((stop-1-k)/release);
      const wet=up*down*gain,dry=(linkedIn?0:1-up)+(linkedOut?0:1-smooth((n-1-k)/edge));
      out.L[first+k]=dry*L[first+k]+wet*take.L[k];
      out.R[first+k]=dry*R[first+k]+wet*take.R[k];
    }
    events.push({kind,start:first/sr,end:(first+n)/sr,source:source===srcA?'A':'B',src:source.at/sr});
  }
  out.L[L.length-1]=out.R[R.length-1]=0;
  if(!(estimatedTruePeak(out.L,out.R)<=PEAK_CEILING+1e-6))return fail('crête trop haute');
  return {ok:true,...out,events,variant,entryGain};
}

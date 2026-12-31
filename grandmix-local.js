// GrandMix local. Le seul matériau utilisé est le PCM décodé de la paire.
// Tout le travail sur les échantillons se fait dans le worker.
import {localDrumSwap} from './drum-local.js?v=2612312000';
import {renderDjEntry} from './dj-entry.js?v=2612312200';
import {strongOnsets,estimatedTruePeak,PEAK_CEILING,clickRate} from './dsp.js?v=2612292400';

const db=r=>10*Math.log10(Math.max(1e-12,r));
const failed=why=>({ok:false,why});

// En l'absence de grille, exiger une série de cinq attaques consécutives
// régulières. Ne jamais fabriquer une horloge pour une nappe ou un silence.
function stableBeats(times,preferLast){
  let best=[];
  for(let i=0;i+4<times.length;i++){
    const step=(times[i+4]-times[i])/4;
    if(step<.2||step>1.5)continue;
    let j=i;
    while(j+1<times.length&&j-i<8&&Math.abs(times[j+1]-times[j]-step)<.15*step)j++;
    if(j-i>=4&&(j-i+1>best.length||preferLast&&j-i+1===best.length))best=times.slice(i,j+1);
  }
  return best;
}

// Une grille de morceau peut être juste en moyenne mais légèrement en
// avance sur la batterie de cette mesure. Mesurer le retard sur le PCM de
// sortie, donc APRÈS la rampe AutoMix. Corriger la phase et la dérive lentes
// sans déplacer un temps isolé sur une caisse claire jouée en arrière.
function lockToDrums(beats,onsets){
  const grid=beats.slice(-9),last=grid.length-1,period=(grid[last]-grid[0])/last;
  const radius=Math.min(.05,period*.095),votes=[];
  for(let i=0;i<grid.length;i++){
    const hit=onsets.find(t=>Math.abs(t-grid[i])<radius);
    if(hit!=null)votes.push({i,delay:hit-grid[i]});
  }
  const required=Math.max(3,Math.ceil(last*.6));
  if(votes.length<required)return grid;
  const median=values=>{
    const a=values.sort((x,y)=>x-y),mid=a.length>>1;
    return a.length%2?a[mid]:(a[mid-1]+a[mid])/2;
  };
  // Pente médiane sur plusieurs appuis : un contretemps ne donne pas
  // le tempo. Une correction importante demanderait de réanalyser le titre.
  const slopes=[];
  for(const a of votes)for(const b of votes)
    if(b.i-a.i>=2)slopes.push((b.delay-a.delay)/(b.i-a.i));
  const drift=median(slopes);
  if(Math.abs(drift)>Math.min(.006,period*.012))return grid;
  const offset=median(votes.map(p=>p.delay-drift*p.i)),at=i=>offset+drift*i;
  if(votes.filter(p=>Math.abs(p.delay-at(p.i))<.009).length<required||
     Math.max(Math.abs(at(0)),Math.abs(at(last)))<.007)return grid;
  return grid.map((t,i)=>t+Math.max(-radius,Math.min(radius,at(i))));
}

// Classer les attaques sur la montée d'énergie, pas sur le seul volume.
// Les temps de B ne servent qu'à trouver les prises. A commande chaque départ.
function rankedBars(m,positions,onsets){
  const {bL,bR,bsr}=m;
  const w=Math.round(.048*bsr);
  const energy=at=>{
    let e=0;
    for(let i=at;i<at+w;i++)e+=bL[i]**2+bR[i]**2;
    return e/(2*w);
  };
  const cues=positions.map(t=>{
    // Ne pas confondre la phase d'une note tenue avec une frappe.
    const hit=onsets.find(o=>Math.abs(o-t)<=.045);
    const i=Math.round((hit??t)*bsr);
    if(i<0||i+3*w>bL.length)return {score:0};
    // L'attaque suivante peut être une double croche, ou un petit rebond
    // à moins de 120 ms. Évaluer la décroissance avant cette attaque et
    // arrêter la prise pour ne pas importer le second coup au tempo de B.
    const next=onsets.find(o=>o>i/bsr+.025);
    const stop=next==null?bL.length:Math.round((next-.002)*bsr);
    const level=energy(i),tail=energy(Math.max(i,Math.min(i+2*w,stop-w)));
    const rise=Math.max(0,level-tail);
    return {i,stop,score:hit!=null&&rise>Math.max(.000001,level*.15)?rise/Math.sqrt(level+.000001):0};
  });
  const ranked=[];
  for(let i=0;i+3<cues.length;i++){
    const bar=cues.slice(i,i+4);
    if(bar.some(c=>c.i==null)||bar.filter(c=>c.score>.001).length<2)continue;
    const accent=m.donorDownbeats?.some(t=>Math.abs(t-positions[i])<.025)?1.35:1;
    ranked.push({bar,score:accent*bar.reduce((s,c)=>s+c.score,0)});
  }
  // Deux fenêtres voisines peuvent contenir la même frappe dominante.
  // Chercher une autre prise si ce premier choix échoue au contrôle audio.
  const bars=[],used=new Set();
  for(const {bar} of ranked.sort((a,b)=>b.score-a.score)){
    const strongest=bar.reduce((a,b)=>a.score>b.score?a:b);
    if(used.has(strongest.i))continue;
    used.add(strongest.i);
    bars.push(bar.map(c=>{
      const point=c.score>.001?c:strongest;
      return {start:point.i,stop:point.stop};
    }));
    if(bars.length===2)break;
  }
  return bars;
}

// Copier les prises à hauteur d'origine. Les emplacements des cuts sont
// recalculés pour chaque temps de A, même pendant une rampe de tempo.
function makeAnswers(m,times,bar,n){
  const {bL,bR,sr,bsr}=m,out={L:new Float32Array(n),R:new Float32Array(n),available:new Map()};
  const edges=times.map(t=>Math.round(t*sr)-Math.round(times[0]*sr));
  for(let k=0;k<edges.length-1;k++){
    const {start:at,stop}=bar[k%4],start=edges[k],end=edges[k+1];
    let i=start;
    for(;i<end;i++){
      const p=at+(i-start)*bsr/sr,j=Math.floor(p),w=p-j;
      if(j+1>=bL.length||p>=stop)break;
      out.L[i]=bL[j]+w*(bL[j+1]-bL[j]);
      out.R[i]=bR[j]+w*(bR[j+1]-bR[j]);
    }
    out.available.set(start,i-start);
  }
  return out;
}

function exchange(m,times,bar,family,answerGain=1){
  const {sr,L,R,variant=0}=m;
  if(family==='combo'&&times.length<9)return null;
  const pulse=times.slice(family==='combo'?-9:-5);
  const grid=pulse.map(t=>Math.max(0,Math.min(t,m.until??Infinity,L.length/sr)));
  const start=Math.round(grid[0]*sr),end=Math.round(grid.at(-1)*sr);
  const a={L:L.subarray(start,end),R:R.subarray(start,end)},b=makeAnswers(m,grid,bar,end-start);
  const mix={L:a.L.slice(),R:a.R.slice()},events=[];
  const entry={family,variant,distantKey:!!m.distantKey,beatTimes:grid,start:grid[0],end:grid.at(-1),loopStart:family==='cuts'?null:grid.at(-5)};
  if(!renderDjEntry({entry,a,b,mix,sr,answerGain,pulse,offsetS:-start/sr,timeline:events})||events.length<3)return null;
  let before=0,delta=0,bump=-Infinity,hole=Infinity;
  for(let k=1;k<grid.length;k++){
    let p=0,q=0;
    for(let i=Math.round(grid[k-1]*sr)-start;i<Math.round(grid[k]*sr)-start;i++){
      p+=a.L[i]**2+a.R[i]**2;q+=mix.L[i]**2+mix.R[i]**2;
      delta+=(mix.L[i]-a.L[i])**2+(mix.R[i]-a.R[i])**2;
    }
    const change=db((q+1e-9)/(p+1e-9));
    before+=p;bump=Math.max(bump,change);hole=Math.min(hole,change);
  }
  // Plusieurs rappels d’une même frappe peuvent dépasser le niveau du
  // temps de A. Baisser seulement les prises de B (5 dB au plus), une
  // seule fois. Le nouveau rendu repasse tous les contrôles de niveau.
  if(answerGain===1&&bump>3&&bump<=7)
    return exchange(m,times,bar,family,10**(-Math.min(5,bump-1.5)/20));
  if(!(before>0&&delta>.01*before&&bump<=3&&hole>=-6))return null;
  entry.answerGain=answerGain;
  entry.events=events.map(e=>({start:e.start+start/sr,end:e.end+start/sr}));
  return {mix,start,end,pairs:events.length,bump,hole,deltaDb:db(delta/before),sourceStart:bar[0].start/m.bsr,djEntry:entry};
}

export function recoveryRender(m,limits){
  // Appliquer les niveaux de lecture avant de comparer les attaques.
  // Deux canaux mono peuvent partager la même vue dans un rendu hors ligne.
  if(m.gainB!=null&&m.gainB!==1){
    if(!(Number.isFinite(m.gainB)&&m.gainB>0))return failed('niveau B invalide');
    const scale=x=>x.map(v=>v*m.gainB);
    const bL=scale(m.bL),bR=m.bL===m.bR?bL:scale(m.bR);
    m={...m,bL,bR};
  }
  const {L,R,sr,bL,bR,bsr,playbackGain=1}=m;
  const until=Math.min(m.until??Infinity,L.length/sr);
  if(!(sr>=1000&&bsr>=1000&&until>=.8&&L.length===R.length&&bL.length===bR.length&&playbackGain>0))
    return failed('audio insuffisant');
  const original=estimatedTruePeak(L,R)*playbackGain;
  if(!Number.isFinite(original)||!Number.isFinite(estimatedTruePeak(bL,bR)))return failed('audio non fini');
  const result=(take,gridBased)=>{
    if(!take)return null;
    const {mix,start,end,pairs,deltaDb,bump,hole,sourceStart,djEntry}=take;
    if(end>Math.round(until*sr))return null;
    const peak=estimatedTruePeak(mix.L,mix.R)*playbackGain;
    if(!(peak<=PEAK_CEILING))return null;
    const clicks=clickRate(mix.L,mix.R,sr),clicksOrig=clickRate(L,R,sr,start,end);
    if(!(clicks-clicksOrig<=limits.maxClickAdd))return null;
    const l=L.slice(),r=R.slice();l.set(mix.L,start);r.set(mix.R,start);
    const truePeak=estimatedTruePeak(l,r)*playbackGain;
    if(!(truePeak<=PEAK_CEILING*10**(.05/20)))return null;
    return {ok:true,L:l,R:r,sourceStart,...(djEntry?{djEntry}:{remix:{
      id:'drumSwap',label:'Drum Swap · estimation locale',beats:m.drumWindow.beats.filter(t=>Math.round(t*sr)>=start).length-1,start:start/sr,end:end/sr}}),
      metrics:{recovery:true,gridBased,events:pairs,deltaDb,bumpDb:bump,holeDb:hole,holeSec:0,
        truePeak,truePeakDb:db(truePeak**2),peakValid:true,clicks,clicksOrig,limitDb:0},transfer:[l.buffer,r.buffer]};
  };
  if(m.drumWindow){
    const drums=result(localDrumSwap({...m,...m.drumWindow}),true);
    if(drums)return drums;
  }
  if(m.drumsOnly)return failed('batterie non isolable');
  const beats=(m.beatT||[]).filter(t=>t>=0&&t<=until+.00001);
  const gridBased=beats.length>=5;
  const attacks=Array.from(strongOnsets(L,R,sr),i=>i/sr).filter(t=>t<until);
  const times=gridBased?lockToDrums(beats,attacks):stableBeats(attacks,true);
  if(times.length<5)return failed('appuis de A insuffisants');
  const onsets=Array.from(strongOnsets(bL,bR,bsr),i=>i/bsr);
  let bars=rankedBars(m,m.donorBeats||[],onsets);
  if(!bars.length)bars=rankedBars(m,onsets,onsets);
  if(!bars.length)return failed('aucune mesure rythmée dans cet extrait');
  const order=m.families||['cuts','loop','combo'];
  for(const family of order){
    if(family==='combo'&&times.length<9)continue;
    for(const bar of bars)for(let i=0;i<3;i++){
      const variant=((m.variant??0)+i)%3;
      const render=result(exchange({...m,variant},times,bar,family),gridBased);
      if(render)return render;
    }
  }
  return failed('aucun geste suffisamment net et calé');
}

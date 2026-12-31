// Plan en secondes source de A. Seuls des repères réellement analysés
// passent au worker. Ne conserver ni tampon audio ni identifiant de titre.
const techniques={
  drumSwap:     ['Drum Swap',    'drums'],
  grooveSwap:   ['Groove Swap',  'groove'],
  beatJuggling: ['Beat Juggling','drums'],
  acapellaDrop: ['Acapella Drop','drums'],
  loopRoll:     ['Loop Roll',    'drums'],
  melodySwitch: ['Melody Switch','melody'],
  fakeDrop:     ['Fake Drop',    'hybrid']
};
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
const rms=(src,from,to)=>{
  if(!src?.L||!src?.R||from<0||to>Math.min(src.L.length,src.R.length)||to<=from)return 0;
  let p=0,n=0;
  for(let i=from;i<to;i+=8){p+=src.L[i]**2+src.R[i]**2;n+=2}
  return Number.isFinite(p)?Math.sqrt(p/n):0;
};

// Contrôler la présence de chaque partie là où on va l'entendre. Une
// basse muette dans l'intro peut être très forte à la fin du même extrait.
export function remixProfile(stems,sample,times,sr){
  const level={},active={},attack=[],perBeat={};
  for(const role of ['drums','bass','other']){
    const stem=stems?.[role];
    const energy=times.slice(1).map((t,i)=>rms(stem,sample(times[i]),sample(t)));
    perBeat[role]=energy;
    level[role]=Math.sqrt(energy.reduce((n,x)=>n+x*x,0)/energy.length)||0;
    active[role]=energy.filter(v=>v>Math.max(.001,level[role]*.15)).length/energy.length;
    if(role==='drums')for(const t of times.slice(0,-1)){
      const s=sample(t),d=Math.round(.055*sr);
      const hit=rms(stem,s,s+d),tail=rms(stem,s+d,s+2*d);
      attack.push(hit>.004&&hit>1.3*tail?hit:0);
    }
  }
  return {level,active,attack,perBeat};
}

// Fermer le fondu avant une vraie frappe plutôt que rogner son attaque.
// Garder le début de la phrase de A intact et chercher d'abord un premier
// temps de mesure, puis un troisième temps quand le préambule est court.
function swapEntry(times,b,limit){
  const n=times.length-1,active=(role,i)=>b.perBeat[role][i]>=Math.max(.001,b.level[role]*.25);
  // Réserver au moins un temps d'annonce avant le départ d'AutoMix.
  const grid=[4,8,2,6].filter(i=>i+2<=n&&times[i+1]<=limit+.025);
  const usable=grid.filter(i=>active('drums',i));
  const hit=usable.find(i=>b.attack[i]>0)??usable[0];
  if(hit==null)return null;
  const ramp=(i,length)=>{
    // L'alignement mesuré admet jusqu'à 20 ms de décalage. Ouvrir à
    // fond 24 ms avant le repère protège aussi les frappes en avance.
    const end=times[i]-.024;
    return [end-Math.min(.14,length*(times[i]-times[i-1])),end];
  };
  const drums=ramp(hit,.2);
  // Laisser d'abord la batterie de B répondre à la basse de A. La basse
  // de B doit être présente sur le temps choisi et pas seulement ailleurs.
  const next=times.findIndex((t,i)=>i>hit&&i%4===0&&i+2<=n&&active('bass',i));
  const low=next>=0?next:active('bass',hit)?hit:-1;
  return {drums,bass:low>=0?ramp(low,.13):null};
}

export function chooseRemix({beats,until,occupied=[],a,b,eligible,history=[],recentEntries=[],section,entrySection,
  vocal=false,vocalOnly=false,preferMelody=false,energy=.5,bassBias=0,harmony=0,wide=false,downbeatLimit=Infinity}){
  if(!a||!b||!Number.isFinite(until)||!Array.isArray(beats)||beats[0]!==0)return null;
  const times=beats.filter(t=>t<=until+.001),n=times.length-1;
  if(n<4||times.some((t,k)=>!Number.isFinite(t)||k&&(t-times[k-1]<.2||t-times[k-1]>1.6||
    Math.abs((t-times[k-1])*n/times[n]-1)>.19)))return null;
  const free=(i,j)=>!occupied.some(([s,e])=>s<times[j]+.04&&e>times[i]-.04);
  const ok=r=>a.level[r]>.0015&&b.level[r]>=Math.max(.002,a.level[r]*.2)&&
    b.level[r]<=a.level[r]*4&&b.active[r]>=.45&&a.active[r]>=.3;
  const shape=vocalOnly&&b.perBeat,entry=shape?swapEntry(times,b,downbeatLimit):null;
  const drums=eligible.includes('drums')&&ok('drums')&&(!shape||!!entry);
  const groove=drums&&eligible.includes('groove')&&ok('bass')&&(!shape||!!entry.bass);
  const lead=eligible.includes('melody')&&ok('other')&&harmony>=.58&&!wide;
  const hook=section==='chorus'||section==='drop',lift=entrySection==='drop'||entrySection==='chorus';
  const recent=history.slice(-8),scores={},detail={};
  if(drums){
    scores.drumSwap=3.25+(hook?.35:0);
    if(groove)scores.grooveSwap=3.09+.42*clamp(b.level.bass/b.level.drums-1)+.15*bassBias+(lift?.32:0);
    if(!wide&&n>=8&&free(0,6)&&a.active.drums>=.6&&b.active.drums>=.6){
      // Une mesure entière, puis réponses de deux temps.
      // Les fenêtres brèves concluent sur une demi-mesure de B.
      const indices=n>=13&&free(6,12)?[0,4,8,10,12]:[0,4,6];
      detail.beatJuggling={switches:indices.map(i=>times[i])};
      scores.beatJuggling=1.62+.58*energy+.18*(section==='verse');
    }
    if(vocal&&times[4]<=downbeatLimit+.01&&n>=6&&free(3,5)&&b.attack[4]>.004){
      detail.acapellaDrop={start:times[3],drop:times[4]};
      scores.acapellaDrop=1.78+.58*hook+.26*(section==='verse');
    }
    // Ne jamais boucler une syllabe ou un temps vide. Choisir une vraie
    // attaque de batterie en amont et rejouer les mêmes échantillons.
    const hit=b.attack.indexOf(Math.max(...b.attack));
    if(hit>=0&&b.attack[hit]>0){
      for(let j=Math.floor(n/4)*4;j>=4;j-=4){
        if(!free(j-4,j))continue;
        const t=times.slice(j-4,j+1),mid=(i,q)=>t[i]+q*(t[i+1]-t[i]);
        detail.loopRoll={cue:times[hit],cueEnd:times[hit+1],
          roll:[t[0],t[1],t[2],mid(2,.5),t[3],mid(3,.25),mid(3,.5),mid(3,.75),t[4]]};
        scores.loopRoll=1.63+.42*lift+.37*energy;
        break;
      }
    }
    if(groove&&lead&&eligible.includes('hybrid')&&n>=8&&free(0,5)){
      detail.fakeDrop={switches:[0,times[3],times[4]]};
      scores.fakeDrop=1.59+.60*lift+.32*(section==='break');
    }
  }
  if(lead)scores.melodySwitch=1.58+.46*harmony+.44*preferMelody+.32*(section==='outro')-.48*hook;
  // Les swaps ont la priorité. Une figure récente cède sa place aux
  // alternatives compatibles. La mémoire s'efface au fil des transitions.
  for(const id of Object.keys(scores)){
    const swap=id==='drumSwap'||id==='grooveSwap';
    // Favoriser aussi les gestes compatibles restés absents depuis huit
    // transitions, pour éviter de s'enfermer dans les deux swaps.
    if(!recent.includes(id))scores[id]+=.55;
    recent.forEach((v,i)=>{
      if(id===v)scores[id]-=(swap?2.45:3.1)*(1-(recent.length-1-i)/9);
    });
  }
  // Classer les échanges continus entre eux quand les gestes sont réservés à la voix.
  const choices=Object.keys(scores).filter(id=>!vocalOnly||['drumSwap','grooveSwap','melodySwitch'].includes(id)).sort((x,y)=>scores[y]-scores[x]);
  // Les cuts et les boucles locaux comptent aussi quand une piste séparée
  // redevient disponible. Avec deux choix, préserver au moins l'alternance.
  const family=id=>id==='beatJuggling'?'cuts':id==='loopRoll'?'loop':id;
  const last=(recentEntries.length?recentEntries:recent).slice(-2).map(family);
  const id=choices.find(v=>!last.includes(family(v)))??
    choices.find(v=>family(v)!==last.at(-1))??choices[0];
  if(!id)return null;
  const [label,variant]=techniques[id];
  if(entry&&(id==='drumSwap'||id==='grooveSwap')){
    const {drums}=entry,bass=id==='grooveSwap'?entry.bass:null;
    return {id,label,variant,start:drums[0],drums,bass};
  }
  return {id,label,variant,start:0,...detail[id]};
}

// Les rampes finissent sur l'attaque pour laisser passer son début. Au tout
// premier temps la montée très courte ne déborde pas sur le morceau natif.
export function remixMix(p,t,release,role){
  if(t<p.start||t>=p.end)return 0;
  if(p.drums){
    const low=role==='bass'&&p.bass;
    const [start,end]=low||p.drums;
    if(low&&p.bassRelease){
      const [a,b]=p.bassRelease;
      release=1-smooth((t-a)/(b-a));
    }
    return smooth((t-start)/(end-start))*release;
  }
  const edge=p.id==='melodySwitch'?.095:p.id==='grooveSwap'?.024:.008;
  let mix=smooth((t-p.start)/edge);
  const points=p.switches;
  if(points)for(let k=1;k<points.length;k++){
    const u=smooth((t-points[k]+.009)/.009);
    mix+=k%2?-u:u;
  }
  return clamp(mix)*release;
}

// Le roulement est écrit sur une copie de la batterie de B dans le worker.
// Les fenêtres de la fin de boucle et du prochain départ se recouvrent
// juste avant chaque temps. À la sortie, le disque B a continué d'avancer.
export function rollDrums(b,p,sr,origin){
  const sample=t=>Math.round((t-origin)*sr),grid=p.roll.map(sample);
  const cue=sample(p.cue),limit=sample(p.cueEnd);
  if(grid.at(-1)<=0||grid[0]>=b.L.length)return b;
  if(cue<0||limit>Math.min(b.L.length,b.R.length)||grid[0]<0||grid.at(-1)>b.L.length)
    throw Error('Boucle GrandMix hors du rendu');
  const out={};
  for(const c of ['L','R']){
    const x=b[c],y=out[c]=x.slice();
    for(let k=0;k<grid.length-1;k++){
      const lo=grid[k],hi=grid[k+1],edge=Math.min(Math.round(sr*.005),(hi-lo)>>2);
      for(let i=lo;i<hi;i++){
        const j=cue+i-lo;
        // La durée d'une frappe peut être légèrement plus courte que le
        // temps cible. Fondre vers la piste continue dans ce cas.
        const first=k===0?smooth((i-lo)/edge):1;
        const last=smooth((Math.min(hi-i,limit-j)-1)/edge);
        const next=k===grid.length-2||limit-j<hi-i?x[i]:x[cue];
        y[i]=x[i]*(1-first)+first*((j<limit?x[j]:0)*last+next*(1-last));
      }
    }
  }
  return out;
}

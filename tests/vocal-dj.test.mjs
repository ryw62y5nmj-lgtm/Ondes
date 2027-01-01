import test from 'node:test';
import assert from 'node:assert/strict';
import {renderVocalDj} from '../vocal-dj.js';
import {PEAK_CEILING,estimatedTruePeak,clickRate,zpf} from '../dsp.js';

// Signaux de contrôle, avec un fond de A grave et un noyau voisé de B
// entre deux silences. Aucun extrait de morceau n'est nécessaire aux tests.
const tone=(hz,t)=>Math.sin(2*Math.PI*hz*t);
function sample(sr=12000,count=8,beat=.625){
  const times=[0];
  for(let i=0;i<count;i++)times.push(times[i]+beat+.006*Math.sin(i));
  const L=Float32Array.from({length:Math.round(sr*times.at(-1))},(_,i)=>.17*tone(56,i/sr));
  const vL=Float32Array.from({length:sr*3},(_,i)=>{
    const t=i/sr-1.10,env=Math.max(0,Math.min(t/.01,1,(.36-t)/.06));
    const vowel=.76*tone(173,t)+tone(346,t)+.5*tone(692,t)+.25*tone(1211,t);
    return .13*env*vowel+.16*tone(55,i/sr);
  });
  return {sr,times,L,R:L.map(v=>-.6*v),vL,vR:vL.map(v=>-.6*v)};
}
const rms=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length);
const span=(x,sr,e)=>x.subarray(Math.round(sr*e.start),Math.round(sr*e.end));
test('Le disque relit uniquement la voix B, laisse la basse de A et rend la main sur le temps fort',()=>{
  for(const [sr,count,beat] of [[8000,4,.34],[12000,8,.625],[44100,4,.71],[48000,8,.5]]){
    const x=sample(sr,count,beat),copy=structuredClone(x);
    const r=renderVocalDj(x);
    assert.ok(r.ok,r.why);assert.deepEqual(x,copy);
    assert.equal(r.L.length,x.L.length);
    assert.equal(r.events.at(-1).end,x.L.length/sr);
    const cue=r.events[0].src;
    assert.ok(Math.abs(cue-1.1)<.018,cue);
    const cut=Math.round(sr*r.events[0].start);
    assert.deepEqual(r.L.slice(0,cut),x.L.slice(0,cut));
    assert.deepEqual(r.R.slice(0,cut),x.R.slice(0,cut));
    assert.equal(r.L.at(-1),0);assert.equal(r.R.at(-1),0);
    assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING+1e-6);
    assert.ok(r.L.every((v,i)=>Math.abs(r.R[i]+.6*v)<2e-6));
    const wet=r.L.map((v,i)=>v-x.L[i]);
    const low=zpf(wet,'lowpass',95,sr);
    for(const e of r.events){
      assert.equal(e.source,'B');assert.equal(e.stem,'vocals');assert.equal(e.src,cue);
      const slice=span(wet,sr,e);
      assert.ok(rms(slice)>.018,e.kind);
      const bass=span(low,sr,e),edge=Math.round(.023*sr);
      assert.ok(rms(bass.subarray(edge,-edge))<.004,e.kind);
    }
    assert.ok(clickRate(r.L,r.R,sr)<.4);
  }
});
test('Un aller-retour chirp, une réponse au fader, puis un double flare. Les boucles relisent la même syllabe',()=>{
  const x=sample(),{sr,times}=x;
  for(const variant of [0,1,2]){
    const r=renderVocalDj({...x,variant,bBeat:.64});
    assert.ok(r.ok,r.why);
    const [cut,scratch,answer,flare]=r.events;
    assert.deepEqual([cut,scratch,answer,flare,r.events.at(-1)].map(e=>e.technique),
      ['punch-in','chirp','transformer','one-click flare','double flare']);
    assert.equal(cut.end,scratch.start);assert.equal(answer.end,flare.start);
    const q=[1,.5,.75][r.variant];
    const start=k=>times[k]+q*(times[k+1]-times[k]);
    assert.ok(Math.abs(cut.start-start(0))<1/sr);
    const answerBeat=[3.5,3,3.25][r.variant];
    assert.ok(Math.abs(answer.start-(times[3]+(answerBeat-3)*(times[4]-times[3])))<1/sr);
    assert.ok(scratch.end-scratch.start>=.9);
    assert.ok(flare.end-flare.start>.6);
    const final=r.events.at(-1);
    assert.ok(Math.abs(final.end-final.start-.96)<.03);
    assert.ok(final.strokes.length>=2);
    const loops=r.events.slice(4,-1);
    assert.equal(loops.length,4);
    assert.ok(loops.every((e,i)=>e.kind==='loop'&&e.end===r.events[5+i].start));
    assert.ok(loops.at(-1).end-loops.at(-1).start<.57*(loops[0].end-loops[0].start));
    const diff=r.L.map((s,i)=>s-x.L[i]);
    const first=span(diff,sr,loops[0]),tail=span(diff,sr,loops.at(-1));
    for(let i=Math.round(sr*.025);i<tail.length-.035*sr;i++)assert.ok(Math.abs(first[i]-tail[i])<.0005);
    // Fermeture chirp au retournement. Contrôler le son et non les libellés.
    const hand=span(diff,sr,scratch),turn=Math.round(.46*scratch.strokes[0][1]*sr);
    assert.ok(rms(hand.slice(turn-30,turn+30))<.03*rms(hand));
    const fader=span(diff,sr,answer);
    assert.ok(rms(fader.slice(.286*fader.length,.31*fader.length))<.06*rms(fader));
  }
});
test('Sans voix valable, aucun cut, scratch ou loop sur le master ou la piste de A',()=>{
  const x=sample(),{sr}=x;
  let seed=5;
  for(const create of [
    ()=>0,t=>.5*tone(60,t),t=>.12*tone(580,t),
    t=>.2*tone(1040,t)*Math.exp(-55*(t%.5)),
    ()=>.07*((seed=16807*seed%2147483647)/2147483647-.5),
  ]){
    const v=Float32Array.from({length:3*sr},(_,i)=>create(i/sr));
    const r=renderVocalDj({...x,vL:v,vR:v,bL:x.vL,bR:x.vR});
    assert.equal(r.ok,false);assert.ok(r.why);assert.equal(r.L,undefined);
  }
  for(const patch of [{vL:null,bL:x.vL},{vR:x.vR.slice(0,200)},{times:[0,.5,.3,.8,1]},
    {variant:9},{vL:x.vL.map((v,i)=>i===125?NaN:v)},{words:[[0,6]]}]){
    assert.equal(renderVocalDj({...x,...patch}).ok,false);
  }
});
test('Le master B ne modifie aucun son du bus même si fourni accidentellement',()=>{
  const x=sample(8000),master=x.vL.map((v,i)=>v+.4*tone(97,i/x.sr));
  const r=renderVocalDj({...x,percussive:true});
  assert.ok(r.ok,r.why);
  assert.deepEqual(renderVocalDj({...x,percussive:true,bL:master,bR:master}),r);
  const c=r.events[0];
  assert.ok(c.end-c.start<.17);
});
test('Le limiteur conserve l’entrée de A et maîtrise les crêtes sur une paire déjà forte',()=>{
  const x=sample(16000);
  x.L=x.L.map((_,i)=>.68*Math.cos(i*2*Math.PI*62/x.sr)+.06*Math.sin(i*.65));
  x.R=x.L;
  x.vL=x.vL.map(v=>v*1.6);x.vR=x.vL;
  const r=renderVocalDj(x);
  assert.ok(r.ok,r.why);
  assert.deepEqual(r.L.slice(0,100),x.L.slice(0,100));
  assert.deepEqual(r.L,r.R);
  assert.equal(r.L.at(-1),0);
  assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING+1e-6);
});
test('Une syllabe parasitée est remplacée sans toucher au calage ni au seuil de contrôle',()=>{
  const sr=12000,times=[0,.5,1,1.5,2,2.5,3,3.5,4];
  const L=Float32Array.from({length:4*sr},(_,i)=>.128*tone(54,i/sr));
  const vowel=t=>Math.max(0,Math.min(t/.01,1,(.36-t)/.06))*(.1*tone(330,t)+.06*tone(660,t));
  const bad=Float32Array.from({length:3*sr},(_,i)=>vowel(i/sr-1));
  for(const k of [1.046,1.076,1.114,1.16])bad[Math.round(sr*k)]+=.45;
  const render=vL=>renderVocalDj({L,R:L,vL,vR:vL,times,sr});
  assert.equal(render(bad).why,'craquements ajoutés');
  const backup=bad.map((x,i)=>x+.67*vowel(i/sr-2)),result=render(backup);
  assert.ok(result.ok,result.why);
  assert.ok(result.events.every(e=>Math.abs(e.src-2)<.01));
  assert.equal(result.events.at(-1).end,4);
  assert.ok(clickRate(result.L,result.R,sr)<=1.2);
});
test('Les scratchs longs occupent plusieurs temps audibles de 87 à 180 BPM sans déplacer le départ',()=>{
  for(const bpm of [87,120,157,180]){
    const x=sample(12000,16,60/bpm),r=renderVocalDj(x);
    assert.ok(r.ok,r.why);
    const scratches=r.events.filter(e=>e.kind==='scratch'),wet=r.L.map((v,i)=>v-x.L[i]);
    assert.equal(scratches.length,3);
    const total=scratches.reduce((sum,e)=>sum+e.end-e.start,0);
    assert.ok(total>=6.8*60/bpm);
    for(const e of scratches){
      const size=e.end-e.start;
      assert.ok(size>1.91*60/bpm&&size<3.12*60/bpm);
      assert.ok(e.strokes.length>=(size>.87?2:1));
      assert.ok(Math.abs(e.strokes.at(-1)[1]-size)<1/x.sr);
      // Une durée affichée plus longue avec une queue muette serait un échec.
      for(let k=0;k<4;k++){
        const a=Math.round((e.start+size*k/4)*x.sr),b=Math.round((e.start+size*(k+1)/4)*x.sr);
        assert.ok(rms(wet.subarray(a,b))>.018,[bpm,e.technique,k]);
      }
    }
    assert.equal(r.events.at(-1).end,x.L.length/x.sr);
  }
});

test('Attaques audibles · relance du cut et de chaque aller sur les subdivisions de A de 87 à 180 BPM',()=>{
  for(const bpm of [87,100,120,129,131,157,180]){
    const x=sample(16000,16,60/bpm),{sr,times}=x;
    const r=renderVocalDj({...x,bBeat:60/bpm*1.07});
    assert.ok(r.ok,r.why);
    const audio=zpf(r.L.map((v,i)=>v-x.L[i]),'highpass',210,sr);
    const check=t=>{
      const i=Math.round(sr*t),h=sr*.001;
      assert.ok([0,1,2,3,4,5].some(k=>rms(audio.subarray(i+k*h,i+(k+1)*h))>.018),
        'attaque tardive à '+bpm+' BPM, position '+t);
    };
    const grid=times.slice(1).flatMap((t,i)=>Array.from({length:4},(_,j)=>times[i]+j*(t-times[i])/4));
    for(const e of r.events){
      check(e.start);
      assert.ok(grid.some(t=>Math.abs(t-e.start)<1/sr));
      for(const [a,b,turn] of e.strokes||[]){
        check(e.start+a);
        assert.ok(grid.some(t=>Math.abs(t-(e.start+a))<1/sr));
        assert.ok(grid.some(t=>Math.abs(t-(e.start+a+(b-a)*turn))<1/sr));
      }
    }
    const cut=r.events[2],second=cut.start+cut.retrigger;
    assert.ok(grid.some(t=>Math.abs(t-second)<1/sr));
    check(second);
    const j=Math.round(second*sr);
    assert.ok(rms(audio.subarray(j-.015*sr,j-.005*sr))<.006);
  }
});

test('Filtre de la voix B · aigus retenus à l’entrée, ouverture puis fermeture sur la dernière figure',()=>{
  const x=sample(24000,8,60/83.4),{sr}=x;
  x.vL=x.vL.map((v,i)=>v+(i>1.10*sr&&i<1.44*sr?.055*tone(3460,i/sr):0));
  x.vR=x.vL.map(v=>-.6*v);
  const r=renderVocalDj({...x,returnToA:true,sendEcho:true});
  assert.ok(r.ok,r.why);
  const wet=r.L.map((v,i)=>v-x.L[i]),high=zpf(wet,'highpass',2600,sr);
  const first=r.events[0],roll=r.events.find(e=>e.kind==='loop'),final=r.events.at(-1);
  assert.ok(first.filter.startHz<=1200&&final.filter.endHz<600);
  const opened=rms(span(high,sr,roll));
  assert.ok(opened>.003&&rms(span(high,sr,first))<opened*.18);
  const tail=span(high,sr,final),n=Math.floor(tail.length*.25);
  assert.ok(rms(tail.slice(-n))<rms(tail.slice(0,n))*.25);
  assert.equal(r.L.at(-1),x.L.at(-1));
  assert.ok(r.echo.L.every((v,i)=>Math.abs(r.echo.R[i]+.6*v)<2e-6));
});

// Les deux syllabes sont réparties à gauche et à droite pour détecter si le
// son relu correspond vraiment à la prise annoncée par la tête de lecture.
function dialogue(count,beat){
  const x=sample(12000,count,beat),{sr}=x;
  const vowel=(at,hz)=>Float32Array.from({length:3*sr},(_,i)=>{
    const t=i/sr-at,env=Math.max(0,Math.min(t/.006,1,(.34-t)/.048));
    return .11*env*(.76*tone(hz,t)+tone(2*hz,t)+.58*tone(3*hz,t)+.38*tone(7*hz,t));
  });
  return {...x,vL:vowel(1.1,171),vR:vowel(1.75,225)};
}
test('Dialogue · deux prises de B, respiration sur A, puis reprises à la noire et à la croche',()=>{
  for(const [count,bpm,variant] of [[8,80,0],[8,145,1],[16,110,1],[16,180,0]]){
    const x=dialogue(count,60/bpm),{sr,times}=x;
    const r=renderVocalDj({...x,variant,returnToA:true,sendEcho:true});
    assert.ok(r.ok,r.why);
    const [call,chirp,answer]=r.events,loops=r.events.filter(e=>e.kind==='loop');
    assert.ok(Math.abs(call.src-1.10)<.012&&Math.abs(answer.src-1.75)<.012);
    assert.equal(r.events.at(-1).src,call.src);
    assert.equal(r.events.at(-1).end,x.L.length/sr);
    assert.ok(chirp.end<answer.start);
    const left=r.L.map((v,i)=>v-x.L[i]),right=r.R.map((v,i)=>v-x.R[i]);
    assert.ok(rms(span(left,sr,call))>10*rms(span(right,sr,call)));
    assert.ok(rms(r.echo.R)>.015&&rms(r.echo.L)<.00001);
    const start=count===8?4:10;
    const offsets=count===8?[0,1,2,2.5]:[0,1,2,2.5,3,3.5];
    assert.equal(loops.length,offsets.length);
    for(const [i,e] of loops.entries()){
      const q=start+offsets[i],k=Math.floor(q);
      assert.equal(e.src,answer.src);
      assert.ok(Math.abs(e.start-(times[k]+(q-k)*(times[k+1]-times[k])))<1/sr);
      assert.ok(rms(span(right,sr,e))>10*rms(span(left,sr,e)));
      assert.ok(rms(span(right,sr,e).slice(0,.004*sr))>.012);
    }
    const gap={start:loops[0].end,end:loops[1].start};
    assert.deepEqual(span(r.L,sr,gap),span(x.L,sr,gap));
    assert.deepEqual(span(r.R,sr,gap),span(x.R,sr,gap));
    assert.equal(r.events.filter(e=>e.technique==='chirp').length,1+variant);
    assert.ok(r.events.at(-1).filter.endHz<600);
    assert.ok(clickRate(r.L,r.R,sr)<.4&&estimatedTruePeak(r.L,r.R)<=PEAK_CEILING);
  }
});
test('Dialogue · respecter un mot de A, la rotation, les intervalles dissonants et les formats courts',()=>{
  const x=dialogue(8,.5);
  for(const patch of [{words:[[2.05,2.21]]},{variant:2},{percussive:true},dialogue(4,.5),
    {vR:x.vR.map(v=>.5*v)},{...dialogue(8,.33),
      vR:x.vR.map((_,i)=>x.vR[i-x.sr]||0)}]){
    const r=renderVocalDj({...x,...patch});
    assert.ok(r.ok,r.why);
    assert.equal(new Set(r.events.map(e=>e.src)).size,1);
  }
});

test('Réponses · retour de la phrase, même phonème sur les temps, scratch dans les intervalles puis bascule',()=>{
  for(const [n,bpm,variant] of [[8,106,2],[24,88,0],[32,110,1],[40,124,2]]){
    const x=sample(12000,n,60/bpm),{times,sr}=x;
    const voice=Float32Array.from({length:sr*5},(_,i)=>{
      const t=i/sr-.75,id=Math.floor(t*bpm/60),k=t-id*60/bpm;
      if(id<0||id>5)return 0;
      const hz=131+14*id,env=Math.max(0,Math.min(1,k/.008,(.36-k)/.045));
      return env*(.09+.01*id)*(.8*tone(hz,k)+.7*tone(2*hz,k)+tone(3*hz,k)+.5*tone(5*hz,k));
    });
    const r=renderVocalDj({...x,vL:voice,vR:voice,variant,response:true,bBeat:60/bpm});
    assert.ok(r.ok&&r.response,r.why);
    const wet=r.L.map((v,i)=>v-x.L[i]);
    const hits=r.events.filter(e=>e.kind==='loop'),calls=r.events.filter(e=>e.technique==='pickup');
    assert.equal(new Set(hits.map(e=>e.src)).size,1);
    assert.ok(calls.length>=(n===8?1:2));
    for(const c of calls)assert.ok(Math.abs(c.src+c.end-c.start-hits[0].src)<1/sr);
    const answers=r.events.filter((e,i)=>e.kind==='scratch'&&r.events[i-1]?.kind==='loop'&&
      times.some((t,k)=>k&&Math.abs((t+times[k-1])/2-e.start)<1/sr));
    assert.ok(answers.length>=Math.floor(n/8));
    for(const e of [...hits,...answers]){
      const audio=span(wet,sr,e);
      assert.ok(rms(audio)>.01);
      assert.ok(rms(audio.slice(0,.006*sr))>.008);
    }
    for(const [i,e] of hits.slice(-6).entries()){
      const k=n-4+Math.floor(i/2);
      assert.ok(Math.abs(e.start-(i%2?(times[k]+times[k+1])/2:times[k]))<1/sr);
    }
    assert.ok(r.L.subarray(Math.round(r.cut[0]*sr)).every(v=>v===0));
    assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING+1e-6&&clickRate(r.L,r.R,sr)<.4);
  }
});

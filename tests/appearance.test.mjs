import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import vm from 'node:vm';
const read=(name,encoding='utf8')=>readFile(new URL('../'+name,import.meta.url),encoding);

test('Toutes les traductions conservent les paramètres et les montants',async()=>{
  const context={};
  vm.runInNewContext(await read('locales.js'),context);
  const fields=s=>s.match(/\{\w+\}/g)?.sort()??[];
  assert.ok(context.OndesStrings.size>=280);
  for(const [key,row] of context.OndesStrings){
    assert.equal(row.length,8,key);
    for(const cell of row){
      assert.ok(cell.trim(),key);
      assert.deepEqual(fields(cell),fields(key),key);
      if(key.includes('9,99'))assert.match(cell,/9[,.]99/,key);
      if(key.includes('14 jours'))assert.match(cell,/14/,key);
    }
  }
});

test('Les langues sont locales et les textes injectés par le moteur restent lisibles',async()=>{
  const root={dataset:{}},storage=new Map();
  const context={document:{documentElement:root,body:{nodeType:1,matches:()=>false,hasAttribute:()=>false,childNodes:[]},querySelectorAll:()=>[],dispatchEvent(){}},
    MutationObserver:class{disconnect(){}observe(){}},CustomEvent:class{},
    localStorage:{getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v)}};
  vm.runInNewContext(await read('locales.js'),context);
  const run=await read('language.js');vm.runInNewContext(run,context);
  const ui=context.OndesLanguage;
  for(const [locale,expected] of Object.entries({'fr-FR':'Réglages','en-GB':'Settings','en-US':'Settings','es-ES':'Ajustes','ru-RU':'Настройки','zh-CN':'设置','ja-JP':'設定','ko-KR':'설정',ar:'الإعدادات','hi-IN':'सेटिंग्स'})){
    ui.setLocale(locale);
    assert.equal(root.lang,locale);
    assert.equal(root.dir,locale==='ar'?'rtl':'ltr');
    assert.equal(ui.text('Réglages'),expected);
    assert.match(ui.text('{mode} dans {time}',{mode:'GrandMix',time:'2:45'}),/2:45/);
    if(locale!=='fr-FR'){
      assert.doesNotMatch(ui.phrase('AutoMix · activé  |  GrandMix · prêt'),/activé|prêt/);
      assert.doesNotMatch(ui.phrase('3 résultats sur 4 titres'),/titres/);
      assert.doesNotMatch(ui.phrase('Lecture · préparation du prochain titre'),/prochain/);
    }
  }
  ui.setLocale('en-GB');assert.equal(ui.text('Analyse…'),'Analysing…');
  ui.setLocale('en-US');assert.equal(ui.text('Analyse…'),'Analyzing…');
  vm.runInNewContext(run,context);assert.equal(context.OndesLanguage.locale,'en-US');
  ui.setLocale('ru-RU');assert.equal(ui.phrase('22 titres'),'22 трека');
  ui.setLocale('invalid');assert.equal(ui.locale,'fr-FR');
  context.localStorage.setItem=()=>{throw new Error('blocked')};
  ui.setLocale('ar');assert.equal(root.dir,'rtl');
});

// Isolate the actual UI scripts from the network and all sign-in/payment code.
// A separate start-up check loads the actual app with a signed-out local account stub.
async function checkUI(){
  const failures=[],sizes=[];
  const check=(v,why)=>{if(!v&&failures.length<24)failures.push(why)};
  const frame=document.querySelector('iframe');
  const w=frame.contentWindow,d=w.document,root=d.documentElement;
  const $=id=>d.getElementById(id);
  const visible=id=>$(id).getBoundingClientRect().width>0;
  const rect=id=>$(id).getBoundingClientRect();
  const wait=()=>new Promise(resolve=>setTimeout(resolve,0));
  const select=(id,code)=>{$(id).value=code;$(id).dispatchEvent(new w.Event('change',{bubbles:true}))};
  const prefs=new Map();
  const ui=w.appearance.createAppearance({root,panel:$('paper4dPanel'),toggle:$('paper4dEnabled'),nightButton:$('paper4dNight'),read:key=>prefs.get(key),write:(key,v)=>prefs.set(key,v)});
  const account={active:true,uid:'first',isAdmin:false,asClient:false};
  check(d.querySelector('main').inert&&visible('loginLanguage')&&!visible('paper4dNight'),'initial gate');
  select('loginLanguage','ja-JP');
  check($('authLogin').textContent==='ログイン'&&d.querySelector('main').inert,'gate in Japanese');
  ui.sync(account);
  $('gate').hidden=true;d.querySelector('main').inert=false;
  check(!visible('quickUltraMix')&&visible('paper4dNight'),'client permissions');
  const track=d.createElement('li');track.className='track active';
  track.innerHTML='<div class="name"><button>Réglages</button><div class="track-meta"><span class="tag">Import local</span><button class="track-option">Lire sans mix</button></div></div><button class="bpm-toggle">120,2 BPM</button><button class="remove">×</button>';
  $('queue').append(track);
  const c={name:'Réglages',analysis:{key:{camelot:'11A'}},duration:180,peaks:[.8]};
  const next={name:'Lecture',analysis:{key:{camelot:'8A'}},duration:191,peaks:[.4]};
  $('current').textContent=$('outName').textContent=c.name;
  $('inName').toggleAttribute('data-track',true);$('inName').textContent=next.name;
  w.appearance.displayDecks(c,next,'11A');
  $('outTempo').textContent='100,5 BPM ?';$('inTempo').textContent='91,5 BPM';
  $('play').dataset.playing='true';$('play').textContent='❚❚ Pause';
  $('quickAutoMix').disabled=false;
  $('librarySearch').value='Réglages';
  const actions=d.createElement('section');actions.className='ondes-playlist-panel';
  actions.innerHTML='<select><option value="">Choisir une playlist</option><option value="1">Réglages · 2 titres</option></select>';
  $('view-library').append(actions);
  const selector=$('settingsLanguage');
  const locales=[...selector.options].map(o=>o.value);
  check(locales.length===10&&new Set(locales).size===10,'ten locales');
  for(const code of locales){
    select('playerLanguage',code);await wait();
    check(track.querySelector('.name>button').textContent==='Réglages'&&track.querySelector('.track-option').textContent===w.OndesLanguage.text('Lire sans mix'),code+' playlist');
    check(selector.value===code&&$('loginLanguage').value===code&&root.lang===code,code+' sync');
    check(actions.querySelector('option[value="1"]').textContent.startsWith('Réglages · '),code+' playlist name');
    check(root.dir===(code==='ar'?'rtl':'ltr'),code+' RTL');
    check($('tab-settings').textContent.trim()===w.OndesLanguage.text('Réglages'),code+' nav');
    check($('play').textContent===w.OndesLanguage.text('❚❚ Pause')&&$('miniPlay').textContent==='Ⅱ',code+' pause');
    check($('current').textContent==='Réglages'&&$('inName').textContent==='Lecture'&&$('tapeTitle').textContent==='Réglages'&&$('librarySearch').value==='Réglages',code+' metadata');
    $('status').textContent='Lecture · préparation du prochain titre';await wait();
    check($('status').textContent===w.OndesLanguage.phrase('Lecture · préparation du prochain titre'),code+' status');
  }
  const button=$('play'),previousOrder=$('playOrder').value;
  for(const width of [320,390]){
    frame.width=width;await wait();
    for(const code of ['fr-FR','es-ES','ru-RU','ar','zh-CN','ja-JP','ko-KR','hi-IN','en-US','en-GB']){
      select('settingsLanguage',code);await wait();
      const colors=new Set();
      for(const skin of ['studio']){
        $('tab-settings').click();
        check(!d.querySelector('input[name=skin]'),'no alternate skin controls');
        check(root.dataset.skin===skin&&visible('settingsLanguage'),'paper settings');
        $('tab-lecture').click();
        for(const tone of ['day','night']){
          if(root.dataset.tone!==tone)$('paper4dNight').click();
          const tag=[width,code,skin,tone].join(' ');
          colors.add(w.getComputedStyle(d.body).backgroundColor);
          check(root.dataset.tone===tone&&visible('play')&&visible('playerLanguage'),tag+' controls');
          check(rect('playerLanguage').right<=rect('paper4dNight').left+1,tag+' flag');
          check(visible('tapeDeck')===(skin==='tape')&&visible('vuA')===(skin==='tape'),tag+' tape');
          check(visible('wave')===(skin!=='tape'),tag+' waveform');
          check(visible('keyA')===(skin==='console')&&visible('keyB')===(skin==='console'),tag+' keys');
          check((d.querySelector('#deckA .platter').offsetWidth>0)===(skin==='studio'),tag+' platter');
          check(visible('vuA')===visible('vuB'),tag+' needles');
          if(skin==='studio'){
            const cards=['deckA','deckB'].map(id=>w.getComputedStyle($(id)));
            const activeTab=w.getComputedStyle($('tab-lecture'));
            check(cards.every((card,i)=>card.backgroundImage.includes('ondes-glass-'+(i?'b':'a')+'-'+tone+'.webp')),tag+' glass rims');
            check(w.getComputedStyle($('ondesNavigation'),'::after').backgroundImage.includes('ondes-paper-'+tone+'.webp'),tag+' layered navigation');
            check(activeTab.backgroundImage.includes('ondes-tab-'+tone+'.webp'),tag+' raised paper tab');
            check(rect('play').bottom<rect('ondesNavigation').top&&rect('tryMix').top>rect('play').bottom,tag+' player clearance');
            check(rect('seek').height>=44&&rect('prev').height>=44&&rect('next').height>=44,tag+' transport touch targets');
            check(activeTab.backgroundColor!==w.getComputedStyle($('tab-mix')).backgroundColor&&activeTab.boxShadow!=='none',tag+' active paper tab');
            check(w.getComputedStyle($('outTempo')).fontVariantNumeric.includes('tabular-nums'),tag+' stable tempo digits');
            check(cards[0].backgroundColor!==cards[1].backgroundColor&&cards.every(c=>c.backgroundColor!=='rgba(0, 0, 0, 0)'&&parseFloat(c.borderTopWidth)>=2&&parseFloat(c.borderRadius)>=18&&c.boxShadow!=='none'&&c.backgroundImage.includes('linear-gradient')),tag+' tinted glass decks');
            check(w.getComputedStyle(d.querySelector('#ondesNavigation [aria-selected=true]'),'::after').clipPath!=='none',tag+' pencil underline');
            check(w.getComputedStyle($('ondesNavigation'),'::after').clipPath!=='none',tag+' paper edges');
            for(const id of ['deckA','deckB']){
              const holder=$(id).querySelector('.platter-holder'),disc=holder.getBoundingClientRect();
              const grooves=w.getComputedStyle(holder,'::after');
              check(disc.width>=rect(id).width*.8&&disc.width<rect(id).width&&Math.abs(disc.width-disc.height)<1,tag+' vinyl size '+disc.width);
              check(grooves.backgroundImage.includes('repeating-radial-gradient')&&grooves.maskImage!=='none',tag+' vinyl grooves');
              check(disc.bottom<=$(id).querySelector('b').getBoundingClientRect().top,tag+' title clearance');
            }
          }
          check(rect('deckA').height>65,tag+' deck height');
          check(rect('tab-library').height>=44&&rect('playerLanguage').height>=44,tag+' touch targets');
          check(rect('play').right<rect('next').left,tag+' transport');
          check(rect('deckA').right<=rect('deckB').left+1&&rect('deckB').right<=width,tag+' decks');
          check(rect('quickAutoMix').width===rect('quickGrandMix').width,tag+' modes');
          check(rect('ondesNavigation').bottom<=w.innerHeight+1&&rect('ondesNavigation').top>=w.innerHeight-110,tag+' nav');
          check($('play')===button&&$('playOrder').value===previousOrder&&!visible('quickUltraMix'),tag+' state');
          check(root.scrollWidth<=width+1,tag+' width '+root.scrollWidth);
          if(code==='fr-FR'&&tone==='day')sizes.push([width,skin,Math.round(rect('deckA').height),Math.round(rect('wave').width),Math.round(rect('quickAutoMix').bottom),Math.round(rect('ondesNavigation').top)]);
          for(const page of ['library','mix','settings','lecture']){
            $('tab-'+page).click();
            check(visible('view-'+page)&&root.scrollWidth<=width+1,tag+' '+page+' width '+root.scrollWidth);
          }
        }
      }
      check(colors.size===2,code+' palettes '+[...colors]);
    }
  }
  $('seek').max='200';$('seek').value='50';$('seek').dispatchEvent(new w.Event('input'));
  check($('seek').style.getPropertyValue('--played')==='25.0%','seek pointer feedback');
  $('seek').value='100';
  select('settingsLanguage','fr-FR');await wait();
  check($('tab-settings').textContent.trim()==='Réglages'&&$('authLogin').textContent==='Se connecter','French restored');
  w.appearance.displayClock({now:4,current:c,next,gm:{audibleStart:7,tG1:22},pos:0,bPos:0,va:1,vb:0,playing:true,format:()=> '0:03'});
  check($('seek').style.getPropertyValue('--played')==='50.0%','playback updates seek fill');
  check($('skinClock').textContent==='GrandMix dans 0:03'&&!visible('tapeDeck'),'paper playback clock');
  // The actual stage drives the in-place icon and caption, including the
  // second half of a combo. It must not move either deck on a small phone.
  frame.width=320;frame.height=568;
  await wait();
  const top=rect('deckA').top;
  for(const [now,stage,caption] of [[11,'cuts','Cuts A/B'],[13,'loop','Boucle resserrée'],[15,'','en cours']]){
    await new Promise(resolve=>setTimeout(resolve,100));
    w.appearance.displayClock({now,current:c,next,playing:true,sc:{kind:'mix',tClip:10,
      plan:{djEntry:{start:0,end:4,loopStart:2,family:'combo'}}}});
    check($('view-lecture').dataset.entry===stage&&$('skinClock').textContent.includes(caption),'DJ status '+stage);
    const icons=[...d.querySelectorAll('.skin-status svg path')].filter(el=>w.getComputedStyle(el).display!=='none');
    check(icons.length===1&&icons[0].classList.contains('status-'+(stage||'level')),'DJ icon '+stage);
    check(Math.abs(top-rect('deckA').top)<1,'DJ header height '+stage);
  }
  // Un préfixe de lecture peut commencer avant le premier geste audible.
  const gm={audibleStart:10,tG1:40,sourceTime:t=>t-10,gm:{w0:0,gestureStart:4,gestureEnd:6,
    djEntry:{start:4,end:6,family:'cuts'}}};
  for(const [now,caption] of [[11,'GrandMix dans 0:03'],[15,'GrandMix · Cuts A/B'],[17,'AutoMix en cours']]){
    await new Promise(resolve=>setTimeout(resolve,100));
    w.appearance.displayClock({now,current:c,next,playing:true,gm,sc:{kind:'mix',tClip:16,plan:{}},format:()=> '0:03'});
    check($('skinClock').textContent===caption,'GrandMix local '+caption+' / '+$('skinClock').textContent);
  }
  // Verify that the actual files decode, even when a CSS fallback is visible.
  const surfaces=['vinyl',...['day','night'].flatMap(tone=>
    ['glass-a','glass-b','paper','tab','grain'].map(part=>part+'-'+tone))];
  await Promise.all(surfaces.map(async name=>{
    const img=new w.Image();img.src='/assets/ondes-'+name+'.webp';
    await img.decode();check(img.naturalWidth>0,'surface '+name);
  }));
  check((await d.fonts.load('700 16px Nunito')).length>0,'local player font');
  for(const [width,height,top,bottom] of [[320,568,0,0],[393,852,59,34],[568,320,0,0],[844,390,0,21]]){
    frame.width=width;frame.height=height;
    root.style.setProperty('--safe-top',top+'px');root.style.setProperty('--safe-bottom',bottom+'px');
    await wait();
    const tag=width+'x'+height,nav=rect('ondesNavigation');
    check(rect('paper4dNight').top>=top-1&&nav.bottom<=height-bottom+1,tag+' safe areas');
    check(Math.max(rect('deckA').bottom,rect('play').bottom)<=nav.top-8,tag+' controls above navigation');
    check(root.scrollWidth<=width+1&&rect('deckB').right<=width,tag+' fits screen');
  }
  root.style.removeProperty('--safe-top');root.style.removeProperty('--safe-bottom');
  ui.sync({active:false});check(!visible('paper4dNight')&&root.dataset.tone==='day','logout');
  ui.sync({...account,uid:'second'});check(root.dataset.skin==='studio'&&root.dataset.tone==='day','second user');
  prefs.set('skin-'+account.uid,'tape');ui.sync(account);check(root.dataset.skin==='studio'&&root.dataset.tone==='night','legacy skin ignored, night restored');
  // A fresh page must pick up the saved language before sign-in. Test the real
  // main module, deferred scripts and auth form without contacting any services.
  select('settingsLanguage','ko-KR');
  const app=document.createElement('iframe');app.width='390';app.height='844';
  await new Promise(resolve=>{app.onload=resolve;app.src='/start';document.body.append(app)});
  const login=app.contentWindow;
  for(let i=0;i<200&&!login.ondesAuthReady;i++)await new Promise(r=>setTimeout(r,15));
  await wait();
  const doc=app.contentDocument;
  const report=()=>[doc.getElementById('gateMsg').textContent,...(login.uiErrors||[])].join(' ');
  check(login.ondesAuthReady&&!!login.__onde,'app entry '+report());
  check(doc.documentElement.lang==='ko-KR'&&doc.getElementById('gateTitle').textContent==='로그인','stored locale '+report());
  check(doc.querySelector('main').inert&&!doc.getElementById('gate').hidden,'gate remains active');
  check(doc.getElementById('loginLanguage').options.length===10,'flag at sign-in');
  check(doc.querySelector('.ondes-playlist-panel strong')?.textContent==='내 재생목록','playlist on startup '+report());
  doc.getElementById('authLogin').click();await wait();
  check(doc.getElementById('gateMsg').textContent==='이메일과 비밀번호를 입력하세요.','translated form validation '+report());
  check(!login.uiErrors?.length,'runtime errors '+report());
  return {failures,sizes};
}
const chrome=process.env.ONDES_CHROME||(process.env.GITHUB_ACTIONS==='true'&&process.platform==='linux'?'google-chrome':null);
test('Chrome · Papier et verre, jour et nuit, 10 langues, 4 onglets, portrait et paysage',
 {skip:chrome?false:'Définir ONDES_CHROME pour tester les interfaces',timeout:85000},async()=>{
  const profile=await mkdtemp(join(tmpdir(),'ondes-ui-'));
  const html=(await read('index.html')).replace(/<script type="module" src="[^"]+"><\/script>/g,'')
    .replace('</head>','<style>*{animation:none!important;transition:none!important}html body.ondes-enhanced .ondes-view:not([hidden]){animation:none!important}</style></head>')
    .replace('</body>',`<script type="module">import * as api from './appearance.js';window.appearance=api</script></body>`);
  let resolve,reject;
  const done=new Promise((yes,no)=>{resolve=yes;reject=no});
  const server=createServer(async(req,res)=>{
    const file=new URL(req.url,'http://127.0.0.1/').pathname.slice(1);
    if(file==='result'){
      let data='';for await(const chunk of req)data+=chunk;
      res.end('ok');resolve(JSON.parse(data));return;
    }
    res.setHeader('content-type','text/html;charset=utf-8');
    if(!file)return res.end(`<!doctype html><iframe width="390" height="844" src="/screen"></iframe><script>
      window.onload=async()=>{let result;try{result=await (`+checkUI.toString()+`)()}catch(e){result={failures:[String(e),e.stack]}}
        fetch('/result',{method:'POST',body:JSON.stringify(result)})}</script>`);
    if(file==='screen')return res.end(html);
    if(file==='start'){
      res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'");
      return res.end((await read('index.html')).replace('<head>',`<head><script>window.uiErrors=[];addEventListener('error',e=>uiErrors.push(e.message));addEventListener('unhandledrejection',e=>uiErrors.push(String(e.reason)))</script>`));
    }
    if(file==='account.js'){
      res.setHeader('content-type','text/javascript');
      return res.end('export function onAuth(){} export async function loadPublicConfig(){} export async function currentUser(){return null}');
    }
    if(/^(?:[a-z0-9-]+[.](?:js|css)|assets\/[a-z0-9-]+[.](?:svg|png|webp|woff2))$/.test(file)){
      res.setHeader('content-type',({js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',webp:'image/webp',woff2:'font/woff2'})[file.split('.').pop()]);
      try{return res.end(await read(file,null))}catch{}
    }
    res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const child=spawn(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,
    'http://127.0.0.1:'+server.address().port+'/'],{stdio:['ignore','ignore','pipe']});
  let log='';child.stderr.on('data',d=>{log=(log+d).slice(-600)});
  child.on('error',reject);child.once('exit',code=>reject(new Error('Chrome '+code+' '+log)));
  const timer=setTimeout(()=>reject(new Error('Timeout '+log)),70000);
  try{
    const rows=await done;
    console.log('Width, skin, deck height, wave width, modes bottom, nav top',rows.sizes);
    assert.deepEqual(rows.failures,[]);
  }finally{
    clearTimeout(timer);server.close();server.closeAllConnections();
    if(child.pid&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
    await rm(profile,{force:true,recursive:true,maxRetries:5});
  }
});

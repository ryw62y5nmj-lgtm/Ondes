/* Local UI strings. The engine and the saved user content always keep their
   original values. No requests, page reloads or HTML generation on locale change. */
(()=>{
  'use strict';
  const choices=[
    ['fr-FR','🇫🇷','Français',-1],['en-GB','🇬🇧','English (UK)',0],['en-US','🇺🇸','English (US)',0],
    ['es-ES','🇪🇸','Español',1],['ru-RU','🇷🇺','Русский',2],['zh-CN','🇨🇳','简体中文',3],
    ['ja-JP','🇯🇵','日本語',4],['ko-KR','🇰🇷','한국어',5],['ar','🇸🇦','العربية',6],['hi-IN','🇮🇳','हिन्दी',7]
  ];
  const storageKey='onde-v9-language';
  const languages=new Map(choices.map(c=>[c[0],c]));
  const strings=globalThis.OndesStrings||new Map();
  let locale='fr-FR',column=-1,decimal=',';
  const enUS=new Map([
    ['Boucle synchronisée','Synchronized loop'],['Export annulé.','Export canceled.'],['Mot de passe oublié ?','Forgot password?'],['Analyse…','Analyzing…'],
    ['Il faut au moins deux titres analysés.','At least two analyzed tracks are needed.'],
    ['renouvellement arrêté, aucun nouveau prélèvement','Renewal canceled, no further payments'],
    ['Se connecter','Log in'],['Se déconnecter','Log out']
  ]);
  const lookup=key=>{
    if(column===-1)return key;
    const value=strings.get(key)?.[column]??key;
    if(locale!=='en-US')return value;
    return enUS.get(key)??value.replace(/([Ff])avour/g,'$1avor').replace(/Analysing/g,'Analyzing').replace(/\banalyses\b/g,'analyzes').replace(/\banalysed\b/g,'analyzed');
  };
  function text(key,params){
    const template=lookup(key);
    if(!params)return template;
    return template.replace(/\{(\w+)\}/g,(token,name)=>{
      if(!Object.hasOwn(params,name))return token;
      const v=String(params[name]);
      return locale==='ar'?'\u2068'+v+'\u2069':v;
    });
  }
  function count(n){
    if(locale==='ru-RU'){
      const ending=n%100>=11&&n%100<=14?'треков':n%10===1?'трек':n%10>=2&&n%10<=4?'трека':'треков';
      return n+' '+ending;
    }
    return text(+n===1?'{n} titre':'{n} titres',{n});
  }
  function part(s){
    if(strings.has(s))return lookup(s);
    let m;
    if((m=s.match(/^(\d+) titres?$/)))return count(m[1]);
    if((m=s.match(/^(\d+) résultats? sur (\d+) titres?$/)))return text('{n} résultats sur {total} titres',{n:m[1],total:m[2]});
    if((m=s.match(/^(\d+) \/ (\d+) titres joués$/)))return text('{n} / {total} titres joués',{n:m[1],total:m[2]});
    if((m=s.match(/^(AutoMix|GrandMix|UltraMix) (prêt|activé|désactivé)$/)))return m[1]+' '+lookup(m[2]);
    if((m=s.match(/^(AutoMix|GrandMix|UltraMix) en cours$/)))return text('{mode} en cours',{mode:m[1]});
    if((m=s.match(/^(Commence dans|dans) (\d+:\d\d)$/)))return text(m[1]+' {time}',{time:m[2]});
    if((m=s.match(/^(\d+) observations? locales?$/)))return text('{n} observations locales',{n:m[1]});
    if((m=s.match(/^(\d+) (avis|réglages? appris|mesures?)$/)))return text(m[2]==='avis'?'{n} avis':m[2].startsWith('mesure')?'{n} mesures':'{n} réglages appris',{n:m[1]});
    if((m=s.match(/^(essai gratuit jusqu’au|accès complet jusqu’au) (.+)$/)))return text(m[1]+' {date}',{date:m[2]});
    if((m=s.match(/^Dernière transition : (.+?) \((.+)\)$/)))return lookup('Dernière transition')+' · '+lookup(m[1])+' ('+m[2]+')';
    if((m=s.match(/^Avis enregistré pour « (.+?) » (.+)$/)))return lookup('Avis enregistré')+' · '+lookup(m[1])+' '+m[2];
    if((m=s.match(/^Connecté : (.+)$/)))return text('Connecté : {name}',{name:m[1]});
    if((m=s.match(/^(.+?) : (.*)$/)))return lookup(m[1])+' · '+part(m[2]);
    if((m=s.match(/^(.+) \(prévu\)$/)))return lookup(m[1])+' ('+lookup('prévu')+')';
    return s.replace(/(\d),(\d+)(?=\s*(?:BPM|LUFS|%))/g,(_,a,b)=>a+decimal+b);
  }
  function phrase(s){
    if(column===-1||!s)return s;
    if(strings.has(s))return lookup(s);
    let m;
    if((m=s.match(/^(Apprécier|Critiquer) la (mélodie|batterie|basse)$/)))return text(m[1]+' {stem}',{stem:lookup(m[2][0].toUpperCase()+m[2].slice(1))});
    if((m=s.match(/^Analyse de (.+)…$/s)))return text('Analyse de {name}…',{name:m[1]});
    if((m=s.match(/^(\d+) titre\(s\) analysé\(s\)\. (?:(\d+) doublon\(s\) ignoré\(s\)\. )?(.+)$/)))
      return [text('{n} titre(s) analysé(s).',{n:m[1]}),m[2]?text('{n} doublon(s) ignoré(s).',{n:m[2]}):'',lookup(m[3])].filter(Boolean).join(' ');
    if((m=s.match(/^Fichiers illisibles : (.+)$/s)))return lookup('Fichiers illisibles')+' · '+m[1];
    if((m=s.match(/^Retirer (.+)$/s)))return text('Retirer {name}',{name:m[1]});
    if((m=s.match(/^Playlist chargée : (.+)$/s)))return text('Playlist chargée : {name}',{name:m[1]});
    if((m=s.match(/^Continue avec l’accès complet à Ondes pour (.+)\.$/)))return text('Continue avec l’accès complet à Ondes pour {price}.',{price:lookup(m[1])});
    if((m=s.match(/^(\d+) séparation\(s\) · ([\d.,]+) Mo sur cet appareil\.$/)))return text('{n} séparation(s) · {mb} Mo sur cet appareil.',{n:m[1],mb:m[2]});
    if(s.startsWith('AutoMix · ')&&s.includes(' GrandMix · ')&&!s.includes('|'))return s.split(' GrandMix · ').map(x=>phrase(x)).join('  |  GrandMix · ');
    if(s.endsWith(' : toucher pour afficher le double ou la moitié'))return s.split(' : ')[0]+' · '+lookup('Toucher pour afficher le double ou la moitié');
    return s.split(/( [·|] )/).map(x=>x===' · '||x===' | '?x:part(x.trim())).join('');
  }

  const root=document.documentElement;
  if(!root.dataset.skin){root.dataset.skin='studio';root.dataset.tone='day'}
  const selectors=[],sources=new WeakMap();
  const skip='script,style,svg,pre,code,[data-language],[translate=no],#elapsed,#duration,#current,#outName,#tapeTitle,#miniTitle,#skinClock,#v2NextTitle,#v2NextTempo,#v2QueueCount,#miniMeta,.track .name>button:first-child,.gm-note b';
  const attrs=['placeholder','aria-label','title'];
  const watched={childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:attrs};
  function render(node,attr){
    const raw=attr?node.getAttribute(attr):node.data;
    if(!raw?.trim()||(!sources.has(node)&&(column<0||!/[A-Za-zÀ-ÿ]/.test(raw))))return;
    const parent=attr?node:node.parentElement;
    if(!parent||parent.closest(skip))return;
    const saved=sources.get(node)?.[attr],source=saved&&saved.output===raw?saved.source:raw;
    const key=source.trim().replace(/\s+/g,' ');
    let result;
    if(parent.id==='inName'&&(parent.hasAttribute('data-track')||key!=='Fin de file'))return;
    if(parent.matches('.gm-src')&&!['titre en cours','mélange A/B'].includes(key))return;
    if(parent.matches('#pairPick option:not([value=""])')){
      result=column<0?source:source.replace(/ · déjà joué$/,' · '+lookup('Déjà joué'));
    }else if(parent.matches('.ondes-playlist-panel option:not([value=""])')){
      result=column<0?source:source.replace(/ · (\d+) titres?$/,(all,n)=>' · '+count(n));
    }else if(column<0)result=source;
    else if(attr==='aria-label'&&parent.id==='miniPlay'&&key==='Lecture')result=lookup('Lire');
    else if(parent.matches('.gm-note')&&key.startsWith(': '))result=' · '+key.slice(2).split(' + ').map(part).join(' + ');
    else if(parent.matches('.remove')&&attr==='aria-label'&&source.startsWith('Retirer '))result=text('Retirer {name}',{name:source.slice(8)});
    else if(parent.matches('.ondes-playlist-panel [role=status]')&&source.startsWith('Playlist chargée : '))result=text('Playlist chargée : {name}',{name:source.slice('Playlist chargée : '.length)});
    else result=phrase(key);
    if(result===key&&source===raw)return;
    const output=column<0?source:source.slice(0,source.length-source.trimStart().length)+result+source.slice(source.trimEnd().length);
    if(output===raw)return;
    const record=sources.get(node)||Object.create(null);
    record[attr]={source,output};sources.set(node,record);
    if(attr)node.setAttribute(attr,output);else node.data=output;
  }
  function translateSubtree(node){
    if(node.nodeType===3){render(node,'');return}
    if(node.nodeType!==1||node.matches(skip))return;
    for(const a of attrs)if(node.hasAttribute(a))render(node,a);
    for(const child of node.childNodes)translateSubtree(child);
  }
  const observer=new MutationObserver(records=>{
    if(column<0)return;
    observer.disconnect();
    try{
      for(const r of records){
        if(r.type==='childList'){
          for(const node of r.addedNodes)if(node.isConnected)translateSubtree(node);
        }else if(r.target.isConnected)render(r.target,r.attributeName||'');
      }
    }finally{observer.observe(document.body,watched)}
  });
  function setLocale(code,persist=true){
    if(!languages.has(code))code='fr-FR';
    locale=code;column=languages.get(code)[3];
    decimal=new Intl.NumberFormat(code).formatToParts(1.1).find(p=>p.type==='decimal')?.value??',';
    if(persist)try{localStorage.setItem(storageKey,locale)}catch{}
    root.lang=locale;root.dir=locale==='ar'?'rtl':'ltr';
    observer.disconnect();
    for(const {select,icon} of selectors){
      select.value=locale;
      select.setAttribute('aria-label',lookup('Langue'));
      if(icon)icon.textContent=languages.get(code)[1];
    }
    translateSubtree(document.body);
    if(column>=0)observer.observe(document.body,watched);
    document.dispatchEvent(new CustomEvent('ondes:language',{detail:{locale}}));
  }
  for(const slot of document.querySelectorAll('[data-language]')){
    const flag=slot.classList.contains('lang-flag');
    const icon=flag?document.createElement('span'):null;
    if(icon){icon.setAttribute('aria-hidden','true');slot.append(icon)}
    const select=document.createElement('select');
    select.id=flag?(slot.closest('#gate')?'loginLanguage':'playerLanguage'):'settingsLanguage';
    select.dir='ltr';
    for(const [code,emoji,name] of choices){
      const o=new Option(emoji+'  '+name,code);o.lang=code;select.add(o);
    }
    select.addEventListener('change',()=>setLocale(select.value));
    slot.append(select);
    selectors.push({select,icon});
  }
  globalThis.OndesLanguage=Object.freeze({text,phrase,setLocale,get locale(){return locale}});
  let initial;
  try{initial=localStorage.getItem(storageKey)}catch{}
  setLocale(initial,false);
})();

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('V2 charge le thème papier par défaut et conserve le logo et les cinq thèmes',()=>{
  const html=read('index.html');
  assert.match(html,/localStorage.getItem\('ondes-theme'\)\|\|'papier'/);
  assert.equal((html.match(/src="assets\/ondes-transparent\.png"/g)||[]).length,2);
  assert.deepEqual([...html.matchAll(/data-theme-value="([^"]+)"/g)].map(m=>m[1]),['papier','menthe','cyan-corail','indigo-ambre','acide-magenta','sable-terracotta']);
  assert.match(html,/aria-checked="true" tabindex="0" data-theme-value="papier"/);
  assert.ok(html.indexOf('theme.css?')<html.indexOf('v2.css?'));
  assert.ok(html.indexOf('ondes-tune.js?')<html.indexOf('app.js?'));
});

test('La mise à jour Canva restaure le papier une seule fois chez les anciens utilisateurs',()=>{
  const html=read('index.html');
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const state={'ondes-theme':'sable-terracotta'};
  const root={dataset:{}};
  const context={document:{documentElement:root},localStorage:{getItem:k=>state[k]??null,setItem:(k,v)=>state[k]=v}};
  vm.runInNewContext(script,context);
  assert.equal(root.dataset.theme,'papier');
  assert.equal(state['ondes-theme'],'papier');
  state['ondes-theme']='menthe';
  vm.runInNewContext(script,context);
  assert.equal(root.dataset.theme,'menthe');
});

test('V2 mémorise les six thèmes et respecte les flèches du groupe radio',()=>{
  const themes=['papier','menthe','cyan-corail','indigo-ambre','acide-magenta','sable-terracotta'];
  const buttons=themes.map(theme=>({dataset:{themeValue:theme},events:{},setAttribute(key,value){this[key]=value},addEventListener(key,fn){this.events[key]=fn},focus(){this.focused=true}}));
  const root={dataset:{theme:'papier'}},meta={},store={};
  vm.runInNewContext(read('theme.js'),{document:{documentElement:root,querySelectorAll:()=>buttons,querySelector:()=>meta},localStorage:{setItem:(k,v)=>store[k]=v},getComputedStyle:()=>({getPropertyValue:()=> '#f5f2e8'})});
  assert.equal(buttons[0]['aria-checked'],'true');
  buttons[0].events.keydown({key:'ArrowRight',preventDefault(){}});
  assert.equal(root.dataset.theme,'menthe');
  assert.equal(store['ondes-theme'],'menthe');
  assert.equal(buttons.filter(b=>b.tabIndex===0).length,1);
  buttons[5].events.click();
  buttons[5].events.keydown({key:'ArrowRight',preventDefault(){}});
  assert.equal(root.dataset.theme,'papier');
});

test('La file d’attente V2 reflète uniquement le titre effectivement choisi par le moteur',()=>{
  const ids=new Map();
  for(const [id,value] of Object.entries({inName:'Titre suivant',inTempo:'98 BPM',count:'4 titres',v2NextTitle:'',v2NextTempo:'',v2QueueCount:''}))ids.set(id,{textContent:value});
  const summary={focus(){this.focused=true}};
  const account={open:false,querySelector:()=>summary};
  ids.set('accountPanel',account);const button={addEventListener(_type,fn){this.click=fn}};ids.set('v2Account',button);
  const callbacks=new Map();
  vm.runInNewContext(read('v2-ui.js'),{document:{getElementById:id=>ids.get(id)},MutationObserver:class{constructor(fn){this.fn=fn}observe(node){callbacks.set(node,this.fn)}}});
  assert.equal(ids.get('v2NextTitle').textContent,'Titre suivant');
  assert.equal(ids.get('v2NextTempo').textContent,'98 BPM');
  ids.get('inName').textContent='Fin de file';callbacks.get(ids.get('inName'))();
  assert.equal(ids.get('v2NextTitle').textContent,'Fin de file');
  assert.equal(ids.get('v2QueueCount').textContent,'4 titres');
  button.click();assert.equal(account.open,true);assert.equal(summary.focused,true);
});

test('Contrastes papier pour les textes et boutons (WCAG AA)',()=>{
  const lumi=hex=>{const c=hex.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
  for(const [fg,bg] of [['29312d','fdfbf2'],['4e5950','fdfbf2'],['27647e','c9e6ef'],['9f4834','fbd8c6'],['19382e','bde7d7'],['513b0d','f5dd86'],['962b25','fffdf6']]){
    const a=lumi(fg),b=lumi(bg);assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,[fg,bg].join('/'));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPaper4d} from '../paper4d.js';
const get=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

function fixture(entries=[]){
  const prefs=new Map(entries),classes=new Set(),panel={},toggle={addEventListener(_,fn){this.change=fn}};
  const root={classList:{toggle:(key,on)=>on?classes.add(key):classes.delete(key)}};
  const ctrl=createPaper4d({root,panel,toggle,read:k=>prefs.get(k),write:(k,v)=>prefs.set(k,v)});
  const sync=(uid,active=true,isAdmin=true,asClient=false)=>ctrl.sync({uid,active,isAdmin,asClient});
  const enable=on=>{toggle.checked=on;toggle.change()};
  return {prefs,classes,panel,toggle,sync,enable};
}
test('Papier 4D est inactif par défaut et réversible sans compte client',()=>{
  const h=fixture();assert.equal(h.panel.hidden,true);assert.equal(h.toggle.disabled,true);
  h.sync('admin');assert.equal(h.panel.hidden,false);assert.equal(h.toggle.checked,false);
  h.enable(true);assert.ok(h.classes.has('paper4d'));assert.equal(h.prefs.get('paper4d-admin'),'1');
  h.enable(false);assert.ok(!h.classes.has('paper4d'));assert.equal(h.prefs.get('paper4d-admin'),'0');
});
test('La préférence est isolée : aperçu client, déconnexion, rôle retiré, autre compte',()=>{
  const h=fixture([['paper4d-admin','1'],['paper4d-client','1']]);
  h.sync('admin');assert.ok(h.classes.has('paper4d'));
  for(const [uid,active,adm,preview] of [['admin',true,true,true],['admin',false,true,false],['admin',true,false,false],['client',true,false,false],[null,false,false,false]]){
    h.sync(uid,active,adm,preview);assert.equal(h.panel.hidden,true);assert.ok(!h.classes.has('paper4d'));
    h.enable(true);assert.ok(!h.classes.has('paper4d'));
  }
  h.sync('another-admin');assert.ok(!h.classes.has('paper4d'));h.sync('admin');assert.ok(h.classes.has('paper4d'));
});
test('La feuille expérimentale est strictement limitée aux teintes, textures et ombres',()=>{
  const css=get('paper4d.css'),html=get('index.html');
  assert.match(html,/id="paper4dPanel" class="cloud-panel admin-only" hidden/);
  assert.match(html,/id="paper4dEnabled" type="checkbox" disabled/);
  assert.ok(html.indexOf('paper4d.css?')>html.indexOf('ondes-cartoon-bounce'));
  assert.ok(!/(?:^|[;{])\s*(?:height|width|margin|padding|border-radius|display|position|transform|animation|font-size|grid-template-columns)\s*:/m.test(css),'aucune déclaration de géométrie');
  assert.doesNotMatch(css,/#mixGraph|#waveB\b|#wave\b/);
  const clean=css.replace(/data:image\/webp;base64,[A-Za-z0-9+/=]+/g,'texture').replace(/\/\*[\s\S]*?\*\//g,'');
  for(const rule of clean.matchAll(/([^{}]+)\{/g)){
    const selector=rule[1].trim();if(selector.startsWith('@media'))continue;
    for(const part of selector.split(','))assert.match(part.trim(),/^html\[data-theme="papier"\]\.paper4d/);
  }
  assert.ok(css.length<180_000,'texture légère pour iPhone');
  assert.match(css,/data:image\/webp;base64,/);
});

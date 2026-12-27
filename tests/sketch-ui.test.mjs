import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

/*
  Real browser layout remains in the optional Python --browser suite. The DOM
  harness checks UI state transitions without an audio module, a live account,
  customer data, or any network dependency.
*/
test('Sketch UI preserves all established engine and authentication DOM contracts', () => {
  const script = fileURLToPath(new URL('../test-sketch-ui.py', import.meta.url));
  const result = spawnSync('python3', [script], {encoding: 'utf8'});
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, String(result.stdout) + String(result.stderr));
});

class Element {
  constructor(id, props = {}) {
    Object.assign(this, {
      id, hidden:false, textContent:'', disabled:false, checked:false, value:'',
      open:false, attrs:{}, dataset:{}, children:[], events:{}, tabIndex:0
    }, props);
  }
  setAttribute(name, value) { this.attrs[name] = value; }
  getAttribute(name) { return this.attrs[name]; }
  addEventListener(name, fn) { (this.events[name] ??= []).push(fn); }
  emit(name, event = {}) {
    for(const fn of this.events[name] ?? []) fn({target:this, preventDefault() {}, ...event});
  }
  dispatchEvent(event) { this.emit(event.type, event); }
  closest(selector) { return selector === '[data-view]' && this.dataset.view ? this : null; }
  querySelector(selector) {
    if(selector === 'span') return this.status;
    if(selector === '.name > button') return this.title;
    return null;
  }
  querySelectorAll(selector) { return selector === '[data-view]' ? this.children : []; }
  click() {
    this.clicks = (this.clicks ?? 0) + 1;
    if(this.type === 'checkbox') { this.checked = !this.checked; this.emit('change'); }
    this.emit('click');
  }
  focus() { this.focused = true; }
}

function uiHarness() {
  const byId = new Map();
  const add = (id, opts={}) => {
    const e = new Element(id, opts);
    byId.set(id,e); return e;
  };
  const names = ['lecture','mix','library','settings'];
  const tabs = names.map(name => add('tab-'+name, {
    attrs:{'aria-controls':'view-'+name}, dataset:{view:name}
  }));
  const panels = names.map(name => add('view-'+name));
  const nav = add('ondesNavigation', { children:tabs, hidden:true });
  const mini = add('miniPlayer', { hidden:true });
  add('miniPlay');
  add('miniNext');
  add('miniTitle');
  add('miniMeta');
  add('current', {textContent:'Titre réel'});
  add('trackMeta', {textContent:'Artiste réel'});
  add('mixSummary');
  add('play', {textContent:'Ⅱ Pause'});
  add('next');
  add('mixEnabled', {type:'checkbox', checked:true});
  add('grandMix', {type:'checkbox'});
  add('ultraMix', {type:'checkbox'});
  add('quickAutoMix', {status:new Element('autoStatus')});
  add('quickGrandMix', {status:new Element('grandStatus')});
  add('quickUltraMix', {status:new Element('ultraStatus')});
  add('emptyLibrary', {hidden:true});
  add('openLibrary', {dataset:{openView:'library'}, hidden:true});
  add('librarySearch');
  add('libraryNoMatches', {hidden:true});
  add('librarySearchStatus');
  add('queue');
  add('mixTools', {open:true});
  const callbacks = [];
  const classes = new Set();
  const document = {
    getElementById: id => byId.get(id),
    querySelectorAll: selector => selector === '[data-open-view]' ? [byId.get('openLibrary')] : [],
    body:{classList:{toggle:(key, enabled) => enabled ? classes.add(key):classes.delete(key), add:key=>classes.add(key)}}
  };
  const sandbox = {
    document, window:{scrollTo(){}, addEventListener(){}},
    MutationObserver:class {
      constructor(fn) { this.fn = fn; }
      observe(el, options) { callbacks.push({fn:this.fn,el,options}); }
    },
    requestAnimationFrame: fn => fn(),
    Event:class {constructor(type){this.type=type;}}
  };
  vm.runInNewContext(readFileSync(new URL('../sketch-ui.js', import.meta.url),'utf8'),sandbox);
  return {byId,tabs,panels,nav,mini,classes,callbacks};
}

test('Sketch navigation selects one persistent panel, supports keyboard and preserves playback controls',()=>{
  const h=uiHarness(), get=id=>h.byId.get(id);
  assert.equal(h.nav.hidden,false);
  assert.deepEqual(h.panels.map(p=>p.hidden),[false,true,true,true]);
  assert.equal(h.mini.hidden,true);
  const oldPlay=get('play');
  let graphRefreshes=0;
  get('mixTools').addEventListener('toggle',()=>graphRefreshes++);
  h.nav.emit('click',{target:h.tabs[1]});
  assert.deepEqual(h.panels.map(p=>p.hidden),[true,false,true,true]);
  assert.equal(graphRefreshes,1);
  assert.equal(h.mini.hidden,false);
  assert.equal(h.tabs[1].attrs['aria-selected'],'true');
  h.nav.emit('keydown',{target:h.tabs[1],key:'ArrowRight'});
  assert.deepEqual(h.panels.map(p=>p.hidden),[true,true,false,true]);
  assert.equal(h.tabs[2].focused,true);
  get('miniPlay').click();
  assert.equal(oldPlay.clicks,1);
  oldPlay.disabled=true;
  get('miniPlay').click();
  assert.equal(oldPlay.clicks,1);
  get('quickAutoMix').click();
  assert.equal(get('mixEnabled').checked,false);
  assert.equal(get('quickAutoMix').attrs['aria-pressed'],'false');
  h.nav.emit('keydown',{target:h.tabs[2],key:'Home'});
  assert.deepEqual(h.panels.map(p=>p.hidden),[false,true,true,true]);
  assert.equal(h.mini.hidden,true);
  assert.equal(get('play'),oldPlay);
});

test('Sketch library search handles accents and dynamic engine rows without changing their order',()=>{
  const h=uiHarness(), get=id=>h.byId.get(id), queue=get('queue'), search=get('librarySearch');
  const a=new Element('a',{title:new Element('titleA',{textContent:'Étoile du matin'})});
  const b=new Element('b',{title:new Element('titleB',{textContent:'Nuits électriques'})});
  queue.children=[a,b];
  search.value='etoile matin';
  search.emit('input');
  assert.equal(a.hidden,false);
  assert.equal(b.hidden,true);
  assert.deepEqual(queue.children,[a,b]);
  search.value='azerty';
  search.emit('input');
  assert.equal(get('libraryNoMatches').hidden,false);
  const c=new Element('c',{title:new Element('titleC',{textContent:'AZERTY mix'})});
  queue.children=[a,c,b];
  h.callbacks.find(c=>c.el===queue).fn();
  assert.equal(c.hidden,false);
  assert.equal(get('libraryNoMatches').hidden,true);
  assert.deepEqual(queue.children,[a,c,b]);
  search.value='';
  search.emit('input');
  assert.deepEqual(queue.children.map(r=>r.hidden),[false,false,false]);
});

test('UltraMix quick control uses the real preference and synchronizes its state',()=>{const {byId}=uiHarness();const input=byId.get('ultraMix'),quick=byId.get('quickUltraMix');assert.equal(input.checked,false);quick.click();assert.equal(input.checked,true);assert.equal(quick.getAttribute('aria-pressed'),'true');input.disabled=true;quick.click();assert.equal(input.checked,true);});

test('AutoMix et GrandMix restent publics ; UltraMix est masqué et désactivé avant autorisation',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const panel=html.match(/<div class="mix-mode-selector"[^>]*>([\s\S]*?)<\/div>/)?.[1];
 assert.ok(panel);
 for(const id of ['mixEnabled','grandMix','ultraMix'])assert.ok(panel.includes('id="'+id+'"'));
 assert.match(panel,/id="ultraMixControl" hidden/);
 assert.match(panel,/id="ultraMix" type="checkbox" disabled/);
 assert.match(html,/id="quickUltraMix"[^>]*hidden disabled/);
 assert.ok(html.indexOf('mix-mode-selector')<html.indexOf('class="mix-context"'));
 assert.ok(html.includes('id="ultraAvailability"'));
});

test('Ondes désactive le zoom tactile sans bloquer le défilement ni les commandes à un doigt',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html, /name="viewport"[^>]*maximum-scale=1,user-scalable=no/);
  assert.match(html, /touch-action:pan-x pan-y/);
  assert.match(html, /input\[type="range"\]\{touch-action:pan-y\}/);
  const script=html.match(/<script id="ondes-no-zoom">([\s\S]*?)<\/script>/)[1];
  const handlers=new Map();
  vm.runInNewContext(script,{document:{addEventListener(type,fn,opts){
    assert.equal(opts.passive,false);assert.equal(opts.capture,true);handlers.set(type,fn);
  }}});
  const cancelled=(type,props={})=>{
    let blocked=false;
    handlers.get(type)({cancelable:true,preventDefault(){blocked=true},...props});
    return blocked;
  };
  for(const type of ['gesturestart','gesturechange','gestureend'])assert.equal(cancelled(type),true);
  for(const type of ['touchstart','touchmove']){
    assert.equal(cancelled(type,{touches:[{},{}]}),true);
    assert.equal(cancelled(type,{touches:[{}]}),false);
  }
  assert.equal(cancelled('wheel',{ctrlKey:true}),true);
  assert.equal(cancelled('wheel',{ctrlKey:false}),false);
  assert.equal(cancelled('gesturestart',{cancelable:false}),false);
});

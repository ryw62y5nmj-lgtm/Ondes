/* Navigation et ergonomie uniquement. Les contrôles existants restent la source de vérité. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const navigation = $('ondesNavigation');
  if (!navigation) return;
  const tabs = [...navigation.querySelectorAll('[data-view]')];
  const views = new Map(tabs.map(tab => [tab.dataset.view, $(tab.getAttribute('aria-controls'))]));
  if (tabs.length !== 4 || [...views.values()].some(view => !view)) return;
  const mini = $('miniPlayer');
  let selectedView = 'lecture';

  // Ne pas reconstruire les panneaux : les listeners, la lecture et les analyses restent en place.
  function selectView(name, { focusPanel = false, focusTab = false, scroll = true } = {}) {
    if (!views.has(name)) return;
    selectedView = name;
    for (const tab of tabs) {
      const active = tab.dataset.view === name;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    for (const [viewName, view] of views) view.hidden = viewName !== name;
    mini.hidden = name === 'lecture';
    document.body.classList.toggle('ondes-has-mini', !mini.hidden);
    if (scroll) window.scrollTo({ top: 0, behavior: 'auto' });
    if (focusPanel) views.get(name).focus({preventScroll:true});
    if (focusTab) tabs.find(tab => tab.dataset.view === name).focus({preventScroll:true});
    // Le moteur dessine le graphique sur « toggle ». Restaurer sa taille après un panneau masqué.
    if (name === 'mix' && $('mixTools')?.open) requestAnimationFrame(() => {
      if (selectedView === 'mix' && $('mixTools')?.open) $('mixTools').dispatchEvent(new Event('toggle'));
    });
  }

  navigation.addEventListener('click', event => {
    const tab = event.target.closest('[data-view]');
    if (tab && tabs.includes(tab)) selectView(tab.dataset.view, {focusTab:true});
  });
  navigation.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target.closest('[data-view]'));
    if (index < 0) return;
    const last = tabs.length - 1;
    const key = document.documentElement?.dir==='rtl' ? ({ArrowRight:'ArrowLeft',ArrowLeft:'ArrowRight'})[event.key]||event.key : event.key;
    const next = ({ArrowRight:(index + 1) % tabs.length, ArrowLeft:(index + last) % tabs.length, Home:0, End:last})[key];
    if (next === undefined) return;
    event.preventDefault();
    selectView(tabs[next].dataset.view, {focusTab:true});
  });
  document.querySelectorAll('[data-open-view]').forEach(button => {
    button.addEventListener('click', () => selectView(button.dataset.openView, {focusPanel:true}));
  });

  // Miroirs utilisables à une main. Aucun réglage audio parallèle : tous les clics
  // arrivent aux contrôles originaux avec leurs validations, restrictions et événements.
  const play = $('play');
  const next = $('next');
  const miniPlay = $('miniPlay');
  const miniNext = $('miniNext');
  const modes = [[$('mixEnabled'), $('quickAutoMix')], [$('grandMix'), $('quickGrandMix')], [$('ultraMix'), $('quickUltraMix')]].filter(([input,proxy])=>input&&proxy);
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  function syncControls() {
    setText($('miniTitle'), $('current').textContent.trim() || 'Ondes');
    setText($('miniMeta'), $('trackMeta').textContent.trim() || 'Bibliothèque vide');
    const playing = play.dataset?.playing === undefined ? play.textContent.includes('Pause') : play.dataset.playing === 'true';
    miniPlay.disabled = play.disabled;
    miniNext.disabled = next.disabled;
    setText(miniPlay, playing ? 'Ⅱ' : '▶');
    miniPlay.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
    for (const [input, proxy] of modes) {
      proxy.disabled = input.disabled;
      proxy.setAttribute('aria-pressed', String(input.checked));
      setText(proxy.querySelector('span'), input.checked ? 'Activé' : 'Désactivé');
    }
    $('openLibrary').hidden = $('emptyLibrary').hidden;
  }
  miniPlay.addEventListener('click', () => { if (!play.disabled) play.click(); });
  miniNext.addEventListener('click', () => { if (!next.disabled) next.click(); });
  for (const [input, proxy] of modes) {
    proxy.addEventListener('click', () => { if (!input.disabled) input.click(); syncControls(); });
    input.addEventListener('change', syncControls);
  }
  const controlObserver = new MutationObserver(syncControls);
  for (const node of [play,next,$('current'),$('trackMeta'),$('mixSummary'),$('emptyLibrary'),...modes.map(([input]) => input)]) {
    controlObserver.observe(node, {attributes:true, attributeFilter:['disabled','hidden','checked'], childList:true, characterData:true, subtree:true});
  }
  window.addEventListener('load', syncControls, {once:true});

  // La recherche ne modifie ni l'ordre de lecture, ni les titres analysés, ni le moteur.
  // Celui-ci peut recréer les lignes à chaque changement de file : réappliquer le filtre.
  const search = $('librarySearch');
  const queue = $('queue');
  const noMatches = $('libraryNoMatches');
  const results = $('librarySearchStatus');
  const normalize = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').trim();
  function filterLibrary() {
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    const tracks = [...queue.children];
    let count = 0;
    for (const track of tracks) {
      const title = normalize(track.querySelector('.name > button')?.textContent || '');
      const show = terms.every(term => title.includes(term));
      track.hidden = !show;
      if (show) count++;
    }
    noMatches.hidden = !terms.length || count > 0 || !tracks.length;
    setText(results, terms.length ? `${count} résultat${count === 1 ? '' : 's'} sur ${tracks.length} titre${tracks.length === 1 ? '' : 's'}` : '');
  }
  search.addEventListener('input', filterLibrary);
  search.addEventListener('search', filterLibrary);
  new MutationObserver(filterLibrary).observe(queue, {childList:true});

  document.querySelectorAll('[data-enhanced]').forEach(element => { element.hidden = false; });
  navigation.hidden = false;
  syncControls();
  filterLibrary();
  selectView('lecture', {scroll:false});
  document.body.classList.add('ondes-enhanced');
})();

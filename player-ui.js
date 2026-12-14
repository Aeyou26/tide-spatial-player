const themeKey = 'tide-interface-theme';
const panelKey = 'tide-listening-panel';
const themes = new Set(['moon','ocean','studio']);

function bindWindowControls(element) {
  const bridge=window.tideWindow;
  if(!bridge)return;
  document.body.classList.add('tide-native');
  element('windowControls').hidden=false;
  const maximize=element('windowMaximize');
  function update(state){
    if(!state)return;
    const label=state.maximized?'还原窗口':'最大化窗口';
    maximize.setAttribute('aria-label',label);
    maximize.title=label;
    maximize.dataset.maximized=String(state.maximized);
  }
  bridge.onState(update);
  bridge.state().then(update).catch(()=>{});
  for(const [id,action] of [['windowClose','close'],['windowMinimize','minimize'],['windowMaximize','maximize']]){
    element(id).addEventListener('click',()=>{void bridge[action]().catch(()=>{});});
  }
}

export function bindPlayerUI({showPanel, announce}) {
  const body = document.body;
  const element = id => document.getElementById(id);
  const themeChoice = element('themeChoice');
  const libraryToggle = element('libraryToggle');
  const toggleLists = element('toggleLists');
  const studioToggle = element('studioToggle');
  const desktopToggle = element('desktopLyricsToggle');
  const desktopUnlock = element('desktopLyricsUnlock');
  const desktop = window.tideDesktopLyrics;
  let panel;
  let desktopVisible = false;
  let lastCue = '';

  bindWindowControls(element);

  function closeLibrary() {
    body.classList.remove('library-open');
    libraryToggle.setAttribute('aria-expanded','false');
  }
  function setInspector(open) {
    body.classList.toggle('inspector-open',open);
    studioToggle.setAttribute('aria-expanded',String(open));
  }
  function inspect(next, toggle = false) {
    const theme = body.dataset.theme;
    const drawer = theme === 'studio' || (theme === 'moon' && matchMedia('(max-width: 980px)').matches);
    if (drawer) setInspector(!(toggle && panel === next && body.classList.contains('inspector-open')));
    else setInspector(false);
    closeLibrary();
    choosePanel(next);
  }
  function choosePanel(next) {
    panel = next;
    showPanel(next);
    try { localStorage.setItem(panelKey, next); } catch {}
  }
  function setTheme(value) {
    const theme = themes.has(value) ? value : 'moon';
    body.dataset.theme = theme;
    themeChoice.value = theme;
    closeLibrary();
    setInspector(false);
    setListsExpanded(theme !== 'studio');
    choosePanel(panel || (theme === 'studio' ? 'queue' : 'lyrics'));
  }
  function setListsExpanded(expanded) {
    toggleLists.setAttribute('aria-expanded',String(expanded));
    element('lists').hidden = !expanded;
  }
  toggleLists.addEventListener('click', () => setListsExpanded(element('lists').hidden));
  element('saveList').addEventListener('click', () => setListsExpanded(true));
  let savedTheme;
  try {
    savedTheme = localStorage.getItem(themeKey);
    const savedPanel = localStorage.getItem(panelKey);
    if (savedPanel === 'queue' || savedPanel === 'lyrics') panel = savedPanel;
  } catch {}
  setTheme(savedTheme);
  themeChoice.addEventListener('change', () => {
    setTheme(themeChoice.value);
    try { localStorage.setItem(themeKey, themeChoice.value); } catch {}
  });
  libraryToggle.addEventListener('click', () => {
    setInspector(false);
    const open = body.classList.toggle('library-open');
    libraryToggle.setAttribute('aria-expanded',String(open));
  });
  studioToggle.addEventListener('click', () => {
    closeLibrary();
    setInspector(!body.classList.contains('inspector-open'));
  });
  for (const id of ['closeInspector','closeStudio']) element(id).addEventListener('click', () => setInspector(false));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    closeLibrary();
    setInspector(false);
  });
  element('transportQueue').addEventListener('click', () => inspect('queue',true));
  element('transportLyrics').addEventListener('click', () => inspect('lyrics',true));

  function desktopState(state) {
    if (!state) return;
    if (desktopVisible !== state.visible) lastCue = '';
    desktopVisible = state.visible;
    desktopToggle.setAttribute('aria-pressed',String(state.visible));
    desktopUnlock.hidden = !state.visible || !state.locked;
    if (desktop.configure) {
      const mode = state.mode === 'side' ? 'side' : 'bottom';
      element('desktopLyricsMode').value = mode;
      element('desktopLyricsSideRow').hidden = mode !== 'side';
      element('desktopLyricsSide').value = state.side === 'left' ? 'left' : 'right';
      element('desktopLyricsFontSize').value = state.fontSize ?? 34;
      element('desktopLyricsFontSizeOutput').textContent = element('desktopLyricsFontSize').value + ' px';
      element('desktopLyricsOpacity').value = Math.round((state.opacity || 0) * 100);
      element('desktopLyricsOpacityOutput').textContent = element('desktopLyricsOpacity').value + '%';
    }
  }
  if (desktop) {
    desktopToggle.hidden = false;
    desktop.onState(desktopState);
    desktop.status().then(desktopState).catch(() => {});
    const command = action => desktop[action]().then(desktopState).catch(() => announce('桌面歌词暂时不可用。'));
    desktopToggle.addEventListener('click', () => void command('toggle'));
    desktopUnlock.addEventListener('click', () => void command('unlock'));
    if (desktop.configure) {
      const settings = element('desktopLyricsSettings');
      const dialog = element('desktopLyricsDialog');
      const mode = element('desktopLyricsMode');
      const side = element('desktopLyricsSide');
      const size = element('desktopLyricsFontSize');
      const opacity = element('desktopLyricsOpacity');
      const configure = options => desktop.configure(options).then(desktopState).catch(() => announce('无法保存桌面歌词设置。'));
      function openSettings() {
        desktop.status().then(desktopState).catch(() => {});
        if (!dialog.open) dialog.showModal();
      }
      settings.hidden = false;
      settings.addEventListener('click', () => {
        element('preferencesDialog').close();
        openSettings();
      });
      desktopToggle.addEventListener('contextmenu', event => {
        event.preventDefault();
        openSettings();
      });
      mode.addEventListener('change', () => void configure({mode: mode.value}));
      side.addEventListener('change', () => void configure({side: side.value}));
      size.addEventListener('input', () => { element('desktopLyricsFontSizeOutput').textContent = size.value + ' px'; });
      size.addEventListener('change', () => void configure({fontSize: Number(size.value)}));
      opacity.addEventListener('input', () => { element('desktopLyricsOpacityOutput').textContent = opacity.value + '%'; });
      opacity.addEventListener('change', () => void configure({opacity: Number(opacity.value) / 100}));
    }
  }

  return {
    inspect,
    choosePanel,
    sendCue(cue) {
      if (!desktopVisible) return;
      const key = JSON.stringify(cue);
      if (key === lastCue) return;
      lastCue = key;
      desktop.update(cue);
    },
  };
}

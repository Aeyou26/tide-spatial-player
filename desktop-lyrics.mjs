import {BrowserWindow, ipcMain, screen} from 'electron';
import {mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import path from 'node:path';

const mainURL = 'tide://player/';
const overlayURL = mainURL + 'desktop-lyrics.html';
const topic = 'desktop-lyrics:';
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const opacity = value => (typeof value === 'number' && Number.isFinite(value) ? clamp(value, 0, 0.8) : 0);
const fontSize = value => Number.isFinite(value) ? clamp(Math.round(value),18,56) : 34;
const lyricText = value => typeof value === 'string' ? value.trim() : '';

function readBounds(bounds) {
  if (!bounds || !['x','y','width','height'].every(key => Number.isFinite(bounds[key]))) return null;
  if (bounds.width < 1 || bounds.height < 1) return null;
  return bounds;
}

function overlap(a, b) {
  return Math.max(0, Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)) *
    Math.max(0, Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
}

function getWorkArea(saved, mainWindow) {
  const monitors = screen.getAllDisplays();
  const display = saved && monitors.some(candidate => overlap(saved,candidate.workArea))
    ? screen.getDisplayMatching(saved)
    : mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds())
      : screen.getPrimaryDisplay();
  return display.workArea;
}

function edgeMargin(area) {
  return Math.max(0,Math.min(12,Math.floor(Math.min(area.width,area.height)/10)));
}

function fitBounds(saved, area, settings, measuredSize) {
  const vertical = settings.mode==='side';
  const margin = edgeMargin(area);
  const availableWidth = area.width-margin*2;
  const availableHeight = area.height-margin*2;
  const width = Math.min(Math.max(vertical ? 76 : 220,measuredSize?.width || 0),availableWidth);
  const height = Math.min(Math.max(vertical ? 120 : 54,measuredSize?.height || 0),availableHeight);
  const covered = saved && overlap(saved,area);
  let x = Math.round(covered ? saved.x+(saved.width-width)/2 : area.x+(area.width-width)/2);
  let y = covered ? saved.y+saved.height-height : area.y+area.height-height-24;
  if (vertical) {
    x = settings.side==='left' ? area.x+margin : area.x+area.width-width-margin;
    y = Math.round(covered ? saved.y+(saved.height-height)/2 : area.y+(area.height-height)/2);
  }
  return {
    x:clamp(x,area.x+margin,area.x+area.width-width-margin),
    y:clamp(y,area.y+margin,area.y+area.height-height-margin),
    width,
    height,
  };
}

function readSettings(filename) {
  let saved;
  try {
    saved=JSON.parse(readFileSync(filename,'utf8'));
  } catch {}
  return {
    visible:saved?.visible===true,
    locked:saved?.locked===true,
    opacity:opacity(saved?.opacity),
    mode:saved?.mode==='side' ? 'side' : 'bottom',
    side:saved?.side==='left' ? 'left' : 'right',
    fontSize:fontSize(saved?.fontSize),
    bounds:readBounds(saved?.bounds),
    sideBounds:readBounds(saved?.sideBounds),
  };
}

export function registerDesktopLyrics({getMainWindow, profilePath}) {
  const filename = path.join(profilePath,'desktop-lyrics.json');
  const settings = readSettings(filename);
  let overlay;
  let stopping = false;
  let drag;
  let saveTimer;
  let measuredSize;
  let lyric = {current:'',title:''};
  const boundsKey = () => settings.mode==='side' ? 'sideBounds' : 'bounds';
  const state = () => ({
    visible:settings.visible,locked:settings.locked,opacity:settings.opacity,
    mode:settings.mode,side:settings.side,fontSize:settings.fontSize,
  });

  function overlayState() {
    const area = getWorkArea(overlay?.getBounds(),getMainWindow());
    const margin = edgeMargin(area)*2;
    const vertical = settings.mode==='side';
    return {
      ...state(),
      maxWidth:Math.min(vertical ? Infinity : 1016,area.width-margin),
      maxHeight:Math.min(vertical ? 740 : Infinity,area.height-margin),
    };
  }

  function send(window, url, channel, data) {
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    if (window.webContents.getURL() === url) window.webContents.send(topic+channel,data);
  }

  function publish() {
    const next = state();
    send(getMainWindow(),mainURL,'state',next);
    if (overlay && !overlay.isDestroyed()) send(overlay,overlayURL,'state',overlayState());
    return next;
  }

  function flush() {
    clearTimeout(saveTimer);
    try {
      mkdirSync(profilePath,{recursive:true});
      writeFileSync(filename+'.next',JSON.stringify(settings),'utf8');
      renameSync(filename+'.next',filename);
    } catch (error) {
      console.warn('桌面歌词设置保存失败。',error.code || error.name);
    }
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer=setTimeout(flush,180);
    saveTimer.unref();
  }

  function rememberBounds(window = overlay) {
    if (window && !window.isDestroyed()) settings[boundsKey()]=window.getBounds();
  }

  function placeOverlay(saved, monitorAnchor = saved) {
    const area = getWorkArea(monitorAnchor,getMainWindow());
    overlay.setBounds(fitBounds(saved,area,settings,measuredSize));
  }

  function repairBounds() {
    if (!overlay || overlay.isDestroyed()) return;
    drag=undefined;
    placeOverlay(settings[boundsKey()],overlay.getBounds());
    rememberBounds();
    saveSoon();
    send(overlay,overlayURL,'state',overlayState());
  }

  function applyLock() {
    if (!overlay || overlay.isDestroyed()) return;
    drag=undefined;
    overlay.setIgnoreMouseEvents(settings.locked);
  }

  function show() {
    if (overlay || stopping) return publish();
    const saved = settings[boundsKey()];
    const area = getWorkArea(saved,getMainWindow());
    const window = new BrowserWindow({
      ...fitBounds(saved,area,settings,measuredSize),
      title:'潮声桌面歌词',
      frame:false,
      transparent:true,
      backgroundColor:'#00000000',
      alwaysOnTop:true,
      skipTaskbar:true,
      hasShadow:false,
      resizable:false,
      minimizable:false,
      maximizable:false,
      fullscreenable:false,
      show:false,
      webPreferences:{
        preload:path.join(import.meta.dirname,'desktop-lyrics-preload.cjs'),
        sandbox:true,
        nodeIntegration:false,
        contextIsolation:true,
        backgroundThrottling:false,
      },
    });
    overlay=window;
    settings.visible=true;
    if (!saved || !overlap(saved,area)) rememberBounds(window);
    applyLock();
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    window.webContents.on('will-navigate',event => event.preventDefault());
    window.once('ready-to-show',() => {
      if (overlay===window && !stopping && settings.visible) window.showInactive();
    });
    window.on('close',() => {
      if (!stopping) settings.visible=false;
      flush();
    });
    window.once('closed',() => {
      if (overlay!==window) return;
      drag=undefined;
      overlay=undefined;
      publish();
    });
    window.loadURL(overlayURL).catch(error => {
      if (overlay!==window || window.isDestroyed()) return;
      console.warn('桌面歌词加载失败。',error.code || error.name);
      settings.visible=false;
      flush();
      window.destroy();
    });
    saveSoon();
    return publish();
  }

  function hide() {
    settings.visible=false;
    if (overlay && !overlay.isDestroyed()) overlay.close();
    else flush();
    return publish();
  }

  function lock(value) {
    settings.locked=value;
    applyLock();
    saveSoon();
    return publish();
  }

  function configure(options) {
    const previousMode=settings.mode;
    const previousSide=settings.side;
    if (options?.mode==='bottom' || options?.mode==='side') settings.mode=options.mode;
    if (options?.side==='left' || options?.side==='right') settings.side=options.side;
    if (Number.isFinite(options?.fontSize)) settings.fontSize=fontSize(options.fontSize);
    if (Number.isFinite(options?.opacity)) settings.opacity=opacity(options.opacity);
    if (previousMode!==settings.mode) {
      measuredSize=undefined;
      drag=undefined;
      if (overlay && !overlay.isDestroyed()) {
        const saved=settings[boundsKey()];
        placeOverlay(saved,saved || overlay.getBounds());
        if (!saved) rememberBounds();
      }
    } else if (previousSide!==settings.side && settings.mode==='side' && overlay && !overlay.isDestroyed()) {
      drag=undefined;
      placeOverlay(settings[boundsKey()],overlay.getBounds());
    }
    saveSoon();
    return publish();
  }

  function isSender(event, window, url) {
    return !!window && !window.isDestroyed() && event.sender===window.webContents &&
      event.senderFrame?.url===url && event.senderFrame===window.webContents.mainFrame;
  }

  const handlers = new Set();
  const listeners = new Map();
  function mainAction(name, action) {
    const channel = topic+name;
    handlers.add(channel);
    ipcMain.handle(channel,(event,data) => isSender(event,getMainWindow(),mainURL) ? action(data) : null);
  }
  function listen(name, window, url, action) {
    const channel = topic+name;
    const handler = (event, data) => {
      if (isSender(event,window(),url)) action(data);
    };
    listeners.set(channel,handler);
    ipcMain.on(channel,handler);
  }

  mainAction('toggle',() => settings.visible ? hide() : show());
  mainAction('unlock',() => lock(false));
  mainAction('status',state);
  mainAction('configure',configure);
  listen('update',getMainWindow,mainURL,data => {
    const next = {current:lyricText(data?.current),title:lyricText(data?.title)};
    if (next.current===lyric.current && next.title===lyric.title) return;
    lyric=next;
    send(overlay,overlayURL,'current',lyric);
  });

  const listenOverlay = (name, action) => listen(name,() => overlay,overlayURL,action);
  listenOverlay('overlay-ready',() => {
    send(overlay,overlayURL,'state',overlayState());
    send(overlay,overlayURL,'current',lyric);
  });
  listenOverlay('overlay-lock',() => lock(true));
  listenOverlay('overlay-close',hide);
  listenOverlay('overlay-opacity',value => {
    if (settings.locked || typeof value !== 'number' || !Number.isFinite(value)) return;
    settings.opacity=opacity(value);
    saveSoon();
    publish();
  });
  listenOverlay('overlay-size',data => {
    if (data?.mode!==settings.mode || !Number.isFinite(data.width) || !Number.isFinite(data.height)) return;
    const {maxWidth,maxHeight}=overlayState();
    const width=clamp(Math.ceil(data.width),1,maxWidth);
    const height=clamp(Math.ceil(data.height),1,maxHeight);
    if (width===measuredSize?.width && height===measuredSize?.height) return;
    measuredSize={width,height};
    if (!drag) placeOverlay(settings[boundsKey()],overlay.getBounds());
  });
  listenOverlay('overlay-drag',phase => {
    if (!overlay || settings.locked) return;
    if (phase==='start') {
      drag={point:screen.getCursorScreenPoint(),bounds:overlay.getBounds()};
      return;
    }
    if (!drag || !['move','end'].includes(phase)) return;
    const at=screen.getCursorScreenPoint();
    const x=drag.bounds.x+at.x-drag.point.x;
    const y=drag.bounds.y+at.y-drag.point.y;
    if (phase==='move') {
      overlay.setPosition(x,y);
      return;
    }
    const bounds={...drag.bounds,x,y};
    drag=undefined;
    if (settings.mode==='side') {
      const area=getWorkArea(bounds,getMainWindow());
      settings.side=bounds.x+bounds.width/2<area.x+area.width/2 ? 'left' : 'right';
    }
    placeOverlay(bounds);
    rememberBounds();
    saveSoon();
    publish();
  });
  screen.on('display-removed',repairBounds);
  screen.on('display-metrics-changed',repairBounds);
  if (settings.visible) show();

  return {
    close() {
      if (stopping) return;
      stopping=true;
      screen.removeListener('display-removed',repairBounds);
      screen.removeListener('display-metrics-changed',repairBounds);
      for (const channel of handlers) ipcMain.removeHandler(channel);
      for (const [channel,handler] of listeners) ipcMain.removeListener(channel,handler);
      flush();
      overlay?.close();
    },
  };
}

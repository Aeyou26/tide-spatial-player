const {contextBridge, ipcRenderer} = require('electron');

const channel = name => 'desktop-lyrics:'+name;
const listen = (name, callback) => {
  if (typeof callback !== 'function') return;
  const handler = (_event,data) => callback(data);
  ipcRenderer.on(channel(name),handler);
  return () => ipcRenderer.removeListener(channel(name),handler);
};

contextBridge.exposeInMainWorld('tideDesktopLyricsOverlay',{
  ready:() => ipcRenderer.send(channel('overlay-ready')),
  onState:callback => listen('state',callback),
  onCurrent:callback => listen('current',callback),
  lock:() => ipcRenderer.send(channel('overlay-lock')),
  close:() => ipcRenderer.send(channel('overlay-close')),
  opacity:value => ipcRenderer.send(channel('overlay-opacity'),value),
  size:(mode,width,height) => ipcRenderer.send(channel('overlay-size'),{mode,width,height}),
  drag:phase => ipcRenderer.send(channel('overlay-drag'),phase),
});

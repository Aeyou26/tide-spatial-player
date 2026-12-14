const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('tideLibrary', {
  list: () => ipcRenderer.invoke('library:list'),
  retry: id => ipcRenderer.invoke('library:retry',id),
  drop: files => ipcRenderer.invoke('library:drop',files.map(file=>webUtils.getPathForFile(file)).filter(Boolean)),
  storage: () => ipcRenderer.invoke('storage:status'),
  chooseStorage: () => ipcRenderer.invoke('storage:choose'),
  groups: () => ipcRenderer.invoke('library:groups'),
  playlists: () => ipcRenderer.invoke('library:playlists'),
  savePlaylists: data => ipcRenderer.invoke('library:save-playlists',data),
  pickStems: () => ipcRenderer.invoke('library:pick-stems'),
  lyrics: id => ipcRenderer.invoke('library:lyrics', id),
  cachedLyrics: id => ipcRenderer.invoke('library:cachedLyrics', id),
  saveLyrics: (id, entry) => ipcRenderer.invoke('library:saveLyrics', id, entry),
  pick: (fromQQ = false) => ipcRenderer.invoke('library:pick', Boolean(fromQQ)),
});
contextBridge.exposeInMainWorld('tideQq', {
  status: () => ipcRenderer.invoke('qq-account:status'),
  save: key => ipcRenderer.invoke('qq-account:save', key),
  clear: () => ipcRenderer.invoke('qq-account:clear'),
  issuer: () => ipcRenderer.invoke('qq-account:issuer'),
  search: (query, kind, page) => ipcRenderer.invoke('qq-account:search', query, kind, page),
  playlist: (id, page) => ipcRenderer.invoke('qq-account:playlist', id, page),
});
contextBridge.exposeInMainWorld('tidePersonal', {
  open: () => ipcRenderer.invoke('qq-personal:open'),
  list: () => ipcRenderer.invoke('qq-personal:list'),
  tracks: id => ipcRenderer.invoke('qq-personal:tracks',id),
  openSong: id => ipcRenderer.invoke('qq-personal:open-song',id),
});
contextBridge.exposeInMainWorld('tideMedia', {
  prepare:(item,quality)=>ipcRenderer.invoke('qq-media:prepare',item,quality),
  options:item=>ipcRenderer.invoke('qq-media:options',item),
  download:(item,quality)=>ipcRenderer.invoke('qq-media:download',item,quality),
  status:id=>ipcRenderer.invoke('qq-media:status',id),
});
contextBridge.exposeInMainWorld('tideDesktopLyrics', {
  status: () => ipcRenderer.invoke('desktop-lyrics:status'),
  toggle: () => ipcRenderer.invoke('desktop-lyrics:toggle'),
  unlock: () => ipcRenderer.invoke('desktop-lyrics:unlock'),
  configure: options => ipcRenderer.invoke('desktop-lyrics:configure',options),
  update: cue => ipcRenderer.send('desktop-lyrics:update',cue),
  onState: callback => {
    const listener=(_event,state)=>callback(state);
    ipcRenderer.on('desktop-lyrics:state',listener);
    return ()=>ipcRenderer.removeListener('desktop-lyrics:state',listener);
  },
});

contextBridge.exposeInMainWorld('tideWindow', {
  state: () => ipcRenderer.invoke('tide-window:command','state'),
  minimize: () => ipcRenderer.invoke('tide-window:command','minimize'),
  maximize: () => ipcRenderer.invoke('tide-window:command','maximize'),
  close: () => ipcRenderer.invoke('tide-window:command','close'),
  onState: callback => {
    const listener=(_event,state)=>callback(state);
    ipcRenderer.on('tide-window:state',listener);
    return ()=>ipcRenderer.removeListener('tide-window:state',listener);
  },
});



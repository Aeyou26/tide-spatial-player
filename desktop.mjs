import { app, BrowserWindow, protocol, Menu, dialog, ipcMain, net } from 'electron';
import path from 'node:path';
import { existsSync } from 'node:fs';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {createLocalLibrary, types, qqExtensions} from './local-library.mjs';
import {registerQqAccount} from './qq-account.mjs';
import {registerQqPersonal} from './qq-personal.mjs';
import {createQqMedia} from './qq-media.mjs';
import {loadStorage,queueStorageChange} from './storage.mjs';
import {registerDesktopLyrics} from './desktop-lyrics.mjs';

protocol.registerSchemesAsPrivileged([{
  scheme: 'tide',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

const appURL = 'tide://player/';
const storage=loadStorage(app);
if(storage.locations){
  const {root,profile,session,scratch}=storage.locations;
  app.setPath('userData',profile);
  app.setPath('sessionData',session);
  app.setPath('temp',scratch);
  process.env.TIDE_STORAGE_ROOT=root;
  process.env.TIDE_LEGACY_ENGINE_ROOTS=JSON.stringify(storage.legacyEngineRoots);
  process.env.TIDE_QQ_TOOLS_DIR=path.join(storage.locations.tools,'qqmusic-flac-decryptor');
  for(const key of ['TEMP','TMP','TMPDIR'])process.env[key]=scratch;
}
const primary = app.requestSingleInstanceLock();
let window;
let stopJobs;

function findEngineRoot() {
  const candidates = [
    storage.locations?.root,
    process.env.SOUNDSTAGE_ENGINE_ROOT,
    path.join(process.resourcesPath,'engine'),
    process.resourcesPath,
    app.getAppPath(),
    path.resolve(path.dirname(process.execPath), '..', '..'),
  ];
  return candidates.find(candidate => candidate && existsSync(path.join(candidate, '.venv', 'Scripts', 'python.exe')));
}

function registerWindowControls(mainWindow) {
  const state = () => ({maximized: mainWindow.isMaximized()});
  function publishState() {
    if (mainWindow.webContents.getURL() === appURL) mainWindow.webContents.send('tide-window:state',state());
  }
  ipcMain.handle('tide-window:command',(event,command)=>{
    if(event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame||event.senderFrame?.url!==appURL)return null;
    switch(command){
      case 'state': return state();
      case 'minimize': mainWindow.minimize(); break;
      case 'maximize':
        if(mainWindow.isMaximized())mainWindow.unmaximize();
        else mainWindow.maximize();
        break;
      case 'close': mainWindow.close(); break;
    }
    return null;
  });
  mainWindow.on('maximize',publishState);
  mainWindow.on('unmaximize',publishState);
  mainWindow.once('closed',()=>ipcMain.removeHandler('tide-window:command'));
}

async function launch() {
  process.env.SOUNDSTAGE_DESKTOP = '1';
  const engine = findEngineRoot();
  if (engine) process.env.SOUNDSTAGE_ENGINE_ROOT = engine;
  const service = await import('./server.mjs');
  stopJobs = service.stopJobs;
  registerQqAccount(app.getPath('userData'));
  const qqPersonal=await registerQqPersonal(()=>window);
  const playlistsFile=path.join(app.getPath('userData'),'playlists.json');
  let playlistWrites=Promise.resolve();
  ipcMain.handle('library:playlists',()=>readFile(playlistsFile,'utf8').then(JSON.parse).catch(()=>null));
  ipcMain.handle('library:save-playlists',async(_event,data)=>{
    if(!Array.isArray(data?.lists)||!Array.isArray(data?.references))return {ok:false};
    const text=JSON.stringify(data);
    if(Buffer.byteLength(text)>64*1024*1024)return {ok:false};
    playlistWrites=playlistWrites.catch(()=>{}).then(async()=>{
      await writeFile(playlistsFile+'.next',text,'utf8');
      await rename(playlistsFile+'.next',playlistsFile);
    });
    await playlistWrites;
    return {ok:true};
  });
  const bundledFfprobe=engine&&path.join(engine,'bin','ffprobe.exe');
  const library=await createLocalLibrary(app.getPath('userData'),storage.locations?.decoded||(engine?path.join(engine,'.venv','qq-audio'):path.join(app.getPath('userData'),'qq-audio')),{
    musicDir:storage.locations?.music,
    pythonPath:engine?path.join(engine,'.venv','Scripts','python.exe'):undefined,
    stemsDir:storage.locations?path.join(storage.locations.stems,'手动导入'):undefined,
    ffprobePath:bundledFfprobe&&existsSync(bundledFfprobe)?bundledFfprobe:undefined,
  });
  const qqMedia=createQqMedia({
    resolve:item=>qqPersonal.resolveStream(item),send:(url,options)=>net.fetch(url,options),
    musicDir:storage.locations?.music,registerDownload:async filename=>(await library.add([filename]))[0],
  });
  for(const name of ['prepare','options','download','status']){
    ipcMain.handle('qq-media:'+name,(event,...args)=>{
      if(event.sender!==window?.webContents||event.senderFrame?.url!==appURL)return {error:'此操作仅限潮声播放器。'};
      return qqMedia[name](...args);
    });
  }
  ipcMain.handle('storage:status',()=>({root:storage.locations?.root||app.getPath('userData'),music:storage.locations?.music||app.getPath('music'),error:storage.error}));
  ipcMain.handle('storage:choose',async()=>{
    try{
      const picked=await dialog.showOpenDialog(window,{title:'选择潮声存储目录',defaultPath:storage.locations?.root,properties:['openDirectory','createDirectory']});
      if(picked.canceled)return {changed:false};
      const [directory]=picked.filePaths;
      const response=await dialog.showMessageBox(window,{
        type:'question',message:'迁移潮声资料并重启？',detail:directory+'\n音乐、分轨、账号设置和模型会复制到此处。请等待客户端重新打开。',
        buttons:['迁移并重启','取消'],defaultId:0,cancelId:1,
      });
      if(response.response!==0||!queueStorageChange(storage,directory))return {changed:false};
      setTimeout(()=>{app.relaunch();app.quit();},350);
      return {changed:true};
    }catch(e){return {error:e.message};}
  });
  ipcMain.handle('library:list',()=>library.list());
  ipcMain.handle('library:groups',()=>library.groups());
  ipcMain.handle('library:pick-stems',async()=>{
    const selection=await dialog.showOpenDialog(window,{
      title:'导入同一起点的独立音轨',defaultPath:storage.locations?.music,
      properties:['openFile','multiSelections'],
      filters:[{name:'独立音轨',extensions:['wav','flac','mp3','m4a','ogg','aiff','opus']}],
    });
    if(selection.canceled)return null;
    return library.addGroup(selection.filePaths);
  });
  ipcMain.handle('library:retry',(_event,id)=>typeof id==='string'?library.retry(id):null);
  ipcMain.handle('library:drop',(event,files)=>{
    if(event.sender!==window?.webContents||event.senderFrame?.url!==appURL||!Array.isArray(files))return [];
    return library.add(files.filter(file=>typeof file==='string'&&path.isAbsolute(file)).slice(0,500));
  });
  ipcMain.handle('library:lyrics',(_event,id)=>typeof id==='string'?library.lyrics(id):null);
  for(const operation of ['cachedLyrics','saveLyrics']){
    ipcMain.handle('library:'+operation,(event,...args)=>{
      if(event.sender!==window?.webContents||event.senderFrame?.url!==appURL)return null;
      return library[operation](...args);
    });
  }
  ipcMain.handle('library:pick',async (_event,fromQQ)=>{
    const music=storage.locations?.music||app.getPath('music');
    const qqFolder=path.join(music,'VipSongsDownload');
    const selection=await dialog.showOpenDialog(window,{
      title:fromQQ?'导入 QQ 音乐下载文件':'导入本地音乐',
      defaultPath:fromQQ&&existsSync(qqFolder)?qqFolder:music,
      properties:['openFile','multiSelections'],
      filters:[{name:'音乐文件',extensions:[...Object.keys(types),...qqExtensions]},{name:'所有文件',extensions:['*']}],
    });
    return selection.canceled?[]:library.add(selection.filePaths);
  });
  protocol.handle('tide', async request => {
    const target = new URL(request.url);
    if(target.host!=='player')return new Response(null,{status:404});
    if(target.pathname.startsWith('/qq-audio/')&&['GET','HEAD'].includes(request.method)){
      return qqMedia.play(request,target.pathname.slice('/qq-audio/'.length));
    }
    if(target.pathname.startsWith('/local-audio/')&&['GET','HEAD'].includes(request.method)){
      return library.localAudio(request,target.pathname.slice('/local-audio/'.length));
    }
    if(target.pathname.startsWith('/local-stems/')&&request.method==='GET'){
      const [, ,id,name]=target.pathname.split('/');
      return library.groupAudio(id,name);
    }
    if(target.pathname.startsWith('/local-split/')&&request.method==='POST'){
      const id=target.pathname.slice('/local-split/'.length);
      const source=await library.localAudio(new Request(appURL+'local-audio/'+id),id);
      if(!source.ok||!source.body)return Response.json({error:'找不到本地音频。'},{status:404});
      return service.handleRequest(new Request(appURL+'split'+target.search,{method:'POST',body:source.body,duplex:'half'}));
    }
    if(!['GET','POST'].includes(request.method))return new Response(null,{status:405});
    return service.handleRequest(request);
  });

  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    title: '潮声 · 空间播放器',
    width: 1320,
    height: 950,
    minWidth: 520,
    minHeight: 600,
    frame: false,
    backgroundColor: '#f5f4f1',
    show: false,
    webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  if(storage.locations)window.webContents.session.setDownloadPath(storage.locations.music);
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(appURL)) event.preventDefault();
  });
  registerWindowControls(window);
  const desktopLyrics=registerDesktopLyrics({getMainWindow:()=>window,profilePath:app.getPath('userData')});
  window.once('closed',()=>desktopLyrics.close());
  window.once('ready-to-show', () => window.show());
  await window.loadURL(appURL);
}

if (!primary) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(launch).catch(error => {
    dialog.showErrorBox('潮声无法启动', error.message);
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => stopJobs?.());
}








import http from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createSplitEngine} from './split-engine.mjs';
import {findLyrics} from './lyrics-service.mjs';
import {fetchQqPlaylist} from './qq-music.mjs';
import path from 'node:path';

import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';


const root = import.meta.dirname;
let legacyRoots=[];
try{const value=JSON.parse(process.env.TIDE_LEGACY_ENGINE_ROOTS||'[]');if(Array.isArray(value))legacyRoots=value.filter(v=>typeof v==='string');}catch{}
const engine = createSplitEngine(process.env.SOUNDSTAGE_ENGINE_ROOT || root,process.env.TIDE_STORAGE_ROOT,legacyRoots);
const assets = {
  '/':'index.html', '/style.css':'style.css', '/audio.js':'audio.js', '/lyrics.js':'lyrics.js', '/presets.js':'presets.js', '/orbit.js':'orbit.js', '/clarity.js':'clarity.js',
  '/theme-ocean.css':'theme-ocean.css', '/theme-studio.css':'theme-studio.css', '/icons.css':'icons.css', '/Phosphor.woff2':'Phosphor.woff2',
  '/tide-cover.png':'tide-cover.png', '/player-ui.js':'player-ui.js', '/window-chrome.css':'window-chrome.css',
  '/desktop-lyrics.html':'desktop-lyrics.html', '/desktop-lyrics.css':'desktop-lyrics.css', '/desktop-lyrics.js':'desktop-lyrics.js',
};
const mime = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.wav':'audio/wav','.png':'image/png','.woff2':'font/woff2'};
const json = (value,status=200) => Response.json(value,{status});
export const stopJobs = engine.stopJobs;

export async function handleRequest(request) {
  try {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/split') return await engine.separate(request,url);
    if (request.method !== 'GET') return json({error:'不支持此操作'},405);
    const [,route,id,name] = url.pathname.split('/');
    if (url.pathname === '/lyrics') return await findLyrics(url,request.signal);
    if (url.pathname === '/qq-playlist') return await fetchQqPlaylist(url);
    if (url.pathname === '/split-models') return json(engine.models());
    if (route === 'job') {const status=engine.status(id);if(status)return json(status);}
    const asset = Object.hasOwn(assets,url.pathname) && assets[url.pathname];
    let file = asset && path.join(root,asset);
    if (route === 'stem') file = engine.stem(id,name);
    if (!file) return json({error:'找不到资源'},404);
    const info = await stat(file);
    return new Response(Readable.toWeb(createReadStream(file)),{headers:{
      'Content-Length':String(info.size), 'Content-Type':mime[path.extname(file)],
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; object-src 'none'; base-uri 'none'",
    }});
  } catch(error) { return json({error:error.message},500); }
}

if (process.env.SOUNDSTAGE_DESKTOP !== '1') {
  const port = Number(process.env.PORT || 4173);
  const local = new Set(['http://localhost:'+port,'http://127.0.0.1:'+port]);
  http.createServer(async (req,res)=>{
    try {
      const origin = req.headers.origin;
      const options = {method:req.method};
      if (!['GET','HEAD'].includes(req.method)) Object.assign(options,{body:Readable.toWeb(req),duplex:'half'});
      const response = origin && !local.has(origin)
        ? json({error:'仅允许本地开发预览'},403)
        : await handleRequest(new Request(new URL(req.url,'http://127.0.0.1:'+port),options));
      res.writeHead(response.status,Object.fromEntries(response.headers));
      await pipeline(Readable.fromWeb(response.body),res);
    } catch(error) {
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy();
    }
  }).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port));
}



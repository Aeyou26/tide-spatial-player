import {fetchQqPlaylist} from './qq-music.mjs';
import {resolveQqSources} from './qq-stream.mjs';

const musicOrigin = 'https://y.qq.com';
const profile = '/n/ryqq_v2/profile';
const routes = Object.freeze({
  created: profile + '/create',
  favorite: profile + '/like/playlist',
  liked: profile + '/like/song',
});
const playlistBase = '/n/ryqq_v2/playlist/';
const partition = 'persist:tide-qq-music';
const musicHosts = new Set(['y.qq.com', 'i.y.qq.com', 'i2.y.qq.com']);
const navigationHosts = new Set([
  ...musicHosts, 'xui.ptlogin2.qq.com', 'ssl.ptlogin2.qq.com', 'ptlogin2.qq.com',
  'graph.qq.com', 'open.weixin.qq.com', 'login.weixin.qq.com', 'ssl.captcha.qq.com',
]);
const sleep = time => new Promise(resolve => setTimeout(resolve, time));
const fail = (error, code = 'unavailable') => ({error, code});

function trustedUrl(url, hosts) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && hosts.has(parsed.hostname) &&
      !parsed.port && !parsed.username && !parsed.password ? parsed : null;
  } catch {
    return null;
  }
}

// Runs in the owned window's isolated JS world. It reads rendered music metadata only.
export function snapshotQqMusicPage(mode, action = 'read') {
  const playlistView = mode === 'created' || mode === 'favorite';
  const rows = playlistView ? '.playlist__item' : '.songlist__item';
  const list = document.querySelector(playlistView ? '.playlist__list' : '.songlist__list');
  const text = node => (node?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const count = value => {
    const match = value.match(/\d[\d,]*/);
    return match ? Number(match[0].replace(/,/g, '')) : null;
  };
  function visible(node) {
    return node?.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
  }

  const possibleNext = [
    '.mod_page_nav .page_next', '.mod_page_nav .page__next', '.mod_page_nav .next',
    '.mod_page_nav [rel=next]', '[class*="pagination"] [aria-label="下一页"]',
    '.mod_page_nav a[title="下一页"]',
  ].join(',');
  const next = [...document.querySelectorAll(possibleNext)].find(button =>
    visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true' &&
    !button.className.match(/disable|current/) && !button.closest('[aria-disabled=true]'),
  );
  if (action === 'next') {
    if (!next) return false;
    next.click();
    return true;
  }
  if (action === 'scroll') {
    let panel = list;
    while (panel && panel !== document.body) {
      const style = getComputedStyle(panel);
      if (/auto|scroll/.test(style.overflowY) && panel.scrollHeight > panel.clientHeight + 2) break;
      panel = panel.parentElement;
    }
    if (!panel || panel === document.body) panel = document.scrollingElement;
    if (!panel) return false;
    const before = panel.scrollTop;
    panel.scrollTop = before + Math.max(80, Math.floor(panel.clientHeight * .72));
    return panel.scrollTop > before + 1;
  }

  const login = [...document.querySelectorAll('.top_login__link, .top_login__login a, .header__login a')]
    .some(node => visible(node) && /^(?:请)?登[录陆]$/.test(text(node)));
  const account = [...document.querySelectorAll('.top_login__avatar, .top_login__cover img, .user__avatar, .profile__cover')]
    .some(visible);
  const empty = [...document.querySelectorAll('.mod_empty,.mod_empty_none,[class*="empty__text"],[class*="empty__desc"],[class*="none__desc"]')]
    .some(node => visible(node) && /暂无|还没有|空空如也|没有歌曲|没有歌单/.test(text(node)));
  const loading = [...document.querySelectorAll('.mod_loading,.songlist__loading,.playlist__loading')].some(visible);
  const records = [];
  for (const row of document.querySelectorAll(rows)) {
    if (playlistView) {
      const link = row.querySelector('a[href*="/playlist/"]');
      const match = link?.getAttribute('href')?.match(/\/playlist\/(\d{1,16})(?:[\/?#.]|$)/);
      const title = text(row.querySelector('.playlist__title_txt') || link);
      if (match && title) records.push({id: match[1], title, total: count(text(row.querySelector('.playlist__number')))});
    } else {
      const link = row.querySelector('.songlist__songname a[href*="songDetail/"],a[href*="songDetail/"]');
      const match = link?.getAttribute('href')?.match(/\/songDetail\/([A-Za-z0-9]{8,32})(?:[\/?#.]|$)/);
      const title = text(row.querySelector('.songlist__songname_txt') || link);
      const times = text(row.querySelector('.songlist__time')).split(':').map(Number);
      const duration = times.length >= 2 && times.every(Number.isFinite) ? times.reduce((sum, number) => sum * 60 + number, 0) : 0;
      if (match && title) records.push({
        id: match[1], title, duration,
        artist: text(row.querySelector('.songlist__artist')),
        album: text(row.querySelector('.songlist__album a, .songlist__album')),
      });
    }
  }
  let structured = null;
  if (!playlistView && mode !== 'liked') {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      if (script.textContent.length > 500_000) continue;
      try {
        const value = JSON.parse(script.textContent);
        const nodes = Array.isArray(value?.['@graph']) ? value['@graph'] : [value];
        structured = nodes.find(node => node?.['@type'] === 'MusicPlaylist');
        if (structured) break;
      } catch {}
    }
  }
  const totalLabel = mode === 'liked' ? document.querySelector('[data-tab="like_song"]')
    : document.querySelector('.data__info .songcount,.playlist__number,.profile_nav__item--current .profile_nav__number');
  const stated = playlistView ? null : count(text(totalLabel));
  const limited = mode === 'liked' && /查看更多内容，?\s*请下载客户端/.test(document.body?.innerText || '');
  const expected = Number.isSafeInteger(structured?.numTracks) && structured.numTracks >= 0 ? structured.numTracks : stated;
  return {
    records, login: Boolean(login), account: Boolean(account), empty: Boolean(empty), loading: Boolean(loading),
    next: Boolean(next), rendered: Boolean(list || records.length), expected, limited,
    title: text(document.querySelector('.data__name_txt,.data__name h1,.data__name')) ||
      (typeof structured?.name === 'string' ? structured.name.trim().slice(0, 220) : ''),
  };
}

function documentsResult(rows, expected, stalled) {
  return stalled || (Number.isInteger(expected) && rows.length < expected);
}

// Runs inside the existing QQ Music web session. Chromium handles its own login cookies.
async function requestLikedPage(offset, limit) {
  const response = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST', credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {'Content-Type': 'text/plain;charset=UTF-8'},
    body: JSON.stringify({
      comm: {ct: 24, cv: 0, format: 'json', platform: 'yqq'},
      liked: {module: 'music.srfDissInfo.DissInfo', method: 'CgiGetDiss', param: {
        disstid: 0, dirid: 201, tag: 1, song_begin: offset, song_num: limit, userinfo: 1, orderlist: 1,
      }},
    }),
  });
  if (!response.ok) throw Error('QQ 音乐接口未响应。');
  const payload = await response.json();
  const data = payload?.liked?.data;
  if (payload?.code !== 0 || payload?.liked?.code !== 0 || !Array.isArray(data?.songlist)) {
    throw Error('QQ 音乐未返回歌单。');
  }
  return {
    total: data.total_song_num,
    more: data.hasmore === true || Number(data.hasmore) === 1,
    rows: data.songlist.map(entry => {
      const track = entry?.track || entry?.songInfo || entry;
      return {
        id: track?.mid || track?.songmid, rawId: track?.id || track?.songid,
        title: track?.title || track?.name || track?.songname,
        artist: Array.isArray(track?.singer) ? track.singer.map(singer => singer?.title || singer?.name).filter(Boolean).join(' / ') : '',
        album: track?.album?.title || track?.album?.name || track?.albumname || '',
        duration: track?.interval,mediaMid:track?.file?.media_mid,
        sizes:Object.fromEntries(Object.entries(track?.file||{}).filter(([key,value])=>/^size_[a-z0-9]+$/i.test(key)&&Number.isFinite(value))),
      };
    }),
  };
}

export async function readLikedPages(readPage) {
  const tracks = new Map();
  let offset = 0, total = null;
  for (let page = 0; page < 200; page++) {
    let result;
    try {
      try { result = await readPage(offset, 100); }
      catch { result = await readPage(offset, 100); }
    } catch (error) {
      if (!tracks.size) throw error;
      break;
    }
    if (Number.isSafeInteger(result.total) && result.total >= 0) total = result.total;
    const before = tracks.size;
    for (const row of result.rows) {
      const mid = typeof row.id === 'string' && /^[A-Za-z0-9]{8,32}$/.test(row.id) ? row.id : '';
      const rawId = /^\d{1,16}$/.test(String(row.rawId ?? '')) ? String(row.rawId) : '';
      const id = mid || (rawId && 'song-' + rawId);
      if (!id || typeof row.title !== 'string' || !row.title.trim()) continue;
      if (!tracks.has(id)) tracks.set(id,{
        id,title:row.title.trim(),artist:row.artist||'',album:row.album||'',
        duration:Number(row.duration)||0,mediaMid:row.mediaMid,sizes:row.sizes,
        sourceUrl:mid?musicOrigin+'/n/ryqq_v2/songDetail/'+mid:'',
      });
    }
    offset += result.rows.length;
    if (total !== null && offset >= total) break;
    if (!result.rows.length || (tracks.size === before && page > 0) || (total === null && !result.more)) break;
  }
  return {tracks:[...tracks.values()],total,partial:total === null || tracks.size < total};
}

async function readLikedAccount(window) {
  const contents=window.webContents;
  await window.loadURL(musicOrigin + routes.liked);
  function checkOrigin(){
    const current=trustedUrl(contents.getURL(),musicHosts);
    if(current?.hostname!=='y.qq.com'||current.pathname.replace(/\/$/,'')!==routes.liked)throw Error('请先登录 QQ 音乐。');
  }
  checkOrigin();
  const evaluate = (fn, args = []) => contents.executeJavaScriptInIsolatedWorld(731, [{
    code:'('+fn.toString()+')('+args.map(arg=>JSON.stringify(arg)).join(',')+')',
  }]);
  const page=await evaluate(snapshotQqMusicPage,['liked']);
  const result=await readLikedPages((offset,limit)=>{
    checkOrigin();
    return contents.executeJavaScript('('+requestLikedPage.toString()+')('+offset+','+limit+')');
  });
  if(!result.tracks.length&&(result.total!==0||page.records.length||!page.account&&!page.empty)){
    throw Error('QQ 音乐没有返回已登录歌单。');
  }
  return {
    id:'liked',title:'我喜欢',sourceUrl:musicOrigin+routes.liked,
    ...result,warnings:result.partial?['QQ 音乐只返回了部分曲目。'] : [],
  };
}

async function collect(window, mode, route) {
  const contents = window.webContents;
  let timer;
  try {
    await Promise.race([
      window.loadURL(musicOrigin + route),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), 16_000); }),
    ]);
  } catch {
    if (!contents.isDestroyed()) contents.stop();
    return fail('QQ 音乐页面未能加载，请重试。', 'network');
  } finally { clearTimeout(timer); }

  async function evaluate(action) {
    const current = trustedUrl(contents.getURL(), musicHosts);
    if (!current || current.pathname.replace(/\/$/, '') !== route) throw Error('unexpected route');
    const code = '(' + snapshotQqMusicPage.toString() + ')(' + JSON.stringify(mode) + ',' + JSON.stringify(action) + ')';
    return contents.executeJavaScriptInIsolatedWorld(731, [{code}]);
  }

  try {
    const dictionary = new Map();
    let snapshot, title = '', expected = null, stale = 0, pages = 0;
    await sleep(600);
    for (let i = 0; i < 18; i++) {
      snapshot = await evaluate('read');
      if (snapshot.records.length || snapshot.empty || (snapshot.account && snapshot.rendered && !snapshot.loading)) break;
      await sleep(250);
    }
    if (snapshot.login && !snapshot.account && !snapshot.records.length) {
      return fail('请在 QQ 音乐窗口登录，然后回到潮声重新同步。', 'login-required');
    }
    if (!snapshot.rendered && !snapshot.records.length && !snapshot.empty) {
      return fail('QQ 音乐未显示当前歌单，请确认网页中可以打开它。', 'no-list');
    }
    for (let step = 0; step < 240; step++) {
      if (!snapshot) snapshot = await evaluate('read');
      title ||= snapshot.title;
      if (Number.isInteger(snapshot.expected)) expected = Math.max(expected ?? 0, snapshot.expected);
      const before = dictionary.size;
      for (const item of snapshot.records) dictionary.set(item.id, item);
      const rows = [...dictionary.values()];
      if (snapshot.empty || (expected !== null && rows.length >= expected)) {
        return {rows, expected, title, partial: documentsResult(rows, expected, false)};
      }
      const moved = await evaluate('scroll');
      stale = moved || dictionary.size > before ? 0 : stale + 1;
      if (!moved && stale >= (snapshot.loading ? 12 : 3) && snapshot.next) {
        if (++pages > 30 || !await evaluate('next')) return {rows, expected, title, partial: true};
        stale = 0;
        await sleep(500);
      } else if (!moved && stale >= (snapshot.loading ? 15 : expected !== null ? 9 : 5)) {
        const emptyAmbiguous = (!rows.length && !snapshot.empty) || snapshot.limited;
        return {rows, expected, title, partial: documentsResult(rows, expected, emptyAmbiguous)};
      } else {
        await sleep(moved ? 120 : 240);
      }
      snapshot = null;
    }
    return {rows: [...dictionary.values()], expected, title, partial: true};
  } catch {
    return fail('QQ 音乐页面已离开歌单，或网页结构发生变化。请重试。', 'page-changed');
  }
}

export async function registerQqPersonal(getOwner) {
  const { BrowserWindow, ipcMain, session } = await import('electron');
  const web = session.fromPartition(partition);
  web.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  web.setPermissionCheckHandler(() => false);
  web.on('will-download', event => event.preventDefault());
  let loginWindow = null, busy = false, streamingWindow, streamingReady;

  function options(show, parent) {
    return {
      title: 'QQ 音乐歌单', parent, width: 1100, height: 760, show, autoHideMenuBar: true,
      webPreferences: {
        session: web, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
        backgroundThrottling: false,
      },
    };
  }

  function constrain(child, show) {
    child.removeMenu();
    child.webContents.on('will-navigate', (event, url) => {
      if (!trustedUrl(url, navigationHosts)) event.preventDefault();
    });
    child.webContents.on('will-redirect', (event, url) => {
      if (!trustedUrl(url, navigationHosts)) event.preventDefault();
    });
    child.webContents.setWindowOpenHandler(({url}) => trustedUrl(url, navigationHosts) &&
      !trustedUrl(url, musicHosts) && show
      ? {action: 'allow', overrideBrowserWindowOptions: options(true, child)}
      : {action: 'deny'});
    child.webContents.on('did-create-window', popup => constrain(popup, false));
  }

  function newWindow(show) {
    const child = new BrowserWindow(options(show, getOwner()));
    constrain(child, show);
    return child;
  }

  function handle(name, operation) {
    ipcMain.handle('qq-personal:' + name, async (event, ...args) => {
      const owner = getOwner();
      if (!owner || event.sender !== owner.webContents || event.senderFrame?.parent ||
        event.senderFrame?.url !== 'tide://player/') {
        return fail('此操作仅限潮声播放器。', 'invalid-window');
      }
      try { return await operation(...args); }
      catch { return fail('读取 QQ 音乐歌单失败，请重试。'); }
    });
  }

  async function isolate(task) {
    if (busy) return fail('正在同步 QQ 音乐，请稍候。', 'busy');
    busy = true;
    let reader;
    try {
      reader = newWindow(false);
      return await task(reader);
    } finally {
      if (reader && !reader.isDestroyed()) reader.destroy();
      busy = false;
    }
  }

  handle('open', async () => {
    if (loginWindow && !loginWindow.isDestroyed()) {
      loginWindow.show(); loginWindow.focus();
      return {opened: true};
    }
    loginWindow = newWindow(true);
    loginWindow.on('closed', () => { loginWindow = null; });
    await loginWindow.loadURL(musicOrigin + routes.created);
    return {opened: true};
  });
  handle('open-song',async id=>{
    if(typeof id!=='string'||!/^[a-z0-9]{8,32}$/i.test(id))return fail('QQ 音乐歌曲编号无效。');
    if(!loginWindow||loginWindow.isDestroyed()){
      loginWindow=newWindow(true);
      loginWindow.on('closed',()=>{loginWindow=null;});
    }
    loginWindow.show();loginWindow.focus();
    await loginWindow.loadURL(musicOrigin+'/n/ryqq_v2/songDetail/'+id);
    return {opened:true};
  });

  handle('list', () => isolate(async reader => {
    const created = await collect(reader, 'created', routes.created);
    if (created.code === 'login-required') return created;
    const favorite = await collect(reader, 'favorite', routes.favorite);
    if (created.error && favorite.error) return favorite.code === 'login-required' ? favorite : created;
    const playlists = new Map();
    const warnings = [];
    let likedTotal = null;
    for (const [source, outcome] of Object.entries({created, favorite})) {
      if (outcome.error || outcome.partial) {
        const label = source === 'created' ? '我创建的歌单' : '我收藏的歌单';
        warnings.push(label + '可能未读取完整。');
      }
      for (const item of outcome.rows || []) {
        if (source === 'created' && item.title === '我喜欢') {
          likedTotal = item.total;
          continue;
        }
        if (!playlists.has(item.id)) playlists.set(item.id, {
          ...item, source, sourceUrl: musicOrigin + playlistBase + item.id,
        });
      }
    }
    return {
      playlists: [{id: 'liked', title: '我喜欢', total: likedTotal, source: 'liked', sourceUrl: musicOrigin + routes.liked}, ...playlists.values()],
      partial: warnings.length > 0, warnings,
    };
  }));

  handle('tracks', id => {
    const selected = typeof id === 'string' && (id === 'liked' || /^\d{1,16}$/.test(id)) ? id : null;
    if (!selected) return fail('QQ 音乐歌单编号无效。', 'invalid-id');
    return isolate(async reader => {
      const liked = selected === 'liked';
      const route = liked ? routes.liked : playlistBase + selected;
      let apiError='';
      if (liked) {
        try { return await readLikedAccount(reader); } catch(error) { apiError=error.message; }
      }
      const result = await collect(reader, liked ? 'liked' : 'tracks', route);
      if (!liked && (result.partial || result.code === 'no-list')) {
        const response = await fetchQqPlaylist(new URL(musicOrigin + '?url=' + selected));
        if (response.ok) {
          const data = await response.json();
          if (data.tracks.length >= data.total) return {...data, partial: false, warnings: []};
        }
      }
      if (result.error) return result;
      return {
        id: selected, title: liked ? '我喜欢' : result.title || 'QQ 音乐歌单',
        total: result.expected ?? result.rows.length,
        tracks: result.rows.map(row => ({...row, sourceUrl: musicOrigin + '/n/ryqq_v2/songDetail/' + row.id})),
        sourceUrl: musicOrigin + route,
        partial: result.partial,
        warnings: result.partial ? ['QQ 音乐未显示全部曲目，已读到的曲目可以先导入。'+(apiError?' '+apiError:'')] : [],
      };
    });
  });
  return {
    async resolveStream(item){
      if(!streamingWindow||streamingWindow.isDestroyed()){
        streamingWindow=newWindow(false);
        streamingReady=streamingWindow.loadURL(musicOrigin+routes.liked);
        streamingWindow.once('closed',()=>{streamingWindow=null;streamingReady=null;});
      }
      try{
        await streamingReady;
        return await resolveQqSources(streamingWindow.webContents,item);
      }catch{
        if(streamingWindow&&!streamingWindow.isDestroyed())streamingWindow.destroy();
        return {sources:[],error:'QQ 音乐连接失败，请登录后重试。'};
      }
    },
  };
}

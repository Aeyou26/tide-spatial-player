const webOrigin = 'https://c.y.qq.com';
const catalogEndpoint = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const midPattern = /^[a-z0-9]{8,32}$/i;
const maxLyrics = 120_000;
const maxResponse = 1_500_000;
const timeTag = /^\[\d{1,3}:[0-5]?\d(?:[.:]\d{1,3})?\]/m;
const text = (value, limit = 180) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const durationOf = value => Number.isFinite(value) && value > 0 ? value : null;
const normalize = value => text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const artistKey = value => text(value).split(/\s*(?:[／/、,，]|\s+&\s+)\s*/).map(normalize).filter(Boolean).sort().join('/');

async function readJson(url, send, signal, body) {
  const headers = {Accept: 'application/json', Referer: 'https://y.qq.com/portal/player.html'};
  const options = {headers, signal, redirect: 'error', credentials: 'omit'};
  if (body) {
    headers['Content-Type'] = 'text/plain;charset=UTF-8';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await send(url.href || url, options);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok || Number(response.headers.get('content-length')) > maxResponse) {
    await response.body?.cancel();
    throw Error('QQ 音乐歌词服务请求失败。');
  }
  const raw = await response.text();
  if (raw.length > maxResponse) throw Error('QQ 音乐歌词响应过大。');
  return JSON.parse(raw);
}

function decodeLyrics(value) {
  const entities = {amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' '};
  return text(value, maxLyrics)
    .replace(/<br\s*\/?>(?:\r?\n)?/gi, '\n')
    .replace(/&(#(?:x[0-9a-f]{1,6}|\d{1,7})|amp|lt|gt|quot|apos|nbsp);/gi, (whole, name) => {
      const key = name.toLowerCase();
      if (key[0] !== '#') return entities[key];
      const code = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
    })
    .replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

async function lookupLyrics(track, send, signal) {
  const url = new URL('/lyric/fcgi-bin/fcg_query_lyric_new.fcg', webOrigin);
  url.search = new URLSearchParams({songmid:track.mid, format:'json', nobase64:'1', g_tk:'5381', platform:'yqq.json', needNewCode:'0'});
  const data = await readJson(url, send, signal);
  if (!data || data.code === 1101 || data.retcode === 1101) return null;
  if (data.code !== 0 || data.retcode !== 0) throw Error('QQ 音乐暂未返回歌词。');
  const lyric = decodeLyrics(data.lyric);
  if (!lyric || lyric === '//') return null;

  const content = lyric.split('\n')
    .map(line => line.replace(/^(?:\[\d{1,3}:[0-5]?\d(?:[.:]\d{1,3})?\])+/, '').trim())
    .filter(line => line && !/^\[[a-z]+:.*\]$/i.test(line));
  if (!content.length) return null;
  const instrumental = content.every(line => /^纯音乐[，,。\s]*请(?:您)?欣赏[。！!\s]*$/.test(line));
  const synced = timeTag.test(lyric);
  return {
    id: 'qq:' + track.mid, title: track.title, artist: track.artist, album: track.album,
    duration: track.duration, instrumental, source: 'QQ 音乐', exact: track.exact,
    synced: !instrumental && synced ? lyric : '', plain: !instrumental && !synced ? lyric : '',
  };
}

async function searchCatalog(info, send, signal) {
  const url = new URL('/splcloud/fcgi-bin/smartbox_new.fcg', webOrigin);
  const keyword = info.query || [info.title, info.artist].filter(Boolean).join(' ');
  url.search = new URLSearchParams({format:'json', key:keyword.slice(0, 200)});
  const result = await readJson(url, send, signal);
  if (!result) return [];
  if (result.code !== 0) throw Error('QQ 音乐曲目搜索暂时不可用。');

  const rows = result.data?.song?.itemlist;
  if (!Array.isArray(rows)) return [];
  const titleKey = normalize(info.title);
  const mids = [...new Set(rows.filter(row => midPattern.test(row?.mid || '') &&
    (info.query || normalize(row.name) === titleKey)).map(row => row.mid))].slice(0, 4);
  if (!mids.length) return [];

  const body = {comm:{ct:24, cv:0, format:'json', platform:'yqq'}};
  mids.forEach((mid, index) => {
    body['song' + index] = {
      module:'music.pf_song_detail_svr', method:'get_song_detail_yqq', param:{song_mid:mid, song_id:0, song_type:0},
    };
  });
  const details = await readJson(catalogEndpoint, send, signal, body);
  if (!details || details.code !== 0) throw Error('QQ 音乐曲目详情暂时不可用。');
  return mids.flatMap((mid, index) => {
    const result = details['song' + index];
    const song = result?.code === 0 ? result.data?.track_info : null;
    if (song?.mid !== mid) return [];
    const title = text(song.title || song.name);
    const artist = Array.isArray(song.singer) ? song.singer.map(row => text(row?.name)).filter(Boolean).join(' / ') : '';
    const album = text(song.album?.title || song.album?.name);
    const duration = durationOf(song.interval);
    const artistMatches = Boolean(info.artist) && artistKey(info.artist) === artistKey(artist);
    const delta = info.duration && duration ? Math.abs(info.duration - duration) : null;
    if (!info.query && (normalize(title) !== titleKey || (info.artist && !artistMatches) || (delta !== null && delta > 5))) return [];
    return [{mid,title,artist,album,duration,exact:false}];
  });
}

export async function findQqLyrics(input, {signal, send = fetch} = {}) {
  const limit = AbortSignal.timeout(6000);
  const requestSignal = signal ? AbortSignal.any([signal, limit]) : limit;
  const info = {
    title:text(input.title), artist:text(input.artist), album:text(input.album),
    duration:durationOf(input.duration), query:text(input.query, 200),
  };
  if (!info.query && midPattern.test(input.mid || '')) {
    const match = await lookupLyrics({...info, mid:input.mid, exact:true}, send, requestSignal);
    return match ? [match] : [];
  }
  if (!info.title && !info.query) return [];

  const tracks = await searchCatalog(info, send, requestSignal);
  const results = await Promise.allSettled(tracks.map(track => lookupLyrics(track, send, requestSignal)));
  if (results.length && results.every(result => result.status === 'rejected')) throw results[0].reason;
  return results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
}

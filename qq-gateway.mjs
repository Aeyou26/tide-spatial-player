const BASE = 'https://a.y.qq.com';
const VERSION = '0.0.3';
const kinds = new Map([['song', '0'], ['playlist', '2']]);
const webHosts = new Set(['y.qq.com', 'i.y.qq.com', 'i2.y.qq.com']);
const makeError = (status, message) => Object.assign(new Error(message), { status });

export const isQqGatewayKey = key => typeof key === 'string' && /^qmk-[A-Za-z0-9_-]{8,200}$/.test(key);

function cleanPage(page) {
  if (page === '') return 0;
  const value = Number(page);
  if (!Number.isInteger(value) || value < 0 || value > 2147483647) {
    throw makeError(400, 'QQ 音乐页码无效。');
  }
  return value;
}

function playlistId(value) {
  const id = String(value ?? '');
  return /^\d{1,16}$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0 ? id : null;
}

async function gateway(key, endpoint, params) {
  if (!key) throw makeError(401, '请先在潮声中连接 QQ 音乐。');
  if (!isQqGatewayKey(key)) throw makeError(401, 'QQ 音乐授权码格式有误。');
  let response;
  try {
    response = await fetch(BASE + endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ params, comm: { skill_version: VERSION } }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    if (error.name === 'TimeoutError') throw makeError(504, 'QQ 音乐响应超时，请重试。');
    throw makeError(502, '暂时无法连接 QQ 音乐，请重试。');
  }
  const data = await response.json().catch(() => null);
  const codes = [response.status, Number(data?.ret), Number(data?.sub_ret)];
  if (codes.includes(401) || codes.includes(403)) throw makeError(401, 'QQ 音乐授权无效或已过期，请重新连接。');
  if (codes.includes(429)) throw makeError(429, 'QQ 音乐请求过于频繁，请稍后重试。');
  if (!response.ok || !data || (data.ret && Number(data.ret) !== 0) || (data.sub_ret && Number(data.sub_ret) !== 0)) {
    throw makeError(502, 'QQ 音乐未能返回结果，请重试。');
  }
  return data;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function webUrl(value, fallback) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && webHosts.has(url.host) && !url.username && !url.password) return url.href;
  } catch {
    return fallback;
  }
  return fallback;
}

function normalizeTrack(row) {
  const id = text(row?.songMid);
  const title = text(row?.songName);
  if (!/^[A-Za-z0-9]{8,32}$/.test(id) || !title) return null;
  return {
    id,
    title,
    artist: text(row.singerName),
    album: '',
    duration: 0,
    sourceUrl: webUrl(row.songH5Url, 'https://i2.y.qq.com/a/song/' + id),
  };
}

function normalizePlaylist(row) {
  const id = playlistId(row?.dissId);
  const title = text(row?.dissName);
  if (!id || !title) return null;
  return { id, title, creator: text(row.creatorName), sourceUrl: 'https://i2.y.qq.com/a/playlist/' + id };
}

export async function searchQqGateway(key, query, kind = 'song', page = 0) {
  const keyword = text(query);
  const type = kinds.get(kind);
  if (!type || !keyword || keyword.length > 120) throw makeError(400, '请输入 1–120 个字符的歌曲或歌单关键词。');
  page = cleanPage(page);
  const data = await gateway(key, '/discover/search', { keyword, type, page });
  const tracks = Array.isArray(data.songs) ? data.songs.map(normalizeTrack).filter(Boolean) : [];
  const playlists = Array.isArray(data.playlists) ? data.playlists.map(normalizePlaylist).filter(Boolean) : [];
  return { kind, page, hasMore: data.hasMore === true, tracks, playlists };
}

export async function readQqGatewayPlaylist(key, id, page = 0) {
  const requestedId = playlistId(id);
  if (!requestedId) throw makeError(400, 'QQ 音乐歌单编号无效。');
  page = cleanPage(page);
  const data = await gateway(key, '/playlists/detail', { dissId: Number(requestedId), page });
  if (!Array.isArray(data.trackList)) throw makeError(502, 'QQ 音乐没有返回这个歌单的曲目。');
  const tracks = data.trackList.map(normalizeTrack).filter(Boolean);
  return {
    id: requestedId,
    title: text(data.dissName) || 'QQ 音乐歌单',
    total: Math.max(Number(data.totalNum) || 0, tracks.length),
    tracks,
    sourceUrl: 'https://i2.y.qq.com/a/playlist/' + requestedId,
    page,
    hasMore: data.hasMore === true,
  };
}

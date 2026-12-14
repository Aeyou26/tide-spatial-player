import {findQqLyrics} from './qq-lyrics.mjs';

const provider = 'https://lrclib.net';
const unavailable = '歌词服务暂时不可用。可以导入本地 LRC 或 TXT 文件。';

function simplify(record) {
  if (!record || typeof record.trackName !== 'string') return null;
  const text = value => typeof value === 'string' ? value.slice(0, 120_000) : '';
  const synced = text(record.syncedLyrics);
  const plain = text(record.plainLyrics);
  if (!synced && !plain && !record.instrumental) return null;
  return {
    id: String(record.id ?? ''),
    title: record.trackName.slice(0, 180),
    artist: text(record.artistName).slice(0, 180),
    album: text(record.albumName).slice(0, 180),
    duration: Number.isFinite(record.duration) ? record.duration : null,
    instrumental: record.instrumental === true,
    synced,
    plain,
    source: 'LRCLIB',
  };
}

export async function findLyrics(url, signal) {
  const params = url.searchParams;
  const title = (params.get('title') || '').trim().slice(0, 180);
  const artist = (params.get('artist') || '').trim().slice(0, 180);
  const album = (params.get('album') || '').trim().slice(0, 180);
  const duration = Math.round(Number(params.get('duration')));
  const query = (params.get('q') || '').trim().slice(0, 200);
  const mid = (params.get('mid') || '').trim();
  const songMid = /^[a-z0-9]{8,32}$/i.test(mid) ? mid : '';
  if (!songMid && !title && !query) return Response.json({error: '请输入歌名或歌手。'}, {status: 400});

  const timeout = AbortSignal.timeout(12000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const send = process.versions.electron ? (await import('electron')).net.fetch : fetch;
  async function lookup(path, fields) {
    const uri = new URL(path, provider);
    uri.search = new URLSearchParams(fields);
    return send(uri.href, {
      signal: requestSignal,
      redirect: 'error',
      headers: {'Accept': 'application/json', 'User-Agent': 'TideDesktop/2.0 (local music player)'},
    });
  }

  async function findLrclib() {
    if (!query && title && artist && duration > 0 && duration <= 3600) {
      const fields = {track_name: title, artist_name: artist, album_name: album, duration: String(duration)};
      const response = await lookup('/api/get', fields);
      if (response.ok) {
        const match = simplify(await response.json());
        if (match) return [{...match, exact: true}];
      } else {
        await response.body?.cancel();
        if (response.status !== 404 && response.status !== 400) throw Error(unavailable);
      }
    }

    const filters = query ? {q: query} : {track_name: title};
    if (!query && artist) filters.artist_name = artist;
    const response = await lookup('/api/search', filters);
    if (!response.ok) {
      await response.body?.cancel();
      throw Error(unavailable);
    }
    const results = await response.json();
    if (!Array.isArray(results)) throw Error(unavailable);
    return results.map(simplify).filter(Boolean).slice(0, 20);
  }

  async function qqMatches() {
    const limit = AbortSignal.any([requestSignal, AbortSignal.timeout(6200)]);
    // This public request uses its own HTTP client to preserve the required QQ referer.
    return findQqLyrics({mid: query ? '' : songMid, title, artist, album, duration, query}, {signal: limit});
  }

  if (!query) {
    const qq = await qqMatches().then(value => ({value}), () => ({failed: true}));
    const records = qq.value || [];
    // A timed result from the QQ catalog need not wait for a second service.
    if (records.length && (songMid || ((artist || duration > 0) && records.some(record => record.synced)))) {
      return Response.json({matches: records, exact: Boolean(songMid)});
    }
    const alternate = await findLrclib().then(value => ({value}), () => ({failed: true}));
    if (qq.failed && alternate.failed) return Response.json({error: unavailable}, {status: 502});
    const matches = [...records, ...(alternate.value || [])];
    return Response.json({matches, exact: matches.length === 1 && matches[0].exact === true});
  }
  const results = await Promise.allSettled([qqMatches(),findLrclib()]);
  const matches = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  if (results.every(result => result.status === 'rejected')) return Response.json({error: unavailable}, {status: 502});
  return Response.json({matches, exact: matches.length === 1 && matches[0].exact === true});
}

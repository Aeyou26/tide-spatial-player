const portalOrigin = 'https://y.qq.com';
const midPattern = /^[a-z0-9]{8,32}$/i;
const qualities = [
  ['hires','Hi-Res FLAC','RS01','flac','audio/flac','size_hires'],
  ['flac','无损 FLAC','F000','flac','audio/flac','size_flac'],
  ['320','MP3 320 kbps','M800','mp3','audio/mpeg','size_320mp3'],
  ['ogg192','OGG 192 kbps','O600','ogg','audio/ogg','size_192ogg'],
  ['aac192','AAC 192 kbps','C600','m4a','audio/mp4','size_192aac'],
  ['128','MP3 128 kbps','M500','mp3','audio/mpeg','size_128mp3'],
  ['ogg96','OGG 96 kbps','O400','ogg','audio/ogg','size_96ogg'],
  ['m4a','标准 AAC','C400','m4a','audio/mp4','size_96aac'],
];

export const QQ_SOURCE_QUALITIES = Object.freeze(Object.fromEntries(qualities.map(([id, label, prefix, format, mime, sizeField]) => [
  id, Object.freeze({id, label, prefix, format, mime, sizeField}),
])));
const priority = qualities.map(([id]) => id);
const aliases = new Map([['mp3','128'],['mp3_320','320'],['mp3_128','128'],['m4a192','aac192'],['aac','m4a']]);
const makeError = (error, code = 'unavailable') => ({sources: [], error, code});
const qualityId = (value) => typeof value === 'string' ? (aliases.get(value.toLowerCase()) || value.toLowerCase()) : '';
const isZero = value => value === 0 || value === '0';
const numberOrNull = value => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

export function qqMediaUrl(value, base) {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u0020\\]/.test(value)) return null;
  try {
    const url = new URL(value, base);
    const host = url.hostname.toLowerCase();
    const official = host === 'aqqmusic.tc.qq.com' || host === 'streamoc.music.tc.qq.com'
      || host === 'stream.qqmusic.qq.com' || host.endsWith('.stream.qqmusic.qq.com');
    if(official&&url.protocol==='http:'&&!url.port)url.protocol='https:';
    return official && url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
      ? url : null;
  } catch {
    return null;
  }
}

function previewSource(row) {
  return [row.preview,row.is_preview,row.isPreview,row.tryflag,row.try_play,row.tryPlay,row.is_try]
    .some(flag => flag === true || (Number.isFinite(Number(flag)) && Number(flag) > 0));
}

function deliveredUrl(value, hosts, file) {
  for (const candidate of [null, ...hosts]) {
    const url = qqMediaUrl(value, candidate || undefined);
    if (url && url.pathname.split('/').pop() === file
      && ![...url.searchParams.keys()].some(name => /^(preview|trial|tryplay|from_ms|to_ms|clip)$/i.test(name))) {
      return url.href;
    }
  }
  return null;
}

export function normalizeQqSources(snapshot, requested, fallbackDuration) {
  const data = snapshot?.source;
  if (!isZero(snapshot?.code) || !isZero(data?.code)) {
    return makeError('QQ 音乐未返回可用的完整音源。');
  }
  if (data.retcode != null && !isZero(data.retcode)) {
    return makeError('QQ 音乐未授予此请求的完整音源。');
  }
  const hosts = (Array.isArray(data.sip) ? data.sip : []).map(host => qqMediaUrl(host))
    .filter(Boolean).map(host => host.href);
  const rows = Array.isArray(data.info) ? data.info : [];
  const sizes = snapshot.sizes || {};
  const duration = numberOrNull(snapshot.duration) || numberOrNull(fallbackDuration);
  const sources = [];

  for (const id of requested) {
    const quality = QQ_SOURCE_QUALITIES[id];
    if (!quality || !midPattern.test(snapshot.mediaMid || '')) continue;
    const file = quality.prefix + snapshot.mediaMid + '.' + quality.format;
    for (const row of rows) {
      if (!row || row.filename !== file || !isZero(row.result) || row.encrypted || previewSource(row)
        || (row.errtype != null && row.errtype!=='' && !isZero(row.errtype)) || (row.subcode != null && !isZero(row.subcode))) continue;
      const url = deliveredUrl(row.purl, hosts, file);
      if (!url) continue;
      sources.push({
        quality:id, label:quality.label, format:quality.format, mime:quality.mime, filename:file,
        url, size:numberOrNull(sizes[quality.sizeField]), duration,
        kind:'full', protocol:'web-session-vkey',
      });
      break;
    }
  }
  return sources.length ? {sources} : makeError('QQ 音乐没有提供所选音质的完整音源。', 'no-full-source');
}

// Executed only in a QQ Music origin owned by Tide. The browser manages the cookies.
async function queryQqSources(options) {
  if (location.origin !== 'https://y.qq.com') throw Error('wrong origin');
  const comm = {ct:24, cv:0, format:'json', platform:'yqq'};
  async function request(groups) {
    const response = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method:'POST', credentials:'include', redirect:'error',
      signal:AbortSignal.timeout(9000),
      headers:{'Content-Type':'text/plain;charset=UTF-8'},
      body:JSON.stringify({comm, ...groups}),
    });
    if (!response.ok) throw Error('source request failed');
    return response.json();
  }
  let mediaMid = options.mediaMid;
  let duration = options.duration;
  const sizes = {};
  for (const quality of options.choices) sizes[quality.sizeField] = options.sizes[quality.sizeField];
  if (!mediaMid || options.choices.every(quality => !sizes[quality.sizeField])) {
    let metadata;
    try {
      metadata = await request({
        detail:{module:'music.pf_song_detail_svr', method:'get_song_detail_yqq', param:{
          song_mid:options.mid, song_type:0, song_id:0,
        }},
      });
    } catch {}
    const track = Number(metadata?.code) === 0 && Number(metadata?.detail?.code) === 0
      ? metadata.detail.data?.track_info : null;
    if (track?.mid === options.mid) {
      const resource = track.file?.media_mid;
      if (typeof resource === 'string' && /^[0-9A-Za-z]{8,32}$/.test(resource)) mediaMid = resource;
      if (Number.isFinite(track.interval) && track.interval > 0) duration = track.interval;
      for (const quality of options.choices) {
        const length = track.file?.[quality.sizeField];
        if (Number.isSafeInteger(length) && length > 0) sizes[quality.sizeField] = length;
      }
    }
  }
  mediaMid ||= options.mid;
  const filename = options.choices.map(q => q.prefix + mediaMid + '.' + q.format);
  const random = crypto.getRandomValues(new Uint32Array(2));
  const guid = String(1_000_000_000 + ((random[0] * 65536 + (random[1] & 65535)) % 9_000_000_000));
  const payload = await request({
    req_0:{module:'vkey.GetVkeyServer', method:'CgiGetVkey', param:{
      filename, guid, songmid: filename.map(() => options.mid), songtype: filename.map(() => 0),
      uin:'0', loginflag:1, platform:'20',
    }},
  });
  const route = payload?.req_0;
  const data = route?.data;
  const info = (Array.isArray(data?.midurlinfo) ? data.midurlinfo : []).slice(0,24).map(row => ({
    filename:row?.filename,
    purl:typeof row?.purl === 'string' ? row.purl.slice(0,4096) : '',
    result:row?.result, errtype:row?.errtype, subcode:row?.subcode,
    encrypted:typeof row?.ekey === 'string' && Boolean(row.ekey.trim()),
    preview:row?.preview, is_preview:row?.is_preview, isPreview:row?.isPreview,
    tryflag:row?.tryflag, try_play:row?.try_play, tryPlay:row?.tryPlay, is_try:row?.is_try,
  }));
  return {
    code:payload?.code, mediaMid, duration, sizes,
    source:{code:route?.code, retcode:data?.retcode, sip:(Array.isArray(data?.sip) ? data.sip : []).slice(0,10), info},
  };
}

export async function resolveQqSources(contents, input = {}) {
  const mid = typeof input.mid === 'string' && midPattern.test(input.mid) ? input.mid : '';
  if (!mid) return makeError('此曲目缺少 QQ 音乐编号。', 'invalid-mid');
  const selection = qualityId(input.quality || 'best');
  const requested = selection !== 'best' ? [selection] : Array.isArray(input.formats)
    ? priority.filter(id => input.formats.some(value => qualityId(value) === id)) : priority;
  if (!requested.length || requested.some(id => !priority.includes(id))) return makeError('QQ 音乐音质无效。','invalid-quality');
  try {
    if (new URL(contents.getURL()).origin !== portalOrigin || contents.isDestroyed?.()) {
      return makeError('请先在潮声的 QQ 音乐窗口登录。','login-required');
    }
  } catch {
    return makeError('请先在潮声的 QQ 音乐窗口登录。','login-required');
  }

  const mediaMid = typeof input.mediaMid === 'string' && midPattern.test(input.mediaMid) ? input.mediaMid : '';
  const choices = requested.map(id => QQ_SOURCE_QUALITIES[id]);
  const sizes = Object.fromEntries(choices.map(q => [
    q.sizeField, numberOrNull(input.sizes?.[q.sizeField] ?? input.sizes?.[q.id]),
  ]));
  const options = {mid, mediaMid, choices, sizes, duration:numberOrNull(input.duration)};
  const code = '(' + queryQqSources.toString() + ')(' + JSON.stringify(options) + ')';
  try {
    const snapshot = await contents.executeJavaScript(code);
    return normalizeQqSources(snapshot, requested, input.duration);
  } catch {
    return makeError('无法连接 QQ 音乐音源服务，请重试。','network');
  }
}

export function validateQqMediaResponse(response, source) {
  if (!response || !source || ![200,206].includes(response.status)
    || (response.url && !qqMediaUrl(response.url))) return false;
  const headers = response.headers;
  const mime = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || '';
  if (mime && !/^(audio\/|application\/(?:octet-stream|ogg)$)/.test(mime)) return false;
  const range = headers.get('content-range');
  const total = response.status === 206 ? numberOrNull(range?.match(/^bytes \d+-\d+\/(\d+)$/i)?.[1])
    : numberOrNull(headers.get('content-length'));
  if (response.status === 206 && total === null) return false;
  if (total !== null && source.size && total < source.size * .98 - 4096) return false;
  return total !== null || mime.startsWith('audio/');
}

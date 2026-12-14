const cacheKey = 'tide-lyrics-v2';
const localLimit = 256_000;

export function parseLyrics(text) {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const timing = /\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g;
  const offset = Number(cleaned.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] || 0) / 1000;
  const lines = [];
  const plain = [];

  for (const row of cleaned.split('\n')) {
    const stamps = [...row.matchAll(timing)];
    const content = row.replace(timing, '').replace(/<\d{1,3}:[0-5]?\d(?:[.:]\d{1,3})?>/g, '').trim();
    if (!content || /^\[[a-z]+:.*\]$/i.test(content)) continue;
    if (!stamps.length) {
      plain.push({at: null, text: content});
      continue;
    }
    for (const [, minutes, seconds, fraction] of stamps) {
      const at = Number(minutes) * 60 + Number(seconds) + Number('0.' + (fraction || '0')) + offset;
      lines.push({at: Math.max(0, at), text: content});
    }
  }

  lines.sort((a, b) => a.at - b.at);
  return lines.length ? lines : plain;
}

function decodeLyrics(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } catch {
    return new TextDecoder('gb18030', {fatal: true}).decode(bytes);
  }
}

function metadata(track) {
  if (!track) return null;
  let title = (track.title || track.file?.name || '').trim()
    .replace(/\.(?:mp3|flac|mflac|wav|m4a|mp4|aif|aiff|aac|alac|ogg|opus|wma)$/i, '')
    .replace(/_(?:EM|HQ|SQ)$/i, '').replace(/^\d{1,3}[._]\s*/, '');
  let artist = (track.artist || '').trim();
  if (/^(未知歌手|unknown artist|本地音乐)$/i.test(artist)) artist = '';
  if (!artist) {
    const parts = title.split(/\s+[-–—]\s+/);
    if (parts.length > 1) {
      artist = parts.shift().trim();
      title = parts.join(' - ').trim();
    }
  }
  const duration = Number.isFinite(track.duration) && track.duration > 0 ? track.duration : null;
  return {id: String(track.id ?? title + '|' + artist), mid: track.mid || '', title, artist, album: track.album || '', duration};
}

const normalize = text => (text || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
const singers = text => (text || '').split(/\s*(?:[/、,，;&]|\b(?:ft|feat)\.?\s+)\s*/i).map(normalize).filter(Boolean);

function rankMatches(matches, info) {
  const title = normalize(info.title);
  const artist = normalize(info.artist);
  const performers = singers(info.artist);
  const album = normalize(info.album);
  return matches.map(match => {
    const titleMatch = title && normalize(match.title) === title;
    const artistMatch = artist && (normalize(match.artist) === artist || singers(match.artist).some(name => performers.includes(name)));
    const albumMatch = album && normalize(match.album) === album;
    const delta = info.duration != null && match.duration != null ? Math.abs(match.duration - info.duration) : null;
    const score = Number(Boolean(titleMatch)) * 12 + Number(Boolean(artistMatch)) * 8
      + Number(Boolean(albumMatch)) * 4 + (delta == null ? 0 : delta <= 3 ? 4 : delta <= 8 ? 1 : -4)
      + Number(Boolean(match.synced)) * 2 + Number(match.source === 'QQ 音乐') + Number(match.exact === true) * 25;
    const reliable = titleMatch && (artist ? artistMatch && (delta == null || delta <= 5) : delta != null && delta <= 3);
    return {match, score, reliable};
  }).sort((a, b) => b.score - a.score);
}

function readCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    return Array.isArray(saved) ? new Map(saved) : new Map();
  } catch {
    return new Map();
  }
}

function timeLabel(time) {
  if (!Number.isFinite(time) || time <= 0) return '';
  return Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0');
}

function indexAt(lines, seconds) {
  let start = 0, end = lines.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (lines[mid].at <= seconds) start = mid + 1;
    else end = mid;
  }
  return start - 1;
}

export function bindLyrics({getTrack, getTime, seek, loadLocal, loadCache, saveCache}) {
  const $ = id => document.getElementById(id);
  const panel = $('lyricsPanel');
  const list = $('lyricList');
  const status = $('lyricStatus');
  const searchButton = $('lyricsSearch');
  const fileInput = $('lyricsFile');
  const queryInput = $('lyricQuery');
  const cache = readCache();
  let currentId, pending, currentEntry, active = -1, nodes = [], followAfter = 0;

  const versions = document.createElement('select');
  versions.className = 'lyric-versions';
  versions.setAttribute('aria-label', '选择歌词版本');
  versions.hidden = true;
  list.before(versions);

  function store(key, entry, persist = true) {
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > 50) cache.delete(cache.keys().next().value);
    try { localStorage.setItem(cacheKey, JSON.stringify([...cache])); } catch {}
    if (persist && saveCache) Promise.resolve(saveCache(key, entry)).catch(() => {});
  }

  function render(entry) {
    currentEntry = entry;
    nodes = [];
    active = -1;
    list.replaceChildren();
    const fragment = document.createDocumentFragment();
    const tag = /^(OL|UL)$/.test(list.tagName) ? 'li' : 'div';
    for (const line of entry?.lines || []) {
      const item = document.createElement(tag);
      if (line.at === null) {
        item.className = 'lyric-line';
        item.textContent = line.text;
        nodes.push(item);
      } else {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'lyric-line';
        button.textContent = line.text;
        button.setAttribute('aria-label', (timeLabel(line.at) || '0:00') + ' · ' + line.text);
        button.addEventListener('click', () => {
          try {
            Promise.resolve(seek(line.at)).catch(() => { status.textContent = '无法跳转到该歌词行。'; });
          } catch {
            status.textContent = '无法跳转到该歌词行。';
          }
        });
        item.append(button);
        nodes.push(button);
      }
      fragment.append(item);
    }
    list.append(fragment);
    list.scrollTop = 0;
    followAfter = 0;
    if (entry) status.textContent = entry.instrumental ? '纯音乐 · 无歌词' : entry.label;
    tick();
  }

  function applyMatch(info, match) {
    const synced = parseLyrics(match.synced || '');
    const lines = synced.length ? synced : parseLyrics(match.plain || '');
    const entry = {
      lines, instrumental: match.instrumental, source: match.source || 'LRCLIB',
      label: (lines[0]?.at != null ? '同步歌词' : '文本歌词') + ' · ' + (match.source || 'LRCLIB'),
    };
    render(entry);
    store(info.id, entry);
  }

  function showMatches(info, matches, chosen) {
    versions.replaceChildren();
    versions.hidden = matches.length < 2 && Boolean(chosen);
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '选择歌词版本';
    versions.append(placeholder);
    matches.forEach((match, i) => {
      const item = document.createElement('option');
      item.value = String(i);
      item.textContent = [match.title, match.artist, match.album, timeLabel(match.duration)].filter(Boolean).join(' · ');
      item.selected = match === chosen;
      versions.append(item);
    });
    if (!chosen) versions.value = '';
    versions.onchange = () => {
      const match = matches[Number(versions.value)];
      if (versions.value !== '' && match && currentId === info.id) applyMatch(info, match);
    };
  }

  async function search(info, manual) {
    const query = manual ? (queryInput?.value.trim() || [info?.title, info?.artist].filter(Boolean).join(' ')) : '';
    if (!info || (!info.title && !query)) {
      status.textContent = '先选择一首曲目再搜索歌词。';
      return;
    }
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const params = new URLSearchParams({title: info.title, artist: info.artist, album: info.album});
    if (info.mid) params.set('mid', info.mid);
    if (info.duration != null) params.set('duration', String(info.duration));
    if (query) params.set('q', query);
    searchButton.disabled = true;
    status.textContent = '正在搜索歌词…';
    try {
      const response = await fetch('/lyrics?' + params, {signal: controller.signal});
      const result = await response.json();
      if (pending !== controller || currentId !== info.id) return;
      if (!response.ok) throw Error(result.error || '无法搜索歌词。');
      const ranked = rankMatches(result.matches, info);
      if (!ranked.length) {
        versions.hidden = true;
        if (currentEntry) render(currentEntry);
        else status.textContent = '未匹配到歌词。可以导入 LRC 或 TXT。';
        return;
      }
      const first = ranked[0];
      const second = ranked[1];
      const sameRecording = second && first.reliable && second.reliable && first.match.duration && second.match.duration &&
        Math.abs(first.match.duration - second.match.duration) <= 2;
      const clear = !second || first.score - second.score >= 2 || sameRecording;
      const useMatch = result.exact || first.match.exact || (first.reliable && clear && (!currentEntry || !manual)) || (manual && ranked.length === 1);
      if (useMatch) applyMatch(info, first.match);
      else status.textContent = '找到 ' + ranked.length + ' 个歌词版本，请选择。';
      showMatches(info, ranked.map(item => item.match), useMatch ? first.match : null);
    } catch (error) {
      if (pending === controller && currentId === info.id && !controller.signal.aborted) {
        if (currentEntry && !manual) render(currentEntry);
        else status.textContent = error.message || '歌词查询失败，可以导入本地歌词。';
      }
    } finally {
      if (pending === controller) {
        pending = null;
        searchButton.disabled = false;
      }
    }
  }

  async function loadAutomatically(info, track) {
    const controller = new AbortController();
    pending = controller;
    const valid = () => pending === controller && currentId === info.id;
    const stored = await Promise.resolve(loadCache?.(info.id)).catch(() => null);
    if (!valid()) return;
    if (stored?.lines && (stored.lines.length || stored.instrumental)) {
      pending = null;
      render(stored);
      store(info.id, stored, false);
      return;
    }
    let tags;
    if (loadLocal && track.localId) {
      try {
        tags = await loadLocal(track.localId);
        if (!valid()) return;
        const text = typeof tags === 'string' ? tags : tags?.text;
        if (typeof text === 'string' && text.length <= localLimit && !text.includes('\0')) {
          const lines = parseLyrics(text);
          if (lines.length) {
            pending = null;
            const entry = {lines, instrumental: false, source: '本地', label: '本地歌词 · ' + (tags?.source || '同名文件')};
            render(entry);
            store(info.id, entry);
            return;
          }
        }
      } catch {}
    }
    if (!info.mid && !tags?.duration && info.duration == null) {
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    if (!valid()) return;
    pending = null;
    const latest = metadata(getTrack());
    if (!latest) return;
    if (!latest.mid) {
      for (const key of ['title','artist','album','duration']) if (tags?.[key]) latest[key] = tags[key];
    }
    if (latest.title || latest.mid) void search(latest, false);
  }

  function trackChanged() {
    const track = getTrack();
    const info = metadata(track);
    if (info?.id === currentId) return;
    currentId = info?.id;
    pending?.abort();
    pending = null;
    searchButton.disabled = !info;
    versions.hidden = true;
    versions.replaceChildren();
    if (queryInput) queryInput.value = '';
    if (fileInput) fileInput.disabled = !info;
    const stored = cache.get(currentId);
    render(stored || null);
    if (stored && (!info?.mid || stored.source || !stored.label?.endsWith('LRCLIB'))) {
      if (!stored.source) store(info.id, stored);
      return;
    }
    if (!stored) status.textContent = info ? '正在查找歌词…' : '播放一首曲目以显示歌词。';
    if (info?.title && !track?.demo && !['demo', 'stems', 'preview'].includes(track?.kind)) {
      void loadAutomatically(info, track);
    }
  }

  function tick(catchUp = false) {
    const lines = currentEntry?.lines;
    if (!lines?.length || lines[0].at === null) return;
    const seconds = getTime();
    const next = Number.isFinite(seconds) ? indexAt(lines, seconds + .025) : -1;
    if (next === active && !catchUp) return;
    nodes[active]?.classList.remove('is-current');
    nodes[active]?.removeAttribute('aria-current');
    active = next;
    if (active < 0) return;
    const node = nodes[active];
    node.classList.add('is-current');
    node.setAttribute('aria-current', 'true');
    if (!panel.hidden && performance.now() >= followAfter && list.clientHeight > 0) {
      const relative = node.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop += relative - Math.max(0, (list.clientHeight - node.offsetHeight) / 2);
    }
  }

  $('lyricSearchForm').addEventListener('submit', event => {
    event.preventDefault();
    if (!searchButton.disabled) void search(metadata(getTrack()), true);
  });
  for (const event of ['wheel', 'touchmove']) {
    list.addEventListener(event, () => { followAfter = performance.now() + 4500; }, {passive: true});
  }
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    const info = metadata(getTrack());
    fileInput.value = '';
    if (!file || !info) return;
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    searchButton.disabled = false;
    try {
      if (file.size > localLimit) throw Error('歌词文件过大，请选择 250 KB 以下的 LRC 或 TXT。');
      const text = decodeLyrics(new Uint8Array(await file.arrayBuffer()));
      if (pending !== controller || currentId !== info.id) return;
      const lines = parseLyrics(text);
      if (!lines.length || text.includes('\0')) throw Error('没有读到歌词，请选择有效的 LRC 或 TXT。');
      const entry = {lines, instrumental: false, source: '本地', label: '本地歌词 · ' + file.name};
      versions.hidden = true;
      render(entry);
      store(info.id, entry);
    } catch (error) {
      if (pending === controller && currentId === info.id) status.textContent = error.message || '无法读取歌词文件。';
    } finally {
      if (pending === controller) pending = null;
    }
  });

  currentId = null;
  trackChanged();
  function desktopCue() {
    const lines = currentEntry?.lines;
    if (!lines?.length) return {current:''};
    if (lines[0].at === null) return {current:lines[0].text};
    return {current:lines[active]?.text || ''};
  }
  return {trackChanged, tick, desktopCue};
}

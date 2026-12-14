import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const toolsRoot = process.env.TIDE_QQ_TOOLS_DIR || path.join(import.meta.dirname,'tools','qqmusic-flac-decryptor');
const modulePath = path.join(toolsRoot,'lib','qmc.js');
const pythonScript = path.join(toolsRoot,'qqmusic_flac.py');
const supported = new Set(['.qmc0', '.qmc2', '.qmc3', '.qmcflac', '.qmcogg', '.mflac', '.mflac0', '.mflac1', '.mgg', '.mgg0', '.mgg1', '.mggl', '.mmp4', '.mflach']);
const playable = new Set(['flac', 'mp3', 'ogg', 'm4a', 'wav']);
const musicEx = Buffer.from('musicex\0');
let decodeQueue = Promise.resolve();

function enqueueDecode(operation) {
  const task = decodeQueue.then(operation);
  decodeQueue = task.catch(() => null);
  return task;
}

async function offlineDecode(inputPath, outputDir) {
  try {
    const require = createRequire(import.meta.url);
    const { data, format } = require(modulePath).decryptQmc(inputPath);
    if (!data?.length || !playable.has(format)) return null;
    await mkdir(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, randomUUID() + '.' + format);
    await writeFile(outputPath, data, { flag: 'wx' });
    return { path: outputPath };
  } catch {
    return null;
  }
}

if (!isMainThread && workerData?.operation === 'decode-qq-offline') {
  const { inputPath, outputDir } = workerData;
  parentPort.postMessage(await offlineDecode(inputPath, outputDir));
}

async function inspectEncrypted(inputPath) {
  if (!supported.has(path.extname(inputPath).toLowerCase())) return null;
  const input = await open(inputPath, 'r');
  try {
    const stats = await input.stat();
    if (!stats.isFile() || stats.size < 8 || stats.size > 512 * 1024 * 1024) return null;
    const signature = Buffer.alloc(8);
    await input.read(signature, 0, 8, stats.size - 8);
    return { isMusicEx: signature.equals(musicEx) };
  } finally {
    await input.close();
  }
}

export async function offlineDecrypt(inputPath, outputDir) {
  try {
    const input = await inspectEncrypted(inputPath);
    if (!input || input.isMusicEx) return null;
    return await enqueueDecode(() => new Promise(resolve => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { operation: 'decode-qq-offline', inputPath: path.resolve(inputPath), outputDir: path.resolve(outputDir) },
      });
      worker.once('message', resolve);
      worker.once('error', () => resolve(null));
      worker.once('exit', () => resolve(null));
    }));
  } catch {
    return null;
  }
}

function runPython(pythonPath, inputPath, staging) {
  return new Promise(resolve => {
    const child = spawn(pythonPath, ['-I','-B', pythonScript, inputPath, staging], {
      shell: false, windowsHide: true, stdio: 'ignore',
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 240000);
    child.once('error', () => {
      clearTimeout(timer);
      resolve('unavailable');
    });
    child.once('close', code => {
      clearTimeout(timer);
      resolve(timedOut ? 'timeout' : code === 0 ? 'complete' : 'failed');
    });
  });
}

async function verifiedAudioFormat(filename) {
  const file = await open(filename, 'r');
  try {
    const { size } = await file.stat();
    if (size < 42 || size > 512 * 1024 * 1024) return null;
    const header = Buffer.alloc(16);
    await file.read(header, 0, header.length, 0);
    const hasId3 = header.subarray(0, 3).toString('ascii') === 'ID3';
    if (hasId3) {
      const offset = header.subarray(6, 10).reduce((total, value) => (total << 7) | (value & 0x7f), 0) + 10;
      if (offset + header.length > size) return null;
      await file.read(header, 0, header.length, offset);
    }
    const extension = path.extname(filename).slice(1).toLowerCase();
    const four = header.subarray(0, 4).toString('ascii');
    const marker = header.subarray(4, 8).toString('ascii');
    const frameStart = header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
    if (extension === 'flac' && four === 'fLaC' && (header[4] & 0x7f) === 0 && header.readUIntBE(5, 3) === 34) return 'flac';
    if (extension === 'ogg' && four === 'OggS') return 'ogg';
    if (extension === 'wav' && four === 'RIFF' && header.subarray(8, 12).toString('ascii') === 'WAVE') return 'wav';
    if (extension === 'mp3' && frameStart && (header[1] & 0x06) !== 0) return 'mp3';
    if (extension === 'aac' && frameStart && (header[1] & 0x06) === 0) return 'aac';
    if (['m4a', 'm4b', 'mp4'].includes(extension) && marker === 'ftyp') return 'm4a';
    return null;
  } finally {
    await file.close();
  }
}

async function pythonDecode(inputPath, outputDir, pythonPath, isMusicEx) {
  if (!pythonPath || !await access(pythonScript).then(() => true, () => false)) {
    return { error: '这首歌是 QQ 音乐客户端的加密文件。请在 QQ 音乐中播放，或导入可播放的 FLAC、WAV 或 MP3。' };
  }
  await mkdir(outputDir, { recursive: true });
  const root = await realpath(outputDir);
  const staging = await mkdtemp(path.join(root, '.tide-decode-'));
  try {
    const result = await runPython(pythonPath, path.resolve(inputPath), staging);
    if (result === 'timeout') return { error: 'QQ 音乐解码超时，请稍后重试。' };
    if (result === 'unavailable') return { error: '无法启动本机 Python。' };
    if (result === 'complete') {
      for (const entry of await readdir(staging, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const candidate = path.join(staging, entry.name);
        const format = await verifiedAudioFormat(candidate);
        if (!format) continue;
        const outputPath = path.join(root, randomUUID() + '.' + format);
        await rename(candidate, outputPath);
        return { path: outputPath };
      }
    }
    return { error: isMusicEx
      ? 'QQ 音乐未能解码此文件。请确认官方下载账号已登录、客户端正在运行，且该歌曲可播放。'
      : 'QQ 音乐未能将此文件解码为可播放的音频。' };
  } finally {
    if (path.dirname(staging) === root) await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

export async function decodeQqMusic(inputPath, outputDir, pythonPath) {
  try {
    const input = await inspectEncrypted(inputPath);
    if (!input) return { error: '该 QQ 音乐文件不可读取或超出支持范围。' };
    if (!input.isMusicEx) {
      const offline = await offlineDecrypt(inputPath, outputDir);
      if (offline) return offline;
    }
    return await enqueueDecode(() => pythonDecode(inputPath, outputDir, pythonPath, input.isMusicEx));
  } catch {
    return { error: '解码未完成，请检查音频文件和缓存目录后重试。' };
  }
}

const qqHosts = new Set(['y.qq.com', 'i.y.qq.com', 'i2.y.qq.com', 'c.y.qq.com', 'c6.y.qq.com']);
const numericId = /^\d{1,16}$/;
const shortPath = '/base/fcgi-bin/u';
const endpoint = 'https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg';
const headers = { referer: 'https://y.qq.com/', accept: 'application/json' };
const respond = (payload, status = 200) => Response.json(payload, { status });

function officialUrl(text, base) {
  try {
    const url = new URL(text, base);
    if (!['https:', 'http:'].includes(url.protocol) || !qqHosts.has(url.hostname) || url.username || url.password || url.port) return null;
    url.protocol = 'https:';
    return url;
  } catch {
    return null;
  }
}

function playlistId(url) {
  const id = url.pathname.match(/^\/n\/(?:ryqq(?:_v2)?|yqq)\/playlist\/(\d+)(?:\.html)?\/?$/)?.[1]
    || url.pathname.match(/^\/a\/playlist\/(\d+)\/?$/)?.[1]
    || (/\/(?:playlist|taoge)\.html$/.test(url.pathname) ? url.searchParams.get('id') || url.searchParams.get('disstid') : '');
  return id && numericId.test(id) ? id : null;
}

async function parseShare(value, signal) {
  if (!value || value.length > 2048) return null;
  if (numericId.test(value)) return value;
  const link = value.match(/https?:\/\/[^\s<>"'，。；、！【】（）]+/i)?.[0];
  let url = officialUrl(link);
  for (let redirects = 0; url && redirects <= 4; redirects++) {
    const id = playlistId(url);
    if (id) return id;
    if (url.pathname !== shortPath || !url.searchParams.get('__') || redirects === 4) break;
    const response = await fetch(url, { headers, signal, redirect: 'manual' });
    if (response.body) await response.body.cancel();
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    url = officialUrl(response.headers.get('location'), url);
  }
  return null;
}

function trackReference(row) {
  const id = String(row.songmid || '');
  const title = row.songname;
  if (!/^[A-Za-z0-9]{8,32}$/.test(id) || typeof title !== 'string' || !title) return null;
  return {
    id,
    title,
    artist: Array.isArray(row.singer) ? row.singer.map(singer => singer?.name).filter(name => typeof name === 'string').join(' / ') : '',
    album: typeof row.albumname === 'string' ? row.albumname : '',
    duration: Number(row.interval) || 0,
    sourceUrl: 'https://y.qq.com/n/ryqq/songDetail/' + id,
  };
}

export async function fetchQqPlaylist(url) {
  const signal = AbortSignal.timeout(8000);
  try {
    const id = await parseShare(url.searchParams.get('url')?.trim(), signal);
    if (!id) return respond({ error: '请输入 QQ 音乐公开歌单的分享链接或歌单编号。' }, 400);
    const target = new URL(endpoint);
    target.search = new URLSearchParams({
      type: '1', json: '1', utf8: '1', onlysong: '0', disstid: id, format: 'json',
      inCharset: 'utf8', outCharset: 'utf-8', platform: 'yqq', needNewCode: '0',
    });
    const response = await fetch(target, { headers, signal, redirect: 'error' });
    if (!response.ok) return respond({ error: 'QQ 音乐暂时无法返回歌单，请稍后再试。' }, 502);
    const body = await response.json();
    const playlist = body.cdlist?.[0];
    if (body.code !== 0 || !Array.isArray(playlist?.songlist)) return respond({ error: '找不到该公开歌单。请确认歌单链接及其公开状态。' }, 404);
    const tracks = playlist.songlist.map(trackReference).filter(Boolean);
    return respond({
      id,
      title: typeof playlist.dissname === 'string' && playlist.dissname ? playlist.dissname : 'QQ 音乐歌单',
      total: Math.max(Number(playlist.total_song_num || playlist.songnum) || 0, tracks.length),
      sourceUrl: 'https://y.qq.com/n/ryqq/playlist/' + id,
      tracks,
    });
  } catch (error) {
    const timedOut = error.name === 'TimeoutError';
    return respond({ error: timedOut ? '读取 QQ 音乐公开歌单超时，请重试。' : '读取 QQ 音乐公开歌单失败，请重试。' }, timedOut ? 504 : 502);
  }
}

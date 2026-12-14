import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const signature = '49469ca8';
const checkpointBytes = 167400043;
// inagoy/drumsep, pinned by the OpenMIRLab checkpoint registry.
const checkpointSha256 = 'aefaa8543c9b9c75e22f5f32b53ab86dfe416457849af1383ff1aef83401423f';
const stems = {
  'kick.wav': ['bombo', 'kick'],
  'snare.wav': ['redoblante', 'snare'],
  'toms.wav': ['toms', 'tom'],
  'cymbals.wav': ['platillos', 'cymbals'],
};

function modelRepository(engineRoot) {
  return path.join(engineRoot, '.venv', 'model-cache', 'drumsep');
}

export function drumModelReady(engineRoot) {
  const info = statSync(path.join(modelRepository(engineRoot), signature + '.th'), {throwIfNoEntry: false});
  return info?.isFile() === true && info.size === checkpointBytes;
}

async function verifyCheckpoint(engineRoot) {
  const hash = createHash('sha256');
  const checkpoint = path.join(modelRepository(engineRoot), signature + '.th');
  for await (const chunk of createReadStream(checkpoint)) hash.update(chunk);
  if (hash.digest('hex') !== checkpointSha256) throw new Error('DrumSep 模型校验失败。');
}

function runDemucs(python, args, env, onProgress, onChild) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, {env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    onChild?.(child);
    let output = '';
    let progress = -1;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', raw => {
        const chunk = String(raw);
        output = (output + chunk).slice(-3000);
        const matches = Array.from(chunk.matchAll(/(\d{1,3})%\|/g));
        const latest = Number(matches.at(-1)?.[1]);
        if (latest > progress && latest <= 100) {
          progress = latest;
          onProgress?.(progress);
        }
      });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      onChild?.(null);
      if (code === 0) resolve();
      else reject(new Error('DrumSep 运行失败（' + (signal || code) + '）\n' + output.trim()));
    });
  });
}

export async function runDrumSeparation({engineRoot,input,outDir,device,python,env,onProgress,onChild}) {
  if (!drumModelReady(engineRoot)) throw new Error('DrumSep 模型文件尚未就绪。');
  await verifyCheckpoint(engineRoot);
  await mkdir(outDir, {recursive: true});
  const temporary = await mkdtemp(path.join(outDir, '.drumsep-'));
  try {
    const args = [
      '-m', 'demucs', '--repo', modelRepository(engineRoot), '-n', signature, '-d', device,
      '--shifts', '0', '--float32', '--clip-mode', 'none', '--filename', '{stem}.{ext}',
      '-o', temporary, path.resolve(input),
    ];
    onProgress?.(0);
    await runDemucs(python, args, env, onProgress, onChild);

    const folder = path.join(temporary, signature);
    const outputs = [];
    for (const [filename, names] of Object.entries(stems)) {
      const candidates = names.map(name => path.join(folder, name + '.wav'));
      const results = await Promise.all(candidates.map(async candidate => {
        const info = await stat(candidate).catch(() => null);
        return info?.isFile() && info.size > 44 ? candidate : null;
      }));
      const source = results.find(Boolean);
      if (!source) throw new Error('DrumSep 输出缺少 ' + filename + '。');
      outputs.push([source, filename]);
    }
    for (const [source, filename] of outputs) await rename(source, path.join(outDir, filename));
    onProgress?.(100);
    return {files: outputs.map(([, filename]) => filename)};
  } finally {
    await rm(temporary, {recursive: true, force: true}).catch(() => {});
  }
}

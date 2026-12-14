import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createPackage, extractFile} from '@electron/asar';

const [, , electronDirectory, engineDirectory, outputDirectory, compiler] = process.argv;
if (!compiler) throw Error('用法：node build-installer.mjs <Electron 目录> <分轨引擎目录> <输出目录> <ISCC.exe>');
const output = path.resolve(outputDirectory);
await mkdir(output, {recursive: true});
const work = await mkdtemp(path.join(output, '.tide-build-'));
const app = path.join(work, 'app');
const stage = path.join(work, 'stage');
const resources = path.join(stage, 'resources');
const files = [
  'desktop.mjs', 'preload.cjs', 'storage.mjs', 'server.mjs', 'split-engine.mjs',
  'drum-separate.mjs', 'local-library.mjs', 'qq-music.mjs', 'qq-gateway.mjs',
  'qq-account.mjs', 'qq-personal.mjs', 'qq-media.mjs', 'qq-stream.mjs',
  'lyrics-service.mjs', 'qq-lyrics.mjs', 'lyrics.js', 'audio.js', 'presets.js',
  'orbit.js', 'clarity.js', 'index.html', 'style.css', 'player-ui.js', 'theme-ocean.css', 'theme-studio.css',
  'desktop-lyrics.mjs', 'desktop-lyrics-preload.cjs', 'desktop-lyrics.html', 'desktop-lyrics.js', 'desktop-lyrics.css',
  'icons.css', 'Phosphor.woff2', 'phosphor-license.txt', 'tide-cover.png', 'window-chrome.css',
];

async function compile(version) {
  const script = path.join(import.meta.dirname, 'tide-installer.iss');
  const scratch = path.join(work, 'tmp');
  await mkdir(scratch);
  await new Promise((resolve, reject) => {
    const child = spawn(compiler, [`/DStageRoot=${stage}`, `/DOutputRoot=${output}`, `/DTideVersion=${version}`, script], {
      stdio: 'inherit', windowsHide: true, env: {...process.env, TMP: scratch, TEMP: scratch},
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error(`安装包编译失败 (${code})`)));
  });
}

try {
  await Promise.all([mkdir(app), mkdir(resources, {recursive: true})]);
  const contents = new Map(await Promise.all(files.map(async file => [file, await readFile(path.join(import.meta.dirname, file))])));
  const {version, productName, license} = JSON.parse(await readFile(path.join(import.meta.dirname, 'package.json'), 'utf8'));
  contents.set('package.json', Buffer.from(JSON.stringify({name: 'tide', productName, version, license, type: 'module', main: 'desktop.mjs'}, null, 2)));
  const archive = path.join(resources, 'app.asar');
  await Promise.all([...contents].map(([file, data]) => writeFile(path.join(app, file), data)));
  await createPackage(app, archive);
  for (const [file, source] of contents) assert.deepEqual(extractFile(archive, file), source);

  const runtime = await readdir(electronDirectory, {withFileTypes: true});
  const launcher = runtime.find(item => item.isFile() && ['Tide.exe', 'electron.exe'].includes(item.name));
  if (!launcher) throw Error('未找到 Windows Electron 可执行文件。');
  const runtimeFiles = runtime.filter(item => item.isFile() && /(?:\.(?:dll|pak|bin|dat)|^LICENSE(?:S\.chromium\.html)?$|^vk_swiftshader_icd\.json$|^version$)/i.test(item.name));
  await Promise.all([
    ...runtimeFiles.map(file => copyFile(path.join(electronDirectory, file.name), path.join(stage, file.name))),
    copyFile(path.join(electronDirectory, launcher.name), path.join(stage, 'Tide.exe')),
    cp(path.join(electronDirectory, 'locales'), path.join(stage, 'locales'), {recursive: true}),
  ]);
  for (const file of ['.venv/Scripts/python.exe', '.venv/Scripts/msvcp140.dll', '.venv/Scripts/vcomp140.dll', 'bin/ffmpeg.exe', 'bin/ffprobe.exe']) {
    assert.ok((await stat(path.join(engineDirectory, file))).isFile(), `分轨引擎缺少 ${file}`);
  }
  await cp(engineDirectory, path.join(resources, 'engine'), {
    recursive: true,
    filter: file => {
      const relative = path.relative(engineDirectory, file).replaceAll('\\', '/');
      return !/(?:^|\/)__pycache__(?:\/|$)|\.pyc$/i.test(relative) &&
        !/^\.venv\/Lib\/site-packages\/torch\/(?:include|share\/cmake)(?:\/|$)/i.test(relative);
    },
  });
  console.log(`已验证 ${contents.size} 个应用文件，开始压缩安装包。`);
  await compile(version);
} finally {
  await rm(work, {recursive: true, force: true}).catch(() => {});
}

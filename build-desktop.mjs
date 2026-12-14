import { packager } from '@electron/packager';

const builds = await packager({
  dir: import.meta.dirname,
  name: 'Tide',
  platform: 'win32',
  arch: 'x64',
  out: 'desktop',
  overwrite: true,
  ignore: [/^\/\.venv(?:\/|$)/, /^\/desktop(?:\/|$)/, /^\/Start\.cmd$/, /^\/build-desktop\.mjs$/],
  electronZipDir: process.env.TIDE_ELECTRON_ZIP_DIR,
});
for (const target of builds) console.log(target);

import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dest = path.join(root, 'dist');
const out = path.join(dest, 'FocusGPT');
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (manifest.version !== '1.0' || manifest.version_name !== '1.0' || pkg.version !== '1.0.0') {
  throw new Error('The Chrome release and package version must both identify FocusGPT 1.0.');
}
await mkdir(dest, { recursive: true });
const stage = await mkdtemp(path.join(dest, '.focusgpt-build-'));

async function copy(name) {
  const output = path.join(stage, name);
  await mkdir(path.dirname(output), { recursive: true });
  await cp(path.join(root, name), output);
}

async function copyAssets(dir) {
  for (const item of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const name = path.join(dir, item.name);
    if (item.isDirectory()) await copyAssets(name);
    else if (item.isFile() && !item.name.startsWith('.') &&
      /\.(?:png|webp|svg|woff2?|ttf|otf|txt|ogg)$/i.test(item.name)) await copy(name);
  }
}

try {
  for (const name of ['manifest.json', 'LICENSE', 'popup.html', 'popup.js', 'popup.css', 'recap.css', 'meadow-effects.css', 'overlay.js',
    'runtime/sound.js', 'runtime/audio.html', 'runtime/audio.js',
    'runtime/background.js', 'runtime/session.js', 'runtime/providers.js', 'runtime/visual.js', 'runtime/recap.js', 'runtime/connection.js', 'runtime/meadow.js', 'runtime/dialogue.js', 'runtime/petting.js']) await copy(name);
  await copyAssets('assets');
  const required = [...Object.values(manifest.icons), 'assets/lock-garden.webp'];
  for (const skin of ['pip', 'miso', 'boba']) for (const pose of ['idle', 'dive', 'angry', 'trick']) {
    required.push('assets/buddies/' + skin + '-' + pose + '.png');
  }
  for (const name of required) await readFile(path.join(stage, name));
  await rm(out, { recursive: true, force: true });
  await rename(stage, out);
  console.log('Load unpacked extension from dist/FocusGPT.');
} finally {
  await rm(stage, { recursive: true, force: true });
}

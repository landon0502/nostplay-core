import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const requiredFiles = [
  'LICENSE',
  'NOTICE.md',
  'README.md',
  'README.zh-CN.md',
  'SOURCE.md',
  'THIRD_PARTY_NOTICES.md',
  'UPSTREAM_COMMIT.txt',
  'licenses/libretro-common-MIT.txt',
  'dist/index.js',
  'dist/index.d.ts',
  'src/index.ts',
  'native/snes_wasm.c',
  'tsconfig.json',
  'wasm/snes.sha256',
  'wasm/snes.wasm',
  'wasm/snes.wasm.br',
];

if (pkg.name !== '@nostplay/sfc-core') {
  throw new Error(`unexpected package name: ${pkg.name}`);
}
if (pkg.license !== 'SEE LICENSE IN LICENSE') {
  throw new Error(`unexpected license: ${pkg.license}`);
}
for (const file of requiredFiles) {
  const info = await stat(new URL(file, root));
  if (!info.isFile() || info.size === 0) throw new Error(`missing package file: ${file}`);
}
for (const file of requiredFiles) {
  const top = file.split('/')[0];
  if (!pkg.files.includes(top) && !pkg.files.includes(file)) {
    throw new Error(`files whitelist omits ${file}`);
  }
}

const license = await readFile(new URL('LICENSE', root), 'utf8');
if (!license.includes('Snes9x') || !license.includes('non-commercial') ||
    !license.includes('PERSONAL USE')) {
  throw new Error('LICENSE is not the expected Snes9x license text');
}

const commit = (await readFile(new URL('UPSTREAM_COMMIT.txt', root), 'utf8')).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`invalid upstream commit: ${commit}`);
const source = await readFile(new URL('SOURCE.md', root), 'utf8');
if (!source.includes(commit)) throw new Error('SOURCE.md does not identify the exact upstream commit');

const wasm = await readFile(new URL('wasm/snes.wasm', root));
const sha256 = createHash('sha256').update(wasm).digest('hex');
if (!source.includes(sha256)) throw new Error('SOURCE.md does not contain the packaged WASM SHA-256');
const checksum = await readFile(new URL('wasm/snes.sha256', root), 'utf8');
if (!checksum.startsWith(`${sha256}  snes.wasm`)) {
  throw new Error('wasm/snes.sha256 does not match the packaged WASM');
}
const wasmBr = await readFile(new URL('wasm/snes.wasm.br', root));
const brSha256 = createHash('sha256').update(wasmBr).digest('hex');
if (!source.includes(brSha256)) throw new Error('SOURCE.md does not contain the Brotli WASM SHA-256');

console.log(`verified ${pkg.name}@${pkg.version}`);
console.log(`snes.wasm sha256=${sha256}`);
console.log(`snes.wasm bytes=${wasm.byteLength}`);
console.log(`snes.wasm.br sha256=${brSha256}`);
console.log(`snes.wasm.br bytes=${wasmBr.byteLength}`);

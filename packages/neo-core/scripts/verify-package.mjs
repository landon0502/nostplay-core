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
  'dist/index.js',
  'dist/index.d.ts',
  'native/neo_wasm.cpp',
  'scripts/build-wasm.sh',
  'src/index.ts',
  'third_party/fbneo/emscripten-memory-archive.patch',
  'licenses/libchdr-BSD-3-Clause.txt',
  'licenses/lzma-public-domain.txt',
  'licenses/zlib.txt',
  'tsconfig.json',
  'wasm/neo.sha256',
  'wasm/neo.wasm',
];

if (pkg.name !== '@nostplay/neo-core') {
  throw new Error(`unexpected package name: ${pkg.name}`);
}
if (pkg.license !== 'SEE LICENSE IN LICENSE') {
  throw new Error(`unexpected license field: ${pkg.license}`);
}
for (const file of requiredFiles) {
  const info = await stat(new URL(file, root));
  if (!info.isFile() || info.size === 0) throw new Error(`missing package file: ${file}`);
}
for (const file of requiredFiles) {
  const top = file.split('/')[0];
  if (!pkg.files.includes(top)) {
    throw new Error(`files whitelist omits ${file}`);
  }
}
for (const entry of ['./wasm/neo.wasm']) {
  if (!pkg.exports?.[entry]) throw new Error(`package exports omit ${entry}`);
}
if (pkg.exports?.['./wasm/lithogen.wasm'] || pkg.exports?.['./zip-converter']) {
  throw new Error('package still exports the removed ZIP converter');
}

const license = await readFile(new URL('LICENSE', root), 'utf8');
for (const marker of ['FB Neo', 'You may not sell', 'full text of this license', 'MAME']) {
  if (!license.includes(marker)) {
    throw new Error(`LICENSE is missing expected FBNeo terms: ${marker}`);
  }
}

const commit = (await readFile(new URL('UPSTREAM_COMMIT.txt', root), 'utf8')).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`invalid upstream commit: ${commit}`);
const source = await readFile(new URL('SOURCE.md', root), 'utf8');
if (!source.includes(commit)) throw new Error('SOURCE.md does not identify the exact upstream commit');
if (!source.includes('https://github.com/libretro/fbneo')) {
  throw new Error('SOURCE.md does not identify the FBNeo upstream repository');
}

const wasm = await readFile(new URL('wasm/neo.wasm', root));
const sha256 = createHash('sha256').update(wasm).digest('hex');
if (!source.includes(sha256)) throw new Error('SOURCE.md does not contain the packaged WASM SHA-256');
const checksum = await readFile(new URL('wasm/neo.sha256', root), 'utf8');
if (!checksum.startsWith(`${sha256}  neo.wasm`)) {
  throw new Error('wasm/neo.sha256 does not match the packaged WASM');
}

console.log(`verified ${pkg.name}@${pkg.version}`);
console.log(`neo.wasm sha256=${sha256}`);
console.log(`neo.wasm bytes=${wasm.byteLength}`);

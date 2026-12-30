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
  'licenses/blip_buf-LGPL-2.1.txt',
  'licenses/inih-BSD-3-Clause.txt',
  'dist/index.js',
  'dist/index.d.ts',
  'native/mgba_wasm.cpp',
  'tsconfig.json',
  'wasm/mgba.sha256',
  'wasm/mgba-simd.sha256',
  'wasm/mgba-gb.sha256',
  'wasm/mgba-gb-simd.sha256',
  'wasm/mgba.wasm',
  'wasm/mgba-simd.wasm',
  'wasm/mgba-gb.wasm',
  'wasm/mgba-gb-simd.wasm',
];

if (pkg.name !== '@nostplay/mgba-core') {
  throw new Error(`unexpected package name: ${pkg.name}`);
}
if (pkg.license !== 'MPL-2.0 AND LGPL-2.1-or-later AND BSD-3-Clause') {
  throw new Error(`unexpected license: ${pkg.license}`);
}
for (const file of requiredFiles) {
  const info = await stat(new URL(file, root));
  if (!info.isFile() || info.size === 0) throw new Error(`missing package file: ${file}`);
}
for (const file of requiredFiles) {
  const top = file.split('/')[0] === 'licenses' ? 'licenses' : file.split('/')[0];
  if (!pkg.files.includes(top)) {
    throw new Error(`files whitelist omits ${file}`);
  }
}

const license = await readFile(new URL('LICENSE', root), 'utf8');
if (!license.includes('Mozilla Public License Version 2.0')) {
  throw new Error('LICENSE is not the expected Mozilla Public License 2.0 text');
}

const commit = (await readFile(new URL('UPSTREAM_COMMIT.txt', root), 'utf8')).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`invalid upstream commit: ${commit}`);
const source = await readFile(new URL('SOURCE.md', root), 'utf8');
if (!source.includes(commit)) throw new Error('SOURCE.md does not identify the exact upstream commit');

const wasmVariants = [
  ['mgba.wasm', 'mgba.sha256'],
  ['mgba-simd.wasm', 'mgba-simd.sha256'],
  ['mgba-gb.wasm', 'mgba-gb.sha256'],
  ['mgba-gb-simd.wasm', 'mgba-gb-simd.sha256'],
];
const verified = [];
for (const [wasmName, shaName] of wasmVariants) {
  const bytes = await readFile(new URL(`wasm/${wasmName}`, root));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (!source.includes(sha256)) {
    throw new Error(`SOURCE.md does not contain the packaged WASM SHA-256 for ${wasmName}`);
  }
  const checksum = await readFile(new URL(`wasm/${shaName}`, root), 'utf8');
  if (!checksum.startsWith(`${sha256}  ${wasmName}`)) {
    throw new Error(`wasm/${shaName} does not match the packaged WASM`);
  }
  verified.push({ wasmName, sha256, bytes: bytes.byteLength });
}

console.log(`verified ${pkg.name}@${pkg.version}`);
for (const item of verified) {
  console.log(`${item.wasmName} sha256=${item.sha256}`);
  console.log(`${item.wasmName} bytes=${item.bytes}`);
}

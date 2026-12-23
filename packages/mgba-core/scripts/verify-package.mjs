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
  'wasm/mgba.wasm',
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

const wasm = await readFile(new URL('wasm/mgba.wasm', root));
const sha256 = createHash('sha256').update(wasm).digest('hex');
if (!source.includes(sha256)) throw new Error('SOURCE.md does not contain the packaged WASM SHA-256');
const checksum = await readFile(new URL('wasm/mgba.sha256', root), 'utf8');
if (!checksum.startsWith(`${sha256}  mgba.wasm`)) {
  throw new Error('wasm/mgba.sha256 does not match the packaged WASM');
}

console.log(`verified ${pkg.name}@${pkg.version}`);
console.log(`mgba.wasm sha256=${sha256}`);
console.log(`mgba.wasm bytes=${wasm.byteLength}`);

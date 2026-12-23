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
  'native/fceux_wasm.cpp',
  'tsconfig.json',
  'wasm/fceux.sha256',
  'wasm/fceux.wasm',
];

if (pkg.name !== '@nostplay/nes-core') {
  throw new Error(`unexpected package name: ${pkg.name}`);
}
if (pkg.license !== 'GPL-2.0-or-later') {
  throw new Error(`unexpected license: ${pkg.license}`);
}
for (const file of requiredFiles) {
  const info = await stat(new URL(file, root));
  if (!info.isFile() || info.size === 0) throw new Error(`missing package file: ${file}`);
}
for (const file of requiredFiles) {
  if (file !== 'LICENSE' && !pkg.files.includes(file.split('/')[0])) {
    throw new Error(`files whitelist omits ${file}`);
  }
}

const license = await readFile(new URL('LICENSE', root), 'utf8');
if (!license.includes('GNU GENERAL PUBLIC LICENSE') || !license.includes('Version 2, June 1991')) {
  throw new Error('LICENSE is not the expected GNU GPL version 2 text');
}

const commit = (await readFile(new URL('UPSTREAM_COMMIT.txt', root), 'utf8')).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`invalid upstream commit: ${commit}`);
const source = await readFile(new URL('SOURCE.md', root), 'utf8');
if (!source.includes(commit)) throw new Error('SOURCE.md does not identify the exact upstream commit');

const wasm = await readFile(new URL('wasm/fceux.wasm', root));
const sha256 = createHash('sha256').update(wasm).digest('hex');
if (!source.includes(sha256)) throw new Error('SOURCE.md does not contain the packaged WASM SHA-256');
const checksum = await readFile(new URL('wasm/fceux.sha256', root), 'utf8');
if (!checksum.startsWith(`${sha256}  fceux.wasm`)) {
  throw new Error('wasm/fceux.sha256 does not match the packaged WASM');
}

console.log(`verified ${pkg.name}@${pkg.version}`);
console.log(`fceux.wasm sha256=${sha256}`);

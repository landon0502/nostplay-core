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
  'native/emscripten-no-longjmp.patch',
  'scripts/build-lithogen-wasm.sh',
  'src/zip-converter.ts',
  'third_party/lithogen/LICENSE',
  'third_party/lithogen/README',
  'third_party/lithogen/UPSTREAM_COMMIT.txt',
  'third_party/lithogen/neo_convert_wasm.c',
  'third_party/lithogen/zipio-memory.patch',
  'tsconfig.json',
  'wasm/lithogen.sha256',
  'wasm/lithogen.wasm',
  'wasm/neo.sha256',
  'wasm/neo.wasm',
];

if (pkg.name !== '@nostplay/neo-core') {
  throw new Error(`unexpected package name: ${pkg.name}`);
}
if (!pkg.license.startsWith('BSD-3-Clause')) {
  throw new Error(`unexpected license: ${pkg.license}`);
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

const license = await readFile(new URL('LICENSE', root), 'utf8');
if (!license.includes('Redistribution and use in source and binary forms')) {
  throw new Error('LICENSE is not the expected BSD 3-Clause text');
}
const lithogenLicense = await readFile(new URL('third_party/lithogen/LICENSE', root), 'utf8');
if (
  !lithogenLicense.includes('Rupert Carmichael')
  || !lithogenLicense.includes('MAME')
  || !lithogenLicense.includes('Redistribution and use in source and binary forms')
) {
  throw new Error('third_party/lithogen/LICENSE is not the expected BSD 3-Clause text');
}
for (const entry of ['./wasm/neo.wasm', './wasm/lithogen.wasm', './zip-converter']) {
  if (!pkg.exports?.[entry]) throw new Error(`package exports omit ${entry}`);
}

const commit = (await readFile(new URL('UPSTREAM_COMMIT.txt', root), 'utf8')).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`invalid upstream commit: ${commit}`);
const lithogenCommit = (await readFile(
  new URL('third_party/lithogen/UPSTREAM_COMMIT.txt', root),
  'utf8',
)).trim();
if (!/^[0-9a-f]{40}$/.test(lithogenCommit)) {
  throw new Error(`invalid lithogen commit: ${lithogenCommit}`);
}
const source = await readFile(new URL('SOURCE.md', root), 'utf8');
if (!source.includes(commit)) throw new Error('SOURCE.md does not identify the exact upstream commit');
if (!source.includes(lithogenCommit)) {
  throw new Error('SOURCE.md does not identify the exact lithogen commit');
}

const wasm = await readFile(new URL('wasm/neo.wasm', root));
const sha256 = createHash('sha256').update(wasm).digest('hex');
if (!source.includes(sha256)) throw new Error('SOURCE.md does not contain the packaged WASM SHA-256');
const checksum = await readFile(new URL('wasm/neo.sha256', root), 'utf8');
if (!checksum.startsWith(`${sha256}  neo.wasm`)) {
  throw new Error('wasm/neo.sha256 does not match the packaged WASM');
}

const lithogenWasm = await readFile(new URL('wasm/lithogen.wasm', root));
const lithogenSha256 = createHash('sha256').update(lithogenWasm).digest('hex');
if (!source.includes(lithogenSha256)) {
  throw new Error('SOURCE.md does not contain the packaged lithogen WASM SHA-256');
}
const lithogenChecksum = await readFile(new URL('wasm/lithogen.sha256', root), 'utf8');
if (!lithogenChecksum.startsWith(`${lithogenSha256}  lithogen.wasm`)) {
  throw new Error('wasm/lithogen.sha256 does not match the packaged WASM');
}

console.log(`verified ${pkg.name}@${pkg.version}`);
console.log(`neo.wasm sha256=${sha256}`);
console.log(`neo.wasm bytes=${wasm.byteLength}`);
console.log(`lithogen.wasm sha256=${lithogenSha256}`);
console.log(`lithogen.wasm bytes=${lithogenWasm.byteLength}`);

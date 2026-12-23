import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  NEO_FRAME_RATE_AES,
  NEO_FRAME_RATE_MVS,
  NEO_INPUT,
  NEO_SCREEN_HEIGHT,
  NEO_SCREEN_WIDTH,
  NeoCore,
  NeoCoreError,
  createNeoWasmImports,
  instantiateNeoWasm,
} from '../dist/index.js';

const wasmBytes = await readFile(new URL('../wasm/neo.wasm', import.meta.url));

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a minimal store-only (uncompressed) ZIP. */
function makeZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    chunks.push(local, data);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += 30 + nameBytes.length + data.length;
  }
  const cdSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return Buffer.concat([
    ...chunks.map((c) => Buffer.from(c)),
    ...central.map((c) => Buffer.from(c)),
    Buffer.from(end),
  ]);
}

function makeNeoRom() {
  const sizes = [0x10000, 0x1000, 0x1000, 0x1000, 0, 0x1000];
  const total = 4096 + sizes.reduce((a, b) => a + b, 0);
  const rom = new Uint8Array(total);
  const view = new DataView(rom.buffer);
  rom.set([0x4e, 0x45, 0x4f, 0x01], 0);
  sizes.forEach((size, i) => view.setUint32(4 + i * 4, size, true));
  view.setUint32(40, 0, true);
  rom.set(new TextEncoder().encode('TEST'), 44);
  return rom;
}

function makeBios({ mvs = false } = {}) {
  const zero = (size) => new Uint8Array(size);
  if (mvs) {
    return makeZip([
      ['sp-u2.sp1', zero(0x20000)],
      ['000-lo.lo', zero(0x20000)],
      ['sfix.sfix', zero(0x20000)],
      ['sm1.sm1', zero(0x20000)],
    ]);
  }
  return makeZip([
    ['neo-epo.bin', zero(0x20000)],
    ['000-lo.lo', zero(0x20000)],
  ]);
}

test('exports metadata and Geolith ABI', async () => {
  assert.equal(NEO_SCREEN_WIDTH, 304);
  assert.equal(NEO_SCREEN_HEIGHT, 224);
  assert.ok(Math.abs(NEO_FRAME_RATE_AES - 59.599484) < 1e-6);
  assert.ok(Math.abs(NEO_FRAME_RATE_MVS - 59.185606) < 1e-6);
  const instance = await instantiateNeoWasm(wasmBytes);
  for (const name of [
    'neo_wasm_init',
    'neo_wasm_load_rom',
    'neo_wasm_run_frame',
    'neo_wasm_set_player_buttons',
    'neo_wasm_battery_ptr',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
});

test('runs AES .neo ROM with BIOS zip, video, audio and state round-trip', async () => {
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeNeoRom(), makeBios());
    assert.equal(core.getSystem(), 'aes');
    assert.equal(core.getVideoSize().width, 304);
    assert.equal(core.getVideoSize().height, 224);

    const frame = core.runFrame(NEO_INPUT.A | NEO_INPUT.C | NEO_INPUT.START, NEO_INPUT.B);
    assert.equal(frame.system, 'aes');
    assert.equal(frame.width, 304);
    assert.equal(frame.height, 224);
    assert.equal(frame.audioSampleRate, 44_100);
    assert.equal(frame.audioChannels, 2);
    assert.equal(core.getFrameBuffer().byteLength, 304 * 224 * 4);
    assert.ok(core.getAudioSamples().length > 0);
    assert.equal(frame.audioFrameCount, core.getAudioSamples().length / 2);
    assert.ok(core.getFrameRate() > 59);
    assert.equal(core.runFrame(0).frameNumber, frame.frameNumber + 1);

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.reset();
    core.loadState(state);
    assert.equal(core.runFrame(0).frameNumber, 1);

    const battery = core.getBatterySave();
    assert.ok(battery);
    assert.equal(battery.byteLength, 75776);
    const modified = battery.slice();
    modified[0x10000] = 0x42;
    core.loadBatterySave(modified);
    assert.deepEqual(core.getBatterySave(), modified);
    assert.throws(
      () => core.loadBatterySave(modified.slice(0, 10)),
      (error) => error instanceof NeoCoreError && error.code === 'BATTERY_RESTORE_FAILED',
    );
  } finally {
    core.dispose();
  }
});

test('supports MVS mode and reports MVS frame rate', async () => {
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
    system: 'mvs',
    region: 'us',
  });
  try {
    await core.initialize();
    core.loadRom(makeNeoRom(), makeBios({ mvs: true }));
    assert.equal(core.getSystem(), 'mvs');
    assert.ok(Math.abs(core.getFrameRate() - NEO_FRAME_RATE_MVS) < 1e-6);
    assert.equal(core.runFrame(NEO_INPUT.SELECT).width, 304);
    assert.throws(
      () => core.setSystem('aes'),
      (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
    );
  } finally {
    core.dispose();
  }
});

test('rejects invalid ROM/BIOS and enforces lifecycle errors', async () => {
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
  });
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof NeoCoreError && error.code === 'NOT_INITIALIZED',
  );
  await core.initialize();
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof NeoCoreError && error.code === 'NOT_LOADED',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(10), makeBios()),
    (error) => error instanceof NeoCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadRom(makeNeoRom(), new Uint8Array(0)),
    (error) => error instanceof NeoCoreError && error.code === 'BIOS_LOAD_FAILED',
  );
  assert.throws(
    () => core.loadRom(makeNeoRom(), new Uint8Array([1, 2, 3])),
    (error) => error instanceof NeoCoreError && error.code === 'BIOS_LOAD_FAILED',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(4096), makeBios()),
    (error) => error instanceof NeoCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadState(new Uint8Array(0)),
    (error) => error instanceof NeoCoreError && error.code === 'STATE_RESTORE_FAILED',
  );
  core.dispose();
  core.dispose();
});

test('supports host-provided WXWebAssembly-style instantiate factory', async () => {
  const imports = createNeoWasmImports();
  const instance = await WebAssembly.instantiate(wasmBytes, imports);
  const core = new NeoCore({
    instantiate: async () => instance.instance,
  });
  try {
    await core.initialize();
    core.loadRom(makeNeoRom(), makeBios());
    assert.equal(core.runFrame(0).audioSampleRate, 44_100);
  } finally {
    core.dispose();
  }
});

test('converts a ZIP ROM through the configured converter before loading', async () => {
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
  const calls = [];
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
    zipConverter: {
      convertFirst(bytes, names) {
        calls.push({ bytes, names });
        return makeNeoRom();
      },
    },
  });
  try {
    await core.initialize();
    core.loadRom(zipBytes, makeBios(), { setNames: ['mslug', '3countb'] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].bytes, zipBytes);
    assert.deepEqual(calls[0].names, ['mslug', '3countb']);
    assert.equal(core.runFrame(0).audioSampleRate, 44_100);
  } finally {
    core.dispose();
  }
});

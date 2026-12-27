import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  NEO_BATTERY_BYTES,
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

/** Build a minimal empty store-only ZIP archive (valid signature, no entries). */
function makeEmptyZip() {
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  return end;
}

/** Build a minimal single-entry store-only ZIP archive. */
function makeZip(files = []) {
  if (files.length === 0) return makeEmptyZip();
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

test('exports metadata and FBNeo ABI', async () => {
  assert.equal(NEO_SCREEN_WIDTH, 304);
  assert.equal(NEO_SCREEN_HEIGHT, 224);
  assert.equal(NEO_BATTERY_BYTES, 196_608);
  assert.ok(Math.abs(NEO_FRAME_RATE_AES - 59.18) < 1e-6);
  assert.ok(Math.abs(NEO_FRAME_RATE_MVS - 59.18) < 1e-6);
  const instance = await instantiateNeoWasm(wasmBytes);
  for (const name of [
    'neo_wasm_init',
    'neo_wasm_load_rom',
    'neo_wasm_run_frame',
    'neo_wasm_set_player_buttons',
    'neo_wasm_battery_ptr',
    'neo_wasm_error_ptr',
    'neo_wasm_error_len',
    'neo_wasm_set_raw_output',
    'neo_wasm_set_audio_interpolation',
    'neo_wasm_set_audio_sample_rate',
    'neo_wasm_framebuffer_is_raw',
    'neo_wasm_frame_video_updated',
    'neo_wasm_set_frameskip',
    'neo_wasm_set_video_enabled',
    'neo_wasm_set_audio_enabled',
    'neo_wasm_set_color_depth32',
    'neo_wasm_framebuffer_format',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
  assert.equal(typeof createNeoWasmImports().env._emscripten_throw_longjmp, 'function');
});

test('rejects invalid ROM/BIOS and enforces lifecycle errors', async () => {
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
  });
  const emptyZip = makeEmptyZip();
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
    () => core.saveState(),
    (error) => error instanceof NeoCoreError && error.code === 'NOT_LOADED',
  );
  assert.throws(
    () => core.loadRom(emptyZip, emptyZip, { setName: '' }),
    (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(10), emptyZip, { setName: 'twinspri' }),
    (error) => error instanceof NeoCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadRom(emptyZip, new Uint8Array(10), { setName: 'twinspri' }),
    (error) => error instanceof NeoCoreError && error.code === 'BIOS_LOAD_FAILED',
  );
  assert.throws(
    () => core.loadRom(emptyZip, new Uint8Array(0), { setName: 'twinspri' }),
    (error) => error instanceof NeoCoreError && error.code === 'BIOS_LOAD_FAILED',
  );
  assert.throws(
    () => core.loadRom(emptyZip, makeZip([['sfix.sfix', new Uint8Array(8)]]), { setName: 'twinspri' }),
    (error) => error instanceof NeoCoreError
      && error.code === 'ROM_LOAD_FAILED'
      && /FBNeo|missing ROM|required/i.test(error.message),
  );
  assert.throws(
    () => core.setSystem('bogus'),
    (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
  );
  assert.throws(
    () => core.setRegion('bogus'),
    (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
  );
  assert.throws(
    () => core.loadState(new Uint8Array(0)),
    (error) => error instanceof NeoCoreError && error.code === 'STATE_RESTORE_FAILED',
  );
  assert.throws(
    () => core.loadBatterySave(new Uint8Array(10)),
    (error) => error instanceof NeoCoreError && error.code === 'BATTERY_RESTORE_FAILED',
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
    assert.equal(core.getVideoSize().width, 304);
    assert.equal(core.getVideoSize().height, 224);
    assert.equal(core.getFrameFormat(), 'rgba8888');
    core.setRawFrameOutput(true);
    core.setRawFrameOutput(false);
    core.setAudioInterpolation('performance');
    core.setAudioInterpolation('quality');
    core.setAudioSampleRate(48_000);
    core.setAudioSampleRate(44_100);
    core.setFrameskip(1);
    core.setFrameskip(0);
    core.setVideoEnabled(false);
    core.setVideoEnabled(true);
    assert.throws(
      () => core.setFrameskip(9),
      (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
    );
    assert.throws(
      () => core.setAudioSampleRate(22_050),
      (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
    );
  } finally {
    core.dispose();
  }
});

const realRomPath = process.env.FBNEO_TEST_ROM_ZIP;
const realBiosPath = process.env.FBNEO_TEST_BIOS_ZIP;
const realSetName = process.env.FBNEO_TEST_SET_NAME ?? 'twinspri';

test('runs a real Neo Geo ZIP ROM (set FBNEO_TEST_ROM_ZIP/FBNEO_TEST_BIOS_ZIP)', {
  skip: !realRomPath || !realBiosPath,
}, async () => {
  const romZip = await readFile(realRomPath);
  const biosZip = await readFile(realBiosPath);
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(romZip, biosZip, { setName: realSetName });
    assert.equal(core.getSystem(), 'aes');
    assert.deepEqual(core.getVideoSize(), { width: 304, height: 224 });
    assert.ok(Math.abs(core.getFrameRate() - 59.18) < 0.02);

    const frame = core.runFrame(
      NEO_INPUT.A | NEO_INPUT.C | NEO_INPUT.START,
      NEO_INPUT.B,
    );
    assert.equal(frame.width, 304);
    assert.equal(frame.height, 224);
    assert.ok(frame.audioFrameCount > 0);
    assert.equal(frame.audioChannels, 2);
    assert.ok(frame.audioSampleRate > 43_000 && frame.audioSampleRate < 45_000);
    assert.equal(core.getFrameBuffer().byteLength, 304 * 224 * 4);
    assert.ok(core.getAudioSamples().length > 0);
    assert.equal(core.runFrame(0).frameNumber, frame.frameNumber + 1);

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.runFrame(0);
    core.loadState(state);
    assert.equal(core.runFrame(0).frameNumber, 1);

    const battery = core.getBatterySave();
    assert.ok(battery);
    assert.equal(battery.byteLength, NEO_BATTERY_BYTES);
    const modified = battery.slice();
    modified[0x10000 + 0x20] = 0x42;
    core.loadBatterySave(modified);
    assert.deepEqual(core.getBatterySave(), modified);

    core.reset();
    assert.equal(core.runFrame(0).width, 304);
  } finally {
    core.dispose();
  }
});

test('loads a real Neo Geo ZIP ROM in MVS mode', {
  skip: !realRomPath || !realBiosPath,
}, async () => {
  const romZip = await readFile(realRomPath);
  const biosZip = await readFile(realBiosPath);
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
    system: 'mvs',
    region: 'us',
  });
  try {
    await core.initialize();
    core.loadRom(romZip, biosZip, { setName: realSetName });
    assert.equal(core.getSystem(), 'mvs');
    assert.equal(core.runFrame(NEO_INPUT.SELECT).width, 304);
    assert.throws(
      () => core.setSystem('aes'),
      (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
    );
  } finally {
    core.dispose();
  }
});

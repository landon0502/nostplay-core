import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  NGP_FRAME_RATE,
  NGP_INPUT,
  NGP_SCREEN_HEIGHT,
  NGP_SCREEN_WIDTH,
  NgpCore,
  NgpCoreError,
  createNgpWasmImports,
  instantiateNgpWasm,
} from '../dist/index.js';

const wasmBytes = await readFile(new URL('../wasm/ngp.wasm', import.meta.url));

function makeNgpRom({ color = false } = {}) {
  const rom = new Uint8Array(0x10000);
  const name = 'NGP TEST ROM';
  for (let i = 0; i < 12; i += 1) rom[0x24 + i] = name.charCodeAt(i);
  rom[0x23] = color ? 0x10 : 0x00;
  new DataView(rom.buffer).setUint32(0x1c, 0x200100, true);
  return rom;
}

function makeFlashWithBlock() {
  const bytes = new Uint8Array(20);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0x0053, true); // FLASH_VALID_ID
  view.setUint16(2, 1, true); // block_count
  view.setUint32(4, 20, true); // total_file_length
  view.setUint32(8, 0x00200100, true); // start_address
  view.setUint16(12, 4, true); // data_length
  bytes.set([0xde, 0xad, 0xbe, 0xef], 16);
  return bytes;
}

test('exports metadata and Beetle NGP ABI', async () => {
  assert.ok(Math.abs(NGP_FRAME_RATE - 60.25) < 0.001);
  const instance = await instantiateNgpWasm(wasmBytes);
  for (const name of [
    'ngp_wasm_init',
    'ngp_wasm_load_rom',
    'ngp_wasm_run_frame',
    'ngp_wasm_set_player_buttons',
    'ngp_wasm_capture_battery',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
});

test('runs NGP and NGPC ROMs, outputs RGBA frames, audio and state', async () => {
  const core = new NgpCore({
    instantiate: (imports) => instantiateNgpWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeNgpRom());
    assert.equal(core.getSystem(), 'ngp');
    assert.equal(core.getVideoSize().width, NGP_SCREEN_WIDTH);
    assert.equal(core.getVideoSize().height, NGP_SCREEN_HEIGHT);

    const frame = core.runFrame(NGP_INPUT.A | NGP_INPUT.OPTION | NGP_INPUT.LEFT);
    assert.equal(frame.system, 'ngp');
    assert.equal(frame.width, 160);
    assert.equal(frame.height, 152);
    assert.equal(frame.audioSampleRate, 44_100);
    assert.equal(frame.audioChannels, 2);
    assert.equal(core.getFrameBuffer().byteLength, 160 * 152 * 4);
    assert.ok(core.getAudioSamples().length > 0);
    assert.equal(frame.audioFrameCount, core.getAudioSamples().length / 2);

    const second = core.runFrame(0);
    assert.equal(second.frameNumber, frame.frameNumber + 1);

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.reset();
    core.loadState(state);
    assert.equal(core.runFrame(0).frameNumber, 1);

    core.loadRom(makeNgpRom({ color: true }));
    assert.equal(core.getSystem(), 'ngpc');
    assert.equal(core.runFrame(0).width, 160);
  } finally {
    core.dispose();
  }
});

test('loads and captures Flash battery saves', async () => {
  const core = new NgpCore({
    instantiate: (imports) => instantiateNgpWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeNgpRom());
    assert.equal(core.getBatterySave(), null);
    assert.throws(
      () => core.loadBatterySave(new Uint8Array([1, 2, 3])),
      (error) => error instanceof NgpCoreError && error.code === 'BATTERY_RESTORE_FAILED',
    );
    const flash = makeFlashWithBlock();
    core.loadBatterySave(flash);
    const captured = core.getBatterySave();
    assert.ok(captured);
    assert.deepEqual(captured, flash);
  } finally {
    core.dispose();
  }
});

test('enforces lifecycle errors and is idempotent on dispose', async () => {
  const core = new NgpCore({
    instantiate: (imports) => instantiateNgpWasm(wasmBytes, imports),
  });
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof NgpCoreError && error.code === 'NOT_INITIALIZED',
  );
  await core.initialize();
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof NgpCoreError && error.code === 'NOT_LOADED',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(0)),
    (error) => error instanceof NgpCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(8)),
    (error) => error instanceof NgpCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadState(new Uint8Array(0)),
    (error) => error instanceof NgpCoreError && error.code === 'STATE_RESTORE_FAILED',
  );
  core.dispose();
  core.dispose();
});

test('supports host-provided WXWebAssembly-style instantiate factory', async () => {
  const imports = createNgpWasmImports();
  const instance = await WebAssembly.instantiate(wasmBytes, imports);
  const core = new NgpCore({
    instantiate: async () => instance.instance,
  });
  try {
    await core.initialize();
    core.loadRom(makeNgpRom());
    assert.equal(core.runFrame(0).audioSampleRate, 44_100);
  } finally {
    core.dispose();
  }
});

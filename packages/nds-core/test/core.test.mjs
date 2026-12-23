import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  NDS_CHEAT_ABI_VERSION,
  NDS_CHEAT_ENTRY_LIMIT,
  NDS_FRAME_RATE,
  NDS_FRAMEBUFFER_HEIGHT,
  NDS_INPUT,
  NDS_SCREEN_HEIGHT,
  NDS_SCREEN_WIDTH,
  NdsCore,
  NdsCoreError,
  createNdsWasmImports,
  instantiateNdsWasm,
} from '../dist/index.js';

const wasmBytes = await readFile(new URL('../wasm/nds.wasm', import.meta.url));

function makeNdsRom({ retail = false } = {}) {
  const size = retail ? 0x10000 : 0x8000;
  const rom = new Uint8Array(size);
  const view = new DataView(rom.buffer);
  rom.set(new TextEncoder().encode('NDSTEST'), 0);
  rom.set(new TextEncoder().encode('TEST'), 0x0c);
  view.setUint32(0x20, retail ? 0x8000 : 0x1000, true); // ARM9ROMOffset
  view.setUint32(0x24, 0x02000000, true); // ARM9EntryAddress
  view.setUint32(0x28, 0x02000000, true); // ARM9RAMAddress
  view.setUint32(0x2c, 4, true); // ARM9Size
  view.setUint32(0x30, retail ? 0x9000 : 0x2000, true); // ARM7ROMOffset
  view.setUint32(0x34, 0x03800000, true); // ARM7EntryAddress
  view.setUint32(0x38, 0x03800000, true); // ARM7RAMAddress
  view.setUint32(0x3c, 4, true); // ARM7Size
  view.setUint32(0x80, size, true); // ROMSize
  view.setUint32(0x84, 0x4000, true); // HeaderSize
  rom.set([0xfe, 0xff, 0xff, 0xea], retail ? 0x8000 : 0x1000); // B .
  rom.set([0xfe, 0xff, 0xff, 0xea], retail ? 0x9000 : 0x2000); // B .
  return rom;
}

test('exports metadata and melonDS ABI', async () => {
  assert.equal(NDS_CHEAT_ABI_VERSION, 1);
  assert.equal(NDS_CHEAT_ENTRY_LIMIT, 256);
  assert.equal(NDS_FRAMEBUFFER_HEIGHT, 384);
  assert.ok(Math.abs(NDS_FRAME_RATE - 59.8261) < 0.01);
  const instance = await instantiateNdsWasm(wasmBytes);
  for (const name of [
    'nds_wasm_init',
    'nds_wasm_load_rom',
    'nds_wasm_run_frame',
    'nds_wasm_set_player_buttons',
    'nds_wasm_set_touch',
    'nds_wasm_cheat_abi_version',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
});

test('runs a homebrew NDS ROM, outputs two screens, audio and round-trips state', async () => {
  const core = new NdsCore({
    instantiate: (imports) => instantiateNdsWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.setDateTime(new Date(2026, 11, 22, 12, 0, 0));
    assert.equal(core.supportsCheats(), true);
    core.loadRom(makeNdsRom());
    assert.equal(core.getSystem(), 'nds');
    assert.equal(core.getVideoSize().width, NDS_SCREEN_WIDTH);
    assert.equal(core.getVideoSize().height, NDS_FRAMEBUFFER_HEIGHT);
    assert.deepEqual(core.getScreenRect('top'), { x: 0, y: 0, width: 256, height: 192 });
    assert.deepEqual(core.getScreenRect('bottom'), { x: 0, y: 192, width: 256, height: 192 });

    core.setTouch(128, 96, true);
    core.setLidClosed(false);
    const frame = core.runFrame(NDS_INPUT.A | NDS_INPUT.X | NDS_INPUT.L);
    assert.equal(frame.system, 'nds');
    assert.equal(frame.width, 256);
    assert.equal(frame.height, 384);
    assert.equal(frame.audioSampleRate, 48_000);
    assert.equal(frame.audioChannels, 2);
    assert.equal(core.getFrameBuffer().byteLength, 256 * 384 * 4);
    assert.equal(core.getScreenBuffer('top').byteLength, 256 * 192 * 4);
    assert.equal(core.getScreenBuffer('bottom').byteLength, 256 * 192 * 4);
    assert.ok(core.getAudioSamples().length > 0);
    assert.equal(frame.audioFrameCount, core.getAudioSamples().length / 2);

    core.setTouch(0, 0, false);
    const second = core.runFrame(0);
    assert.equal(second.frameNumber, frame.frameNumber + 1);

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.reset();
    core.loadState(state);
    assert.equal(core.runFrame(0).frameNumber, 1);
    assert.equal(core.getBatterySave(), null);
  } finally {
    core.dispose();
  }
});

test('exposes EEPROM battery saves and rejects mismatched sizes', async () => {
  const core = new NdsCore({
    instantiate: (imports) => instantiateNdsWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeNdsRom({ retail: true }));
    core.runFrame(0);
    const save = core.getBatterySave();
    assert.ok(save);
    assert.equal(save.byteLength, 8192);
    const modified = save.slice();
    modified[0] = 0x42;
    core.loadBatterySave(modified);
    assert.equal(core.getBatterySave()?.[0], 0x42);
    assert.throws(
      () => core.loadBatterySave(modified.slice(0, 16)),
      (error) => error instanceof NdsCoreError && error.code === 'BATTERY_RESTORE_FAILED',
    );
  } finally {
    core.dispose();
  }
});

test('validates optional BIOS sizes', async () => {
  const core = new NdsCore({
    instantiate: (imports) => instantiateNdsWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    assert.throws(
      () => core.loadBios({ arm9: new Uint8Array(16) }),
      (error) => error instanceof NdsCoreError && error.code === 'INVALID_ARGUMENT',
    );
    core.loadBios({
      arm9: new Uint8Array(0x1000),
      arm7: new Uint8Array(0x4000),
      firmware: new Uint8Array(0x20000),
    });
  } finally {
    core.dispose();
  }
});

test('applies and clears AR cheats atomically', async () => {
  const core = new NdsCore({
    instantiate: (imports) => instantiateNdsWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    assert.throws(
      () => core.applyCheats([{ code: '00000000 00000000' }]),
      (error) => error instanceof NdsCoreError && error.code === 'NOT_LOADED',
    );
    core.loadRom(makeNdsRom());
    assert.equal(core.supportsCheats(), true);
    core.applyCheats([
      { code: '00000000 00000000', enabled: true },
      { code: '10000000 00000001\n20000000 00000002', enabled: false },
    ]);
    assert.throws(
      () => core.applyCheats([{ code: '' }]),
      (error) => error instanceof NdsCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    assert.throws(
      () => core.applyCheats([{ code: '@@@@' }]),
      (error) => error instanceof NdsCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    core.runFrame(0);
    core.applyCheats([]);
    core.clearCheats();
  } finally {
    core.dispose();
  }
});

test('enforces lifecycle errors and is idempotent on dispose', async () => {
  const core = new NdsCore({
    instantiate: (imports) => instantiateNdsWasm(wasmBytes, imports),
  });
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof NdsCoreError && error.code === 'NOT_INITIALIZED',
  );
  assert.equal(core.supportsCheats(), false);
  await core.initialize();
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof NdsCoreError && error.code === 'NOT_LOADED',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(0)),
    (error) => error instanceof NdsCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadState(new Uint8Array(0)),
    (error) => error instanceof NdsCoreError && error.code === 'STATE_RESTORE_FAILED',
  );
  core.dispose();
  core.dispose();
});

test('supports host-provided WXWebAssembly-style instantiate factory', async () => {
  const imports = createNdsWasmImports();
  const instance = await WebAssembly.instantiate(wasmBytes, imports);
  const core = new NdsCore({
    instantiate: async () => instance.instance,
  });
  try {
    await core.initialize();
    core.loadRom(makeNdsRom());
    assert.equal(core.runFrame(0).audioSampleRate, 48_000);
  } finally {
    core.dispose();
  }
});

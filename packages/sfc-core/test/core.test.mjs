import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  SNES_CHEAT_ABI_VERSION,
  SNES_CHEAT_ENTRY_LIMIT,
  SNES_DEFAULT_HEIGHT,
  SNES_DEFAULT_WIDTH,
  SNES_INPUT,
  SNES_MAX_HEIGHT,
  SNES_MAX_WIDTH,
  SNES_REGION,
  SnesCore,
  SnesCoreError,
  createSnesWasmImports,
  instantiateSnesWasm,
} from '../dist/index.js';

const wasmBytes = await readFile(new URL('../wasm/snes.wasm', import.meta.url));

function makeSnesRom({ pal = false, sramSize = 0x03 } = {}) {
  const rom = new Uint8Array(0x8000);
  // 65816: BRA -2 (infinite loop) at the reset vector target.
  rom[0] = 0x80;
  rom[1] = 0xfe;
  for (let i = 2; i < 0x7fc0; i += 1) rom[i] = 0x55;
  const title = 'TEST SNES ROM        ';
  for (let i = 0; i < 21; i += 1) rom[0x7fc0 + i] = title.charCodeAt(i);
  rom[0x7fd5] = 0x20; // LoROM
  rom[0x7fd6] = 0x02; // ROM + SRAM
  rom[0x7fd7] = 0x08; // 32KB
  rom[0x7fd8] = sramSize;
  rom[0x7fd9] = pal ? 0x02 : 0x01; // region: US NTSC / Europe PAL
  rom[0x7fda] = 0x01;
  rom[0x7fdc] = 0x00;
  rom[0x7fdd] = 0x00;
  rom[0x7fde] = 0xff;
  rom[0x7fdf] = 0xff;
  rom[0x7ffa] = 0x00;
  rom[0x7ffb] = 0x80;
  rom[0x7ffc] = 0x00; // reset vector $8000
  rom[0x7ffd] = 0x80;
  return rom;
}

test('exports metadata and PocketSNES ABI', async () => {
  assert.equal(SNES_CHEAT_ABI_VERSION, 1);
  assert.equal(SNES_CHEAT_ENTRY_LIMIT, 256);
  assert.equal(SNES_DEFAULT_WIDTH, 256);
  assert.equal(SNES_DEFAULT_HEIGHT, 224);
  assert.equal(SNES_MAX_WIDTH, 256);
  assert.equal(SNES_MAX_HEIGHT, 239);
  assert.equal(SNES_REGION.NTSC, 1);
  const instance = await instantiateSnesWasm(wasmBytes);
  for (const name of [
    'snes_wasm_init',
    'snes_wasm_load_rom',
    'snes_wasm_run_frame',
    'snes_wasm_set_player_buttons',
    'snes_wasm_battery_ptr',
    'snes_wasm_rtc_ptr',
    'snes_wasm_cheat_abi_version',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
});

test('runs a LoROM, outputs RGBA/audio and round-trips state, SRAM and cheats', async () => {
  const core = new SnesCore({
    instantiate: (imports) => instantiateSnesWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    assert.equal(core.supportsCheats(), true);
    core.loadRom(makeSnesRom());
    assert.equal(core.getRegion(), 'ntsc');
    assert.equal(core.getVideoSize().width, 256);
    assert.equal(core.getVideoSize().height, 224);

    const frame = core.runFrame(SNES_INPUT.A | SNES_INPUT.X | SNES_INPUT.L, SNES_INPUT.B);
    assert.equal(frame.region, 'ntsc');
    assert.equal(frame.width, 256);
    assert.equal(frame.height, 224);
    assert.equal(frame.audioSampleRate, 32_040);
    assert.equal(frame.audioChannels, 2);
    assert.equal(core.getFrameBuffer().byteLength, 256 * 224 * 4);
    assert.ok(core.getAudioSamples().length > 0);
    assert.equal(frame.audioFrameCount, core.getAudioSamples().length / 2);
    assert.ok(Math.abs(core.getFrameRate() - 59.9227) < 0.01);
    assert.equal(core.runFrame(0).frameNumber, frame.frameNumber + 1);

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.reset();
    core.loadState(state);
    assert.equal(core.runFrame(0).frameNumber, 1);

    const battery = core.getBatterySave();
    assert.ok(battery);
    assert.equal(battery.byteLength, 8192);
    const modified = battery.slice();
    modified[0] = 0x42;
    core.loadBatterySave(modified);
    assert.deepEqual(core.getBatterySave(), modified);
    assert.throws(
      () => core.loadBatterySave(modified.slice(0, 16)),
      (error) => error instanceof SnesCoreError && error.code === 'BATTERY_RESTORE_FAILED',
    );
    assert.equal(core.getRtcSave(), null);
    assert.throws(
      () => core.loadRtcSave(new Uint8Array(20)),
      (error) => error instanceof SnesCoreError && error.code === 'RTC_RESTORE_FAILED',
    );

    core.applyCheats([
      { code: '7E0010=99', enabled: true },
      { code: '7E0020=11', enabled: false },
    ]);
    assert.throws(
      () => core.applyCheats([{ code: '' }]),
      (error) => error instanceof SnesCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    assert.throws(
      () => core.applyCheats([{ code: '@@@@' }]),
      (error) => error instanceof SnesCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    core.clearCheats();
    core.runFrame(0);
  } finally {
    core.dispose();
  }
});

test('detects PAL region and reports the PAL frame rate', async () => {
  const core = new SnesCore({
    instantiate: (imports) => instantiateSnesWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeSnesRom({ pal: true }));
    assert.equal(core.getRegion(), 'pal');
    assert.ok(Math.abs(core.getFrameRate() - 50.3197) < 0.01);
    assert.equal(core.runFrame(0).region, 'pal');
  } finally {
    core.dispose();
  }
});

test('enforces lifecycle errors and is idempotent on dispose', async () => {
  const core = new SnesCore({
    instantiate: (imports) => instantiateSnesWasm(wasmBytes, imports),
  });
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof SnesCoreError && error.code === 'NOT_INITIALIZED',
  );
  await core.initialize();
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof SnesCoreError && error.code === 'NOT_LOADED',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(0)),
    (error) => error instanceof SnesCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadState(new Uint8Array(0)),
    (error) => error instanceof SnesCoreError && error.code === 'STATE_RESTORE_FAILED',
  );
  assert.throws(
    () => core.loadBatterySave(new Uint8Array(0)),
    (error) => error instanceof SnesCoreError && error.code === 'BATTERY_RESTORE_FAILED',
  );
  assert.throws(
    () => core.loadRtcSave(new Uint8Array(0)),
    (error) => error instanceof SnesCoreError && error.code === 'RTC_RESTORE_FAILED',
  );
  core.dispose();
  core.dispose();
});

test('supports host-provided WXWebAssembly-style instantiate factory', async () => {
  const imports = createSnesWasmImports();
  const instance = await WebAssembly.instantiate(wasmBytes, imports);
  const core = new SnesCore({
    instantiate: async () => instance.instance,
  });
  try {
    await core.initialize();
    core.loadRom(makeSnesRom());
    assert.equal(core.runFrame(0).audioSampleRate, 32_040);
  } finally {
    core.dispose();
  }
});

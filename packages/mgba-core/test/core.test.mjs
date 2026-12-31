import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  MGBA_CHEAT_ABI_VERSION,
  MGBA_CHEAT_ENTRY_LIMIT,
  MGBA_FRAME_RATE,
  MGBA_INPUT,
  MGBA_SYSTEM_TYPE,
  MgbaCore,
  MgbaCoreError,
  createMgbaWasmImports,
  instantiateMgbaWasm,
} from '../dist/index.js';

const wasmBytes = await readFile(new URL('../wasm/mgba.wasm', import.meta.url));
const gbWasmBytes = await readFile(new URL('../wasm/mgba-gb.wasm', import.meta.url));

function makeGbaRom() {
  const rom = new Uint8Array(0xc0);
  // ARM infinite loop: B .
  rom.set([0xfe, 0xff, 0xff, 0xea], 0);
  rom[0xb2] = 0x96; // Fixed checksum byte used by mGBA to identify a GBA ROM
  return rom;
}

function makeGbRom(gbc = false) {
  const rom = new Uint8Array(32_768);
  rom.set([0x00, 0x18, 0xfe], 0x100); // NOP; JR -2
  rom.set([0xce, 0xed, 0x66, 0x66], 0x104); // First 4 bytes of the Nintendo logo
  rom[0x143] = gbc ? 0x80 : 0x00; // CGB compatibility flag
  rom[0x147] = 0x03; // MBC1 + RAM + BATTERY
  rom[0x148] = 0x00; // 32KB ROM
  rom[0x149] = 0x02; // 8KB RAM
  return rom;
}

function makeMinimalBios() {
  const bios = new Uint8Array(0x4000);
  for (let i = 0; i < 7; i += 1) {
    bios[4 * i + 0] = 0x00;
    bios[4 * i + 1] = 0x00;
    bios[4 * i + 2] = 0x00;
    bios[4 * i + 3] = 0xea;
  }
  return bios;
}

test('exports metadata and mGBA ABI', async () => {
  assert.equal(MGBA_CHEAT_ABI_VERSION, 1);
  assert.equal(MGBA_CHEAT_ENTRY_LIMIT, 256);
  assert.equal(MGBA_SYSTEM_TYPE.GBA, 1);
  assert.ok(Math.abs(MGBA_FRAME_RATE - 59.7275) < 0.01);
  const instance = await instantiateMgbaWasm(wasmBytes);
  for (const name of [
    'mgba_wasm_init',
    'mgba_wasm_load_rom',
    'mgba_wasm_load_bios',
    'mgba_wasm_run_frame',
    'mgba_wasm_step',
    'mgba_wasm_meta_ptr',
    'mgba_wasm_set_player_buttons',
    'mgba_wasm_cheat_abi_version',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
});

test('runs a GBA ROM, round-trips state and reports video/audio formats', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    assert.equal(core.supportsCheats(), true);
    core.loadRom(makeGbaRom());
    assert.equal(core.getSystem(), 'gba');
    assert.equal(core.getVideoSize().width, 240);
    assert.equal(core.getVideoSize().height, 160);

    const frame = core.runFrame(MGBA_INPUT.A | MGBA_INPUT.L | MGBA_INPUT.R);
    assert.equal(frame.system, 'gba');
    assert.equal(frame.width, 240);
    assert.equal(frame.height, 160);
    assert.equal(frame.audioSampleRate, 32_768);
    assert.equal(frame.audioChannels, 2);
    assert.equal(core.getFrameBuffer().byteLength, 240 * 160 * 2);
    assert.equal(core.getFrameUploadBuffer().byteLength, 240 * 160 * 2);
    assert.equal(core.getFrameFormat(), 'rgb565');
    assert.ok(core.getMemoryBytes() >= 64 * 1024 * 1024);
    assert.ok(core.getAudioSamples().length > 0);
    assert.equal(frame.audioFrameCount, core.getAudioSamples().length / 2);

    const second = core.runFrame(0);
    assert.ok(second.audioFrameCount > 0);
    assert.equal(second.frameNumber, frame.frameNumber + 1);

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.reset();
    core.loadState(state);
    const resumed = core.runFrame(0);
    assert.equal(resumed.frameNumber, 1);
    assert.equal(core.getBatterySave(), null);
  } finally {
    core.dispose();
  }
});

test('runs GB/GBC ROMs, exposes battery saves and rejects mismatched sizes', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(gbWasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeGbRom(false));
    assert.equal(core.getSystem(), 'gb');
    const gbFrame = core.runFrame(MGBA_INPUT.START);
    assert.equal(gbFrame.width, 160);
    assert.equal(gbFrame.height, 144);
    assert.ok(gbFrame.audioFrameCount > 0);

    const save = core.getBatterySave();
    assert.ok(save);
    assert.equal(save.byteLength, 8192);
    const modified = save.slice();
    modified[0] = 0x42;
    core.loadBatterySave(modified);
    assert.equal(core.getBatterySave()?.[0], 0x42);
    assert.throws(
      () => core.loadBatterySave(modified.slice(0, 16)),
      (error) => error instanceof MgbaCoreError && error.code === 'BATTERY_RESTORE_FAILED',
    );

    const state = core.saveState();
    assert.ok(state.byteLength > 0);
    core.loadState(state);

    core.loadRom(makeGbRom(true));
    assert.equal(core.getSystem(), 'gbc');
    assert.equal(core.runFrame(0).width, 160);
  } finally {
    core.dispose();
  }
});

test('injects optional BIOS and rejects invalid BIOS', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    // Platform cannot be known before a ROM is loaded; BIOS validation is deferred to loadRom.
    core.loadBios(new Uint8Array(0x4000));
    assert.throws(
      () => core.loadRom(makeGbaRom()),
      (error) => error instanceof MgbaCoreError && error.code === 'BIOS_LOAD_FAILED',
    );
    core.loadBios(makeMinimalBios());
    core.loadRom(makeGbaRom());
    const frame = core.runFrame(0);
    assert.equal(frame.width, 240);
  } finally {
    core.dispose();
  }
});

test('applies and clears cheats atomically', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    assert.throws(
      () => core.applyCheats([{ code: '01010101' }]),
      (error) => error instanceof MgbaCoreError && error.code === 'NOT_LOADED',
    );
    core.loadRom(makeGbaRom());
    assert.equal(core.supportsCheats(), true);
    core.applyCheats([
      { code: '01000000 0001', enabled: true },
      { code: '02000000 0002\n03000000 0003', enabled: false },
    ]);
    assert.throws(
      () => core.applyCheats([{ code: '' }]),
      (error) => error instanceof MgbaCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    assert.throws(
      () => core.applyCheats([{ code: '@@@@' }]),
      (error) => error instanceof MgbaCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    core.runFrame(0);
    core.clearCheats();
    core.clearCheats();
  } finally {
    core.dispose();
  }
});

test('runs the SIMD128 mGBA variant', async () => {
  const simdBytes = await readFile(new URL('../wasm/mgba-simd.wasm', import.meta.url));
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(simdBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeGbaRom());
    const frame = core.runFrame(0);
    assert.equal(frame.width, 240);
    assert.equal(frame.height, 160);
    assert.ok(core.getAudioSamples().length > 0);
  } finally {
    core.dispose();
  }
});

test('runs the split GB SIMD128 variant', async () => {
  const gbSimdBytes = await readFile(new URL('../wasm/mgba-gb-simd.wasm', import.meta.url));
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(gbSimdBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeGbRom(false));
    assert.equal(core.getSystem(), 'gb');
    const frame = core.runFrame(0);
    assert.equal(frame.width, 160);
    assert.equal(frame.height, 144);
    assert.equal(frame.audioSampleRate, 131_072);
  } finally {
    core.dispose();
  }
});

test('handles a first video-skipped frame without an invalid framebuffer error', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeGbaRom());
    core.setVideoEnabled(false);
    const skipped = core.runFrame(0);
    assert.equal(skipped.videoUpdated, false);
    assert.equal(skipped.width, 240);
    assert.equal(skipped.height, 160);
    assert.equal(core.getFrameBuffer().byteLength, 240 * 160 * 2);
    core.setVideoEnabled(true);
    const captured = core.runFrame(0);
    assert.equal(captured.videoUpdated, true);
    assert.equal(captured.width, 240);
    assert.equal(captured.height, 160);
  } finally {
    core.dispose();
  }
});

test('enforces lifecycle errors and is idempotent on dispose', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
  });
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof MgbaCoreError && error.code === 'NOT_INITIALIZED',
  );
  assert.equal(core.supportsCheats(), false);
  await core.initialize();
  assert.throws(
    () => core.runFrame(0),
    (error) => error instanceof MgbaCoreError && error.code === 'NOT_LOADED',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(0)),
    (error) => error instanceof MgbaCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadRom(new Uint8Array(0x200)),
    (error) => error instanceof MgbaCoreError && error.code === 'INVALID_ROM',
  );
  assert.throws(
    () => core.loadState(new Uint8Array(0)),
    (error) => error instanceof MgbaCoreError && error.code === 'STATE_RESTORE_FAILED',
  );
  core.dispose();
  core.dispose();
});

test('supports host-provided WXWebAssembly-style instantiate factory', async () => {
  const imports = createMgbaWasmImports();
  const instance = await WebAssembly.instantiate(wasmBytes, imports);
  const core = new MgbaCore({
    instantiate: async () => instance.instance,
  });
  try {
    await core.initialize();
    core.loadRom(makeGbaRom());
    assert.equal(core.runFrame(0).audioSampleRate, 32_768);
  } finally {
    core.dispose();
  }
});


test('loads a full-size 32 MiB GBA ROM without exhausting fixed WASM memory', async () => {
  const core = new MgbaCore({
    instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    const rom = new Uint8Array(32 * 1024 * 1024);
    rom.set([0xfe, 0xff, 0xff, 0xea], 0);
    rom[0xb2] = 0x96;
    core.loadRom(rom);
    const frame = core.runFrame(0);
    assert.equal(frame.system, 'gba');
    assert.equal(frame.width, 240);
    assert.equal(frame.height, 160);
    assert.ok(core.getMemoryBytes() > 64 * 1024 * 1024);
  } finally {
    core.dispose();
  }
});

test('rebinds metadata view when frame stepping grows linear memory', async () => {
  const core = new MgbaCore({
    instantiate: async (imports) => {
      const instance = await instantiateMgbaWasm(wasmBytes, imports);
      const step = instance.exports.mgba_wasm_step;
      const memory = instance.exports.memory;
      const exports = {
        ...instance.exports,
        // Simulate a frame step growing linear memory (detaches cached typed-array views).
        mgba_wasm_step: (mask) => {
          const status = step(mask);
          memory.grow(1);
          return status;
        },
      };
      return { exports };
    },
  });
  try {
    await core.initialize();
    core.loadRom(makeGbaRom());
    const frame = core.runFrame(MGBA_INPUT.A);
    assert.equal(frame.videoUpdated, true);
    assert.equal(frame.width, 240);
    assert.equal(frame.height, 160);
    assert.equal(frame.frameNumber, 1);
    assert.equal(core.getFrameBuffer().byteLength, 240 * 160 * 2);
  } finally {
    core.dispose();
  }
});

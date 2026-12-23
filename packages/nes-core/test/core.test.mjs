import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  FCEUX_CHEAT_ABI_VERSION,
  FCEUX_CHEAT_ENTRY_LIMIT,
  FCEUX_SUPPORTED_MAPPERS,
  FceuxCore,
  FceuxCoreError,
  instantiateFceuxWasm,
} from '../dist/index.js';

const wasmBytes = await readFile(new URL('../wasm/fceux.wasm', import.meta.url));

function makeMinimalNesRom() {
  const rom = new Uint8Array(16 + 16_384 + 8_192);
  rom.set([0x4e, 0x45, 0x53, 0x1a]);
  rom[4] = 1;
  rom[5] = 1;
  return rom;
}

/** Loop `LDA $0010; STA $0011; JMP $8000` after reset to observe cheat read replacement. */
function makeCheatProbeRom() {
  const prg = new Uint8Array(16_384).fill(0xea);
  prg.set([
    0xad, 0x10, 0x00, // LDA $0010
    0x8d, 0x11, 0x00, // STA $0011
    0x4c, 0x00, 0x80, // JMP $8000
  ]);
  for (const offset of [0x3ffa, 0x3ffc, 0x3ffe]) {
    prg[offset] = 0x00;
    prg[offset + 1] = 0x80;
  }
  const rom = makeMinimalNesRom();
  rom.set(prg, 16);
  return rom;
}

test('exports mapper metadata and the expected ABI', async () => {
  assert.equal(FCEUX_SUPPORTED_MAPPERS.length, 235);
  assert.equal(FCEUX_SUPPORTED_MAPPERS.includes(23), true);
  const instance = await instantiateFceuxWasm(wasmBytes);
  assert.equal(typeof instance.exports.fceux_wasm_run_frame, 'function');
  assert.equal(typeof instance.exports.fceux_wasm_set_player_buttons, 'function');
});

test('runs a ROM and round-trips a save state', async () => {
  const core = new FceuxCore({
    instantiate: (imports) => instantiateFceuxWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeMinimalNesRom());
    const frame = core.runFrame(0x01, 0x02);
    assert.equal(frame.width, 256);
    assert.equal(frame.height, 240);
    assert.equal(frame.audioSampleRate, 44_100);
    assert.equal(core.getFrameBuffer().byteLength, 256 * 240 * 4);
    assert.ok(core.getAudioSamples().length > 0);

    const state = core.saveState();
    core.reset();
    core.loadState(state);
  } finally {
    core.dispose();
  }
});

test('exports the cheat ABI and rejects calls before initialization', async () => {
  assert.equal(FCEUX_CHEAT_ABI_VERSION, 1);
  assert.equal(FCEUX_CHEAT_ENTRY_LIMIT, 256);
  const instance = await instantiateFceuxWasm(wasmBytes);
  for (const name of [
    'fceux_wasm_cheat_abi_version',
    'fceux_wasm_cheats_apply',
    'fceux_wasm_cheats_clear',
    'fceux_wasm_read_ram',
    'fceux_wasm_write_ram',
  ]) {
    assert.equal(typeof instance.exports[name], 'function', name);
  }
  assert.equal(instance.exports.fceux_wasm_cheat_abi_version(), FCEUX_CHEAT_ABI_VERSION);

  const core = new FceuxCore({
    instantiate: (imports) => instantiateFceuxWasm(wasmBytes, imports),
  });
  assert.equal(core.supportsCheats(), false);
  assert.equal(core.readRam(0), -1);
  assert.equal(core.writeRam(0, 1), false);
  core.clearCheats();
  assert.throws(() => core.applyCheats([]), (error) =>
    error instanceof FceuxCoreError && error.code === 'CHEAT_UNAVAILABLE');
});

test('applies read replacement, compare replacement and periodic RAM freeze', async () => {
  const core = new FceuxCore({
    instantiate: (imports) => instantiateFceuxWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeCheatProbeRom());
    assert.equal(core.supportsCheats(), true);

    // Write raw RAM to confirm the probe ROM copies $0010 to $0011.
    assert.equal(core.writeRam(0x10, 0x22), true);
    core.runFrame(0);
    assert.equal(core.readRam(0x10), 0x22);
    assert.equal(core.readRam(0x11), 0x22);

    // Unconditional read replacement changes only what the CPU reads, not the raw RAM.
    core.applyCheats([{ address: 0x10, value: 0x77, compare: -1, mode: 1, enabled: true }]);
    core.runFrame(0);
    assert.equal(core.readRam(0x10), 0x22);
    assert.equal(core.readRam(0x11), 0x77);

    // Conditional read replacement only applies when the original value equals compare.
    core.applyCheats([{ address: 0x10, value: 0x77, compare: 0x33, mode: 1, enabled: true }]);
    core.runFrame(0);
    assert.equal(core.readRam(0x11), 0x22);
    assert.equal(core.writeRam(0x10, 0x33), true);
    core.runFrame(0);
    assert.equal(core.readRam(0x10), 0x33);
    assert.equal(core.readRam(0x11), 0x77);

    // Zero-page periodic writes overwrite RAM every frame.
    core.applyCheats([{ address: 0x20, value: 0x5a, compare: -1, mode: 0, enabled: true }]);
    core.runFrame(0);
    assert.equal(core.readRam(0x20), 0x5a);
    assert.equal(core.writeRam(0x20, 0x01), true);
    core.runFrame(0);
    assert.equal(core.readRam(0x20), 0x5a);

    // Invalid entries are rejected during validation, keeping the existing native list.
    assert.throws(
      () => core.applyCheats([
        { address: 0x20, value: 0x55, compare: -1, mode: 0, enabled: true },
        { address: 0x10, value: 0x100 },
      ]),
      (error) => error instanceof FceuxCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    core.runFrame(0);
    assert.equal(core.readRam(0x20), 0x5a);

    core.clearCheats();
    assert.equal(core.writeRam(0x20, 0x01), true);
    core.runFrame(0);
    assert.equal(core.readRam(0x20), 0x01);
  } finally {
    core.dispose();
  }
});

test('clears cheats on new ROM load and rejects out-of-range RAM access', async () => {
  const core = new FceuxCore({
    instantiate: (imports) => instantiateFceuxWasm(wasmBytes, imports),
  });
  try {
    await core.initialize();
    core.loadRom(makeCheatProbeRom());
    core.applyCheats([{ address: 0x20, value: 0x5a, compare: -1, mode: 0, enabled: true }]);
    core.runFrame(0);
    assert.equal(core.readRam(0x20), 0x5a);

    core.loadRom(makeCheatProbeRom());
    assert.equal(core.writeRam(0x20, 0x11), true);
    core.runFrame(0);
    assert.equal(core.readRam(0x20), 0x11);

    assert.equal(core.readRam(-1), -1);
    assert.equal(core.readRam(0x800), -1);
    assert.equal(core.writeRam(0x800, 0), false);
    assert.equal(core.writeRam(0, 0x100), false);
    assert.throws(
      () => core.applyCheats(Array.from(
        { length: FCEUX_CHEAT_ENTRY_LIMIT + 1 },
        (_, address) => ({ address, value: 0 }),
      )),
      (error) => error instanceof FceuxCoreError && error.code === 'CHEAT_APPLY_FAILED',
    );
    assert.equal(core.readRam(0x20), 0x11);
  } finally {
    core.dispose();
  }
});

test('treats binaries without cheat exports as unsupported', async () => {
  const core = new FceuxCore({
    instantiate: async (imports) => {
      const instance = await instantiateFceuxWasm(wasmBytes, imports);
      const legacyExports = { ...instance.exports };
      for (const name of Object.keys(legacyExports)) {
        if (name.includes('cheat') || name === 'fceux_wasm_read_ram' || name === 'fceux_wasm_write_ram') {
          delete legacyExports[name];
        }
      }
      return { exports: legacyExports };
    },
  });
  try {
    await core.initialize();
    core.loadRom(makeMinimalNesRom());
    assert.equal(core.supportsCheats(), false);
    assert.equal(core.readRam(0), -1);
    assert.equal(core.writeRam(0, 1), false);
    core.clearCheats();
    assert.throws(() => core.applyCheats([]), (error) =>
      error instanceof FceuxCoreError && error.code === 'CHEAT_UNAVAILABLE');
  } finally {
    core.dispose();
  }
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  FCEUX_SUPPORTED_MAPPERS,
  FceuxCore,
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

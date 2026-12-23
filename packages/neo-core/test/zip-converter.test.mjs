import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  NeoCore,
  NeoCoreError,
  NeoZipConversionError,
  NeoZipConverter,
  createLithogenWasmImports,
  instantiateLithogenWasm,
  instantiateNeoWasm,
  isZipArchive,
  lithogenStatusName,
} from '../dist/index.js';

const lithogenWasm = await readFile(new URL('../wasm/lithogen.wasm', import.meta.url));
const neoWasm = await readFile(new URL('../wasm/neo.wasm', import.meta.url));
const emptyZip = new Uint8Array([
  0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

test('instantiates packaged lithogen WASM and exposes set database', async () => {
  assert.equal(lithogenStatusName(3), 'UNKNOWN_ROMSET');
  assert.equal(lithogenStatusName(42), 'STATUS_42');
  assert.equal(typeof createLithogenWasmImports().env.emscripten_notify_memory_growth, 'function');
  const instance = await instantiateLithogenWasm(lithogenWasm);
  const converter = new NeoZipConverter(instance);
  assert.ok(converter.getSupportedSetCount() >= 200);
  assert.throws(
    () => new NeoZipConverter({ exports: {} }),
    /missing memory/,
  );
});

test('reports lithogen conversion errors with stable codes', async () => {
  const converter = new NeoZipConverter(await instantiateLithogenWasm(lithogenWasm));
  assert.throws(
    () => converter.convert(new Uint8Array(0), '3countb'),
    (error) => error instanceof NeoZipConversionError && error.code === 'EMPTY_ZIP',
  );
  assert.throws(
    () => converter.convert(new Uint8Array([1, 2, 3, 4]), '3countb'),
    (error) => error instanceof NeoZipConversionError
      && error.code === 'ZIP_OPEN_FAILED'
      && /cannot open zip in memory/.test(error.message),
  );
  assert.throws(
    () => converter.convert(emptyZip, 'notaset'),
    (error) => error instanceof NeoZipConversionError
      && error.code === 'UNKNOWN_ROMSET'
      && /notaset/.test(error.message),
  );
  assert.throws(
    () => converter.convert(emptyZip, '3countb'),
    (error) => error instanceof NeoZipConversionError
      && error.code === 'MISSING_ROM'
      && /043-p1\.p1/.test(error.message),
  );
});

test('convertFirst skips only UNKNOWN_ROMSET candidates', async () => {
  const converter = new NeoZipConverter(await instantiateLithogenWasm(lithogenWasm));
  assert.throws(
    () => converter.convertFirst(emptyZip, []),
    (error) => error instanceof NeoZipConversionError && error.code === 'INVALID_ARGUMENT',
  );
  assert.throws(
    () => converter.convertFirst(emptyZip, ['notaset', '3countb', 'mslug']),
    (error) => error instanceof NeoZipConversionError
      && error.code === 'MISSING_ROM'
      && /3countb/.test(error.message),
  );
  assert.throws(
    () => converter.convertFirst(emptyZip, ['notaset', 'stillbad']),
    (error) => error instanceof NeoZipConversionError
      && error.code === 'UNKNOWN_ROMSET'
      && /stillbad/.test(error.message),
  );

  const calls = [];
  converter.convert = (_zip, name) => {
    calls.push(name);
    if (name === 'unknown') {
      throw new NeoZipConversionError('UNKNOWN_ROMSET', 'unknown');
    }
    return new Uint8Array([7, 8]);
  };
  assert.deepEqual(converter.convertFirst(emptyZip, ['unknown', 'ok', 'later']), new Uint8Array([7, 8]));
  assert.deepEqual(calls, ['unknown', 'ok']);
});

test('copies converter output before freeing WASM buffers', () => {
  const memory = new WebAssembly.Memory({ initial: 1 });
  let next = 1024;
  let initialized = 0;
  let outputFreed = 0;
  const freed = [];
  let convertedSetName = '';
  let convertedZipLength = 0;
  const fakeInstance = {
    exports: {
      memory,
      _initialize() {
        initialized += 1;
      },
      malloc(size) {
        const pointer = next;
        next += Math.max(size, 1) + 8;
        return pointer;
      },
      free(pointer) {
        freed.push(pointer);
      },
      lithogen_wasm_convert(zipPointer, zipLength, namePointer) {
        const bytes = new Uint8Array(memory.buffer);
        let name = '';
        for (let i = namePointer; bytes[i] !== 0; i += 1) name += String.fromCharCode(bytes[i]);
        convertedSetName = name;
        convertedZipLength = zipLength;
        assert.equal(bytes[zipPointer], 0x50);
        new Uint8Array(memory.buffer, 8192, 4096).fill(0x5a);
        return 0;
      },
      lithogen_wasm_output_ptr: () => 8192,
      lithogen_wasm_output_len: () => 4096,
      lithogen_wasm_output_free() {
        outputFreed += 1;
      },
      lithogen_wasm_status: () => 0,
      lithogen_wasm_error: () => 0,
      lithogen_wasm_set_count: () => 1,
    },
  };
  const marks = [];
  const converter = new NeoZipConverter(fakeInstance, (stage) => marks.push(stage));
  assert.equal(initialized, 1);
  assert.equal(converter.getSupportedSetCount(), 1);
  const output = converter.convert(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'mslug');
  assert.equal(output.byteLength, 4096);
  assert.equal(output[0], 0x5a);
  assert.equal(output[4095], 0x5a);
  assert.equal(convertedSetName, 'mslug');
  assert.equal(convertedZipLength, 4);
  assert.equal(outputFreed, 1);
  assert.equal(freed.length, 2);
  assert.ok(freed.every((pointer) => pointer > 0));
  assert.deepEqual(marks, ['LITHOGEN_READY sets=1', 'LITHOGEN_CONVERT_START mslug 4B', 'LITHOGEN_CONVERT_DONE 4096B']);
});

test('detects ZIP signatures and integrates with NeoCore loading', async () => {
  assert.equal(isZipArchive(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), true);
  assert.equal(isZipArchive(emptyZip), true);
  assert.equal(isZipArchive(new Uint8Array([0x50, 0x4b, 0x01, 0x02])), false);
  assert.equal(isZipArchive(new Uint8Array([0x4e, 0x45, 0x4f, 0x01])), false);

  const converter = new NeoZipConverter(await instantiateLithogenWasm(lithogenWasm));
  const core = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(neoWasm, imports),
    zipConverter: converter,
  });
  try {
    await core.initialize();
    assert.throws(
      () => core.loadRom(emptyZip, new Uint8Array([1])),
      (error) => error instanceof NeoCoreError && error.code === 'INVALID_ARGUMENT',
    );
    assert.throws(
      () => core.loadRom(emptyZip, new Uint8Array([1]), { setNames: ['3countb'] }),
      (error) => error instanceof NeoCoreError
        && error.code === 'ZIP_CONVERSION_FAILED'
        && /missing ROM/.test(error.message),
    );
  } finally {
    core.dispose();
  }

  const plainCore = new NeoCore({
    instantiate: (imports) => instantiateNeoWasm(neoWasm, imports),
  });
  try {
    await plainCore.initialize();
    assert.throws(
      () => plainCore.loadRom(emptyZip, new Uint8Array([1]), { setNames: ['mslug'] }),
      (error) => error instanceof NeoCoreError && error.code === 'ZIP_CONVERTER_REQUIRED',
    );
  } finally {
    plainCore.dispose();
  }
});

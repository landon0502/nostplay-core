/**
 * Module responsibility: convert MAME Neo Geo ROM set archives (`.zip`) into
 * TerraOnion `.neo` bytes in memory through the packaged lithogen WASM.
 * The host injects the WASM instance; conversion does not use files or Node APIs.
 */

const OUTPUT_STATUS_NAMES: Record<number, string> = {
  0: 'OK',
  1: 'INVALID_ARGUMENT',
  2: 'ZIP_OPEN_FAILED',
  3: 'UNKNOWN_ROMSET',
  4: 'MISSING_ROM',
  5: 'CRC_MISMATCH',
  6: 'UNSUPPORTED_RECIPE',
  7: 'OUTPUT_IO',
  8: 'OUT_OF_MEMORY',
};

/** Map a lithogen C status code to its stable name. */
export function lithogenStatusName(status: number): string {
  return OUTPUT_STATUS_NAMES[status] ?? `STATUS_${status}`;
}

interface LithogenWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  lithogen_wasm_convert(zipPointer: number, zipLength: number, setNamePointer: number): number;
  lithogen_wasm_output_ptr(): number;
  lithogen_wasm_output_len(): number;
  lithogen_wasm_output_free(): void;
  lithogen_wasm_status(): number;
  lithogen_wasm_error(): number;
  lithogen_wasm_set_count(): number;
}

/** Minimal Emscripten/WASI stubs required by the standalone lithogen WASM. */
export function createLithogenWasmImports(): WebAssembly.Imports {
  const noop = (): void => {};
  return {
    env: {
      emscripten_notify_memory_growth: noop,
      __assert_fail: (): never => {
        throw new Error('lithogen WASM assertion failed');
      },
    },
    wasi_snapshot_preview1: {
      fd_close: (): number => 0,
      fd_write: (): number => 0,
      fd_read: (): number => 0,
      fd_seek: (): number => 0,
      fd_fdstat_get: (): number => 0,
      fd_prestat_get: (): number => 0,
      fd_prestat_dir_name: (): number => 0,
      environ_sizes_get: (): number => 0,
      environ_get: (): number => 0,
      random_get: (): number => 0,
      proc_exit: noop,
    },
  };
}

/**
 * Instantiate the packaged `wasm/lithogen.wasm` binary.
 * Browser hosts can pass `fetch(...).arrayBuffer()`; WeChat hosts can pass an
 * instance created with `WXWebAssembly.instantiate` to `new NeoZipConverter`.
 */
export async function instantiateLithogenWasm(
  binary: BufferSource,
  imports: WebAssembly.Imports = createLithogenWasmImports(),
): Promise<WebAssembly.Instance> {
  const result = await WebAssembly.instantiate(binary, imports);
  return result.instance;
}

/** Error raised when lithogen rejects a ZIP archive or cannot convert it. */
export class NeoZipConversionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'NeoZipConversionError';
  }
}

/**
 * In-memory lithogen converter: turns a MAME-named Neo Geo ROM set
 * (for example `mslug.zip`) into TerraOnion `.neo` bytes.
 * Reusing one WASM instance makes conversions synchronous and serial.
 */
export class NeoZipConverter {
  private readonly wasm: LithogenWasmExports;
  private readonly mark: (stage: string) => void;

  constructor(
    instance: WebAssembly.Instance,
    mark: (stage: string) => void = () => {},
  ) {
    this.mark = mark;
    this.wasm = instance.exports as unknown as LithogenWasmExports;
    this.verifyExports();
    // Standalone WASM runs static constructors before exported functions.
    this.wasm._initialize?.();
    this.mark(`LITHOGEN_READY sets=${this.wasm.lithogen_wasm_set_count()}`);
  }

  /** Number of MAME Neo Geo set names known to the packaged lithogen build. */
  getSupportedSetCount(): number {
    return this.wasm.lithogen_wasm_set_count();
  }

  /**
   * @param zipBytes MAME Neo Geo ROM set ZIP bytes.
   * @param setName MAME set name (for example `3countb`; casing and a `.zip`
   * suffix are tolerated by lithogen).
   * @returns An independent copy of the TerraOnion `.neo` bytes.
   */
  convert(zipBytes: Uint8Array, setName: string): Uint8Array {
    if (zipBytes.byteLength === 0) {
      throw new NeoZipConversionError('EMPTY_ZIP', 'ZIP data is empty');
    }
    const wasm = this.wasm;
    let zipPointer = 0;
    let namePointer = 0;
    try {
      zipPointer = wasm.malloc(zipBytes.byteLength);
      if (!zipPointer) {
        throw new NeoZipConversionError('OUT_OF_MEMORY', 'Failed to allocate ZIP buffer');
      }
      new Uint8Array(wasm.memory.buffer, zipPointer, zipBytes.byteLength).set(zipBytes);

      const nameBytes = encodeAscii(setName);
      namePointer = wasm.malloc(nameBytes.byteLength);
      if (!namePointer) {
        throw new NeoZipConversionError('OUT_OF_MEMORY', 'Failed to allocate ROM name buffer');
      }
      new Uint8Array(wasm.memory.buffer, namePointer, nameBytes.byteLength).set(nameBytes);

      this.mark(`LITHOGEN_CONVERT_START ${setName} ${zipBytes.byteLength}B`);
      const status = wasm.lithogen_wasm_convert(zipPointer, zipBytes.byteLength, namePointer);
      if (status !== 0) {
        const errorPointer = wasm.lithogen_wasm_error();
        const detail = errorPointer ? this.readCString(errorPointer) : '';
        throw new NeoZipConversionError(
          lithogenStatusName(status),
          detail || `Neo Geo ZIP conversion failed: ${lithogenStatusName(status)}`,
        );
      }
      const outputPointer = wasm.lithogen_wasm_output_ptr();
      const outputLength = wasm.lithogen_wasm_output_len();
      if (!outputPointer || outputLength < 4096) {
        if (outputPointer) wasm.lithogen_wasm_output_free();
        throw new NeoZipConversionError('OUTPUT_IO', 'ZIP conversion produced an empty output');
      }
      // Copy before freeing: the WASM memory view is invalidated by the next growth.
      const output = new Uint8Array(wasm.memory.buffer, outputPointer, outputLength).slice();
      wasm.lithogen_wasm_output_free();
      this.mark(`LITHOGEN_CONVERT_DONE ${output.byteLength}B`);
      return output;
    } finally {
      if (namePointer) wasm.free(namePointer);
      if (zipPointer) wasm.free(zipPointer);
    }
  }

  /**
   * Try candidate MAME set names in order and return the first successful
   * conversion. Only `UNKNOWN_ROMSET` advances to the next candidate; any
   * other conversion error is thrown immediately.
   */
  convertFirst(zipBytes: Uint8Array, candidates: readonly string[]): Uint8Array {
    if (candidates.length === 0) {
      throw new NeoZipConversionError(
        'INVALID_ARGUMENT',
        'No Neo Geo MAME set name candidates were provided',
      );
    }
    let lastError: unknown = null;
    for (const candidate of candidates) {
      try {
        return this.convert(zipBytes, candidate);
      } catch (error) {
        lastError = error;
        if (error instanceof NeoZipConversionError && error.code === 'UNKNOWN_ROMSET') {
          continue;
        }
        throw error;
      }
    }
    throw lastError;
  }

  private verifyExports(): void {
    const wasm = this.wasm;
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer) {
      throw new Error('lithogen ABI is missing memory');
    }
    const required: Array<keyof LithogenWasmExports> = [
      'malloc',
      'free',
      'lithogen_wasm_convert',
      'lithogen_wasm_output_ptr',
      'lithogen_wasm_output_len',
      'lithogen_wasm_output_free',
      'lithogen_wasm_status',
      'lithogen_wasm_error',
      'lithogen_wasm_set_count',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new Error(`lithogen ABI is missing exports: ${missing.join(', ')}`);
    }
  }

  private readCString(pointer: number): string {
    const bytes = new Uint8Array(this.wasm.memory.buffer);
    let text = '';
    for (let index = pointer; index < bytes.length && bytes[index] !== 0; index += 1) {
      text += String.fromCharCode(bytes[index]);
    }
    return text;
  }
}

/** Detect ZIP local-file or empty-archive signatures in an input ROM. */
export function isZipArchive(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4
    && bytes[0] === 0x50
    && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04)
      || (bytes[2] === 0x05 && bytes[3] === 0x06));
}

function encodeAscii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length + 1);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    bytes[i] = code < 128 ? code : 0x3f;
  }
  bytes[text.length] = 0;
  return bytes;
}

/**
 * Module responsibility: provide a Geolith WASM runtime independent of Cocos, WeChat or Node.
 * The host only injects the WASM instantiate factory; this module handles Neo Geo AES/MVS `.neo` ROMs,
 * BIOS zips, two-player input, RGBA frames, PCM, snapshots and battery saves.
 * Only one thread may drive `runFrame` after instantiation.
 */

import { isZipArchive, NeoZipConverter } from './zip-converter.js';

export * from './zip-converter.js';

/** Project input bit order: low 8 bits match other packages; C/D extend bits 8/9. */
export const NEO_INPUT = {
  A: 1 << 0,
  B: 1 << 1,
  SELECT: 1 << 2, // MVS coin / AES Select
  START: 1 << 3,
  UP: 1 << 4,
  DOWN: 1 << 5,
  LEFT: 1 << 6,
  RIGHT: 1 << 7,
  C: 1 << 8,
  D: 1 << 9,
} as const;

export type NeoInputButton = keyof typeof NEO_INPUT;

/** Visible area after Geolith's default 8-pixel horizontal overscan crop per side. */
export const NEO_SCREEN_WIDTH = 304;
export const NEO_SCREEN_HEIGHT = 224;
export const NEO_FRAME_RATE_AES = 59.599484;
export const NEO_FRAME_RATE_MVS = 59.185606;
export const NEO_SYSTEM_TYPE = {
  UNKNOWN: 0,
  AES: 1,
  MVS: 2,
} as const;
export type NeoSystem = 'unknown' | 'aes' | 'mvs';
export type NeoRegion = 'us' | 'jp' | 'as' | 'eu';

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
const DEFAULT_AUDIO_SAMPLE_RATE = 44_100;
const BATTERY_BYTES = 0x10000 + 0x800 + 0x2000; // NVRAM + MemoryCard + CartRAM

const STATUS = {
  OK: 0,
  NOT_INITIALIZED: 1,
  INVALID_ROM: 2,
  ROM_LOAD_FAILED: 3,
  FRAME_FAILED: 4,
  STATE_UNAVAILABLE: 5,
  STATE_RESTORE_FAILED: 6,
  BATTERY_RESTORE_FAILED: 7,
  RESET_FAILED: 8,
  INVALID_ARGUMENT: 9,
  BIOS_LOAD_FAILED: 10,
  NOT_LOADED: 11,
} as const;

const SYSTEM_WASM_CODE = { aes: 0, mvs: 1 } as const;
const REGION_CODE: Record<NeoRegion, number> = { us: 0, jp: 1, as: 2, eu: 3 };

export type NeoWasmInstanceFactory = (
  imports: WebAssembly.Imports,
) => Promise<WebAssembly.Instance>;

export type NeoStage =
  | 'wasm-instantiating'
  | 'wasm-ready'
  | 'rom-loading'
  | 'rom-ready'
  | 'disposed';

export interface NeoCoreOptions {
  /** Host-provided instantiate function; WeChat can use `WXWebAssembly.instantiate`. */
  instantiate: NeoWasmInstanceFactory;
  /** Machine mode: aes (default) or mvs; can also be changed with `setSystem` before loading a ROM. */
  system?: 'aes' | 'mvs';
  /** BIOS region: us (default), jp, as, eu. */
  region?: NeoRegion;
  /** Optional stage callback for diagnostics only; must not change core state. */
  onStage?: (stage: NeoStage) => void;
  /** Optional ZIP converter; enables `loadRom` to accept MAME `.zip` archives. */
  zipConverter?: NeoZipConverter;
}

export interface NeoRomLoadOptions {
  /**
   * MAME set names to try in order when `rom` is a `.zip` archive.
   * Unknown names are skipped; only `UNKNOWN_ROMSET` advances to the next one.
   */
  setNames?: readonly string[];
}

export interface NeoFrameResult {
  frameNumber: number;
  videoUpdated: boolean;
  width: number;
  height: number;
  audioFrameCount: number;
  audioSampleRate: number;
  audioChannels: number;
  timingMs: number;
  system: NeoSystem;
}

export type NeoCoreErrorCode =
  | 'NOT_INITIALIZED'
  | 'INVALID_ROM'
  | 'INVALID_ARGUMENT'
  | 'ABI_MISSING'
  | 'ROM_LOAD_FAILED'
  | 'BIOS_LOAD_FAILED'
  | 'FRAME_FAILED'
  | 'STATE_UNAVAILABLE'
  | 'STATE_RESTORE_FAILED'
  | 'BATTERY_RESTORE_FAILED'
  | 'RESET_FAILED'
  | 'NOT_LOADED'
  | 'ZIP_CONVERTER_REQUIRED'
  | 'ZIP_CONVERSION_FAILED';

export class NeoCoreError extends Error {
  readonly code: NeoCoreErrorCode;

  constructor(code: NeoCoreErrorCode, message: string) {
    super(message);
    this.name = 'NeoCoreError';
    this.code = code;
  }
}

interface NeoWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  neo_wasm_init(): void;
  neo_wasm_dispose(): void;
  neo_wasm_set_system(mode: number): number;
  neo_wasm_set_region(region: number): number;
  neo_wasm_load_rom(
    romPointer: number,
    romLength: number,
    biosPointer: number,
    biosLength: number,
  ): number;
  neo_wasm_reset(): number;
  neo_wasm_set_player_buttons(port: number, mask: number): void;
  neo_wasm_run_frame(): number;
  neo_wasm_framebuffer_ptr(): number;
  neo_wasm_framebuffer_len(): number;
  neo_wasm_framebuffer_width(): number;
  neo_wasm_framebuffer_height(): number;
  neo_wasm_audio_ptr(): number;
  neo_wasm_audio_len(): number;
  neo_wasm_audio_sample_rate(): number;
  neo_wasm_audio_channels(): number;
  neo_wasm_system_type(): number;
  neo_wasm_frame_rate_milli(): number;
  neo_wasm_capture_state(): number;
  neo_wasm_state_ptr(): number;
  neo_wasm_state_len(): number;
  neo_wasm_restore_state(pointer: number, length: number): number;
  neo_wasm_battery_ptr(): number;
  neo_wasm_battery_len(): number;
  neo_wasm_load_battery(pointer: number, length: number): number;
}

/**
 * High-level Geolith WASM wrapper.
 * Frame and audio views expire next frame; snapshots and battery saves return independent copies.
 */
export class NeoCore {
  private readonly options: NeoCoreOptions;
  private wasm: NeoWasmExports | null = null;
  private frameBuffer = new Uint8Array(NEO_SCREEN_WIDTH * NEO_SCREEN_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  private audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  private frameNumber = 0;
  private system: NeoSystem = 'unknown';
  private loaded = false;
  private pendingSystem: 'aes' | 'mvs';
  private pendingRegion: NeoRegion;

  constructor(options: NeoCoreOptions) {
    this.options = options;
    this.pendingSystem = options.system ?? 'aes';
    this.pendingRegion = options.region ?? 'us';
  }

  /** Instantiate and initialize Geolith; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createNeoWasmImports());
    this.wasm = instance.exports as unknown as NeoWasmExports;
    this.verifyExports();
    this.wasm._initialize?.();
    this.wasm.neo_wasm_init();
    this.applyConfig();
    this.resetRuntimeState('unknown');
    this.options.onStage?.('wasm-ready');
  }

  /** Set AES/MVS; only allowed before loading a ROM. */
  setSystem(system: 'aes' | 'mvs'): void {
    if (system !== 'aes' && system !== 'mvs') {
      throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo invalid system type: ${String(system)}`);
    }
    this.pendingSystem = system;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_system(SYSTEM_WASM_CODE[system]);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set system: ${status}`);
      }
    }
  }

  /** Set the BIOS region; only allowed before loading a ROM. */
  setRegion(region: NeoRegion): void {
    if (!(region in REGION_CODE)) {
      throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo invalid region: ${String(region)}`);
    }
    this.pendingRegion = region;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_region(REGION_CODE[region]);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set region: ${status}`);
      }
    }
  }

  /**
   * Load a `.neo` ROM and BIOS zip.
   * AES requires `aes.zip`, MVS requires `neogeo.zip`; both are host-supplied files.
   * When `rom` starts with a ZIP signature, a `zipConverter` must be configured
   * in `NeoCoreOptions` and `options.setNames` must list candidate MAME set names.
   */
  loadRom(rom: Uint8Array, biosZip: Uint8Array, options: NeoRomLoadOptions = {}): void {
    if (!isZipArchive(rom) && rom.byteLength < 4096) {
      throw new NeoCoreError('INVALID_ROM', 'Neo Geo .neo ROM is empty or too small');
    }
    if (biosZip.byteLength === 0) {
      throw new NeoCoreError('BIOS_LOAD_FAILED', 'Neo Geo BIOS zip is empty');
    }
    let romBytes = rom;
    if (isZipArchive(rom)) {
      if (!options.setNames || options.setNames.length === 0) {
        throw new NeoCoreError(
          'INVALID_ARGUMENT',
          'Neo Geo ZIP ROM requires at least one MAME set name in options.setNames',
        );
      }
      const zipConverter = this.options.zipConverter;
      if (!zipConverter) {
        throw new NeoCoreError(
          'ZIP_CONVERTER_REQUIRED',
          'Neo Geo ZIP ROM requires a NeoZipConverter in NeoCoreOptions',
        );
      }
      try {
        romBytes = zipConverter.convertFirst(rom, options.setNames);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new NeoCoreError('ZIP_CONVERSION_FAILED', `Neo Geo ZIP conversion failed: ${message}`);
      }
    }
    if (romBytes.byteLength < 4096) {
      throw new NeoCoreError('INVALID_ROM', 'Neo Geo .neo ROM is empty or too small');
    }
    const wasm = this.requireWasm();
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('rom-loading');

    const romPointer = wasm.malloc(romBytes.byteLength);
    if (!romPointer) {
      throw new NeoCoreError('ROM_LOAD_FAILED', 'Neo Geo ROM memory allocation failed');
    }
    let biosPointer = 0;
    try {
      new Uint8Array(wasm.memory.buffer, romPointer, romBytes.byteLength).set(romBytes);
      biosPointer = wasm.malloc(biosZip.byteLength);
      if (!biosPointer) {
        throw new NeoCoreError('BIOS_LOAD_FAILED', 'Neo Geo BIOS memory allocation failed');
      }
      new Uint8Array(wasm.memory.buffer, biosPointer, biosZip.byteLength).set(biosZip);
      const status = wasm.neo_wasm_load_rom(
        romPointer,
        romBytes.byteLength,
        biosPointer,
        biosZip.byteLength,
      );
      if (status !== STATUS.OK) {
        const code = status === STATUS.INVALID_ROM
          ? 'INVALID_ROM'
          : status === STATUS.BIOS_LOAD_FAILED
            ? 'BIOS_LOAD_FAILED'
            : 'ROM_LOAD_FAILED';
        throw new NeoCoreError(code, `Neo Geo failed to load ROM: ${status}`);
      }
    } finally {
      if (biosPointer) wasm.free(biosPointer);
      wasm.free(romPointer);
    }

    const system = this.readSystem();
    this.resetRuntimeState(system);
    this.loaded = true;
    this.options.onStage?.('rom-ready');
  }

  /** Reset the current ROM while keeping the WASM instance. */
  reset(): void {
    const wasm = this.requireWasm();
    const status = wasm.neo_wasm_reset();
    if (status !== STATUS.OK) {
      throw new NeoCoreError('RESET_FAILED', `Neo Geo reset failed: ${status}`);
    }
    this.frameNumber = 0;
  }

  /**
   * Run one logical frame; supports P1/P2 input masks (`NEO_INPUT` bit order).
   */
  runFrame(inputMask: number, player2Mask = 0): NeoFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NeoCoreError('NOT_LOADED', 'Neo Geo ROM is not loaded');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.neo_wasm_set_player_buttons(0, inputMask & 0x3ff);
    wasm.neo_wasm_set_player_buttons(1, player2Mask & 0x3ff);
    const status = wasm.neo_wasm_run_frame();
    if (status !== STATUS.OK) {
      throw new NeoCoreError('FRAME_FAILED', `Neo Geo frame failed: ${status}`);
    }

    const framePointer = wasm.neo_wasm_framebuffer_ptr();
    const frameLength = wasm.neo_wasm_framebuffer_len();
    const width = wasm.neo_wasm_framebuffer_width();
    const height = wasm.neo_wasm_framebuffer_height();
    if (
      width !== NEO_SCREEN_WIDTH
      || height !== NEO_SCREEN_HEIGHT
      || frameLength !== width * height * BYTES_PER_PIXEL
      || !framePointer
    ) {
      throw new NeoCoreError(
        'FRAME_FAILED',
        `Neo Geo invalid framebuffer: ${width}x${height} pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.frameBuffer = new Uint8Array(wasm.memory.buffer, framePointer, frameLength);

    const audioPointer = wasm.neo_wasm_audio_ptr();
    const audioLength = wasm.neo_wasm_audio_len();
    this.audioSamples = audioPointer && audioLength > 0
      ? new Int16Array(wasm.memory.buffer, audioPointer, audioLength)
      : new Int16Array(0);
    this.audioSampleRate = wasm.neo_wasm_audio_sample_rate();
    this.frameNumber += 1;
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      frameNumber: this.frameNumber,
      videoUpdated: true,
      width,
      height,
      audioFrameCount: this.audioSamples.length / AUDIO_CHANNELS,
      audioSampleRate: this.audioSampleRate,
      audioChannels: AUDIO_CHANNELS,
      timingMs: ended - started,
      system: this.system,
    };
  }

  /** Return the latest RGBA8888 framebuffer; invalidated after the next `runFrame`. */
  getFrameBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** Return the latest interleaved stereo S16 PCM; invalidated after the next `runFrame`. */
  getAudioSamples(): Int16Array {
    return this.audioSamples;
  }

  /** Return the video dimensions declared for the current frame. */
  getVideoSize(): { width: number; height: number } {
    return { width: NEO_SCREEN_WIDTH, height: NEO_SCREEN_HEIGHT };
  }

  /** Return the current frame PCM sample rate and channel count. */
  getAudioFormat(): { sampleRate: number; channels: number } {
    return { sampleRate: this.audioSampleRate, channels: AUDIO_CHANNELS };
  }

  /** Return the system type of the loaded ROM. */
  getSystem(): NeoSystem {
    return this.system;
  }

  /** Return the emulated frame rate for the current system. */
  getFrameRate(): number {
    return this.system === 'mvs' ? NEO_FRAME_RATE_MVS : NEO_FRAME_RATE_AES;
  }

  /** Generate an independent snapshot copy; throws if no ROM is loaded or the core rejects serialization. */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NeoCoreError('NOT_LOADED', 'Neo Geo ROM is not loaded');
    const status = wasm.neo_wasm_capture_state();
    if (status !== STATUS.OK) {
      throw new NeoCoreError('STATE_UNAVAILABLE', `Neo Geo snapshot capture failed：${status}`);
    }
    const pointer = wasm.neo_wasm_state_ptr();
    const length = wasm.neo_wasm_state_len();
    if (!pointer || length === 0) {
      throw new NeoCoreError('STATE_UNAVAILABLE', 'Neo Geo snapshot is empty');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Restore a snapshot; a failure does not leave half-restored state. */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new NeoCoreError('STATE_RESTORE_FAILED', 'Neo Geo snapshot is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NeoCoreError('NOT_LOADED', 'Neo Geo ROM is not loaded');
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) {
      throw new NeoCoreError('STATE_RESTORE_FAILED', 'Neo Geo snapshot memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const status = wasm.neo_wasm_restore_state(pointer, state.byteLength);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('STATE_RESTORE_FAILED', `Neo Geo failed to restore snapshot: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.frameNumber = 0;
  }

  /** Return a battery save copy: [NVRAM 64K][MemoryCard 2K][CartRAM 8K]; returns null when no ROM is loaded. */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const pointer = wasm.neo_wasm_battery_ptr();
    const length = wasm.neo_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write the battery save; length must equal 75,776 bytes. */
  loadBatterySave(data: Uint8Array): void {
    if (data.byteLength !== BATTERY_BYTES) {
      throw new NeoCoreError(
        'BATTERY_RESTORE_FAILED',
        `Neo Geo invalid battery length: ${data.byteLength} != ${BATTERY_BYTES}`,
      );
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NeoCoreError('NOT_LOADED', 'Neo Geo ROM is not loaded');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new NeoCoreError('BATTERY_RESTORE_FAILED', 'Neo Geo battery memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.neo_wasm_load_battery(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('BATTERY_RESTORE_FAILED', `Neo Geo battery restore failed: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Free the Geolith runtime; safe to call repeatedly. */
  dispose(): void {
    try {
      this.wasm?.neo_wasm_dispose();
    } catch {
      this.wasm = null;
    }
    this.wasm = null;
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('disposed');
  }

  private applyConfig(): void {
    const wasm = this.requireWasm();
    wasm.neo_wasm_set_system(SYSTEM_WASM_CODE[this.pendingSystem]);
    wasm.neo_wasm_set_region(REGION_CODE[this.pendingRegion]);
  }

  private readSystem(): NeoSystem {
    const wasm = this.requireWasm();
    const code = wasm.neo_wasm_system_type();
    if (code === NEO_SYSTEM_TYPE.AES) return 'aes';
    if (code === NEO_SYSTEM_TYPE.MVS) return 'mvs';
    return 'unknown';
  }

  private resetRuntimeState(system: NeoSystem): void {
    this.system = system;
    this.frameNumber = 0;
    this.frameBuffer = new Uint8Array(NEO_SCREEN_WIDTH * NEO_SCREEN_HEIGHT * BYTES_PER_PIXEL);
    this.audioSamples = new Int16Array(0);
    this.audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  }

  private requireWasm(): NeoWasmExports {
    if (!this.wasm) throw new NeoCoreError('NOT_INITIALIZED', 'Neo Geo WASM is not initialized');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new NeoCoreError('ABI_MISSING', 'Neo Geo ABI is missing readable memory');
    }
    const required: Array<keyof NeoWasmExports> = [
      'malloc',
      'free',
      'neo_wasm_init',
      'neo_wasm_dispose',
      'neo_wasm_set_system',
      'neo_wasm_set_region',
      'neo_wasm_load_rom',
      'neo_wasm_reset',
      'neo_wasm_set_player_buttons',
      'neo_wasm_run_frame',
      'neo_wasm_framebuffer_ptr',
      'neo_wasm_framebuffer_len',
      'neo_wasm_framebuffer_width',
      'neo_wasm_framebuffer_height',
      'neo_wasm_audio_ptr',
      'neo_wasm_audio_len',
      'neo_wasm_audio_sample_rate',
      'neo_wasm_audio_channels',
      'neo_wasm_system_type',
      'neo_wasm_frame_rate_milli',
      'neo_wasm_capture_state',
      'neo_wasm_state_ptr',
      'neo_wasm_state_len',
      'neo_wasm_restore_state',
      'neo_wasm_battery_ptr',
      'neo_wasm_battery_len',
      'neo_wasm_load_battery',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new NeoCoreError('ABI_MISSING', `Neo Geo ABI is missing exports: ${missing.join(', ')}`);
    }
  }
}

export interface NeoWasmImportOptions {
  /** Written by `clock_time_get` for WASI structs; filled in by the host after instantiation. */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** Host clock (milliseconds); defaults to Date.now. */
  now?: () => number;
}

/**
 * Host stubs required by Emscripten standalone WASM.
 */
export function createNeoWasmImports(
  options: NeoWasmImportOptions = {},
): WebAssembly.Imports {
  const noop = (): void => {};
  const getMemory = options.getMemory ?? (() => null);
  const now = options.now ?? (() => Date.now());
  const clockTimeGet = (_clockId: number, _precision: bigint, timePointer: number): number => {
    const memory = getMemory();
    if (!memory || !timePointer) return 0;
    try {
      const bytes = new BigUint64Array(memory.buffer, timePointer, 1);
      bytes[0] = BigInt(Math.floor(now())) * 1_000_000n;
    } catch {
      return 0;
    }
    return 0;
  };
  return {
    env: {
      emscripten_notify_memory_growth: noop,
      __assert_fail: (): never => {
        throw new Error('Neo Geo WASM assertion failed');
      },
      __syscall_ftruncate64: (): number => 0,
      __syscall_unlinkat: (): number => 0,
      __syscall_rmdir: (): number => 0,
      __syscall_renameat: (): number => 0,
      __syscall_getdents64: (): number => 0,
      __syscall_fchmodat2: (): number => 0,
    },
    wasi_snapshot_preview1: {
      fd_write: (): number => 0,
      fd_read: (): number => 0,
      fd_close: (): number => 0,
      fd_seek: (): number => 0,
      fd_fdstat_get: (): number => 0,
      fd_prestat_get: (): number => 0,
      fd_prestat_dir_name: (): number => 0,
      environ_sizes_get: (): number => 0,
      environ_get: (): number => 0,
      clock_time_get: clockTimeGet,
      random_get: (): number => 0,
      proc_exit: noop,
    },
  };
}

/**
 * Instantiate Geolith from binary for Web, Node tests and custom hosts.
 */
export async function instantiateNeoWasm(
  binary: BufferSource,
  imports?: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  let memory: WebAssembly.Memory | null = null;
  const resolvedImports = imports ?? createNeoWasmImports({
    getMemory: () => memory,
  });
  const result = await WebAssembly.instantiate(binary, resolvedImports);
  const instance = result.instance;
  const candidate = instance.exports.memory as WebAssembly.Memory | undefined;
  if (candidate && candidate.buffer) memory = candidate;
  return instance;
}

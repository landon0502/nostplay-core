/**
 * Module responsibility: provide a Beetle NGP (Mednafen NGP) WASM
 * runtime wrapper. The host only injects the WASM instantiate factory; this module handles NGP/NGPC ROMs,
 * Input, RGBA frames, PCM, snapshots and Flash battery saves.
 * Only one thread may drive `runFrame` after instantiation.
 */

/** Project input bit order; directions and A/B match other packages; OPTION reuses bit 2. */
export const NGP_INPUT = {
  A: 1 << 0,
  B: 1 << 1,
  OPTION: 1 << 2,
  UP: 1 << 4,
  DOWN: 1 << 5,
  LEFT: 1 << 6,
  RIGHT: 1 << 7,
} as const;

export type NgpInputButton = keyof typeof NGP_INPUT;

export const NGP_SCREEN_WIDTH = 160;
export const NGP_SCREEN_HEIGHT = 152;
/** Upstream libretro core declares 60.25fps; use the value returned by `getFrameRate()`. */
export const NGP_FRAME_RATE = 60.25;
export const NGP_SYSTEM_TYPE = {
  UNKNOWN: 0,
  NGP: 1,
  NGPC: 2,
} as const;
export type NgpSystem = 'unknown' | 'ngp' | 'ngpc';

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;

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
  NOT_LOADED: 11,
} as const;

export type NgpWasmInstanceFactory = (
  imports: WebAssembly.Imports,
) => Promise<WebAssembly.Instance>;

export type NgpStage =
  | 'wasm-instantiating'
  | 'wasm-ready'
  | 'rom-loading'
  | 'rom-ready'
  | 'disposed';

export interface NgpCoreOptions {
  /** Host-provided instantiate function; WeChat can use `WXWebAssembly.instantiate`. */
  instantiate: NgpWasmInstanceFactory;
  /** Optional stage callback for diagnostics only; must not change core state. */
  onStage?: (stage: NgpStage) => void;
}

export interface NgpFrameResult {
  frameNumber: number;
  videoUpdated: boolean;
  width: number;
  height: number;
  audioFrameCount: number;
  audioSampleRate: number;
  audioChannels: number;
  timingMs: number;
  system: NgpSystem;
}

export type NgpCoreErrorCode =
  | 'NOT_INITIALIZED'
  | 'INVALID_ROM'
  | 'ABI_MISSING'
  | 'ROM_LOAD_FAILED'
  | 'FRAME_FAILED'
  | 'STATE_UNAVAILABLE'
  | 'STATE_RESTORE_FAILED'
  | 'BATTERY_RESTORE_FAILED'
  | 'RESET_FAILED'
  | 'NOT_LOADED'
  | 'INVALID_ARGUMENT';

export class NgpCoreError extends Error {
  readonly code: NgpCoreErrorCode;

  constructor(code: NgpCoreErrorCode, message: string) {
    super(message);
    this.name = 'NgpCoreError';
    this.code = code;
  }
}

interface NgpWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  ngp_wasm_init(): void;
  ngp_wasm_dispose(): void;
  ngp_wasm_load_rom(pointer: number, length: number): number;
  ngp_wasm_reset(): number;
  ngp_wasm_set_player_buttons(mask: number): void;
  ngp_wasm_run_frame(): number;
  ngp_wasm_framebuffer_ptr(): number;
  ngp_wasm_framebuffer_len(): number;
  ngp_wasm_framebuffer_width(): number;
  ngp_wasm_framebuffer_height(): number;
  ngp_wasm_audio_ptr(): number;
  ngp_wasm_audio_len(): number;
  ngp_wasm_audio_sample_rate(): number;
  ngp_wasm_audio_channels(): number;
  ngp_wasm_system_type(): number;
  ngp_wasm_capture_state(): number;
  ngp_wasm_state_ptr(): number;
  ngp_wasm_state_len(): number;
  ngp_wasm_restore_state(pointer: number, length: number): number;
  ngp_wasm_capture_battery(): number;
  ngp_wasm_battery_ptr(): number;
  ngp_wasm_battery_len(): number;
  ngp_wasm_load_battery(pointer: number, length: number): number;
}

/**
 * High-level Beetle NGP WASM wrapper.
 * Returned frame and audio views are valid until the next frame or ABI call;
 * Snapshots and battery saves return independent copies.
 */
export class NgpCore {
  private readonly options: NgpCoreOptions;
  private wasm: NgpWasmExports | null = null;
  private frameBuffer = new Uint8Array(NGP_SCREEN_WIDTH * NGP_SCREEN_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  private width = NGP_SCREEN_WIDTH;
  private height = NGP_SCREEN_HEIGHT;
  private audioSampleRate = 44_100;
  private frameNumber = 0;
  private system: NgpSystem = 'unknown';
  private loaded = false;

  constructor(options: NgpCoreOptions) {
    this.options = options;
  }

  /** Instantiate and initialize Beetle NGP; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createNgpWasmImports());
    this.wasm = instance.exports as unknown as NgpWasmExports;
    this.verifyExports();
    // Emscripten standalone WASM must run static constructors before calling core exports.
    this.wasm._initialize?.();
    this.wasm.ngp_wasm_init();
    this.resetRuntimeState('unknown');
    this.options.onStage?.('wasm-ready');
  }

  /** Load a `.ngp` / `.ngc` ROM from memory; system type is detected from the ROM header. */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) {
      throw new NgpCoreError('INVALID_ROM', 'NGP ROM is empty');
    }
    const wasm = this.requireWasm();
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new NgpCoreError('ROM_LOAD_FAILED', 'NGP ROM memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const status = wasm.ngp_wasm_load_rom(pointer, rom.byteLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.INVALID_ROM ? 'INVALID_ROM' : 'ROM_LOAD_FAILED';
        throw new NgpCoreError(code, `NGP failed to load ROM: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    const system = this.readSystem();
    this.resetRuntimeState(system);
    this.loaded = true;
    this.options.onStage?.('rom-ready');
  }

  /** Reset the current ROM while keeping the WASM instance. */
  reset(): void {
    const wasm = this.requireWasm();
    const status = wasm.ngp_wasm_reset();
    if (status !== STATUS.OK) {
      throw new NgpCoreError('RESET_FAILED', `NGP reset failed: ${status}`);
    }
    this.frameNumber = 0;
  }

  /**
   * Run one logical frame; input mask uses `NGP_INPUT` bit order.
   * Returned frame and audio views are overwritten next frame.
   */
  runFrame(inputMask: number): NgpFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NgpCoreError('NOT_LOADED', 'NGP ROM is not loaded');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.ngp_wasm_set_player_buttons(inputMask & 0xff);
    const status = wasm.ngp_wasm_run_frame();
    if (status !== STATUS.OK) {
      throw new NgpCoreError('FRAME_FAILED', `NGP frame failed: ${status}`);
    }

    const framePointer = wasm.ngp_wasm_framebuffer_ptr();
    const frameLength = wasm.ngp_wasm_framebuffer_len();
    const width = wasm.ngp_wasm_framebuffer_width();
    const height = wasm.ngp_wasm_framebuffer_height();
    if (
      width !== NGP_SCREEN_WIDTH
      || height !== NGP_SCREEN_HEIGHT
      || frameLength !== width * height * BYTES_PER_PIXEL
      || !framePointer
    ) {
      throw new NgpCoreError(
        'FRAME_FAILED',
        `NGP invalid framebuffer: ${width}x${height} pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.width = width;
    this.height = height;
    this.frameBuffer = new Uint8Array(wasm.memory.buffer, framePointer, frameLength);

    const audioPointer = wasm.ngp_wasm_audio_ptr();
    const audioLength = wasm.ngp_wasm_audio_len();
    this.audioSamples = audioPointer && audioLength > 0
      ? new Int16Array(wasm.memory.buffer, audioPointer, audioLength)
      : new Int16Array(0);
    this.audioSampleRate = wasm.ngp_wasm_audio_sample_rate();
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
    return { width: this.width, height: this.height };
  }

  /** Return the current frame PCM sample rate and channel count. */
  getAudioFormat(): { sampleRate: number; channels: number } {
    return { sampleRate: this.audioSampleRate, channels: AUDIO_CHANNELS };
  }

  /** Return the system type of the loaded ROM. */
  getSystem(): NgpSystem {
    return this.system;
  }

  /** Return the currently scheduled emulated frame rate. */
  getFrameRate(): number {
    return NGP_FRAME_RATE;
  }

  /** Generate an independent snapshot copy; throws if no ROM is loaded or the core rejects serialization. */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NgpCoreError('NOT_LOADED', 'NGP ROM is not loaded');
    const status = wasm.ngp_wasm_capture_state();
    if (status !== STATUS.OK) {
      throw new NgpCoreError('STATE_UNAVAILABLE', `NGP snapshot capture failed：${status}`);
    }
    const pointer = wasm.ngp_wasm_state_ptr();
    const length = wasm.ngp_wasm_state_len();
    if (!pointer || length === 0) {
      throw new NgpCoreError('STATE_UNAVAILABLE', 'NGP snapshot is empty');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Restore a snapshot; a failure does not leave half-restored state. */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new NgpCoreError('STATE_RESTORE_FAILED', 'NGP snapshot is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NgpCoreError('NOT_LOADED', 'NGP ROM is not loaded');
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) {
      throw new NgpCoreError('STATE_RESTORE_FAILED', 'NGP snapshot memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const status = wasm.ngp_wasm_restore_state(pointer, state.byteLength);
      if (status !== STATUS.OK) {
        throw new NgpCoreError('STATE_RESTORE_FAILED', `NGP failed to restore snapshot: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.frameNumber = 0;
  }

  /** Return a Flash battery save copy; returns `null` when no save data exists yet. */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const status = wasm.ngp_wasm_capture_battery();
    if (status !== STATUS.OK) {
      throw new NgpCoreError('STATE_UNAVAILABLE', `NGP failed to capture battery save: ${status}`);
    }
    const pointer = wasm.ngp_wasm_battery_ptr();
    const length = wasm.ngp_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write a Flash battery save to the current game; requires a valid Beetle NGP flash header. */
  loadBatterySave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new NgpCoreError('BATTERY_RESTORE_FAILED', 'NGP battery data is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NgpCoreError('NOT_LOADED', 'NGP ROM is not loaded');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new NgpCoreError('BATTERY_RESTORE_FAILED', 'NGP battery memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.ngp_wasm_load_battery(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new NgpCoreError('BATTERY_RESTORE_FAILED', `NGP battery restore failed: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Free the Beetle NGP game and runtime; safe to call repeatedly. */
  dispose(): void {
    try {
      this.wasm?.ngp_wasm_dispose();
    } catch {
      this.wasm = null;
    }
    this.wasm = null;
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('disposed');
  }

  private readSystem(): NgpSystem {
    const wasm = this.requireWasm();
    switch (wasm.ngp_wasm_system_type()) {
      case NGP_SYSTEM_TYPE.NGP: return 'ngp';
      case NGP_SYSTEM_TYPE.NGPC: return 'ngpc';
      default: return 'unknown';
    }
  }

  private resetRuntimeState(system: NgpSystem): void {
    this.system = system;
    this.frameNumber = 0;
    this.width = NGP_SCREEN_WIDTH;
    this.height = NGP_SCREEN_HEIGHT;
    this.audioSampleRate = 44_100;
    this.audioSamples = new Int16Array(0);
    this.frameBuffer = new Uint8Array(this.width * this.height * BYTES_PER_PIXEL);
  }

  private requireWasm(): NgpWasmExports {
    if (!this.wasm) throw new NgpCoreError('NOT_INITIALIZED', 'NGP WASM is not initialized');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new NgpCoreError('ABI_MISSING', 'NGP ABI is missing readable memory');
    }
    const required: Array<keyof NgpWasmExports> = [
      'malloc',
      'free',
      'ngp_wasm_init',
      'ngp_wasm_dispose',
      'ngp_wasm_load_rom',
      'ngp_wasm_reset',
      'ngp_wasm_set_player_buttons',
      'ngp_wasm_run_frame',
      'ngp_wasm_framebuffer_ptr',
      'ngp_wasm_framebuffer_len',
      'ngp_wasm_framebuffer_width',
      'ngp_wasm_framebuffer_height',
      'ngp_wasm_audio_ptr',
      'ngp_wasm_audio_len',
      'ngp_wasm_audio_sample_rate',
      'ngp_wasm_audio_channels',
      'ngp_wasm_system_type',
      'ngp_wasm_capture_state',
      'ngp_wasm_state_ptr',
      'ngp_wasm_state_len',
      'ngp_wasm_restore_state',
      'ngp_wasm_capture_battery',
      'ngp_wasm_battery_ptr',
      'ngp_wasm_battery_len',
      'ngp_wasm_load_battery',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new NgpCoreError('ABI_MISSING', `NGP ABI is missing exports: ${missing.join(', ')}`);
    }
  }
}

export interface NgpWasmImportOptions {
  /** Written by `clock_time_get` for WASI structs; filled in by the host after instantiation. */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** Host clock (milliseconds); defaults to Date.now. */
  now?: () => number;
}

/**
 * Host stubs required by Emscripten standalone WASM.
 * These stubs only satisfy the Beetle NGP subset without filesystem, dynamic linking or threads.
 */
export function createNgpWasmImports(
  options: NgpWasmImportOptions = {},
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
        throw new Error('NGP WASM assertion failed');
      },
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
 * Instantiate Beetle NGP from binary for Web, Node tests and custom hosts.
 */
export async function instantiateNgpWasm(
  binary: BufferSource,
  imports?: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  let memory: WebAssembly.Memory | null = null;
  const resolvedImports = imports ?? createNgpWasmImports({
    getMemory: () => memory,
  });
  const result = await WebAssembly.instantiate(binary, resolvedImports);
  const instance = result.instance;
  const candidate = instance.exports.memory as WebAssembly.Memory | undefined;
  if (candidate && candidate.buffer) memory = candidate;
  return instance;
}

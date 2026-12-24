/**
 * Module responsibility: provide a host-agnostic PocketSNES (snes9x2002) WebAssembly runtime
 * independent of Cocos, WeChat, DOM or Node APIs. The host only injects the
 * WASM instantiate factory; this module handles Super Nintendo ROMs, input,
 * RGBA frames, PCM audio, savestates, SRAM saves, cheat ABI and region info.
 * Only one thread may drive `runFrame` after instantiation.
 */

/** Project input bit order: A0 B1 SELECT2 START3 UP4 DOWN5 LEFT6 RIGHT7 L8 R9 X10 Y11. */
export const SNES_INPUT = {
  A: 1 << 0,
  B: 1 << 1,
  SELECT: 1 << 2,
  START: 1 << 3,
  UP: 1 << 4,
  DOWN: 1 << 5,
  LEFT: 1 << 6,
  RIGHT: 1 << 7,
  L: 1 << 8,
  R: 1 << 9,
  X: 1 << 10,
  Y: 1 << 11,
} as const;

export type SnesInputButton = keyof typeof SNES_INPUT;

export const SNES_DEFAULT_WIDTH = 256;
export const SNES_DEFAULT_HEIGHT = 224;
export const SNES_MAX_WIDTH = 256;
export const SNES_MAX_HEIGHT = 239;
export const SNES_FRAME_RATE_NTSC = (3579545 * 6) / (228 * 6 * 262);
export const SNES_FRAME_RATE_PAL = (3579545 * 6) / (228 * 6 * 312);
export const SNES_REGION = {
  UNKNOWN: 0,
  NTSC: 1,
  PAL: 2,
} as const;
export type SnesRegion = 'unknown' | 'ntsc' | 'pal';

/** Cheat ABI version; matches WASM exports when `supportsCheats()` is true. */
export const SNES_CHEAT_ABI_VERSION = 1;
/** Maximum entries accepted by one `applyCheats` call. */
export const SNES_CHEAT_ENTRY_LIMIT = 256;

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
const DEFAULT_AUDIO_SAMPLE_RATE = 32_040;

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
  CHEAT_UNAVAILABLE: 12,
  CHEAT_APPLY_FAILED: 13,
} as const;

export type SnesWasmInstanceFactory = (
  imports: WebAssembly.Imports,
) => Promise<WebAssembly.Instance>;

export type SnesStage =
  | 'wasm-instantiating'
  | 'wasm-ready'
  | 'rom-loading'
  | 'rom-ready'
  | 'disposed';

export interface SnesCoreOptions {
  /** Host-provided instantiate function; WeChat can use `WXWebAssembly.instantiate`. */
  instantiate: SnesWasmInstanceFactory;
  /** Optional stage callback for diagnostics only; must not change core state. */
  onStage?: (stage: SnesStage) => void;
}

export interface SnesCheatEntry {
  /** Game Genie / Action Replay code text; multiple codes may be joined with `+`. */
  code: string;
  /** Whether the entry is enabled; defaults to `true`. */
  enabled?: boolean;
}

export interface SnesFrameResult {
  frameNumber: number;
  videoUpdated: boolean;
  width: number;
  height: number;
  audioFrameCount: number;
  audioSampleRate: number;
  audioChannels: number;
  timingMs: number;
  region: SnesRegion;
}

export type SnesCoreErrorCode =
  | 'NOT_INITIALIZED'
  | 'INVALID_ROM'
  | 'ABI_MISSING'
  | 'ROM_LOAD_FAILED'
  | 'FRAME_FAILED'
  | 'STATE_UNAVAILABLE'
  | 'STATE_RESTORE_FAILED'
  | 'BATTERY_RESTORE_FAILED'
  | 'RTC_RESTORE_FAILED'
  | 'RESET_FAILED'
  | 'NOT_LOADED'
  | 'INVALID_ARGUMENT'
  | 'CHEAT_UNAVAILABLE'
  | 'CHEAT_APPLY_FAILED';

export class SnesCoreError extends Error {
  readonly code: SnesCoreErrorCode;

  constructor(code: SnesCoreErrorCode, message: string) {
    super(message);
    this.name = 'SnesCoreError';
    this.code = code;
  }
}

interface SnesWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  snes_wasm_init(): void;
  snes_wasm_dispose(): void;
  snes_wasm_load_rom(pointer: number, length: number): number;
  snes_wasm_reset(): number;
  snes_wasm_set_player_buttons(port: number, mask: number): void;
  snes_wasm_run_frame(): number;
  snes_wasm_framebuffer_ptr(): number;
  snes_wasm_framebuffer_len(): number;
  snes_wasm_framebuffer_width(): number;
  snes_wasm_framebuffer_height(): number;
  snes_wasm_audio_ptr(): number;
  snes_wasm_audio_len(): number;
  snes_wasm_audio_sample_rate(): number;
  snes_wasm_audio_channels(): number;
  snes_wasm_region(): number;
  snes_wasm_frame_rate_micro(): number;
  snes_wasm_capture_state(): number;
  snes_wasm_state_ptr(): number;
  snes_wasm_state_len(): number;
  snes_wasm_restore_state(pointer: number, length: number): number;
  snes_wasm_battery_ptr(): number;
  snes_wasm_battery_len(): number;
  snes_wasm_load_battery(pointer: number, length: number): number;
  snes_wasm_rtc_ptr(): number;
  snes_wasm_rtc_len(): number;
  snes_wasm_load_rtc(pointer: number, length: number): number;
  snes_wasm_cheat_abi_version?(): number;
  snes_wasm_cheats_apply?(pointer: number, length: number): number;
  snes_wasm_cheats_clear?(): void;
}

/**
 * High-level PocketSNES (snes9x2002) WASM wrapper.
 * Frame and audio views are invalidated by the next `runFrame`; video size
 * may change per frame (224 or 239 lines with overscan). Snapshot and battery
 * saves return independent copies; RTC save queries return `null`.
 */
export class SnesCore {
  private readonly options: SnesCoreOptions;
  private wasm: SnesWasmExports | null = null;
  private frameBuffer = new Uint8Array(SNES_DEFAULT_WIDTH * SNES_DEFAULT_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  /** 缓存 WASM 内存视图，避免逐帧重复创建 TypedArray 包装对象。 */
  private frameViewPointer = 0;
  private frameViewLength = 0;
  private audioViewPointer = 0;
  private audioViewLength = 0;
  private width = SNES_DEFAULT_WIDTH;
  private height = SNES_DEFAULT_HEIGHT;
  private audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  private region: SnesRegion = 'unknown';
  private frameNumber = 0;
  private loaded = false;

  constructor(options: SnesCoreOptions) {
    this.options = options;
  }

  /** Instantiate and initialize PocketSNES; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createSnesWasmImports());
    this.wasm = instance.exports as unknown as SnesWasmExports;
    this.verifyExports();
    this.wasm._initialize?.();
    this.wasm.snes_wasm_init();
    this.resetRuntimeState();
    this.options.onStage?.('wasm-ready');
  }

  /** Load an in-memory `.sfc` / `.smc` ROM (512-byte copier headers are handled by the core). */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) {
      throw new SnesCoreError('INVALID_ROM', 'SNES ROM is empty');
    }
    const wasm = this.requireWasm();
    this.loaded = false;
    this.resetRuntimeState();
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new SnesCoreError('ROM_LOAD_FAILED', 'SNES ROM memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const status = wasm.snes_wasm_load_rom(pointer, rom.byteLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.INVALID_ROM ? 'INVALID_ROM' : 'ROM_LOAD_FAILED';
        throw new SnesCoreError(code, `SNES failed to load ROM: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.region = this.readRegion();
    this.audioSampleRate = this.readSampleRate();
    this.loaded = true;
    this.options.onStage?.('rom-ready');
  }

  /** Reset the current ROM while keeping the WASM instance. */
  reset(): void {
    const wasm = this.requireWasm();
    const status = wasm.snes_wasm_reset();
    if (status !== STATUS.OK) {
      throw new SnesCoreError('RESET_FAILED', `SNES reset failed: ${status}`);
    }
    this.frameNumber = 0;
  }

  /**
   * Run one logical frame; supports P1/P2 input masks (`SNES_INPUT` bit order).
   * Returned width/height may change between frames.
   */
  runFrame(inputMask: number, player2Mask = 0): SnesFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.snes_wasm_set_player_buttons(0, inputMask & 0xfff);
    wasm.snes_wasm_set_player_buttons(1, player2Mask & 0xfff);
    const status = wasm.snes_wasm_run_frame();
    if (status !== STATUS.OK) {
      throw new SnesCoreError('FRAME_FAILED', `SNES frame failed: ${status}`);
    }

    const framePointer = wasm.snes_wasm_framebuffer_ptr();
    const frameLength = wasm.snes_wasm_framebuffer_len();
    const width = wasm.snes_wasm_framebuffer_width();
    const height = wasm.snes_wasm_framebuffer_height();
    if (
      width <= 0
      || height <= 0
      || width > SNES_MAX_WIDTH
      || height > SNES_MAX_HEIGHT
      || frameLength !== width * height * BYTES_PER_PIXEL
      || !framePointer
    ) {
      throw new SnesCoreError(
        'FRAME_FAILED',
        `SNES invalid framebuffer: ${width}x${height} pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.width = width;
    this.height = height;
    this.updateFrameView(wasm.memory.buffer, framePointer, frameLength);

    const audioPointer = wasm.snes_wasm_audio_ptr();
    const audioLength = wasm.snes_wasm_audio_len();
    this.updateAudioView(wasm.memory.buffer, audioPointer, audioLength);
    this.audioSampleRate = wasm.snes_wasm_audio_sample_rate() || this.audioSampleRate;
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
      region: this.region,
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

  /** Return the region detected for the loaded ROM. */
  getRegion(): SnesRegion {
    return this.region;
  }

  /** Return the emulated frame rate for the current region. */
  getFrameRate(): number {
    if (this.wasm) {
      const micro = this.wasm.snes_wasm_frame_rate_micro();
      if (micro > 0) return micro / 1_000_000;
    }
    return this.region === 'pal' ? SNES_FRAME_RATE_PAL : SNES_FRAME_RATE_NTSC;
  }

  /** Generate an independent snapshot copy; throws if no ROM is loaded or serialization fails. */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const status = wasm.snes_wasm_capture_state();
    if (status !== STATUS.OK) {
      throw new SnesCoreError('STATE_UNAVAILABLE', `SNES snapshot capture failed: ${status}`);
    }
    const pointer = wasm.snes_wasm_state_ptr();
    const length = wasm.snes_wasm_state_len();
    if (!pointer || length === 0) {
      throw new SnesCoreError('STATE_UNAVAILABLE', 'SNES snapshot is empty');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Restore a snapshot; a failure does not leave half-restored state. */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new SnesCoreError('STATE_RESTORE_FAILED', 'SNES snapshot is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) {
      throw new SnesCoreError('STATE_RESTORE_FAILED', 'SNES snapshot memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const status = wasm.snes_wasm_restore_state(pointer, state.byteLength);
      if (status !== STATUS.OK) {
        throw new SnesCoreError('STATE_RESTORE_FAILED', `SNES failed to restore snapshot: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.frameNumber = 0;
  }

  /** Return an SRAM battery save copy; games without SRAM return `null`. */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const pointer = wasm.snes_wasm_battery_ptr();
    const length = wasm.snes_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write SRAM battery save data; length must exactly match the core-declared size. */
  loadBatterySave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new SnesCoreError('BATTERY_RESTORE_FAILED', 'SNES battery data is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new SnesCoreError('BATTERY_RESTORE_FAILED', 'SNES battery memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.snes_wasm_load_battery(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new SnesCoreError('BATTERY_RESTORE_FAILED', `SNES battery restore failed: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Return an RTC save copy; PocketSNES does not expose RTC memory, so this returns `null`. */
  getRtcSave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const pointer = wasm.snes_wasm_rtc_ptr();
    const length = wasm.snes_wasm_rtc_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write RTC save data; unsupported by the PocketSNES core and throws `RTC_RESTORE_FAILED`. */
  loadRtcSave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new SnesCoreError('RTC_RESTORE_FAILED', 'SNES RTC data is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new SnesCoreError('RTC_RESTORE_FAILED', 'SNES RTC memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.snes_wasm_load_rtc(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new SnesCoreError('RTC_RESTORE_FAILED', `SNES RTC restore failed: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Whether the current WASM exports full cheat ABI v1; legacy binaries return `false`. */
  supportsCheats(): boolean {
    const wasm = this.wasm;
    if (!wasm) return false;
    if (
      typeof wasm.snes_wasm_cheat_abi_version !== 'function'
      || typeof wasm.snes_wasm_cheats_apply !== 'function'
      || typeof wasm.snes_wasm_cheats_clear !== 'function'
    ) {
      return false;
    }
    return wasm.snes_wasm_cheat_abi_version() >= SNES_CHEAT_ABI_VERSION;
  }

  /**
   * Atomically replace the native PocketSNES cheat list.
   * All entries are validated before the active list is touched; invalid
   * entries throw `CHEAT_APPLY_FAILED` and leave existing cheats untouched.
   */
  applyCheats(entries: readonly SnesCheatEntry[]): void {
    const wasm = this.wasm;
    const apply = wasm?.snes_wasm_cheats_apply;
    if (!wasm || typeof apply !== 'function' || !this.supportsCheats()) {
      throw new SnesCoreError('CHEAT_UNAVAILABLE', 'SNES ABI does not support cheats');
    }
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    if (!Array.isArray(entries)) {
      throw new SnesCoreError('CHEAT_APPLY_FAILED', 'SNES cheat list must be an array');
    }
    if (entries.length > SNES_CHEAT_ENTRY_LIMIT) {
      throw new SnesCoreError(
        'CHEAT_APPLY_FAILED',
        `SNES too many cheat entries: ${entries.length} > ${SNES_CHEAT_ENTRY_LIMIT}`,
      );
    }
    if (entries.length === 0) {
      this.clearCheats();
      return;
    }

    const encoder = new TextEncoder();
    const encoded: Array<{ enabled: boolean; bytes: Uint8Array }> = [];
    let totalLength = 0;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || typeof entry.code !== 'string') {
        throw new SnesCoreError('CHEAT_APPLY_FAILED', 'SNES cheat entry format is invalid');
      }
      const enabled = entry.enabled === undefined ? true : entry.enabled;
      if (typeof enabled !== 'boolean') {
        throw new SnesCoreError('CHEAT_APPLY_FAILED', 'SNES cheat enabled flag must be a boolean');
      }
      const bytes = encoder.encode(entry.code);
      if (bytes.length === 0 || bytes.length > 0xffff) {
        throw new SnesCoreError('CHEAT_APPLY_FAILED', 'SNES cheat code is empty or too long');
      }
      if (bytes.includes(0)) {
        throw new SnesCoreError('CHEAT_APPLY_FAILED', 'SNES cheat code contains a null byte');
      }
      encoded.push({ enabled, bytes });
      totalLength += 3 + bytes.length;
    }

    const pointer = wasm.malloc(totalLength);
    if (!pointer) {
      throw new SnesCoreError('CHEAT_APPLY_FAILED', 'SNES cheat memory allocation failed');
    }
    try {
      const view = new Uint8Array(wasm.memory.buffer, pointer, totalLength);
      let offset = 0;
      for (const item of encoded) {
        view[offset] = item.enabled ? 1 : 0;
        view[offset + 1] = item.bytes.length & 0xff;
        view[offset + 2] = (item.bytes.length >> 8) & 0xff;
        view.set(item.bytes, offset + 3);
        offset += 3 + item.bytes.length;
      }
      const status = apply(pointer, totalLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.CHEAT_UNAVAILABLE ? 'CHEAT_UNAVAILABLE' : 'CHEAT_APPLY_FAILED';
        throw new SnesCoreError(code, `SNES failed to apply cheats: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Clear the native PocketSNES cheat list. */
  clearCheats(): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.snes_wasm_cheats_clear !== 'function') return;
    wasm.snes_wasm_cheats_clear();
  }

  /** Free the PocketSNES runtime; safe to call repeatedly. */
  dispose(): void {
    try {
      this.wasm?.snes_wasm_dispose();
    } catch {
      this.wasm = null;
    }
    this.wasm = null;
    this.loaded = false;
    this.resetRuntimeState();
    this.options.onStage?.('disposed');
  }

  private readRegion(): SnesRegion {
    const wasm = this.requireWasm();
    switch (wasm.snes_wasm_region()) {
      case SNES_REGION.NTSC: return 'ntsc';
      case SNES_REGION.PAL: return 'pal';
      default: return 'unknown';
    }
  }

  private readSampleRate(): number {
    const wasm = this.requireWasm();
    const rate = wasm.snes_wasm_audio_sample_rate();
    return rate > 0 ? rate : DEFAULT_AUDIO_SAMPLE_RATE;
  }

  /** 仅当指针、长度或 WASM 内存变化时重建帧缓冲视图。 */
  private updateFrameView(memory: ArrayBuffer, pointer: number, length: number): void {
    if (
      this.frameBuffer.buffer === memory
      && this.frameViewPointer === pointer
      && this.frameViewLength === length
    ) return;
    this.frameViewPointer = pointer;
    this.frameViewLength = length;
    this.frameBuffer = new Uint8Array(memory, pointer, length);
  }

  /** 仅当音频缓冲指针、长度或 WASM 内存变化时重建 PCM 视图。 */
  private updateAudioView(memory: ArrayBuffer, pointer: number, length: number): void {
    if (!pointer || length <= 0) {
      if (this.audioSamples.length !== 0) this.audioSamples = new Int16Array(0);
      this.audioViewPointer = 0;
      this.audioViewLength = 0;
      return;
    }
    if (
      this.audioSamples.buffer === memory
      && this.audioViewPointer === pointer
      && this.audioViewLength === length
    ) return;
    this.audioViewPointer = pointer;
    this.audioViewLength = length;
    this.audioSamples = new Int16Array(memory, pointer, length);
  }

  private resetRuntimeState(): void {
    this.region = 'unknown';
    this.frameNumber = 0;
    this.width = SNES_DEFAULT_WIDTH;
    this.height = SNES_DEFAULT_HEIGHT;
    this.audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
    this.audioSamples = new Int16Array(0);
    this.frameBuffer = new Uint8Array(this.width * this.height * BYTES_PER_PIXEL);
    this.frameViewPointer = 0;
    this.frameViewLength = 0;
    this.audioViewPointer = 0;
    this.audioViewLength = 0;
  }

  private requireWasm(): SnesWasmExports {
    if (!this.wasm) throw new SnesCoreError('NOT_INITIALIZED', 'SNES WASM is not initialized');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new SnesCoreError('ABI_MISSING', 'SNES ABI is missing readable memory');
    }
    const required: Array<keyof SnesWasmExports> = [
      'malloc',
      'free',
      'snes_wasm_init',
      'snes_wasm_dispose',
      'snes_wasm_load_rom',
      'snes_wasm_reset',
      'snes_wasm_set_player_buttons',
      'snes_wasm_run_frame',
      'snes_wasm_framebuffer_ptr',
      'snes_wasm_framebuffer_len',
      'snes_wasm_framebuffer_width',
      'snes_wasm_framebuffer_height',
      'snes_wasm_audio_ptr',
      'snes_wasm_audio_len',
      'snes_wasm_audio_sample_rate',
      'snes_wasm_audio_channels',
      'snes_wasm_region',
      'snes_wasm_frame_rate_micro',
      'snes_wasm_capture_state',
      'snes_wasm_state_ptr',
      'snes_wasm_state_len',
      'snes_wasm_restore_state',
      'snes_wasm_battery_ptr',
      'snes_wasm_battery_len',
      'snes_wasm_load_battery',
      'snes_wasm_rtc_ptr',
      'snes_wasm_rtc_len',
      'snes_wasm_load_rtc',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new SnesCoreError('ABI_MISSING', `SNES ABI is missing exports: ${missing.join(', ')}`);
    }
  }
}

export interface SnesWasmImportOptions {
  /** Used by `clock_time_get` and stdio stubs to access WASI structs; filled in by the host after instantiation. */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** Host clock in milliseconds; defaults to Date.now. */
  now?: () => number;
}

/**
 * Host stubs required by Emscripten standalone WASM.
 * These stubs only satisfy the PocketSNES subset without filesystem, dynamic linking or threads.
 */
export function createSnesWasmImports(
  options: SnesWasmImportOptions = {},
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
  const fdWrite = (
    _fd: number,
    iovs: number,
    iovsLength: number,
    writtenPointer: number,
  ): number => {
    const memory = getMemory();
    if (!memory) return 8;
    try {
      const view = new DataView(memory.buffer);
      let total = 0;
      for (let i = 0; i < iovsLength; i += 1) {
        total += view.getUint32(iovs + i * 8 + 4, true);
      }
      if (writtenPointer) view.setUint32(writtenPointer, total, true);
      return 0;
    } catch {
      return 8;
    }
  };
  const writeZeroU32 = (pointer: number): number => {
    const memory = getMemory();
    if (!memory || !pointer) return 0;
    try {
      new DataView(memory.buffer).setUint32(pointer, 0, true);
    } catch {
      return 8;
    }
    return 0;
  };
  const fdRead = (
    _fd: number,
    _iovs: number,
    _length: number,
    resultPointer: number,
  ): number => writeZeroU32(resultPointer);
  const environSizesGet = (countPointer: number, sizePointer: number): number => {
    const a = writeZeroU32(countPointer);
    if (a !== 0) return a;
    return writeZeroU32(sizePointer);
  };
  return {
    env: {
      emscripten_notify_memory_growth: noop,
      __assert_fail: (): never => {
        throw new Error('SNES WASM assertion failed');
      },
      __syscall_ftruncate64: (): number => 0,
      __syscall_fadvise64: (): number => 0,
      __syscall_unlinkat: (): number => 0,
      __syscall_rmdir: (): number => 0,
      __syscall_renameat: (): number => 0,
      __syscall_getdents64: (): number => 0,
      __syscall_fchmodat2: (): number => 0,
    },
    wasi_snapshot_preview1: {
      fd_write: fdWrite,
      fd_read: fdRead,
      fd_close: (): number => 0,
      fd_seek: (): number => 0,
      fd_fdstat_get: (): number => 0,
      fd_prestat_get: (): number => 0,
      fd_prestat_dir_name: (): number => 0,
      environ_sizes_get: environSizesGet,
      environ_get: (): number => 0,
      clock_time_get: clockTimeGet,
      random_get: (): number => 0,
      proc_exit: noop,
    },
  };
}

/**
 * Instantiate PocketSNES from binary for Web, Node tests and custom hosts.
 */
export async function instantiateSnesWasm(
  binary: BufferSource,
  imports?: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  let memory: WebAssembly.Memory | null = null;
  const resolvedImports = imports ?? createSnesWasmImports({
    getMemory: () => memory,
  });
  const result = await WebAssembly.instantiate(binary, resolvedImports);
  const instance = result.instance;
  const candidate = instance.exports.memory as WebAssembly.Memory | undefined;
  if (candidate && candidate.buffer) memory = candidate;
  return instance;
}

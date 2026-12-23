/**
 * Module responsibility: provide a melonDS WASM runtime independent of Cocos, WeChat or Node.
 * The host only injects the WASM instantiate factory; this module handles NDS ROMs, dual-screen RGBA frames,
 * Input, touch, audio, snapshots, battery saves, BIOS/Firmware and AR cheat ABI.
 * Only one thread may drive `runFrame` after instantiation.
 */

/** Project input bit order: low 10 bits match MGBA_INPUT; NDS adds X/Y. */
export const NDS_INPUT = {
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

export type NdsInputButton = keyof typeof NDS_INPUT;

export const NDS_SCREEN_WIDTH = 256;
export const NDS_SCREEN_HEIGHT = 192;
/** Combined framebuffer: top screen rows 0..191, bottom screen rows 192..383. */
export const NDS_FRAMEBUFFER_HEIGHT = NDS_SCREEN_HEIGHT * 2;
/** NDS refresh rate ~ 59.8261 fps (67.027964MHz / 1,120,380 cycles). */
export const NDS_FRAME_RATE = 67_027_964 / 1_120_380;
export const NDS_SYSTEM_TYPE = {
  UNKNOWN: 0,
  NDS: 1,
} as const;
export type NdsSystem = 'unknown' | 'nds';

/** Cheat ABI version; matches WASM exports when `supportsCheats()` is true. */
export const NDS_CHEAT_ABI_VERSION = 1;
/** Maximum entries accepted by one `applyCheats` call. */
export const NDS_CHEAT_ENTRY_LIMIT = 256;

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
const DEFAULT_AUDIO_SAMPLE_RATE = 48_000;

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
  CHEAT_UNAVAILABLE: 12,
  CHEAT_APPLY_FAILED: 13,
} as const;

export type NdsWasmInstanceFactory = (
  imports: WebAssembly.Imports,
) => Promise<WebAssembly.Instance>;

export type NdsStage =
  | 'wasm-instantiating'
  | 'wasm-ready'
  | 'bios-loading'
  | 'rom-loading'
  | 'rom-ready'
  | 'disposed';

export interface NdsCoreOptions {
  /** Host-provided instantiate function; WeChat can use `WXWebAssembly.instantiate`. */
  instantiate: NdsWasmInstanceFactory;
  /** Optional stage callback for diagnostics only; must not change core state. */
  onStage?: (stage: NdsStage) => void;
}

export interface NdsBios {
  /** ARM9 BIOS; must be exactly 4096 bytes. */
  arm9?: Uint8Array;
  /** ARM7 BIOS; must be exactly 16384 bytes. */
  arm7?: Uint8Array;
  /** Firmware image; when omitted melonDS-generated firmware is used. */
  firmware?: Uint8Array;
}

export interface NdsCheatEntry {
  /** melonDS AR code text, one `XXXXXXXX YYYYYYYY` per line; multi-line codes use newlines. */
  code: string;
  /** Whether the entry is enabled; defaults to `true`. */
  enabled?: boolean;
}

export interface NdsFrameResult {
  frameNumber: number;
  videoUpdated: boolean;
  width: number;
  height: number;
  audioFrameCount: number;
  audioSampleRate: number;
  audioChannels: number;
  timingMs: number;
  system: NdsSystem;
}

export type NdsCoreErrorCode =
  | 'NOT_INITIALIZED'
  | 'INVALID_ROM'
  | 'ABI_MISSING'
  | 'ROM_LOAD_FAILED'
  | 'FRAME_FAILED'
  | 'STATE_UNAVAILABLE'
  | 'STATE_RESTORE_FAILED'
  | 'BATTERY_RESTORE_FAILED'
  | 'RESET_FAILED'
  | 'BIOS_LOAD_FAILED'
  | 'INVALID_ARGUMENT'
  | 'NOT_LOADED'
  | 'CHEAT_UNAVAILABLE'
  | 'CHEAT_APPLY_FAILED';

export class NdsCoreError extends Error {
  readonly code: NdsCoreErrorCode;

  constructor(code: NdsCoreErrorCode, message: string) {
    super(message);
    this.name = 'NdsCoreError';
    this.code = code;
  }
}

interface NdsWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  nds_wasm_init(): void;
  nds_wasm_dispose(): void;
  nds_wasm_load_bios(
    arm9: number,
    arm9Length: number,
    arm7: number,
    arm7Length: number,
    firmware: number,
    firmwareLength: number,
  ): number;
  nds_wasm_set_datetime(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
    second: number,
  ): number;
  nds_wasm_load_rom(pointer: number, length: number): number;
  nds_wasm_reset(): number;
  nds_wasm_set_player_buttons(mask: number): void;
  nds_wasm_set_touch(x: number, y: number, pressed: number): void;
  nds_wasm_set_lid_closed(closed: number): void;
  nds_wasm_run_frame(): number;
  nds_wasm_framebuffer_ptr(): number;
  nds_wasm_framebuffer_len(): number;
  nds_wasm_framebuffer_width(): number;
  nds_wasm_framebuffer_height(): number;
  nds_wasm_audio_ptr(): number;
  nds_wasm_audio_len(): number;
  nds_wasm_audio_sample_rate(): number;
  nds_wasm_audio_channels(): number;
  nds_wasm_system_type(): number;
  nds_wasm_capture_state(): number;
  nds_wasm_state_ptr(): number;
  nds_wasm_state_len(): number;
  nds_wasm_restore_state(pointer: number, length: number): number;
  nds_wasm_battery_ptr(): number;
  nds_wasm_battery_len(): number;
  nds_wasm_load_battery(pointer: number, length: number): number;
  nds_wasm_cheat_abi_version?(): number;
  nds_wasm_cheats_apply?(pointer: number, length: number): number;
  nds_wasm_cheats_clear?(): void;
}

/**
 * High-level melonDS WASM wrapper.
 * Returned frame and audio views are valid until the next frame or ABI call;
 * Snapshots, battery saves and BIOS arguments are owned by the caller as independent copies.
 */
export class NdsCore {
  private readonly options: NdsCoreOptions;
  private wasm: NdsWasmExports | null = null;
  private frameBuffer = new Uint8Array(NDS_SCREEN_WIDTH * NDS_FRAMEBUFFER_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  private width = NDS_SCREEN_WIDTH;
  private height = NDS_FRAMEBUFFER_HEIGHT;
  private audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  private frameNumber = 0;
  private system: NdsSystem = 'unknown';
  private loaded = false;
  private datetimeSet = false;

  constructor(options: NdsCoreOptions) {
    this.options = options;
  }

  /** Instantiate and initialize melonDS; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createNdsWasmImports());
    this.wasm = instance.exports as unknown as NdsWasmExports;
    this.verifyExports();
    // Emscripten standalone WASM must run static constructors before calling core exports.
    this.wasm._initialize?.();
    this.wasm.nds_wasm_init();
    this.resetRuntimeState('unknown');
    this.options.onStage?.('wasm-ready');
  }

  /**
   * Optional: load external ARM9/ARM7 BIOS or firmware.
   * When omitted, melonDS uses built-in FreeBIOS and generated firmware. Must be called before `loadRom`.
   */
  loadBios(bios: NdsBios): void {
    if (!bios || typeof bios !== 'object') {
      throw new NdsCoreError('INVALID_ARGUMENT', 'NDS BIOS argument is invalid');
    }
    const wasm = this.requireWasm();
    this.options.onStage?.('bios-loading');
    const allocated: number[] = [];
    const allocCopy = (bytes?: Uint8Array): [number, number] => {
      if (!bytes) return [0, 0];
      if (bytes.byteLength === 0) return [0, 0];
      const pointer = wasm.malloc(bytes.byteLength);
      if (!pointer) throw new NdsCoreError('BIOS_LOAD_FAILED', 'NDS BIOS memory allocation failed');
      allocated.push(pointer);
      new Uint8Array(wasm.memory.buffer, pointer, bytes.byteLength).set(bytes);
      return [pointer, bytes.byteLength];
    };
    try {
      const [p9, l9] = allocCopy(bios.arm9);
      const [p7, l7] = allocCopy(bios.arm7);
      const [pf, lf] = allocCopy(bios.firmware);
      const status = wasm.nds_wasm_load_bios(p9, l9, p7, l7, pf, lf);
      if (status !== STATUS.OK) {
        if (status === STATUS.INVALID_ARGUMENT) {
          throw new NdsCoreError('INVALID_ARGUMENT', `NDS BIOS size is invalid: ${status}`);
        }
        throw new NdsCoreError('BIOS_LOAD_FAILED', `NDS failed to load BIOS: ${status}`);
      }
    } finally {
      for (const pointer of allocated) wasm.free(pointer);
    }
  }

  /** Set emulator RTC time; uses host time at `loadRom` if not set explicitly. */
  setDateTime(date: Date): void {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      throw new NdsCoreError('INVALID_ARGUMENT', 'NDS date/time is invalid');
    }
    const wasm = this.requireWasm();
    const status = wasm.nds_wasm_set_datetime(
      date.getFullYear(),
      date.getMonth() + 1,
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds(),
    );
    if (status !== STATUS.OK) {
      throw new NdsCoreError('INVALID_ARGUMENT', `NDS failed to set date/time: ${status}`);
    }
    this.datetimeSet = true;
  }

  /** Load a `.nds` ROM from memory; system type is detected from the ROM header. */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) {
      throw new NdsCoreError('INVALID_ROM', 'NDS ROM is empty');
    }
    const wasm = this.requireWasm();
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new NdsCoreError('ROM_LOAD_FAILED', 'NDS ROM memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const status = wasm.nds_wasm_load_rom(pointer, rom.byteLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.INVALID_ROM ? 'INVALID_ROM' : 'ROM_LOAD_FAILED';
        throw new NdsCoreError(code, `NDS failed to load ROM: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    if (!this.datetimeSet) {
      const now = new Date();
      wasm.nds_wasm_set_datetime(
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
        now.getHours(),
        now.getMinutes(),
        now.getSeconds(),
      );
    }
    const system = this.readSystem();
    this.resetRuntimeState(system);
    this.loaded = true;
    this.options.onStage?.('rom-ready');
  }

  /** Reset the current ROM while keeping the WASM instance. */
  reset(): void {
    const wasm = this.requireWasm();
    const status = wasm.nds_wasm_reset();
    if (status !== STATUS.OK) {
      throw new NdsCoreError('RESET_FAILED', `NDS reset failed: ${status}`);
    }
    this.frameNumber = 0;
  }

  /**
   * Set bottom-screen touch state in 0..255 x 0..191; takes effect next frame.
   */
  setTouch(x: number, y: number, pressed: boolean): void {
    const wasm = this.requireWasm();
    wasm.nds_wasm_set_touch(x | 0, y | 0, pressed ? 1 : 0);
  }

  /** Set the lid-closed (sleep) state. */
  setLidClosed(closed: boolean): void {
    const wasm = this.requireWasm();
    wasm.nds_wasm_set_lid_closed(closed ? 1 : 0);
  }

  /**
   * Run one logical frame; input mask uses `NDS_INPUT` bit order.
   * Returned frame and audio views are overwritten next frame.
   */
  runFrame(inputMask: number): NdsFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NdsCoreError('NOT_LOADED', 'NDS ROM is not loaded');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.nds_wasm_set_player_buttons(inputMask & 0xfff);
    const status = wasm.nds_wasm_run_frame();
    if (status !== STATUS.OK) {
      throw new NdsCoreError('FRAME_FAILED', `NDS frame failed: ${status}`);
    }

    const framePointer = wasm.nds_wasm_framebuffer_ptr();
    const frameLength = wasm.nds_wasm_framebuffer_len();
    const width = wasm.nds_wasm_framebuffer_width();
    const height = wasm.nds_wasm_framebuffer_height();
    if (
      width <= 0
      || height <= 0
      || width !== NDS_SCREEN_WIDTH
      || height !== NDS_FRAMEBUFFER_HEIGHT
      || frameLength !== width * height * BYTES_PER_PIXEL
      || !framePointer
    ) {
      throw new NdsCoreError(
        'FRAME_FAILED',
        `NDS invalid framebuffer: ${width}x${height} pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.width = width;
    this.height = height;
    this.frameBuffer = new Uint8Array(wasm.memory.buffer, framePointer, frameLength);

    const audioPointer = wasm.nds_wasm_audio_ptr();
    const audioLength = wasm.nds_wasm_audio_len();
    this.audioSamples = audioPointer && audioLength > 0
      ? new Int16Array(wasm.memory.buffer, audioPointer, audioLength)
      : new Int16Array(0);
    this.audioSampleRate = wasm.nds_wasm_audio_sample_rate();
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

  /** Return the latest combined RGBA8888 framebuffer; invalidated after the next `runFrame`. */
  getFrameBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** Return the top or bottom screen RGBA8888 view; invalidated after the next `runFrame`. */
  getScreenBuffer(screen: 'top' | 'bottom'): Uint8Array {
    const offsetY = screen === 'bottom' ? NDS_SCREEN_HEIGHT : 0;
    const offset = offsetY * NDS_SCREEN_WIDTH * BYTES_PER_PIXEL;
    const length = NDS_SCREEN_HEIGHT * NDS_SCREEN_WIDTH * BYTES_PER_PIXEL;
    return this.frameBuffer.subarray(offset, offset + length);
  }

  /** Return the top or bottom screen rectangle within the combined framebuffer. */
  getScreenRect(screen: 'top' | 'bottom'): { x: number; y: number; width: number; height: number } {
    return {
      x: 0,
      y: screen === 'bottom' ? NDS_SCREEN_HEIGHT : 0,
      width: NDS_SCREEN_WIDTH,
      height: NDS_SCREEN_HEIGHT,
    };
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
  getSystem(): NdsSystem {
    return this.system;
  }

  /** Return the currently scheduled frame rate (~59.8261fps). */
  getFrameRate(): number {
    return NDS_FRAME_RATE;
  }

  /** Generate an independent snapshot copy; throws if no ROM is loaded or the core rejects serialization. */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NdsCoreError('NOT_LOADED', 'NDS ROM is not loaded');
    const status = wasm.nds_wasm_capture_state();
    if (status !== STATUS.OK) {
      throw new NdsCoreError('STATE_UNAVAILABLE', `NDS snapshot capture failed：${status}`);
    }
    const pointer = wasm.nds_wasm_state_ptr();
    const length = wasm.nds_wasm_state_len();
    if (!pointer || length === 0) {
      throw new NdsCoreError('STATE_UNAVAILABLE', 'NDS snapshot is empty');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Restore a snapshot; a failure does not leave half-restored state. */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new NdsCoreError('STATE_RESTORE_FAILED', 'NDS snapshot is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NdsCoreError('NOT_LOADED', 'NDS ROM is not loaded');
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) {
      throw new NdsCoreError('STATE_RESTORE_FAILED', 'NDS snapshot memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const status = wasm.nds_wasm_restore_state(pointer, state.byteLength);
      if (status !== STATUS.OK) {
        throw new NdsCoreError('STATE_RESTORE_FAILED', `NDS failed to restore snapshot: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.frameNumber = 0;
  }

  /** Return a battery RAM copy; games without battery saves return `null`. */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const pointer = wasm.nds_wasm_battery_ptr();
    const length = wasm.nds_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write battery RAM to the current game; length must exactly match the core-declared save size. */
  loadBatterySave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new NdsCoreError('BATTERY_RESTORE_FAILED', 'NDS battery data is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new NdsCoreError('NOT_LOADED', 'NDS ROM is not loaded');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new NdsCoreError('BATTERY_RESTORE_FAILED', 'NDS battery memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.nds_wasm_load_battery(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new NdsCoreError('BATTERY_RESTORE_FAILED', `NDS battery restore failed: ${status}`);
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
      typeof wasm.nds_wasm_cheat_abi_version !== 'function'
      || typeof wasm.nds_wasm_cheats_apply !== 'function'
      || typeof wasm.nds_wasm_cheats_clear !== 'function'
    ) {
      return false;
    }
    return wasm.nds_wasm_cheat_abi_version() >= NDS_CHEAT_ABI_VERSION;
  }

  /**
   * Replace the native melonDS AR cheat list.
   * All entries are validated and parsed before replacing the active list; invalid entries, unloaded ROM or missing ABI throw,
   * and leaves the currently active cheats untouched.
   */
  applyCheats(entries: readonly NdsCheatEntry[]): void {
    const wasm = this.wasm;
    const apply = wasm?.nds_wasm_cheats_apply;
    if (!wasm || typeof apply !== 'function' || !this.supportsCheats()) {
      throw new NdsCoreError('CHEAT_UNAVAILABLE', 'NDS ABI does not support cheats');
    }
    if (!this.loaded) throw new NdsCoreError('NOT_LOADED', 'NDS ROM is not loaded');
    if (!Array.isArray(entries)) {
      throw new NdsCoreError('CHEAT_APPLY_FAILED', 'NDS cheat list must be an array');
    }
    if (entries.length > NDS_CHEAT_ENTRY_LIMIT) {
      throw new NdsCoreError(
        'CHEAT_APPLY_FAILED',
        `NDS too many cheat entries: ${entries.length} > ${NDS_CHEAT_ENTRY_LIMIT}`,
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
        throw new NdsCoreError('CHEAT_APPLY_FAILED', 'NDS cheat entry format is invalid');
      }
      const enabled = entry.enabled === undefined ? true : entry.enabled;
      if (typeof enabled !== 'boolean') {
        throw new NdsCoreError('CHEAT_APPLY_FAILED', 'NDS cheat enabled flag must be a boolean');
      }
      const bytes = encoder.encode(entry.code);
      if (bytes.length === 0 || bytes.length > 0xffff) {
        throw new NdsCoreError('CHEAT_APPLY_FAILED', 'NDS cheat code is empty or too long');
      }
      if (bytes.includes(0)) {
        throw new NdsCoreError('CHEAT_APPLY_FAILED', 'NDS cheat code contains a null byte');
      }
      encoded.push({ enabled, bytes });
      totalLength += 3 + bytes.length;
    }

    const pointer = wasm.malloc(totalLength);
    if (!pointer) {
      throw new NdsCoreError('CHEAT_APPLY_FAILED', 'NDS cheat memory allocation failed');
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
        throw new NdsCoreError(code, `NDS failed to apply cheats: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Clear the native melonDS cheat list. */
  clearCheats(): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.nds_wasm_cheats_clear !== 'function') return;
    wasm.nds_wasm_cheats_clear();
  }

  /** Free the melonDS game and runtime; safe to call repeatedly. */
  dispose(): void {
    try {
      this.wasm?.nds_wasm_dispose();
    } catch {
      // Even a dead WASM object must release JS references to avoid holding large memory objects.
    }
    this.wasm = null;
    this.loaded = false;
    this.datetimeSet = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('disposed');
  }

  private readSystem(): NdsSystem {
    const wasm = this.requireWasm();
    return wasm.nds_wasm_system_type() === NDS_SYSTEM_TYPE.NDS ? 'nds' : 'unknown';
  }

  private resetRuntimeState(system: NdsSystem): void {
    this.system = system;
    this.frameNumber = 0;
    this.audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
    this.audioSamples = new Int16Array(0);
    this.width = NDS_SCREEN_WIDTH;
    this.height = NDS_FRAMEBUFFER_HEIGHT;
    this.frameBuffer = new Uint8Array(this.width * this.height * BYTES_PER_PIXEL);
  }

  private requireWasm(): NdsWasmExports {
    if (!this.wasm) throw new NdsCoreError('NOT_INITIALIZED', 'NDS WASM is not initialized');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new NdsCoreError('ABI_MISSING', 'NDS ABI is missing readable memory');
    }
    const required: Array<keyof NdsWasmExports> = [
      'malloc',
      'free',
      'nds_wasm_init',
      'nds_wasm_dispose',
      'nds_wasm_load_bios',
      'nds_wasm_set_datetime',
      'nds_wasm_load_rom',
      'nds_wasm_reset',
      'nds_wasm_set_player_buttons',
      'nds_wasm_set_touch',
      'nds_wasm_set_lid_closed',
      'nds_wasm_run_frame',
      'nds_wasm_framebuffer_ptr',
      'nds_wasm_framebuffer_len',
      'nds_wasm_framebuffer_width',
      'nds_wasm_framebuffer_height',
      'nds_wasm_audio_ptr',
      'nds_wasm_audio_len',
      'nds_wasm_audio_sample_rate',
      'nds_wasm_audio_channels',
      'nds_wasm_system_type',
      'nds_wasm_capture_state',
      'nds_wasm_state_ptr',
      'nds_wasm_state_len',
      'nds_wasm_restore_state',
      'nds_wasm_battery_ptr',
      'nds_wasm_battery_len',
      'nds_wasm_load_battery',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new NdsCoreError('ABI_MISSING', `NDS ABI is missing exports: ${missing.join(', ')}`);
    }
  }
}

export interface NdsWasmImportOptions {
  /** Written by `clock_time_get` for WASI structs; filled in by the host after instantiation. */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** Host clock (milliseconds); defaults to Date.now. */
  now?: () => number;
}

/**
 * Host stubs required by Emscripten standalone WASM.
 * These stubs only satisfy the melonDS subset without filesystem, dynamic linking or threads.
 */
export function createNdsWasmImports(
  options: NdsWasmImportOptions = {},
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
        throw new Error('NDS WASM assertion failed');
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
 * Instantiate melonDS from binary for Web, Node tests and custom hosts.
 * Default imports bind `clock_time_get` to the new instance memory automatically.
 */
export async function instantiateNdsWasm(
  binary: BufferSource,
  imports?: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  let memory: WebAssembly.Memory | null = null;
  const resolvedImports = imports ?? createNdsWasmImports({
    getMemory: () => memory,
  });
  const result = await WebAssembly.instantiate(binary, resolvedImports);
  const instance = result.instance;
  const candidate = instance.exports.memory as WebAssembly.Memory | undefined;
  if (candidate && candidate.buffer) memory = candidate;
  return instance;
}

/**
 * Module responsibility: provide an FCEUX Libretro WASM runtime independent of Cocos, WeChat or Node.
 * The host only injects the WASM instantiate factory; this module handles ROMs, input, RGBA frames, PCM, snapshots and
 * battery RAM ABI. Only one thread may drive `runFrame` after instantiation.
 */

/** Project NES input bit order; matches NES_BUTTON in the main project. */
export const FCEUX_INPUT = {
  A: 1 << 0,
  B: 1 << 1,
  SELECT: 1 << 2,
  START: 1 << 3,
  UP: 1 << 4,
  DOWN: 1 << 5,
  LEFT: 1 << 6,
  RIGHT: 1 << 7,
} as const;

export type FceuxInputButton = keyof typeof FCEUX_INPUT;

/** Default FCEUX WASM video size; actual size comes from each frame's ABI return. */
export const FCEUX_DEFAULT_WIDTH = 256;
export const FCEUX_DEFAULT_HEIGHT = 240;
/** Mappers enabled in FCEUX 2.7.0 `bmap`; final compatibility depends on actual ROM loading. */
export const FCEUX_SUPPORTED_MAPPERS: readonly number[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
  12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24,
  25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  37, 38, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49,
  50, 51, 52, 53, 57, 58, 59, 60, 61, 62, 64, 65,
  66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77,
  78, 79, 80, 82, 83, 85, 86, 87, 88, 89, 90, 91,
  92, 93, 94, 95, 96, 97, 99, 101, 103, 105, 106, 107,
  108, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121,
  123, 125, 132, 133, 134, 136, 137, 138, 139, 140, 141, 142,
  143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154,
  155, 156, 157, 159, 160, 162, 163, 164, 165, 166, 167, 168,
  170, 171, 172, 173, 174, 175, 176, 177, 178, 180, 181, 183,
  184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195,
  196, 197, 198, 199, 200, 201, 202, 203, 204, 205, 206, 207,
  208, 209, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219,
  220, 221, 222, 225, 226, 227, 228, 229, 230, 231, 232, 233,
  234, 235, 238, 240, 241, 242, 243, 244, 245, 246, 249, 250,
  252, 253, 254, 255, 256, 257, 258, 259, 260, 261, 268, 361,
  366, 342, 354, 406, 413, 470, 547,
];

export const FCEUX_STATE_VERSION = 'fceux-libretro-state-v1';
/** Cheat ABI version; matches WASM exports when `supportsCheats()` is true. */
export const FCEUX_CHEAT_ABI_VERSION = 1;
/** Maximum native entries accepted by one `applyCheats` call. */
export const FCEUX_CHEAT_ENTRY_LIMIT = 256;
/** Maximum players exposed by the 4-player input ABI (P1-P4 joypad masks). */
export const FCEUX_MAX_PLAYERS = 4;

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
const INTERNAL_RAM_SIZE = 0x800;
const CHEAT_ENTRY_BYTES = 8;

export type FceuxWasmInstanceFactory = (
  imports: WebAssembly.Imports,
) => Promise<WebAssembly.Instance>;

export type FceuxStage =
  | 'wasm-instantiating'
  | 'wasm-ready'
  | 'rom-loading'
  | 'rom-ready'
  | 'disposed';

export interface FceuxCoreOptions {
  /** Host-provided instantiate function; WeChat can use `WXWebAssembly.instantiate`. */
  instantiate: FceuxWasmInstanceFactory;
  /** Optional stage callback for diagnostics only; must not change core state. */
  onStage?: (stage: FceuxStage) => void;
}

export interface FceuxCheatEntry {
  /** NES CPU address `0x0000`–`0xFFFF`. */
  address: number;
  /** Byte value to replace or write, `0x00`–`0xFF`. */
  value: number;
  /** Read-replacement compare value `0x00`–`0xFF`; `-1` means unconditional. Defaults to `-1`. */
  compare?: number;
  /**
   * FCEUX native type: `0` writes RAM every frame (zero-page freeze), `1` is read replacement.
   * When omitted, zero-page addresses use `0` and other addresses use `1`.
   */
  mode?: 0 | 1;
  /** Whether the entry is enabled; defaults to `true`. */
  enabled?: boolean;
}

export interface FceuxFrameResult {
  frameNumber: number;
  videoUpdated: boolean;
  width: number;
  height: number;
  audioFrameCount: number;
  audioSampleRate: number;
  audioChannels: number;
  timingMs: number;
}

export type FceuxCoreErrorCode =
  | 'NOT_INITIALIZED'
  | 'INVALID_ROM'
  | 'ABI_MISSING'
  | 'ROM_LOAD_FAILED'
  | 'FRAME_FAILED'
  | 'STATE_UNAVAILABLE'
  | 'STATE_RESTORE_FAILED'
  | 'BATTERY_RESTORE_FAILED'
  | 'RESET_FAILED'
  | 'CHEAT_UNAVAILABLE'
  | 'CHEAT_APPLY_FAILED';

/** Core error with a stable code so hosts can distinguish ABI, ROM and state restore failures. */
export class FceuxCoreError extends Error {
  readonly code: FceuxCoreErrorCode;

  constructor(code: FceuxCoreErrorCode, message: string) {
    super(message);
    this.name = 'FceuxCoreError';
    this.code = code;
  }
}

interface FceuxWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  fceux_wasm_init(): void;
  fceux_wasm_reset(): number;
  fceux_wasm_load_rom(pointer: number, length: number): number;
  fceux_wasm_set_buttons(mask: number): void;
  fceux_wasm_set_player_buttons(port: number, mask: number): void;
  fceux_wasm_run_frame(): number;
  fceux_wasm_framebuffer_ptr(): number;
  fceux_wasm_framebuffer_len(): number;
  fceux_wasm_framebuffer_width(): number;
  fceux_wasm_framebuffer_height(): number;
  fceux_wasm_audio_ptr(): number;
  fceux_wasm_audio_len(): number;
  fceux_wasm_audio_sample_rate(): number;
  fceux_wasm_audio_channels(): number;
  fceux_wasm_capture_state(): number;
  fceux_wasm_state_ptr(): number;
  fceux_wasm_state_len(): number;
  fceux_wasm_restore_state(pointer: number, length: number): number;
  fceux_wasm_battery_ptr(): number;
  fceux_wasm_battery_len(): number;
  fceux_wasm_load_battery(pointer: number, length: number): number;
  fceux_wasm_dispose(): void;
  /** 4-player input ABI is an optional extension: legacy binaries only accept ports 0/1. */
  fceux_wasm_max_players?(): number;
  fceux_wasm_four_player_enabled?(): number;
  fceux_wasm_set_four_player?(enabled: number): void;
  /** Cheat ABI is an optional extension: legacy 1.0.0 binaries do not export these functions. */
  fceux_wasm_cheat_abi_version?(): number;
  fceux_wasm_cheats_apply?(pointer: number, count: number): number;
  fceux_wasm_cheats_clear?(): void;
  fceux_wasm_read_ram?(address: number): number;
  fceux_wasm_write_ram?(address: number, value: number): number;
}

/**
 * High-level FCEUX WASM wrapper.
 * All returned frame, audio and battery views are valid only until the next frame or ABI call;
 * Snapshot API copies data so callers can keep it long-term.
 */
export class FceuxCore {
  private readonly options: FceuxCoreOptions;
  private wasm: FceuxWasmExports | null = null;
  private frameBuffer = new Uint8Array(FCEUX_DEFAULT_WIDTH * FCEUX_DEFAULT_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  private width = FCEUX_DEFAULT_WIDTH;
  private height = FCEUX_DEFAULT_HEIGHT;
  private audioSampleRate = 44_100;
  private frameNumber = 0;

  constructor(options: FceuxCoreOptions) {
    this.options = options;
  }

  /** Instantiate and initialize FCEUX; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createFceuxWasmImports());
    this.wasm = instance.exports as unknown as FceuxWasmExports;
    this.verifyExports();
    // Emscripten standalone WASM must run static constructors before calling core exports.
    this.wasm._initialize?.();
    this.wasm.fceux_wasm_init();
    this.resetRuntimeState();
    this.options.onStage?.('wasm-ready');
  }

  /**
   * Load a `.nes` ROM from memory.
   * Only callable after `initialize()`; failed loads never leave half-loaded state.
   */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) throw new FceuxCoreError('INVALID_ROM', 'FCEUX ROM is empty');
    const wasm = this.requireWasm();
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new FceuxCoreError('ROM_LOAD_FAILED', 'FCEUX ROM memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const result = wasm.fceux_wasm_load_rom(pointer, rom.byteLength);
      if (result !== 0) {
        throw new FceuxCoreError('ROM_LOAD_FAILED', `FCEUX failed to load ROM: ${result}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.resetRuntimeState();
    this.options.onStage?.('rom-ready');
  }

  /** Reset the current ROM while keeping the WASM instance. */
  reset(): void {
    const wasm = this.requireWasm();
    const result = wasm.fceux_wasm_reset();
    if (result !== 0) throw new FceuxCoreError('RESET_FAILED', `FCEUX reset failed: ${result}`);
    this.resetRuntimeState();
  }

  /**
   * Run one logical frame.
   * Player masks use `FCEUX_INPUT` bit order; ports 2/3 are only read when the ROM/force enables 4 players.
   * Legacy binaries ignore ports 2/3. Frame and audio views are overwritten next frame.
   */
  runFrame(
    inputMask: number,
    player2Mask = 0,
    player3Mask = 0,
    player4Mask = 0,
  ): FceuxFrameResult {
    const wasm = this.requireWasm();
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.fceux_wasm_set_player_buttons(0, inputMask & 0xff);
    wasm.fceux_wasm_set_player_buttons(1, player2Mask & 0xff);
    wasm.fceux_wasm_set_player_buttons(2, player3Mask & 0xff);
    wasm.fceux_wasm_set_player_buttons(3, player4Mask & 0xff);
    const result = wasm.fceux_wasm_run_frame();
    if (result !== 0) throw new FceuxCoreError('FRAME_FAILED', `FCEUX frame failed: ${result}`);

    const framePointer = wasm.fceux_wasm_framebuffer_ptr();
    const frameLength = wasm.fceux_wasm_framebuffer_len();
    this.width = wasm.fceux_wasm_framebuffer_width();
    this.height = wasm.fceux_wasm_framebuffer_height();
    const expectedFrameBytes = this.width * this.height * BYTES_PER_PIXEL;
    if (!framePointer || frameLength !== expectedFrameBytes) {
      throw new FceuxCoreError(
        'FRAME_FAILED',
        `FCEUX invalid framebuffer: pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.frameBuffer = new Uint8Array(wasm.memory.buffer, framePointer, frameLength);

    const audioPointer = wasm.fceux_wasm_audio_ptr();
    const audioLength = wasm.fceux_wasm_audio_len();
    this.audioSamples = audioPointer && audioLength > 0
      ? new Int16Array(wasm.memory.buffer, audioPointer, audioLength)
      : new Int16Array(0);
    this.audioSampleRate = wasm.fceux_wasm_audio_sample_rate();
    this.frameNumber += 1;
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      frameNumber: this.frameNumber,
      videoUpdated: true,
      width: this.width,
      height: this.height,
      audioFrameCount: this.audioSamples.length / AUDIO_CHANNELS,
      audioSampleRate: this.audioSampleRate,
      audioChannels: AUDIO_CHANNELS,
      timingMs: ended - started,
    };
  }

  /** Return the latest RGBA framebuffer; invalidated after the next `runFrame`. */
  getFrameBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** Return the latest interleaved stereo PCM; invalidated after the next `runFrame`. */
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

  /** Generate an independent snapshot copy; throws if no ROM is loaded or the core rejects serialization. */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    const length = wasm.fceux_wasm_capture_state();
    const pointer = wasm.fceux_wasm_state_ptr();
    if (!pointer || length === 0) {
      throw new FceuxCoreError('STATE_UNAVAILABLE', 'FCEUX snapshot capture failed');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Restore a snapshot; FCEUX itself guarantees state is not restored on failure. */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new FceuxCoreError('STATE_RESTORE_FAILED', 'FCEUX snapshot is empty');
    }
    const wasm = this.requireWasm();
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) throw new FceuxCoreError('STATE_RESTORE_FAILED', 'FCEUX snapshot memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const result = wasm.fceux_wasm_restore_state(pointer, state.byteLength);
      if (result !== 0) {
        throw new FceuxCoreError('STATE_RESTORE_FAILED', `FCEUX failed to restore snapshot: ${result}`);
      }
      this.frameNumber = 0;
    } finally {
      wasm.free(pointer);
    }
  }

  /** Return a battery RAM copy; games without battery saves return `null`. */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    const pointer = wasm.fceux_wasm_battery_ptr();
    const length = wasm.fceux_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write battery RAM to the current game; length must exactly match the core-declared save capacity. */
  loadBatterySave(data: Uint8Array): void {
    const wasm = this.requireWasm();
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) throw new FceuxCoreError('BATTERY_RESTORE_FAILED', 'FCEUX battery memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const result = wasm.fceux_wasm_load_battery(pointer, data.byteLength);
      if (result !== 0) {
        throw new FceuxCoreError('BATTERY_RESTORE_FAILED', `FCEUX battery restore failed: ${result}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** Whether the current WASM exports the 4-player input ABI; legacy binaries return `false`. */
  supportsFourPlayers(): boolean {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.fceux_wasm_max_players !== 'function') return false;
    return wasm.fceux_wasm_max_players() >= FCEUX_MAX_PLAYERS;
  }

  /** Whether the loaded ROM currently reads ports 2/3 (auto-detected adapter or forced). */
  isFourPlayerEnabled(): boolean {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.fceux_wasm_four_player_enabled !== 'function') return false;
    return wasm.fceux_wasm_four_player_enabled() === 1;
  }

  /** Force NES Four Score on/off for the loaded ROM; legacy binaries ignore the call. */
  setFourPlayerEnabled(enabled: boolean): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.fceux_wasm_set_four_player !== 'function') return;
    wasm.fceux_wasm_set_four_player(enabled ? 1 : 0);
  }

  /** Whether the current WASM exports full cheat ABI v1; legacy binaries return `false`. */
  supportsCheats(): boolean {
    const wasm = this.wasm;
    if (!wasm) return false;
    if (
      typeof wasm.fceux_wasm_cheat_abi_version !== 'function'
      || typeof wasm.fceux_wasm_cheats_apply !== 'function'
      || typeof wasm.fceux_wasm_cheats_clear !== 'function'
      || typeof wasm.fceux_wasm_read_ram !== 'function'
      || typeof wasm.fceux_wasm_write_ram !== 'function'
    ) {
      return false;
    }
    return wasm.fceux_wasm_cheat_abi_version() >= FCEUX_CHEAT_ABI_VERSION;
  }

  /**
   * Atomically replace the native FCEUX cheat list.
   * All entries are validated before writing to WASM; invalid entries, unloaded ROM or missing ABI throw,
   * and never leaves half of the rules applied.
   */
  applyCheats(entries: readonly FceuxCheatEntry[]): void {
    const wasm = this.wasm;
    const apply = wasm?.fceux_wasm_cheats_apply;
    if (!wasm || typeof apply !== 'function' || !this.supportsCheats()) {
      throw new FceuxCoreError('CHEAT_UNAVAILABLE', 'FCEUX ABI does not support cheats');
    }
    if (!Array.isArray(entries)) {
      throw new FceuxCoreError('CHEAT_APPLY_FAILED', 'FCEUX cheat list must be an array');
    }
    if (entries.length > FCEUX_CHEAT_ENTRY_LIMIT) {
      throw new FceuxCoreError(
        'CHEAT_APPLY_FAILED',
        `FCEUX too many cheat entries: ${entries.length} > ${FCEUX_CHEAT_ENTRY_LIMIT}`,
      );
    }
    const normalized: Array<{
      address: number;
      value: number;
      enabled: boolean;
      compare: number;
      mode: 0 | 1;
    }> = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', 'FCEUX cheat entry format is invalid');
      }
      if (!isIntegerInRange(entry.address, 0, 0xffff)) {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', `FCEUX invalid cheat address: ${entry.address}`);
      }
      if (!isIntegerInRange(entry.value, 0, 0xff)) {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', `FCEUX invalid cheat value: ${entry.value}`);
      }
      const compare = entry.compare === undefined ? -1 : entry.compare;
      if (!isIntegerInRange(compare, -1, 0xff)) {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', `FCEUX invalid cheat compare value: ${compare}`);
      }
      const mode = entry.mode === undefined ? (entry.address < 0x100 ? 0 : 1) : entry.mode;
      if (mode !== 0 && mode !== 1) {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', `FCEUX invalid cheat mode: ${mode}`);
      }
      const enabled = entry.enabled === undefined ? true : entry.enabled;
      if (typeof enabled !== 'boolean') {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', 'FCEUX cheat enabled flag must be a boolean');
      }
      normalized.push({ address: entry.address, value: entry.value, enabled, compare, mode });
    }

    const byteLength = normalized.length * CHEAT_ENTRY_BYTES;
    const pointer = byteLength > 0 ? wasm.malloc(byteLength) : 0;
    if (byteLength > 0 && !pointer) {
      throw new FceuxCoreError('CHEAT_APPLY_FAILED', 'FCEUX cheat memory allocation failed');
    }
    try {
      if (byteLength > 0) {
        const view = new DataView(wasm.memory.buffer, pointer, byteLength);
        normalized.forEach((entry, index) => {
          const offset = index * CHEAT_ENTRY_BYTES;
          view.setUint16(offset, entry.address, true);
          view.setUint8(offset + 2, entry.value);
          view.setUint8(offset + 3, entry.enabled ? 1 : 0);
          view.setInt16(offset + 4, entry.compare, true);
          view.setUint8(offset + 6, entry.mode);
          view.setUint8(offset + 7, 0);
        });
      }
      const result = apply(pointer, normalized.length);
      if (result !== 0) {
        throw new FceuxCoreError('CHEAT_APPLY_FAILED', `FCEUX failed to apply cheats: ${result}`);
      }
    } finally {
      if (pointer) wasm.free(pointer);
    }
  }

  /** Clear the native FCEUX cheat list; no-op on legacy binaries or when uninitialized. */
  clearCheats(): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.fceux_wasm_cheats_clear !== 'function') return;
    wasm.fceux_wasm_cheats_clear();
  }

  /** Read NES internal 2KB RAM directly; returns `-1` on out-of-range, unloaded ROM or legacy binary. */
  readRam(address: number): number {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.fceux_wasm_read_ram !== 'function') return -1;
    if (!isIntegerInRange(address, 0, INTERNAL_RAM_SIZE - 1)) return -1;
    const value = wasm.fceux_wasm_read_ram(address);
    return isIntegerInRange(value, 0, 0xff) ? value : -1;
  }

  /** Write NES internal 2KB RAM directly; returns `false` on out-of-range, unloaded ROM, legacy binary or invalid value. */
  writeRam(address: number, value: number): boolean {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.fceux_wasm_write_ram !== 'function') return false;
    if (!isIntegerInRange(address, 0, INTERNAL_RAM_SIZE - 1)) return false;
    if (!isIntegerInRange(value, 0, 0xff)) return false;
    return wasm.fceux_wasm_write_ram(address, value) === 1;
  }

  /** Free the FCEUX game and Libretro runtime; safe to call repeatedly. */
  dispose(): void {
    try {
      this.wasm?.fceux_wasm_dispose();
    } catch {
      // Even a dead WASM object must release JS references to avoid holding large memory objects.
    }
    this.wasm = null;
    this.resetRuntimeState();
    this.options.onStage?.('disposed');
  }

  private resetRuntimeState(): void {
    this.frameNumber = 0;
    this.width = FCEUX_DEFAULT_WIDTH;
    this.height = FCEUX_DEFAULT_HEIGHT;
    this.frameBuffer = new Uint8Array(this.width * this.height * BYTES_PER_PIXEL);
    this.audioSamples = new Int16Array(0);
    this.audioSampleRate = 44_100;
  }

  private requireWasm(): FceuxWasmExports {
    if (!this.wasm) throw new FceuxCoreError('NOT_INITIALIZED', 'FCEUX WASM is not initialized');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new FceuxCoreError('ABI_MISSING', 'FCEUX ABI is missing readable memory');
    }
    const required: Array<keyof FceuxWasmExports> = [
      'malloc',
      'free',
      'fceux_wasm_init',
      'fceux_wasm_reset',
      'fceux_wasm_load_rom',
      'fceux_wasm_set_buttons',
      'fceux_wasm_set_player_buttons',
      'fceux_wasm_run_frame',
      'fceux_wasm_framebuffer_ptr',
      'fceux_wasm_framebuffer_len',
      'fceux_wasm_framebuffer_width',
      'fceux_wasm_framebuffer_height',
      'fceux_wasm_audio_ptr',
      'fceux_wasm_audio_len',
      'fceux_wasm_audio_sample_rate',
      'fceux_wasm_audio_channels',
      'fceux_wasm_capture_state',
      'fceux_wasm_state_ptr',
      'fceux_wasm_state_len',
      'fceux_wasm_restore_state',
      'fceux_wasm_battery_ptr',
      'fceux_wasm_battery_len',
      'fceux_wasm_load_battery',
      'fceux_wasm_dispose',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new FceuxCoreError('ABI_MISSING', `FCEUX ABI is missing exports: ${missing.join(', ')}`);
    }
  }
}

/** Strict integer range check used to validate cheat and RAM ABI inputs. */
function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Host stubs required by Emscripten standalone WASM.
 * These stubs only satisfy the FCEUX subset without filesystem, clock or terminal; callers must not replace them with side-effecting implementations.
 */
export function createFceuxWasmImports(): WebAssembly.Imports {
  const noop = (): void => {};
  return {
    env: {
      emscripten_notify_memory_growth: noop,
      __assert_fail: (): never => {
        throw new Error('FCEUX WASM assertion failed');
      },
      __syscall_ftruncate64: (): number => 0,
      __syscall_unlinkat: (): number => 0,
      __syscall_rmdir: (): number => 0,
      __syscall_renameat: (): number => 0,
    },
    wasi_snapshot_preview1: {
      fd_write: (): number => 0,
      fd_close: (): number => 0,
      fd_seek: (): number => 0,
      fd_read: (): number => 0,
      fd_fdstat_get: (): number => 0,
      fd_prestat_get: (): number => 0,
      fd_prestat_dir_name: (): number => 0,
      environ_sizes_get: (): number => 0,
      environ_get: (): number => 0,
      clock_time_get: (): number => 0,
      random_get: (): number => 0,
      proc_exit: noop,
    },
  };
}

/** Instantiate FCEUX from binary for Web, Node tests and custom hosts. */
export async function instantiateFceuxWasm(
  binary: BufferSource,
  imports: WebAssembly.Imports = createFceuxWasmImports(),
): Promise<WebAssembly.Instance> {
  const result = await WebAssembly.instantiate(binary, imports);
  return result.instance;
}

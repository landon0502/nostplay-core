/**
 * Module responsibility: provide an mGBA WASM runtime independent of Cocos, WeChat or Node.
 * The host only injects the WASM instantiate factory; this module handles GBA/GB/GBC ROMs, input, RGB565 frames,
 * PCM, snapshots, battery saves, BIOS and cheat ABI. Only one thread may drive it after instantiation.
 */

/** Project input bit order; low 8 bits match FCEUX_INPUT, GBA adds L/R. */
export const MGBA_INPUT = {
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
} as const;

export type MgbaInputButton = keyof typeof MGBA_INPUT;

export const MGBA_GBA_WIDTH = 240;
export const MGBA_GBA_HEIGHT = 160;
export const MGBA_GB_WIDTH = 160;
export const MGBA_GB_HEIGHT = 144;
/** Shared GBA/GB frame rate: 4.194304MHz / 70224 cycles, about 59.7275fps. */
export const MGBA_FRAME_RATE = 4_194_304 / 70_224;
export const MGBA_SYSTEM_TYPE = {
  UNKNOWN: 0,
  GBA: 1,
  GB: 2,
  GBC: 3,
} as const;
export type MgbaSystem = 'unknown' | 'gba' | 'gb' | 'gbc';

/** Cheat ABI version; matches WASM exports when `supportsCheats()` is true. */
export const MGBA_CHEAT_ABI_VERSION = 1;
/** Maximum entries accepted by one `applyCheats` call. */
export const MGBA_CHEAT_ENTRY_LIMIT = 256;

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 2;
const EMPTY_AUDIO = new Int16Array(0);
const MAX_VIDEO_WIDTH = 256;
const MAX_VIDEO_HEIGHT = 224;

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

export type MgbaWasmInstanceFactory = (
  imports: WebAssembly.Imports,
) => Promise<WebAssembly.Instance>;

export type MgbaStage =
  | 'wasm-instantiating'
  | 'wasm-ready'
  | 'bios-loading'
  | 'rom-loading'
  | 'rom-ready'
  | 'disposed';

export interface MgbaCoreOptions {
  /** Host-provided instantiate function; WeChat can use `WXWebAssembly.instantiate`. */
  instantiate: MgbaWasmInstanceFactory;
  /** Optional stage callback for diagnostics only; must not change core state. */
  onStage?: (stage: MgbaStage) => void;
}

export interface MgbaCheatEntry {
  /**
   * Raw cheat text supported by mGBA, e.g. GBA `XXXXXXXX YYYYYYYY` or GB `XXX-XXX-XXX`.
   * Multi-line codes may be newline-separated and parsed together as one mCheatSet.
   */
  code: string;
  /** Whether the entry is enabled; defaults to `true`. */
  enabled?: boolean;
}

export interface MgbaFrameResult {
  frameNumber: number;
  videoUpdated: boolean;
  width: number;
  height: number;
  audioFrameCount: number;
  audioSampleRate: number;
  audioChannels: number;
  timingMs: number;
  system: MgbaSystem;
}

export type MgbaCoreErrorCode =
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
  | 'NOT_LOADED'
  | 'CHEAT_UNAVAILABLE'
  | 'CHEAT_APPLY_FAILED'
  | 'INVALID_ARGUMENT';

/** Core error with a stable code so hosts can distinguish ABI, ROM, state and cheat failures. */
export class MgbaCoreError extends Error {
  readonly code: MgbaCoreErrorCode;

  constructor(code: MgbaCoreErrorCode, message: string) {
    super(message);
    this.name = 'MgbaCoreError';
    this.code = code;
  }
}

interface MgbaWasmExports {
  memory: WebAssembly.Memory;
  _initialize?(): void;
  malloc(size: number): number;
  free(pointer: number): void;
  mgba_wasm_init(): void;
  mgba_wasm_load_bios(pointer: number, length: number): number;
  mgba_wasm_load_rom(pointer: number, length: number): number;
  mgba_wasm_reset(): number;
  mgba_wasm_set_player_buttons(port: number, mask: number): void;
  mgba_wasm_run_frame(): number;
  mgba_wasm_set_video_enabled?(enabled: number): void;
  mgba_wasm_set_audio_enabled?(enabled: number): void;
  mgba_wasm_video_updated?(): number;
  mgba_wasm_framebuffer_ptr(): number;
  mgba_wasm_framebuffer_len(): number;
  mgba_wasm_framebuffer_width(): number;
  mgba_wasm_framebuffer_height(): number;
  mgba_wasm_audio_ptr(): number;
  mgba_wasm_audio_len(): number;
  mgba_wasm_audio_sample_rate(): number;
  mgba_wasm_audio_channels(): number;
  mgba_wasm_system_type(): number;
  mgba_wasm_capture_state(): number;
  mgba_wasm_state_ptr(): number;
  mgba_wasm_state_len(): number;
  mgba_wasm_restore_state(pointer: number, length: number): number;
  mgba_wasm_battery_ptr(): number;
  mgba_wasm_battery_len(): number;
  mgba_wasm_load_battery(pointer: number, length: number): number;
  mgba_wasm_cheat_abi_version?(): number;
  mgba_wasm_cheats_apply?(pointer: number, length: number): number;
  mgba_wasm_cheats_clear?(): void;
  mgba_wasm_dispose(): void;
  mgba_wasm_step?(inputMask: number): number;
  mgba_wasm_meta_ptr?(): number;
}

/**
 * High-level mGBA WASM wrapper.
 * Returned frame and audio views are valid until the next frame or ABI call;
 * Snapshots, battery saves and BIOS arguments are owned by the caller as independent copies.
 */
export class MgbaCore {
  private readonly options: MgbaCoreOptions;
  private wasm: MgbaWasmExports | null = null;
  private frameBuffer = new Uint8Array(MGBA_GBA_WIDTH * MGBA_GBA_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples: Int16Array = EMPTY_AUDIO;
  private width = MGBA_GBA_WIDTH;
  private height = MGBA_GBA_HEIGHT;
  private audioSampleRate = 32_768;
  private frameNumber = 0;
  private system: MgbaSystem = 'unknown';
  private loaded = false;
  private metaView: Int32Array | null = null;
  private metaBuffer: ArrayBuffer | null = null;

  constructor(options: MgbaCoreOptions) {
    this.options = options;
  }

  /** Instantiate and initialize mGBA; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    // 供宿主直接使用传入 imports 时，内存增长回调也能拿到实例创建后的 memory。
    let memory: WebAssembly.Memory | null = null;
    const instance = await this.options.instantiate(createMgbaWasmImports({
      getMemory: () => memory,
    }));
    this.wasm = instance.exports as unknown as MgbaWasmExports;
    const candidate = this.wasm.memory as WebAssembly.Memory | undefined;
    if (candidate && candidate.buffer) memory = candidate;
    this.verifyExports();
    // Emscripten standalone WASM must run static constructors before calling core exports.
    this.wasm._initialize?.();
    this.wasm.mgba_wasm_init();
    this.resetRuntimeState('unknown');
    this.options.onStage?.('wasm-ready');
  }

  /**
   * Optional: inject a BIOS image before loading a ROM.
   * When not called, mGBA uses its built-in HLE BIOS. Injecting after a ROM is loaded applies and resets immediately.
   */
  loadBios(bios: Uint8Array): void {
    if (bios.byteLength === 0) {
      throw new MgbaCoreError('BIOS_LOAD_FAILED', 'mGBA BIOS is empty');
    }
    const wasm = this.requireWasm();
    this.options.onStage?.('bios-loading');
    const pointer = wasm.malloc(bios.byteLength);
    if (!pointer) throw new MgbaCoreError('BIOS_LOAD_FAILED', 'mGBA BIOS memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, bios.byteLength).set(bios);
      const status = wasm.mgba_wasm_load_bios(pointer, bios.byteLength);
      if (status !== STATUS.OK) {
        throw new MgbaCoreError('BIOS_LOAD_FAILED', `mGBA failed to load BIOS: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    if (this.loaded) this.frameNumber = 0;
  }

  /**
   * Load a `.gba` / `.gb` / `.gbc` ROM from memory; system type is detected from the ROM header.
   * Failed loads never leave half-loaded state.
   */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) {
      throw new MgbaCoreError('INVALID_ROM', 'mGBA ROM is empty');
    }
    const wasm = this.requireWasm();
    // The core unloads the old ROM first; if this load fails, JS must also return to the unloaded state.
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new MgbaCoreError('ROM_LOAD_FAILED', 'mGBA ROM memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const status = wasm.mgba_wasm_load_rom(pointer, rom.byteLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.INVALID_ROM
          ? 'INVALID_ROM'
          : status === STATUS.BIOS_LOAD_FAILED
            ? 'BIOS_LOAD_FAILED'
            : 'ROM_LOAD_FAILED';
        throw new MgbaCoreError(code, `mGBA failed to load ROM: ${status}`);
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
    const status = wasm.mgba_wasm_reset();
    if (status !== STATUS.OK) {
      throw new MgbaCoreError('RESET_FAILED', `mGBA reset failed: ${status}`);
    }
    this.frameNumber = 0;
  }

  /** 返回原生步进使用的元数据视图；旧 ABI 不含合并步进导出时返回 null。 */
  private getMetaView(wasm: MgbaWasmExports): Int32Array | null {
    if (typeof wasm.mgba_wasm_step !== 'function'
      || typeof wasm.mgba_wasm_meta_ptr !== 'function') {
      return null;
    }
    const pointer = wasm.mgba_wasm_meta_ptr();
    if (!pointer) return null;
    const buffer = wasm.memory.buffer;
    if (
      !this.metaView
      || this.metaBuffer !== buffer
      || this.metaBuffer.byteLength === 0
      || this.metaView.length !== 8
      || this.metaView.byteOffset !== pointer
    ) {
      this.metaBuffer = buffer;
      this.metaView = new Int32Array(buffer, pointer, 8);
    }
    return this.metaView;
  }

  /**
   * Run one logical frame; input mask uses `MGBA_INPUT` bit order.
   * Returned frame and audio views are overwritten next frame.
   */
  runFrame(inputMask: number): MgbaFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA ROM is not loaded');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const hasCombinedStep = typeof wasm.mgba_wasm_step === 'function'
      && typeof wasm.mgba_wasm_meta_ptr === 'function';
    if (hasCombinedStep) {
      const stepStatus = wasm.mgba_wasm_step!(inputMask & 0x3ff);
      if (stepStatus !== STATUS.OK) {
        throw new MgbaCoreError('FRAME_FAILED', `mGBA frame failed: ${stepStatus}`);
      }
      // 步进可能触发线性内存增长使旧视图失效，必须在步进后重新绑定元数据视图。
      const meta = this.getMetaView(wasm);
      if (!meta) {
        throw new MgbaCoreError('FRAME_FAILED', 'mGBA metadata ABI is unavailable');
      }
      const videoUpdated = meta[0] !== 0;
      const memory = wasm.memory.buffer;
      const width = videoUpdated ? meta[1] : this.width;
      const height = videoUpdated ? meta[2] : this.height;
      if (videoUpdated) {
        const framePointer = meta[3];
        const frameLength = meta[4];
        const validWidth = meta[1];
        const validHeight = meta[2];
        if (
          validWidth <= 0
          || validHeight <= 0
          || validWidth > MAX_VIDEO_WIDTH
          || validHeight > MAX_VIDEO_HEIGHT
          || frameLength !== validWidth * validHeight * BYTES_PER_PIXEL
          || !framePointer
        ) {
          throw new MgbaCoreError(
            'FRAME_FAILED',
            `mGBA invalid framebuffer: ${validWidth}x${validHeight} pointer=${framePointer} length=${frameLength}`,
          );
        }
        this.width = validWidth;
        this.height = validHeight;
        if (
          !(this.frameBuffer.buffer === memory
            && this.frameBuffer.byteOffset === framePointer
            && this.frameBuffer.length === frameLength)
        ) {
          this.frameBuffer = new Uint8Array(memory, framePointer, frameLength);
        }
      }
      const audioPointer = meta[5];
      const audioLength = meta[6];
      if (!audioPointer || audioLength <= 0) {
        this.audioSamples = EMPTY_AUDIO;
      } else if (
        !(this.audioSamples.buffer === memory
          && this.audioSamples.byteOffset === audioPointer
          && this.audioSamples.length === audioLength)
      ) {
        this.audioSamples = new Int16Array(memory, audioPointer, audioLength);
      }
      this.audioSampleRate = meta[7];
      this.frameNumber += 1;
      const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        frameNumber: this.frameNumber,
        videoUpdated,
        width,
        height,
        audioFrameCount: this.audioSamples.length / AUDIO_CHANNELS,
        audioSampleRate: this.audioSampleRate,
        audioChannels: AUDIO_CHANNELS,
        timingMs: ended - started,
        system: this.system,
      };
    }
    wasm.mgba_wasm_set_player_buttons(0, inputMask & 0x3ff);
    const status = wasm.mgba_wasm_run_frame();
    if (status !== STATUS.OK) {
      throw new MgbaCoreError('FRAME_FAILED', `mGBA frame failed: ${status}`);
    }

    const videoUpdated = typeof wasm.mgba_wasm_video_updated === 'function'
      ? wasm.mgba_wasm_video_updated() !== 0
      : true;
    const memory = wasm.memory.buffer;
    const width = videoUpdated
      ? wasm.mgba_wasm_framebuffer_width()
      : this.width;
    const height = videoUpdated
      ? wasm.mgba_wasm_framebuffer_height()
      : this.height;
    if (videoUpdated) {
      const framePointer = wasm.mgba_wasm_framebuffer_ptr();
      const frameLength = wasm.mgba_wasm_framebuffer_len();
      if (
        width <= 0
        || height <= 0
        || width > MAX_VIDEO_WIDTH
        || height > MAX_VIDEO_HEIGHT
        || frameLength !== width * height * BYTES_PER_PIXEL
        || !framePointer
      ) {
        throw new MgbaCoreError(
          'FRAME_FAILED',
          `mGBA invalid framebuffer: ${width}x${height} pointer=${framePointer} length=${frameLength}`,
        );
      }
      this.width = width;
      this.height = height;
      if (
        !(this.frameBuffer.buffer === memory
          && this.frameBuffer.byteOffset === framePointer
          && this.frameBuffer.length === frameLength)
      ) {
        this.frameBuffer = new Uint8Array(memory, framePointer, frameLength);
      }
    }

    const audioPointer = wasm.mgba_wasm_audio_ptr();
    const audioLength = wasm.mgba_wasm_audio_len();
    if (!audioPointer || audioLength <= 0) {
      this.audioSamples = EMPTY_AUDIO;
    } else if (
      !(this.audioSamples.buffer === memory
        && this.audioSamples.byteOffset === audioPointer
        && this.audioSamples.length === audioLength)
    ) {
      this.audioSamples = new Int16Array(memory, audioPointer, audioLength);
    }
    this.audioSampleRate = wasm.mgba_wasm_audio_sample_rate();
    this.frameNumber += 1;
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      frameNumber: this.frameNumber,
      videoUpdated,
      width,
      height,
      audioFrameCount: this.audioSamples.length / AUDIO_CHANNELS,
      audioSampleRate: this.audioSampleRate,
      audioChannels: AUDIO_CHANNELS,
      timingMs: ended - started,
      system: this.system,
    };
  }

  /** Return the latest RGB565 framebuffer; invalidated after the next `runFrame`. */
  getFrameBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** Return a directly uploadable RGB565 WASM view (zero-copy for Cocos Texture2D). */
  getFrameUploadBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** mGBA 使用 16 位 RGB565 帧缓冲，可由 JS 零拷贝上传纹理。 */
  getFrameFormat(): 'rgb565' {
    return 'rgb565';
  }

  /** 返回当前核心实际具备的 ABI 能力，用于宿主诊断加载路径。 */
  getAbiFeatures(): {
    combinedStep: boolean;
    nativeVideoToggle: boolean;
    nativeAudioToggle: boolean;
  } {
    const wasm = this.wasm;
    return {
      combinedStep: typeof wasm?.mgba_wasm_step === 'function'
        && typeof wasm?.mgba_wasm_meta_ptr === 'function',
      nativeVideoToggle: typeof wasm?.mgba_wasm_set_video_enabled === 'function',
      nativeAudioToggle: typeof wasm?.mgba_wasm_set_audio_enabled === 'function',
    };
  }

  /** Return the mGBA WASM linear memory size in bytes. */
  getMemoryBytes(): number {
    return this.wasm?.memory.buffer.byteLength ?? 0;
  }

  /** Return the latest interleaved stereo S16 PCM; invalidated after the next `runFrame`. */
  getAudioSamples(): Int16Array {
    return this.audioSamples;
  }

  /** Toggle native video capture; skipped frames keep the previous frame buffer. */
  setVideoEnabled(enabled: boolean): void {
    if (typeof this.wasm?.mgba_wasm_set_video_enabled === 'function') {
      this.wasm.mgba_wasm_set_video_enabled(enabled ? 1 : 0);
    }
  }

  /** Toggle native audio collection; disabled frames skip PCM accumulation. */
  setAudioEnabled(enabled: boolean): void {
    if (typeof this.wasm?.mgba_wasm_set_audio_enabled === 'function') {
      this.wasm.mgba_wasm_set_audio_enabled(enabled ? 1 : 0);
    }
    if (!enabled) this.audioSamples = EMPTY_AUDIO;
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
  getSystem(): MgbaSystem {
    return this.system;
  }

  /** Return the currently scheduled frame rate (GBA/GB ~59.7275fps). */
  getFrameRate(): number {
    return MGBA_FRAME_RATE;
  }

  /** Generate an independent snapshot copy; throws if no ROM is loaded or the core rejects serialization. */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA ROM is not loaded');
    const status = wasm.mgba_wasm_capture_state();
    if (status !== STATUS.OK) {
      throw new MgbaCoreError('STATE_UNAVAILABLE', `mGBA snapshot capture failed：${status}`);
    }
    const pointer = wasm.mgba_wasm_state_ptr();
    const length = wasm.mgba_wasm_state_len();
    if (!pointer || length === 0) {
      throw new MgbaCoreError('STATE_UNAVAILABLE', 'mGBA snapshot is empty');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Restore a snapshot; mGBA guarantees state is not partially restored on failure. */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new MgbaCoreError('STATE_RESTORE_FAILED', 'mGBA snapshot is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA ROM is not loaded');
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) {
      throw new MgbaCoreError('STATE_RESTORE_FAILED', 'mGBA snapshot memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const status = wasm.mgba_wasm_restore_state(pointer, state.byteLength);
      if (status !== STATUS.OK) {
        throw new MgbaCoreError('STATE_RESTORE_FAILED', `mGBA failed to restore snapshot: ${status}`);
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
    const pointer = wasm.mgba_wasm_battery_ptr();
    const length = wasm.mgba_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write battery RAM to the current game; length must exactly match the core-declared save size. */
  loadBatterySave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new MgbaCoreError('BATTERY_RESTORE_FAILED', 'mGBA battery data is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA ROM is not loaded');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new MgbaCoreError('BATTERY_RESTORE_FAILED', 'mGBA battery memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.mgba_wasm_load_battery(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new MgbaCoreError('BATTERY_RESTORE_FAILED', `mGBA battery restore failed: ${status}`);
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
      typeof wasm.mgba_wasm_cheat_abi_version !== 'function'
      || typeof wasm.mgba_wasm_cheats_apply !== 'function'
      || typeof wasm.mgba_wasm_cheats_clear !== 'function'
    ) {
      return false;
    }
    return wasm.mgba_wasm_cheat_abi_version() >= MGBA_CHEAT_ABI_VERSION;
  }

  /**
   * Atomically replace the native mGBA cheat list.
   * All entries are validated and parsed in temporary mCheatSet objects; invalid entries, unloaded ROM or missing ABI
   * throw, and leave the currently active cheats untouched.
   */
  applyCheats(entries: readonly MgbaCheatEntry[]): void {
    const wasm = this.wasm;
    const apply = wasm?.mgba_wasm_cheats_apply;
    if (!wasm || typeof apply !== 'function' || !this.supportsCheats()) {
      throw new MgbaCoreError('CHEAT_UNAVAILABLE', 'mGBA ABI does not support cheats');
    }
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA ROM is not loaded');
    if (!Array.isArray(entries)) {
      throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA cheat list must be an array');
    }
    if (entries.length > MGBA_CHEAT_ENTRY_LIMIT) {
      throw new MgbaCoreError(
        'CHEAT_APPLY_FAILED',
        `mGBA too many cheat entries: ${entries.length} > ${MGBA_CHEAT_ENTRY_LIMIT}`,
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
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA cheat entry format is invalid');
      }
      const enabled = entry.enabled === undefined ? true : entry.enabled;
      if (typeof enabled !== 'boolean') {
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA cheat enabled flag must be a boolean');
      }
      const bytes = encoder.encode(entry.code);
      if (bytes.length === 0 || bytes.length > 0xffff) {
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA cheat code is empty or too long');
      }
      if (bytes.includes(0)) {
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA cheat code contains a null byte');
      }
      encoded.push({ enabled, bytes });
      totalLength += 3 + bytes.length;
    }

    const pointer = totalLength > 0 ? wasm.malloc(totalLength) : 0;
    if (totalLength > 0 && !pointer) {
      throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA cheat memory allocation failed');
    }
    try {
      if (totalLength > 0) {
        const view = new Uint8Array(wasm.memory.buffer, pointer, totalLength);
        let offset = 0;
        for (const item of encoded) {
          view[offset] = item.enabled ? 1 : 0;
          view[offset + 1] = item.bytes.length & 0xff;
          view[offset + 2] = (item.bytes.length >> 8) & 0xff;
          view.set(item.bytes, offset + 3);
          offset += 3 + item.bytes.length;
        }
      }
      const status = apply(pointer, totalLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.CHEAT_UNAVAILABLE ? 'CHEAT_UNAVAILABLE' : 'CHEAT_APPLY_FAILED';
        throw new MgbaCoreError(code, `mGBA failed to apply cheats: ${status}`);
      }
    } finally {
      if (pointer) wasm.free(pointer);
    }
  }

  /** Clear the native mGBA cheat list; no-op on legacy binaries or when uninitialized. */
  clearCheats(): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.mgba_wasm_cheats_clear !== 'function') return;
    wasm.mgba_wasm_cheats_clear();
  }

  /** Free the mGBA game and runtime; safe to call repeatedly. */
  dispose(): void {
    try {
      this.wasm?.mgba_wasm_dispose();
    } catch {
      // Even a dead WASM object must release JS references to avoid holding large memory objects.
    }
    this.wasm = null;
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('disposed');
  }

  private readSystem(): MgbaSystem {
    const wasm = this.requireWasm();
    const value = wasm.mgba_wasm_system_type();
    switch (value) {
      case MGBA_SYSTEM_TYPE.GBA: return 'gba';
      case MGBA_SYSTEM_TYPE.GB: return 'gb';
      case MGBA_SYSTEM_TYPE.GBC: return 'gbc';
      default: return 'unknown';
    }
  }

  private resetRuntimeState(system: MgbaSystem): void {
    this.system = system;
    this.frameNumber = 0;
    this.audioSampleRate = 32_768;
    this.audioSamples = EMPTY_AUDIO;
    if (system === 'gb' || system === 'gbc') {
      this.width = MGBA_GB_WIDTH;
      this.height = MGBA_GB_HEIGHT;
    } else {
      this.width = MGBA_GBA_WIDTH;
      this.height = MGBA_GBA_HEIGHT;
    }
    this.frameBuffer = new Uint8Array(this.width * this.height * BYTES_PER_PIXEL);
  }

  private requireWasm(): MgbaWasmExports {
    if (!this.wasm) throw new MgbaCoreError('NOT_INITIALIZED', 'mGBA WASM is not initialized');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new MgbaCoreError('ABI_MISSING', 'mGBA ABI is missing readable memory');
    }
    const required: Array<keyof MgbaWasmExports> = [
      'malloc',
      'free',
      'mgba_wasm_init',
      'mgba_wasm_load_bios',
      'mgba_wasm_load_rom',
      'mgba_wasm_reset',
      'mgba_wasm_set_player_buttons',
      'mgba_wasm_run_frame',
      'mgba_wasm_framebuffer_ptr',
      'mgba_wasm_framebuffer_len',
      'mgba_wasm_framebuffer_width',
      'mgba_wasm_framebuffer_height',
      'mgba_wasm_audio_ptr',
      'mgba_wasm_audio_len',
      'mgba_wasm_audio_sample_rate',
      'mgba_wasm_audio_channels',
      'mgba_wasm_system_type',
      'mgba_wasm_capture_state',
      'mgba_wasm_state_ptr',
      'mgba_wasm_state_len',
      'mgba_wasm_restore_state',
      'mgba_wasm_battery_ptr',
      'mgba_wasm_battery_len',
      'mgba_wasm_load_battery',
      'mgba_wasm_dispose',
    ];
    const missing = required.filter((name) => typeof wasm[name] !== 'function');
    if (missing.length > 0) {
      throw new MgbaCoreError('ABI_MISSING', `mGBA ABI is missing exports: ${missing.join(', ')}`);
    }
  }
}

export interface MgbaWasmImportOptions {
  /** Written by `clock_time_get` for WASI structs; filled in by the host after instantiation. */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** Host clock (milliseconds); defaults to Date.now, used for GBA/GB RTC. */
  now?: () => number;
}

/**
 * Host stubs required by Emscripten standalone WASM.
 * These stubs only satisfy the mGBA subset without filesystem, dynamic linking or threads.
 */
export function createMgbaWasmImports(
  options: MgbaWasmImportOptions = {},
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
  const resizeHeap = (newSize: number): number => {
    const memory = getMemory();
    if (!memory) return 0;
    try {
      const currentBytes = memory.buffer.byteLength;
      const requestedBytes = Math.max(currentBytes, Math.ceil(newSize / 65_536) * 65_536);
      if (requestedBytes > currentBytes) {
        memory.grow((requestedBytes - currentBytes) / 65_536);
      }
      return 1;
    } catch {
      return 0;
    }
  };
  return {
    env: {
      emscripten_date_now: (): number => now(),
      emscripten_resize_heap: resizeHeap,
      _tzset_js: (): number => 0,
      _mktime_js: (): number => Math.floor(now() / 1000),
      emscripten_notify_memory_growth: noop,
      __assert_fail: (): never => {
        throw new Error('mGBA WASM assertion failed');
      },
      __syscall_ftruncate64: (): number => 0,
      __syscall_unlinkat: (): number => 0,
      __syscall_rmdir: (): number => 0,
      __syscall_renameat: (): number => 0,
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
 * Instantiate mGBA from binary for Web, Node tests and custom hosts.
 * Default imports bind `clock_time_get` to the new instance memory automatically.
 */
export async function instantiateMgbaWasm(
  binary: BufferSource,
  imports?: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  let memory: WebAssembly.Memory | null = null;
  const resolvedImports = imports ?? createMgbaWasmImports({
    getMemory: () => memory,
  });
  const result = await WebAssembly.instantiate(binary, resolvedImports);
  const instance = result.instance;
  const candidate = instance.exports.memory as WebAssembly.Memory | undefined;
  if (candidate && candidate.buffer) memory = candidate;
  return instance;
}

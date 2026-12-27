/**
 * Module responsibility: provide a FinalBurn Neo (FBNeo) WASM runtime independent of
 * Cocos, WeChat or Node. The host only injects the WASM instantiate factory; this module
 * handles Neo Geo AES/MVS MAME ZIP ROM sets, BIOS zips, two-player input, RGBA frames,
 * PCM, snapshots and battery saves. Only one thread may drive `runFrame` after instantiation.
 */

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

/** Default visible area reported by FBNeo for Neo Geo cartridge ROMs. */
export const NEO_SCREEN_WIDTH = 304;
export const NEO_SCREEN_HEIGHT = 224;
export const NEO_FRAME_RATE_AES = 59.18;
export const NEO_FRAME_RATE_MVS = 59.18;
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
/** [NVRAM 64 KiB][MemoryCard 128 KiB] */
export const NEO_BATTERY_BYTES = 0x10000 + 0x20000;
const BATTERY_BYTES = NEO_BATTERY_BYTES;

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
  /** Emit FBNeo's raw XRGB8888 frame (bytes B,G,R,X) instead of converting to RGBA in WASM. */
  rawOutput?: boolean;
  /** Audio interpolation quality: quality (default, 4-point) or performance (disabled). */
  audioInterpolation?: NeoAudioInterpolation;
  /** Preferred core output sample rate (44100 default, or 48000). */
  audioSampleRate?: NeoAudioSampleRate;
  /** Fixed frameskip: 0 renders every frame (default), N renders one of every N+1 frames. */
  frameskip?: number;
  /** Audio emulation/output switch; disabled skips FBNeo sound rendering entirely. */
  audioEnabled?: boolean;
  /** Use 32-bit FBNeo color depth (XRGB8888); disable for faster RGB565 frame rendering. */
  colorDepth32?: boolean;
}

export type NeoAudioInterpolation = 'quality' | 'performance';
export type NeoAudioSampleRate = 44_100 | 48_000;
export type NeoFrameFormat = 'rgba8888' | 'xrgb8888' | 'rgb565';

export interface NeoRomLoadOptions {
  /** MAME/FBNeo ROM set name (for example `mslug` or `twinspri`). */
  setName: string;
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
    setNamePointer: number,
  ): number;
  neo_wasm_reset(): number;
  neo_wasm_set_player_buttons(port: number, mask: number): void;
  neo_wasm_run_frame(): number;
  neo_wasm_framebuffer_ptr(): number;
  neo_wasm_framebuffer_len(): number;
  neo_wasm_framebuffer_width(): number;
  neo_wasm_framebuffer_height(): number;
  neo_wasm_framebuffer_is_raw(): number;
  neo_wasm_frame_video_updated(): number;
  neo_wasm_set_frameskip(skip: number): number;
  neo_wasm_set_video_enabled(enabled: number): number;
  neo_wasm_set_audio_enabled(enabled: number): number;
  neo_wasm_set_color_depth32(enabled: number): number;
  neo_wasm_framebuffer_is_raw(): number;
  neo_wasm_framebuffer_format(): number;
  neo_wasm_set_raw_output(enabled: number): number;
  neo_wasm_set_audio_interpolation(mode: number): number;
  neo_wasm_set_audio_sample_rate(sampleRate: number): number;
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
  neo_wasm_error_ptr(): number;
  neo_wasm_error_len(): number;
}

/**
 * High-level FBNeo WASM wrapper.
 * Frame and audio views expire next frame; snapshots and battery saves return independent copies.
 */
export class NeoCore {
  private readonly options: NeoCoreOptions;
  private wasm: NeoWasmExports | null = null;
  private frameBuffer = new Uint8Array(NEO_SCREEN_WIDTH * NEO_SCREEN_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  /** Cached WASM typed-array views; recreated only when pointer/length/memory changes. */
  private frameViewPointer = 0;
  private frameViewLength = 0;
  private audioViewPointer = 0;
  private audioViewLength = 0;
  private width = NEO_SCREEN_WIDTH;
  private height = NEO_SCREEN_HEIGHT;
  private audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  private frameNumber = 0;
  private system: NeoSystem = 'unknown';
  private loaded = false;
  private pendingSystem: 'aes' | 'mvs';
  private pendingRegion: NeoRegion;
  private rawOutput: boolean;
  private audioInterpolation: NeoAudioInterpolation;
  private audioSampleRateTarget: NeoAudioSampleRate;
  private frameskip: number;
  private videoEnabled = true;
  private audioEnabled = true;
  private colorDepth32 = true;
  private frameFormat: NeoFrameFormat = 'rgba8888';
  private rawFrameActive = false;
  private videoUpdated = false;

  constructor(options: NeoCoreOptions) {
    this.options = options;
    this.pendingSystem = options.system ?? 'aes';
    this.pendingRegion = options.region ?? 'us';
    this.rawOutput = options.rawOutput === true;
    this.audioInterpolation = options.audioInterpolation === 'performance'
      ? 'performance'
      : 'quality';
    this.audioSampleRateTarget = options.audioSampleRate === 48_000 ? 48_000 : 44_100;
    this.frameskip = normalizeFrameskip(options.frameskip ?? 0);
    this.audioEnabled = options.audioEnabled !== false;
    this.colorDepth32 = options.colorDepth32 !== false;
  }

  /** Instantiate and initialize FBNeo; repeated calls return immediately. */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createNeoWasmImports());
    this.wasm = instance.exports as unknown as NeoWasmExports;
    this.verifyExports();
    this.wasm._initialize?.();
    this.wasm.neo_wasm_init();
    this.applyConfig();
    this.applyRuntimeOptions();
    this.resetRuntimeState('unknown');
    this.options.onStage?.('wasm-ready');
  }

  /**
   * Toggle raw frame output (XRGB8888, memory bytes B,G,R,X).
   * When enabled, `getFrameBuffer()` returns the core's own buffer without a
   * channel conversion; callers must swap R/B when sampling the frame texture.
   * Can be changed at any time.
   */
  setRawFrameOutput(enabled: boolean): void {
    this.rawOutput = enabled === true;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_raw_output(this.rawOutput ? 1 : 0);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set raw output: ${status}`);
      }
    }
  }

  /** Return whether the latest frame is raw XRGB8888 instead of converted RGBA8888. */
  isRawFrameActive(): boolean {
    return this.rawFrameActive;
  }

  /**
   * Set fixed frameskip: 0 renders every frame, N renders one of every N+1 frames.
   * Skipped frames still advance emulation and audio; `runFrame` reports
   * `videoUpdated: false` and keeps the previous framebuffer contents.
   */
  setFrameskip(skip: number): void {
    const normalized = normalizeFrameskip(skip);
    if (normalized !== skip) {
      throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo invalid frameskip: ${String(skip)}`);
    }
    this.frameskip = normalized;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_frameskip(this.frameskip);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set frameskip: ${status}`);
      }
    }
  }

  /** Return the byte layout of the latest `getFrameBuffer()` contents. */
  getFrameFormat(): NeoFrameFormat {
    return this.frameFormat;
  }

  /**
   * Toggle video rendering in the core.
   * Disabled frames still advance CPU and audio, keep the previous framebuffer
   * and report `videoUpdated: false` from `runFrame`.
   */
  setVideoEnabled(enabled: boolean): void {
    this.videoEnabled = enabled === true;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_video_enabled(this.videoEnabled ? 1 : 0);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set video enabled: ${status}`);
      }
    }
  }

  /**
   * 开关核心音频模拟与输出。
   * 关闭后 FBNeo 跳过声音渲染且不产生 PCM 样本；重新开启后下一帧恢复输出。
   */
  setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled !== false;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_audio_enabled(this.audioEnabled ? 1 : 0);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set audio enabled: ${status}`);
      }
    }
  }

  /** 返回核心 WASM 线性内存当前字节数；未初始化时返回 0。 */
  getMemoryBytes(): number {
    return this.wasm?.memory?.buffer?.byteLength ?? 0;
  }

  /** Select audio interpolation quality; must be called before `loadRom`. */
  setAudioInterpolation(mode: NeoAudioInterpolation): void {
    if (mode !== 'quality' && mode !== 'performance') {
      throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo invalid audio interpolation: ${String(mode)}`);
    }
    if (this.loaded) {
      throw new NeoCoreError('INVALID_ARGUMENT', 'Neo Geo audio interpolation must be set before loading a ROM');
    }
    this.audioInterpolation = mode;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_audio_interpolation(mode === 'performance' ? 0 : 1);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set audio interpolation: ${status}`);
      }
    }
  }

  /** Select the core audio output sample rate; must be called before `loadRom`. */
  setAudioSampleRate(sampleRate: NeoAudioSampleRate): void {
    if (sampleRate !== 44_100 && sampleRate !== 48_000) {
      throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo invalid audio sample rate: ${String(sampleRate)}`);
    }
    if (this.loaded) {
      throw new NeoCoreError('INVALID_ARGUMENT', 'Neo Geo audio sample rate must be set before loading a ROM');
    }
    this.audioSampleRateTarget = sampleRate;
    if (this.wasm) {
      const status = this.wasm.neo_wasm_set_audio_sample_rate(sampleRate);
      if (status !== STATUS.OK) {
        throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo failed to set audio sample rate: ${status}`);
      }
    }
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
   * Load a MAME/FBNeo Neo Geo ROM set ZIP and a BIOS ZIP (`neogeo.zip`).
   * FBNeo chooses the emulated hardware/BIOS from `setName` plus the BIOS archive.
   * `initialize()` must have completed first.
   */
  loadRom(romZip: Uint8Array, biosZip: Uint8Array, options: NeoRomLoadOptions): void {
    const setName = typeof options?.setName === 'string'
      ? options.setName.trim().toLowerCase().replace(/\.zip$/, '')
      : '';
    if (!setName) {
      throw new NeoCoreError('INVALID_ARGUMENT', 'Neo Geo ROM set name is required');
    }
    if (biosZip.byteLength === 0) {
      throw new NeoCoreError('BIOS_LOAD_FAILED', 'Neo Geo BIOS zip is empty');
    }
    const wasm = this.requireWasm();
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('rom-loading');

    const romPointer = wasm.malloc(Math.max(romZip.byteLength, 1));
    let biosPointer = 0;
    let namePointer = 0;
    try {
      if (!romPointer) {
        throw new NeoCoreError('ROM_LOAD_FAILED', 'Neo Geo ROM memory allocation failed');
      }
      if (romZip.byteLength > 0) {
        new Uint8Array(wasm.memory.buffer, romPointer, romZip.byteLength).set(romZip);
      }
      biosPointer = wasm.malloc(biosZip.byteLength);
      if (!biosPointer) {
        throw new NeoCoreError('BIOS_LOAD_FAILED', 'Neo Geo BIOS memory allocation failed');
      }
      new Uint8Array(wasm.memory.buffer, biosPointer, biosZip.byteLength).set(biosZip);
      const nameBytes = encodeAscii(setName);
      namePointer = wasm.malloc(nameBytes.byteLength);
      if (!namePointer) {
        throw new NeoCoreError('ROM_LOAD_FAILED', 'Neo Geo ROM set name memory allocation failed');
      }
      new Uint8Array(wasm.memory.buffer, namePointer, nameBytes.byteLength).set(nameBytes);
      const status = wasm.neo_wasm_load_rom(
        romPointer,
        romZip.byteLength,
        biosPointer,
        biosZip.byteLength,
        namePointer,
      );
      if (status !== STATUS.OK) {
        const detail = this.readWasmError(wasm);
        const code = status === STATUS.INVALID_ROM
          ? 'INVALID_ROM'
          : status === STATUS.BIOS_LOAD_FAILED
            ? 'BIOS_LOAD_FAILED'
            : status === STATUS.INVALID_ARGUMENT
              ? 'INVALID_ARGUMENT'
              : 'ROM_LOAD_FAILED';
        throw new NeoCoreError(
          code,
          detail ? `Neo Geo failed to load ROM: ${detail}` : `Neo Geo failed to load ROM: ${status}`,
        );
      }
    } finally {
      if (namePointer) wasm.free(namePointer);
      if (biosPointer) wasm.free(biosPointer);
      if (romPointer) wasm.free(romPointer);
    }

    const system = this.readSystem();
    this.resetRuntimeState(system);
    // The core may declare a different visible geometry after the ROM loads.
    this.width = wasm.neo_wasm_framebuffer_width() || NEO_SCREEN_WIDTH;
    this.height = wasm.neo_wasm_framebuffer_height() || NEO_SCREEN_HEIGHT;
    this.loaded = true;
    this.audioSampleRate = wasm.neo_wasm_audio_sample_rate();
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
    const formatCode = wasm.neo_wasm_framebuffer_format();
    const bytesPerPixel = formatCode === 2 ? 2 : BYTES_PER_PIXEL;
    if (
      width === 0
      || height === 0
      || frameLength !== width * height * bytesPerPixel
      || !framePointer
    ) {
      throw new NeoCoreError(
        'FRAME_FAILED',
        `Neo Geo invalid framebuffer: ${width}x${height} pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.width = width;
    this.height = height;
    this.updateFrameView(wasm.memory.buffer, framePointer, frameLength);
    this.rawFrameActive = wasm.neo_wasm_framebuffer_is_raw() === 1;
    this.frameFormat = formatCode === 2 ? 'rgb565' : formatCode === 1 ? 'xrgb8888' : 'rgba8888';
    this.videoUpdated = wasm.neo_wasm_frame_video_updated() === 1;

    const audioPointer = wasm.neo_wasm_audio_ptr();
    const audioLength = wasm.neo_wasm_audio_len();
    this.updateAudioView(wasm.memory.buffer, audioPointer, audioLength);
    this.audioSampleRate = wasm.neo_wasm_audio_sample_rate() || this.audioSampleRate;
    this.frameNumber += 1;
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      frameNumber: this.frameNumber,
      videoUpdated: this.videoUpdated,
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
  getSystem(): NeoSystem {
    return this.system;
  }

  /** Return the emulated frame rate reported by FBNeo for the loaded ROM. */
  getFrameRate(): number {
    const wasm = this.wasm;
    const milli = wasm ? wasm.neo_wasm_frame_rate_milli() : 0;
    return milli > 0 ? milli / 1000 : (this.system === 'mvs' ? NEO_FRAME_RATE_MVS : NEO_FRAME_RATE_AES);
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

  /** Return a battery save copy: [NVRAM 64 KiB][MemoryCard 128 KiB]; returns null when no ROM is loaded. */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const pointer = wasm.neo_wasm_battery_ptr();
    const length = wasm.neo_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** Write the battery save; length must equal 196,608 bytes. */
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

  /** Free the FBNeo runtime; safe to call repeatedly. */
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

  private applyRuntimeOptions(): void {
    const wasm = this.requireWasm();
    wasm.neo_wasm_set_raw_output(this.rawOutput ? 1 : 0);
    wasm.neo_wasm_set_audio_interpolation(this.audioInterpolation === 'performance' ? 0 : 1);
    wasm.neo_wasm_set_audio_sample_rate(this.audioSampleRateTarget);
    wasm.neo_wasm_set_frameskip(this.frameskip);
    wasm.neo_wasm_set_video_enabled(this.videoEnabled ? 1 : 0);
    wasm.neo_wasm_set_audio_enabled(this.audioEnabled ? 1 : 0);
    wasm.neo_wasm_set_color_depth32(this.colorDepth32 ? 1 : 0);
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
    this.width = NEO_SCREEN_WIDTH;
    this.height = NEO_SCREEN_HEIGHT;
    this.rawFrameActive = false;
    this.frameFormat = 'rgba8888';
    this.videoUpdated = false;
    this.frameBuffer = new Uint8Array(NEO_SCREEN_WIDTH * NEO_SCREEN_HEIGHT * BYTES_PER_PIXEL);
    this.frameViewPointer = 0;
    this.frameViewLength = 0;
    this.audioSamples = new Int16Array(0);
    this.audioViewPointer = 0;
    this.audioViewLength = 0;
    this.audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  }

  /** Rebuild the framebuffer view only when the WASM memory, pointer or length changed. */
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

  /** Rebuild the PCM view only when the WASM memory, pointer or length changed. */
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

  private requireWasm(): NeoWasmExports {
    if (!this.wasm) throw new NeoCoreError('NOT_INITIALIZED', 'Neo Geo WASM is not initialized');
    return this.wasm;
  }

  private readWasmError(wasm: NeoWasmExports): string {
    const pointer = wasm.neo_wasm_error_ptr();
    const length = wasm.neo_wasm_error_len();
    if (!pointer || !length) return '';
    return new TextDecoder().decode(
      new Uint8Array(wasm.memory.buffer, pointer, length).slice(),
    );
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
      'neo_wasm_framebuffer_is_raw',
      'neo_wasm_frame_video_updated',
      'neo_wasm_set_frameskip',
      'neo_wasm_set_video_enabled',
      'neo_wasm_set_audio_enabled',
      'neo_wasm_set_color_depth32',
      'neo_wasm_framebuffer_format',
      'neo_wasm_set_raw_output',
      'neo_wasm_set_audio_interpolation',
      'neo_wasm_set_audio_sample_rate',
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
      'neo_wasm_error_ptr',
      'neo_wasm_error_len',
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
  const unsupportedExceptionBridge = (): never => {
    throw new Error('FBNeo WASM attempted an unsupported JS exception/longjmp bridge');
  };
  return {
    env: {
      invoke_vii: unsupportedExceptionBridge,
      invoke_viii: unsupportedExceptionBridge,
      invoke_viiiii: unsupportedExceptionBridge,
      invoke_viiiiiii: unsupportedExceptionBridge,
      _emscripten_throw_longjmp: unsupportedExceptionBridge,
      emscripten_notify_memory_growth: noop,
      __assert_fail: (): never => {
        throw new Error('FBNeo WASM assertion failed');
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

function normalizeFrameskip(skip: number): number {
  if (!Number.isInteger(skip) || skip < 0 || skip > 5) {
    throw new NeoCoreError('INVALID_ARGUMENT', `Neo Geo invalid frameskip: ${String(skip)}`);
  }
  return skip;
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

/**
 * Instantiate FBNeo from binary for Web, Node tests and custom hosts.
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

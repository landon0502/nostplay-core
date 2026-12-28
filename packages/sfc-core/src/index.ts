/**
 * 模块职责：提供宿主无关的 Snes9x 2005 WebAssembly 运行时。
 * 核心采用红白街机厅同源的 `_analog_*` ABI：RGBA8888 packed 帧缓冲、32040Hz 立体声 PCM、
 * 即时存档与电池存档；帧缓冲只在调用方需要时按显示帧复制一次，避免逐帧转换和拷贝。
 * 核心不依赖 Cocos、微信、DOM 或 Node API，宿主只需注入 WASM 实例化工厂。
 */

/** 项目输入位序：A0 B1 SELECT2 START3 UP4 DOWN5 LEFT6 RIGHT7 L8 R9 X10 Y11。 */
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
export const SNES_MAX_WIDTH = 512;
export const SNES_MAX_HEIGHT = 512;
/** Snes9x 2005 按 1364 cycles/scanline 计算 NTSC 场频，约 60.098fps。 */
export const SNES_FRAME_RATE_NTSC = (3579545 * 6) / (1364 * 262);
/** Snes9x 2005 PAL 场频，约 50.467fps。 */
export const SNES_FRAME_RATE_PAL = (3579545 * 6) / (1364 * 312);
export const SNES_REGION = {
  UNKNOWN: 0,
  NTSC: 1,
  PAL: 2,
} as const;
export type SnesRegion = 'unknown' | 'ntsc' | 'pal';

/** 保留旧包导出以兼容现有调用方；Snes9x 2005 参考核心未提供原生作弊 ABI。 */
export const SNES_CHEAT_ABI_VERSION = 1;
export const SNES_CHEAT_ENTRY_LIMIT = 256;

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
const UPLOAD_BYTES_PER_PIXEL = 2;
const DEFAULT_AUDIO_SAMPLE_RATE = 32_040;
/** 参考核心单手/双手柄位序：A=0,B=1,SELECT=2,START=3,UP=4,DOWN=5,LEFT=6,RIGHT=7,X=8,Y=9,L=10,R=11。 */
const ANALOG_INPUT_MAP = [
  { publicBit: SNES_INPUT.A, coreBit: 1 << 0 },
  { publicBit: SNES_INPUT.B, coreBit: 1 << 1 },
  { publicBit: SNES_INPUT.SELECT, coreBit: 1 << 2 },
  { publicBit: SNES_INPUT.START, coreBit: 1 << 3 },
  { publicBit: SNES_INPUT.UP, coreBit: 1 << 4 },
  { publicBit: SNES_INPUT.DOWN, coreBit: 1 << 5 },
  { publicBit: SNES_INPUT.LEFT, coreBit: 1 << 6 },
  { publicBit: SNES_INPUT.RIGHT, coreBit: 1 << 7 },
  { publicBit: SNES_INPUT.X, coreBit: 1 << 8 },
  { publicBit: SNES_INPUT.Y, coreBit: 1 << 9 },
  { publicBit: SNES_INPUT.L, coreBit: 1 << 10 },
  { publicBit: SNES_INPUT.R, coreBit: 1 << 11 },
] as const;
/** 参考核心单次音频读取上限，足以容纳一帧 32040Hz 输出并保留背压余量。 */
const AUDIO_CAPACITY_FRAMES = 4_096;
const WASM_PAGE_BYTES = 65_536;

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
  /** 宿主注入的 WASM 实例化函数；微信使用 `WXWebAssembly.instantiate`。 */
  instantiate: SnesWasmInstanceFactory;
  /** 仅用于诊断的阶段回调，不得修改核心状态。 */
  onStage?: (stage: SnesStage) => void;
}

export interface SnesCheatEntry {
  /** 兼容旧 API；当前核心不支持原生作弊。 */
  code: string;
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

/** 新构建导出的 Snes9x 2005 `_analog_*` ABI（含作弊与 RTC 扩展）。 */
interface RawAnalogExports {
  memory: WebAssembly.Memory;
  _analog_init(): number;
  _analog_destroy(): void;
  _analog_load_rom(pointer: number, length: number): number;
  _analog_reset?(): number;
  _analog_set_keys(keys: number): void;
  _analog_set_keys2?(keys1: number, keys2: number): void;
  _analog_set_video_enabled?(enabled: number): void;
  _analog_set_audio_enabled?(enabled: number): void;
  _analog_run_frame(): void;
  _analog_framebuffer(): number;
  _analog_width(): number;
  _analog_height(): number;
  _analog_stride(): number;
  _analog_video_updated?(): number;
  _analog_audio_sample_rate(): number;
  _analog_audio_buffer?(): number;
  _analog_audio_available(): number;
  _analog_audio_read(pointer: number, frames: number): number;
  _analog_save_state(): number;
  _analog_state_buffer(): number;
  _analog_state_size(): number;
  _analog_load_state(pointer: number, length: number): number;
  _analog_save_battery(): number;
  _analog_save_buffer(): number;
  _analog_save_size(): number;
  _analog_load_battery(pointer: number, length: number): number;
  _analog_save_rtc?(): number;
  _analog_rtc_buffer?(): number;
  _analog_rtc_size?(): number;
  _analog_load_rtc?(pointer: number, length: number): number;
  _analog_cheat_abi_version?(): number;
  _analog_cheats_apply?(pointer: number, length: number): number;
  _analog_cheats_clear?(): void;
  _analog_read_memory?(address: number): number;
  malloc(size: number): number;
  free(pointer: number): void;
}

interface SnesWasmExports {
  memory: WebAssembly.Memory;
  init(): number;
  destroy(): void;
  free(pointer: number): void;
  malloc(size: number): number;
  loadRom(pointer: number, length: number): number;
  reset?(): number;
  setKeys(keys: number): void;
  setKeys2(keys1: number, keys2: number): void;
  setVideoEnabled?(enabled: number): void;
  setAudioEnabled?(enabled: number): void;
  runFrame(): void;
  framebuffer(): number;
  width(): number;
  height(): number;
  stride(): number;
  videoUpdated(): number;
  audioSampleRate(): number;
  audioBuffer?(): number;
  audioAvailable(): number;
  audioRead(pointer: number, frames: number): number;
  saveState(): number;
  stateBuffer(): number;
  stateSize(): number;
  loadState(pointer: number, length: number): number;
  saveBattery(): number;
  saveBuffer(): number;
  saveSize(): number;
  loadBattery(pointer: number, length: number): number;
  saveRtc?(): number;
  rtcBuffer?(): number;
  rtcSize?(): number;
  loadRtc?(pointer: number, length: number): number;
  cheatAbiVersion?(): number;
  cheatsApply?(pointer: number, length: number): number;
  cheatsClear?(): void;
  readMemory?(address: number): number;
}

/** 实例化时绑定 WASM 内存，使 Emscripten 扩容回调能拿到刚创建的 memory。 */
const MEMORY_BINDING = Symbol('snes9x2005MemoryBinding');

interface MemoryBindableImports extends WebAssembly.Imports {
  [MEMORY_BINDING]?: (memory: WebAssembly.Memory) => void;
}

/**
 * Snes9x 2005 高层封装。
 * 帧缓冲为紧凑 RGB565：`getFrameUploadBuffer` 直接返回 WASM 视图零拷贝上传，
 * `copyFrameBuffer`/`getFrameBuffer` 仅在调用方需要 JS RGBA 副本时转换；音频直接读取 WASM 复用缓冲。
 */
export class SnesCore {
  private readonly options: SnesCoreOptions;
  private wasm: SnesWasmExports | null = null;
  private frameBuffer = new Uint8Array(SNES_DEFAULT_WIDTH * SNES_DEFAULT_HEIGHT * BYTES_PER_PIXEL);
  private frameUploadView: Uint8Array | null = null;
  private frameDirty = false;
  private audioSamples = new Int16Array(0);
  private audioPointer = 0;
  private audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
  private width = SNES_DEFAULT_WIDTH;
  private height = SNES_DEFAULT_HEIGHT;
  private stride = SNES_DEFAULT_WIDTH;
  private region: SnesRegion = 'unknown';
  private frameNumber = 0;
  private loaded = false;
  private audioEnabled = true;
  private userVideoEnabled = true;
  private nativeVideoEnabled = true;
  private nativeAudioEnabled = true;
  private frameskip = 0;
  private frameskipCounter = 0;

  constructor(options: SnesCoreOptions) {
    this.options = options;
  }

  /** 实例化并初始化核心；重复调用直接返回。 */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createSnesWasmImports());
    this.wasm = mapSnesWasmExports(instance.exports as unknown as RawAnalogExports);
    if (!this.wasm.init()) {
      this.wasm = null;
      throw new SnesCoreError('NOT_INITIALIZED', 'Snes9x 2005 初始化失败');
    }
    this.audioPointer = this.wasm.malloc(
      AUDIO_CAPACITY_FRAMES * AUDIO_CHANNELS * Int16Array.BYTES_PER_ELEMENT,
    );
    if (!this.audioPointer) {
      this.wasm.destroy();
      this.wasm = null;
      throw new SnesCoreError('NOT_INITIALIZED', 'Snes9x 2005 音频缓冲区分配失败');
    }
    this.resetRuntimeState();
    this.options.onStage?.('wasm-ready');
  }

  /** 加载内存 `.sfc` / `.smc` ROM；核心自行处理 copier header 与区域识别。 */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) {
      throw new SnesCoreError('INVALID_ROM', 'SNES ROM is empty');
    }
    this.options.onStage?.('rom-loading');
    this.loadRomIntoCore(rom);
    this.region = detectSnesRegion(rom);
    this.audioSampleRate = this.readSampleRate();
    this.loaded = true;
    this.frameDirty = true;
    this.options.onStage?.('rom-ready');
  }

  /** 重置当前 ROM；优先使用核心原生 reset ABI，旧二进制回退重新载入。 */
  reset(): void {
    const wasm = this.requireWasm();
    if (!this.loaded) {
      throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    }
    if (typeof wasm.reset === 'function') {
      if (!wasm.reset()) {
        throw new SnesCoreError('RESET_FAILED', 'Snes9x 2005 reset failed');
      }
    } else {
      throw new SnesCoreError('RESET_FAILED', 'Snes9x 2005 reset ABI is unavailable');
    }
    this.frameNumber = 0;
    this.frameDirty = true;
    this.frameskipCounter = 0;
    this.audioSamples = new Int16Array(0);
    this.audioSampleRate = this.readSampleRate();
  }

  /**
   * 运行一帧逻辑；返回的最新帧需要调用 `copyFrameBuffer` 或 `getFrameBuffer` 才复制到 JS。
   * 输入掩码使用 `SNES_INPUT` 位序，双人时同时写入 P1/P2 手柄端口。
   */
  runFrame(inputMask: number, player2Mask = 0): SnesFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const started = nowMs();
    const p1 = toAnalogInputMask(inputMask);
    const p2 = toAnalogInputMask(player2Mask);
    if (typeof wasm.setKeys2 === 'function') {
      wasm.setKeys2(p1, p2);
    } else {
      wasm.setKeys(p1);
    }
    const renderVideo = this.userVideoEnabled
      && (this.frameskip <= 0 || this.frameskipCounter === 0);
    if (typeof wasm.setVideoEnabled === 'function' && renderVideo !== this.nativeVideoEnabled) {
      wasm.setVideoEnabled(renderVideo ? 1 : 0);
      this.nativeVideoEnabled = renderVideo;
    }
    if (typeof wasm.setAudioEnabled === 'function' && this.audioEnabled !== this.nativeAudioEnabled) {
      wasm.setAudioEnabled(this.audioEnabled ? 1 : 0);
      this.nativeAudioEnabled = this.audioEnabled;
    }
    wasm.runFrame();
    // 补帧中间帧由调用方关闭视频，不占用自适应帧跳过计数。
    if (this.frameskip > 0 && this.userVideoEnabled) {
      this.frameskipCounter = (this.frameskipCounter + 1) % (this.frameskip + 1);
    }
    this.frameNumber += 1;
    const videoUpdated = wasm.videoUpdated() !== 0;
    if (videoUpdated) {
      this.readGeometry();
      this.frameDirty = true;
    }
    this.readAudio();
    const ended = nowMs();
    return {
      frameNumber: this.frameNumber,
      videoUpdated,
      width: this.width,
      height: this.height,
      audioFrameCount: this.audioSamples.length / AUDIO_CHANNELS,
      audioSampleRate: this.audioSampleRate,
      audioChannels: AUDIO_CHANNELS,
      timingMs: ended - started,
      region: this.region,
    };
  }

  /** 把核心紧凑 RGB565 帧缓冲转换为 RGBA8888 JS 副本；仅在调用方确实需要时执行。 */
  copyFrameBuffer(): void {
    if (!this.wasm || !this.loaded || !this.frameDirty) return;
    const wasm = this.wasm;
    const sourcePointer = wasm.framebuffer();
    if (!sourcePointer) {
      throw new SnesCoreError('FRAME_FAILED', 'SNES framebuffer pointer is invalid');
    }
    const pixelCount = this.width * this.height;
    if (this.frameBuffer.length !== pixelCount * BYTES_PER_PIXEL) {
      this.frameBuffer = new Uint8Array(pixelCount * BYTES_PER_PIXEL);
    }
    const source = new Uint16Array(wasm.memory.buffer, sourcePointer, pixelCount);
    const target = this.frameBuffer;
    for (let i = 0; i < pixelCount; i += 1) {
      const color = source[i];
      const r5 = (color >> 11) & 31;
      const g6 = (color >> 5) & 63;
      const b5 = color & 31;
      const offset = i * BYTES_PER_PIXEL;
      target[offset] = (r5 << 3) | (r5 >> 2);
      target[offset + 1] = (g6 << 2) | (g6 >> 4);
      target[offset + 2] = (b5 << 3) | (b5 >> 2);
      target[offset + 3] = 255;
    }
    this.frameDirty = false;
  }

  /** 返回紧凑 RGBA8888 帧缓冲；按需触发一次复制，内容在下一次核心帧后失效。 */
  getFrameBuffer(): Uint8Array {
    this.copyFrameBuffer();
    return this.frameBuffer;
  }

  /** 返回可直接上传纹理的紧凑 RGBA8888 WASM 视图，避免显示帧再复制到 JS。 */
  getFrameUploadBuffer(): Uint8Array {
    const wasm = this.wasm;
    if (!wasm || !this.loaded) return this.frameBuffer;
    const pointer = wasm.framebuffer();
    if (!pointer) return this.frameBuffer;
    const length = this.width * this.height * UPLOAD_BYTES_PER_PIXEL;
    const memory = wasm.memory.buffer;
    const cached = this.frameUploadView;
    if (
      cached
      && cached.buffer === memory
      && cached.byteOffset === pointer
      && cached.byteLength === length
    ) return cached;
    this.frameUploadView = new Uint8Array(memory, pointer, length);
    return this.frameUploadView;
  }

  /** 返回当前帧缓冲格式；核心输出紧凑 RGB565，供纹理零拷贝上传。 */
  getFrameFormat(): 'rgb565' {
    return 'rgb565';
  }

  /** 返回最新 PCM（交错 S16 立体声）；下一次 `runFrame` 前有效。 */
  getAudioSamples(): Int16Array {
    return this.audioSamples;
  }

  /** 返回核心当前像素尺寸。 */
  getVideoSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /** 返回当前 PCM 采样率与声道数。 */
  getAudioFormat(): { sampleRate: number; channels: number } {
    return { sampleRate: this.audioSampleRate, channels: AUDIO_CHANNELS };
  }

  /** 返回 ROM 头识别的 NTSC/PAL 区域。 */
  getRegion(): SnesRegion {
    return this.region;
  }

  /** 返回当前区域逻辑帧率，供运行页帧时钟调度。 */
  getFrameRate(): number {
    return this.region === 'pal' ? SNES_FRAME_RATE_PAL : SNES_FRAME_RATE_NTSC;
  }

  /** 返回核心 WASM 线性内存字节数，供运行页内存观测。 */
  getMemoryBytes(): number {
    return this.wasm?.memory.buffer.byteLength ?? 0;
  }

  /** 开关核心视频渲染；在下一帧运行前按需应用到原生核心。 */
  setVideoEnabled(enabled: boolean): void {
    this.userVideoEnabled = enabled === true;
  }

  /** 设置帧跳过档位：N 表示每 N+1 帧渲染一帧，跳过帧仍推进模拟和音频。 */
  setFrameskip(skip: number): void {
    const normalized = Number.isFinite(skip) ? Math.max(0, Math.floor(skip)) : 0;
    if (normalized === this.frameskip) return;
    this.frameskip = normalized;
    this.frameskipCounter = 0;
  }

  /** 开关核心音频输出；在下一帧运行前按需应用到原生核心并清空旧样本。 */
  setAudioEnabled(enabled: boolean): void {
    this.audioEnabled = enabled === true;
    if (!this.audioEnabled) this.audioSamples = new Int16Array(0);
  }

  /** 生成独立即时存档副本。 */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    const status = wasm.saveState();
    if (!status) throw new SnesCoreError('STATE_UNAVAILABLE', 'Snes9x 2005 snapshot capture failed');
    const pointer = wasm.stateBuffer();
    const length = wasm.stateSize();
    if (!pointer || length <= 0) {
      throw new SnesCoreError('STATE_UNAVAILABLE', 'SNES snapshot is empty');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** 恢复即时存档；失败时保持原状态并抛出错误。 */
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
      if (!wasm.loadState(pointer, state.byteLength)) {
        throw new SnesCoreError('STATE_RESTORE_FAILED', 'Snes9x 2005 snapshot restore failed');
      }
    } finally {
      wasm.free(pointer);
    }
    this.frameNumber = 0;
    this.frameDirty = true;
    this.audioSamples = new Int16Array(0);
  }

  /** 返回 SRAM 电池存档副本；无电池存档时返回 `null`。 */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const saved = wasm.saveBattery();
    if (saved <= 0) return null;
    const size = wasm.saveSize();
    const pointer = wasm.saveBuffer();
    if (!pointer || size <= 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, size).slice();
  }

  /** 写入 SRAM 电池存档；核心校验长度不匹配时抛 `BATTERY_RESTORE_FAILED`。 */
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
      if (!wasm.loadBattery(pointer, data.byteLength)) {
        throw new SnesCoreError('BATTERY_RESTORE_FAILED', 'Snes9x 2005 battery restore failed');
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** 返回 S-RTC/SPC7110 RTC 电池内存副本；无 RTC 芯片的游戏返回 `null`。 */
  getRtcSave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded || typeof wasm.saveRtc !== 'function') return null;
    const saved = wasm.saveRtc();
    if (saved <= 0) return null;
    const size = wasm.rtcSize?.() ?? 0;
    const pointer = wasm.rtcBuffer?.() ?? 0;
    if (!pointer || size <= 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, size).slice();
  }

  /** 写入 RTC 电池内存；长度必须为 20 且当前 ROM 启用了 RTC 芯片。 */
  loadRtcSave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new SnesCoreError('RTC_RESTORE_FAILED', 'SNES RTC data is empty');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new SnesCoreError('NOT_LOADED', 'SNES ROM is not loaded');
    if (typeof wasm.loadRtc !== 'function') {
      throw new SnesCoreError('RTC_RESTORE_FAILED', 'Snes9x 2005 RTC ABI is unavailable');
    }
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new SnesCoreError('RTC_RESTORE_FAILED', 'SNES RTC memory allocation failed');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      if (!wasm.loadRtc(pointer, data.byteLength)) {
        throw new SnesCoreError('RTC_RESTORE_FAILED', 'Snes9x 2005 RTC restore failed');
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** 探测 Snes9x 2005 原生作弊 ABI。 */
  supportsCheats(): boolean {
    const wasm = this.wasm;
    if (!wasm) return false;
    return typeof wasm.cheatAbiVersion === 'function'
      && typeof wasm.cheatsApply === 'function'
      && typeof wasm.cheatsClear === 'function'
      && wasm.cheatAbiVersion() >= SNES_CHEAT_ABI_VERSION;
  }

  /**
   * 原子替换原生作弊列表；所有条目先校验，失败时不修改旧列表。
   * 支持 Action Replay（6 位地址 + 2 位数值，可带 `=`/`:`）与 Game Genie（XXXX-XXXX）。
   */
  applyCheats(entries: readonly SnesCheatEntry[]): void {
    const wasm = this.wasm;
    if (!wasm || !this.supportsCheats()) {
      throw new SnesCoreError('CHEAT_UNAVAILABLE', 'Snes9x 2005 WASM ABI does not support cheats');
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
      const status = wasm.cheatsApply!(pointer, totalLength);
      if (status !== 0) {
        throw new SnesCoreError('CHEAT_APPLY_FAILED', `SNES failed to apply cheats: ${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** 清空原生作弊列表。 */
  clearCheats(): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.cheatsClear !== 'function') return;
    wasm.cheatsClear();
  }

  /** 读取 CPU 地址空间字节；未加载或 ABI 缺失返回 -1。 */
  readMemory(address: number): number {
    const wasm = this.wasm;
    if (!wasm || !this.loaded || typeof wasm.readMemory !== 'function') return -1;
    if (!Number.isFinite(address) || address < 0 || address > 0xffffff) return -1;
    return wasm.readMemory(address) & 0xff;
  }

  /** 释放核心和音频临时内存；可重复调用。 */
  dispose(): void {
    const wasm = this.wasm;
    this.wasm = null;
    if (wasm) {
      try {
        if (this.audioPointer) wasm.free(this.audioPointer);
      } catch {
        // 已释放或实例异常时继续销毁核心。
      }
      try {
        wasm.destroy();
      } catch {
        // 忽略底层销毁异常，保证页面切换不被阻断。
      }
    }
    this.audioPointer = 0;
    this.loaded = false;
    this.resetRuntimeState();
    this.options.onStage?.('disposed');
  }

  /** 校验核心把 ROM 拷入内部内存并按当前几何分配紧凑帧缓冲。 */
  private loadRomIntoCore(rom: Uint8Array): void {
    const wasm = this.requireWasm();
    this.loaded = false;
    this.frameNumber = 0;
    this.audioSamples = new Int16Array(0);
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new SnesCoreError('ROM_LOAD_FAILED', 'SNES ROM memory allocation failed');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      if (!wasm.loadRom(pointer, rom.byteLength)) {
        throw new SnesCoreError('ROM_LOAD_FAILED', 'Snes9x 2005 failed to load ROM');
      }
    } finally {
      wasm.free(pointer);
    }
    this.readGeometry();
  }

  /** 读取核心几何并确保紧凑输出缓冲足够大；宽高或 stride 非法时终止本帧。 */
  private readGeometry(): void {
    const wasm = this.requireWasm();
    const width = wasm.width();
    const height = wasm.height();
    const stride = wasm.stride();
    if (
      !Number.isFinite(width)
      || !Number.isFinite(height)
      || !Number.isFinite(stride)
      || width <= 0
      || height <= 0
      || width > SNES_MAX_WIDTH
      || height > SNES_MAX_HEIGHT
      || stride < width
    ) {
      throw new SnesCoreError(
        'FRAME_FAILED',
        `Snes9x 2005 invalid geometry: ${width}x${height} stride=${stride}`,
      );
    }
    this.width = width;
    this.height = height;
    this.stride = stride;
    const length = width * height * BYTES_PER_PIXEL;
    if (this.frameBuffer.length !== length) {
      this.frameBuffer = new Uint8Array(length);
    }
  }

  /** 读取核心音频环形缓冲到复用 WASM 内存；没有样本时清空视图。 */
  private readAudio(): void {
    const wasm = this.requireWasm();
    const available = wasm.audioAvailable();
    if (available <= 0) {
      this.audioSamples = new Int16Array(0);
      return;
    }
    const frames = Math.min(available, AUDIO_CAPACITY_FRAMES);
    const memory = wasm.memory.buffer;
    const directPointer = typeof wasm.audioBuffer === 'function' ? wasm.audioBuffer() : 0;
    if (directPointer) {
      const length = frames * AUDIO_CHANNELS;
      if (
        this.audioSamples.buffer === memory
        && this.audioSamples.byteOffset === directPointer
        && this.audioSamples.length === length
      ) return;
      this.audioSamples = new Int16Array(memory, directPointer, length);
      return;
    }
    if (!this.audioPointer) {
      this.audioSamples = new Int16Array(0);
      return;
    }
    const read = wasm.audioRead(this.audioPointer, frames);
    if (read <= 0) {
      this.audioSamples = new Int16Array(0);
      return;
    }
    const length = read * AUDIO_CHANNELS;
    if (
      this.audioSamples.buffer === memory
      && this.audioSamples.byteOffset === this.audioPointer
      && this.audioSamples.length === length
    ) return;
    this.audioSamples = new Int16Array(memory, this.audioPointer, length);
  }

  private readSampleRate(): number {
    const rate = this.requireWasm().audioSampleRate();
    return rate > 0 ? rate : DEFAULT_AUDIO_SAMPLE_RATE;
  }

  private resetRuntimeState(): void {
    this.frameUploadView = null;
    this.region = 'unknown';
    this.frameNumber = 0;
    this.width = SNES_DEFAULT_WIDTH;
    this.height = SNES_DEFAULT_HEIGHT;
    this.stride = SNES_DEFAULT_WIDTH;
    this.audioSampleRate = DEFAULT_AUDIO_SAMPLE_RATE;
    this.audioSamples = new Int16Array(0);
    this.frameBuffer = new Uint8Array(this.width * this.height * BYTES_PER_PIXEL);
    this.frameDirty = false;
  }

  private requireWasm(): SnesWasmExports {
    if (!this.wasm) throw new SnesCoreError('NOT_INITIALIZED', 'SNES WASM is not initialized');
    return this.wasm;
  }
}

/** 校验新构建的 `_analog_*` 导出并映射为可读方法；可选 ABI 保持函数存在性探测。 */
function mapSnesWasmExports(raw: RawAnalogExports): SnesWasmExports {
  const memory = raw?.memory;
  if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
    throw new SnesCoreError('ABI_MISSING', 'Snes9x 2005 ABI is missing readable memory');
  }
  const required: Array<[string, unknown]> = [
    ['_analog_init', raw._analog_init],
    ['_analog_destroy', raw._analog_destroy],
    ['_analog_load_rom', raw._analog_load_rom],
    ['_analog_set_keys', raw._analog_set_keys],
    ['_analog_run_frame', raw._analog_run_frame],
    ['_analog_framebuffer', raw._analog_framebuffer],
    ['_analog_width', raw._analog_width],
    ['_analog_height', raw._analog_height],
    ['_analog_stride', raw._analog_stride],
    ['_analog_audio_sample_rate', raw._analog_audio_sample_rate],
    ['_analog_audio_available', raw._analog_audio_available],
    ['_analog_audio_read', raw._analog_audio_read],
    ['_analog_save_state', raw._analog_save_state],
    ['_analog_state_buffer', raw._analog_state_buffer],
    ['_analog_state_size', raw._analog_state_size],
    ['_analog_load_state', raw._analog_load_state],
    ['_analog_save_battery', raw._analog_save_battery],
    ['_analog_save_buffer', raw._analog_save_buffer],
    ['_analog_save_size', raw._analog_save_size],
    ['_analog_load_battery', raw._analog_load_battery],
    ['_malloc', raw.malloc],
    ['_free', raw.free],
  ];
  const missing = required.filter(([, fn]) => typeof fn !== 'function').map(([name]) => name);
  if (missing.length > 0) {
    throw new SnesCoreError('ABI_MISSING', `Snes9x 2005 ABI is missing exports: ${missing.join(', ')}`);
  }
  return {
    memory,
    init: raw._analog_init.bind(raw),
    destroy: raw._analog_destroy.bind(raw),
    free: raw.free.bind(raw),
    malloc: raw.malloc.bind(raw),
    loadRom: raw._analog_load_rom.bind(raw),
    reset: typeof raw._analog_reset === 'function' ? raw._analog_reset.bind(raw) : undefined,
    setKeys: raw._analog_set_keys.bind(raw),
    setKeys2: typeof raw._analog_set_keys2 === 'function'
      ? raw._analog_set_keys2.bind(raw)
      : raw._analog_set_keys.bind(raw),
    setVideoEnabled: typeof raw._analog_set_video_enabled === 'function' ? raw._analog_set_video_enabled.bind(raw) : undefined,
    setAudioEnabled: typeof raw._analog_set_audio_enabled === 'function' ? raw._analog_set_audio_enabled.bind(raw) : undefined,
    runFrame: raw._analog_run_frame.bind(raw),
    framebuffer: raw._analog_framebuffer.bind(raw),
    width: raw._analog_width.bind(raw),
    height: raw._analog_height.bind(raw),
    stride: raw._analog_stride.bind(raw),
    videoUpdated: typeof raw._analog_video_updated === 'function' ? raw._analog_video_updated.bind(raw) : () => 1,
    audioSampleRate: raw._analog_audio_sample_rate.bind(raw),
    audioBuffer: typeof raw._analog_audio_buffer === 'function' ? raw._analog_audio_buffer.bind(raw) : undefined,
    audioAvailable: raw._analog_audio_available.bind(raw),
    audioRead: raw._analog_audio_read.bind(raw),
    saveState: raw._analog_save_state.bind(raw),
    stateBuffer: raw._analog_state_buffer.bind(raw),
    stateSize: raw._analog_state_size.bind(raw),
    loadState: raw._analog_load_state.bind(raw),
    saveBattery: raw._analog_save_battery.bind(raw),
    saveBuffer: raw._analog_save_buffer.bind(raw),
    saveSize: raw._analog_save_size.bind(raw),
    loadBattery: raw._analog_load_battery.bind(raw),
    saveRtc: typeof raw._analog_save_rtc === 'function' ? raw._analog_save_rtc.bind(raw) : undefined,
    rtcBuffer: typeof raw._analog_rtc_buffer === 'function' ? raw._analog_rtc_buffer.bind(raw) : undefined,
    rtcSize: typeof raw._analog_rtc_size === 'function' ? raw._analog_rtc_size.bind(raw) : undefined,
    loadRtc: typeof raw._analog_load_rtc === 'function' ? raw._analog_load_rtc.bind(raw) : undefined,
    cheatAbiVersion: typeof raw._analog_cheat_abi_version === 'function' ? raw._analog_cheat_abi_version.bind(raw) : undefined,
    cheatsApply: typeof raw._analog_cheats_apply === 'function' ? raw._analog_cheats_apply.bind(raw) : undefined,
    cheatsClear: typeof raw._analog_cheats_clear === 'function' ? raw._analog_cheats_clear.bind(raw) : undefined,
    readMemory: typeof raw._analog_read_memory === 'function' ? raw._analog_read_memory.bind(raw) : undefined,
  };
}

/** 按 ROM 头区域码识别 PAL/NTSC；优先匹配 LoROM 后 HiROM 头并校验标题与校验和特征。 */
function detectSnesRegion(rom: Uint8Array): SnesRegion {
  const header = locateRomHeader(rom);
  if (header < 0) return 'unknown';
  const code = rom[header + 0x19];
  if (code === 0 || code === 1) return 'ntsc';
  if ((code >= 2 && code <= 12) || code === 18) return 'pal';
  if (code >= 13) return 'ntsc';
  return 'unknown';
}

/** 在 LoROM/HiROM 标准偏移中选出一个可用头；小 ROM 只有一个候选。 */
function locateRomHeader(rom: Uint8Array): number {
  const candidates = [0x7fc0, 0xffc0].filter((offset) => offset + 0x20 <= rom.length);
  let best = -1;
  let bestScore = -1;
  for (const offset of candidates) {
    let score = 0;
    const complement = rom[offset + 0x1c] | (rom[offset + 0x1d] << 8);
    const checksum = rom[offset + 0x1e] | (rom[offset + 0x1f] << 8);
    if (((complement + checksum) & 0xffff) === 0xffff) score += 4;
    let printable = 0;
    for (let i = 0; i < 21; i += 1) {
      const value = rom[offset + i];
      if (value >= 0x20 && value <= 0x7e) printable += 1;
    }
    score += printable;
    const mapMode = rom[offset + 0x15];
    const hiRomCandidate = offset === 0xffc0;
    const mapModeHiRom = (mapMode & 0x01) === 0x01;
    if (hiRomCandidate === mapModeHiRom) score += 8;
    if (score > bestScore) {
      best = offset;
      bestScore = score;
    }
  }
  return best;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** 把公开 `SNES_INPUT` 位序转换为 Snes9x 2005 参考核心手柄位序。 */
function toAnalogInputMask(mask: number): number {
  let mapped = 0;
  for (const item of ANALOG_INPUT_MAP) {
    if ((mask & item.publicBit) !== 0) mapped |= item.coreBit;
  }
  return mapped;
}

export interface SnesWasmImportOptions {
  /** 实例化后回填的 WASM 内存；Emscripten 扩容回调依赖它。 */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** 宿主时钟（毫秒），默认 Date.now。 */
  now?: () => number;
}

/**
 * 生成 Snes9x 2005 参考核心所需的 Emscripten 最小宿主导入。
 * 模块 `a` 的 a-e 分别对应 fd_write、内存扩容、两个固定 errno 桩和 Date.now。
 */
export function createSnesWasmImports(
  options: SnesWasmImportOptions = {},
): WebAssembly.Imports {
  let boundMemory: WebAssembly.Memory | null = null;
  const now = options.now ?? (() => Date.now());
  const getMemory = (): WebAssembly.Memory | null => options.getMemory?.() ?? boundMemory;
  const resizeHeap = (newSize: number): number => {
    const memory = getMemory();
    if (!memory) return 0;
    try {
      const currentBytes = memory.buffer.byteLength;
      const requestedBytes = Math.max(currentBytes, Math.ceil(newSize / WASM_PAGE_BYTES) * WASM_PAGE_BYTES);
      if (requestedBytes > currentBytes) {
        memory.grow((requestedBytes - currentBytes) / WASM_PAGE_BYTES);
      }
      return 1;
    } catch {
      return 0;
    }
  };
  const imports: MemoryBindableImports = {
    env: {
      emscripten_date_now: (): number => now(),
      emscripten_resize_heap: resizeHeap,
    },
  };
  Object.defineProperty(imports, MEMORY_BINDING, {
    value: (memory: WebAssembly.Memory): void => {
      boundMemory = memory;
    },
  });
  return imports;
}

/**
 * 从二进制实例化 Snes9x 2005，并把内存绑定回导入闭包以支持堆扩容。
 */
export async function instantiateSnesWasm(
  binary: BufferSource,
  imports?: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
  const resolvedImports = (imports ?? createSnesWasmImports()) as MemoryBindableImports;
  const result = await WebAssembly.instantiate(binary, resolvedImports);
  const instance = 'instance' in result ? result.instance : result;
  const candidate = instance.exports.memory as WebAssembly.Memory | undefined;
  if (candidate && candidate.buffer) {
    resolvedImports[MEMORY_BINDING]?.(candidate);
  }
  return instance;
}

/**
 * 模块职责：提供不依赖 Cocos、微信或 Node 的 mGBA WASM 运行时封装。
 * 宿主只负责注入 WASM 实例化函数；本模块负责 GBA/GB/GBC ROM、输入、RGBA 帧、
 * PCM、快照、电池存档、BIOS 与金手指 ABI。实例化后同一时间只能由单线程驱动。
 */

/** 项目输入位序；低 8 位与 FCEUX_INPUT 一致，GBA 额外使用 L/R。 */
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
/** GBA/GB 共用 4.194304MHz / 70224 cycles 的帧率，约 59.7275fps。 */
export const MGBA_FRAME_RATE = 4_194_304 / 70_224;
export const MGBA_SYSTEM_TYPE = {
  UNKNOWN: 0,
  GBA: 1,
  GB: 2,
  GBC: 3,
} as const;
export type MgbaSystem = 'unknown' | 'gba' | 'gb' | 'gbc';

/** 金手指 ABI 版本；`supportsCheats()` 为真时与 WASM 导出一致。 */
export const MGBA_CHEAT_ABI_VERSION = 1;
/** 单次 `applyCheats` 可提交的最大条目数。 */
export const MGBA_CHEAT_ENTRY_LIMIT = 256;

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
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
  /** 宿主提供的实例化函数；微信可使用 `WXWebAssembly.instantiate`。 */
  instantiate: MgbaWasmInstanceFactory;
  /** 可选阶段回调，只用于诊断，不允许改变核心状态。 */
  onStage?: (stage: MgbaStage) => void;
}

export interface MgbaCheatEntry {
  /**
   * mGBA 支持的原始金手指文本，例如 GBA `XXXXXXXX YYYYYYYY`、GB `XXX-XXX-XXX`。
   * 多行代码可用换行分隔，会作为同一个 mCheatSet 一起解析。
   */
  code: string;
  /** 是否启用，默认 `true`。 */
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

/** 带稳定错误码的核心异常，宿主可据此区分 ABI、ROM、状态和金手指失败。 */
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
}

/**
 * mGBA WASM 高层封装。
 * 返回的帧缓冲和音频视图在下一帧或下一次 ABI 调用前有效；
 * 快照、电池存档和 BIOS 入参由调用方持有独立拷贝。
 */
export class MgbaCore {
  private readonly options: MgbaCoreOptions;
  private wasm: MgbaWasmExports | null = null;
  private frameBuffer = new Uint8Array(MGBA_GBA_WIDTH * MGBA_GBA_HEIGHT * BYTES_PER_PIXEL);
  private audioSamples = new Int16Array(0);
  private width = MGBA_GBA_WIDTH;
  private height = MGBA_GBA_HEIGHT;
  private audioSampleRate = 32_768;
  private frameNumber = 0;
  private system: MgbaSystem = 'unknown';
  private loaded = false;

  constructor(options: MgbaCoreOptions) {
    this.options = options;
  }

  /** 实例化并初始化 mGBA；重复调用会直接返回。 */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createMgbaWasmImports());
    this.wasm = instance.exports as unknown as MgbaWasmExports;
    this.verifyExports();
    // Emscripten standalone WASM 必须先执行静态构造器，再调用核心导出。
    this.wasm._initialize?.();
    this.wasm.mgba_wasm_init();
    this.resetRuntimeState('unknown');
    this.options.onStage?.('wasm-ready');
  }

  /**
   * 可选：在加载 ROM 前注入 BIOS 镜像。
   * 未调用时使用 mGBA 内置 HLE BIOS。已加载 ROM 时注入会立即应用并复位。
   */
  loadBios(bios: Uint8Array): void {
    if (bios.byteLength === 0) {
      throw new MgbaCoreError('BIOS_LOAD_FAILED', 'mGBA BIOS 为空');
    }
    const wasm = this.requireWasm();
    this.options.onStage?.('bios-loading');
    const pointer = wasm.malloc(bios.byteLength);
    if (!pointer) throw new MgbaCoreError('BIOS_LOAD_FAILED', 'mGBA BIOS 内存分配失败');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, bios.byteLength).set(bios);
      const status = wasm.mgba_wasm_load_bios(pointer, bios.byteLength);
      if (status !== STATUS.OK) {
        throw new MgbaCoreError('BIOS_LOAD_FAILED', `mGBA 加载 BIOS 失败：${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    if (this.loaded) this.frameNumber = 0;
  }

  /**
   * 从内存加载 `.gba` / `.gb` / `.gbc` ROM；系统类型由 ROM 头自动识别。
   * 加载失败不会保留半加载状态。
   */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) {
      throw new MgbaCoreError('INVALID_ROM', 'mGBA ROM 为空');
    }
    const wasm = this.requireWasm();
    // 核心会先卸载旧 ROM；若本次加载失败，JS 侧也必须回到未加载状态。
    this.loaded = false;
    this.resetRuntimeState('unknown');
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new MgbaCoreError('ROM_LOAD_FAILED', 'mGBA ROM 内存分配失败');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const status = wasm.mgba_wasm_load_rom(pointer, rom.byteLength);
      if (status !== STATUS.OK) {
        const code = status === STATUS.INVALID_ROM
          ? 'INVALID_ROM'
          : status === STATUS.BIOS_LOAD_FAILED
            ? 'BIOS_LOAD_FAILED'
            : 'ROM_LOAD_FAILED';
        throw new MgbaCoreError(code, `mGBA 加载 ROM 失败：${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    const system = this.readSystem();
    this.resetRuntimeState(system);
    this.loaded = true;
    this.options.onStage?.('rom-ready');
  }

  /** 重置当前 ROM，保留 WASM 实例。 */
  reset(): void {
    const wasm = this.requireWasm();
    const status = wasm.mgba_wasm_reset();
    if (status !== STATUS.OK) {
      throw new MgbaCoreError('RESET_FAILED', `mGBA 重置失败：${status}`);
    }
    this.frameNumber = 0;
  }

  /**
   * 运行一个逻辑帧；输入掩码使用 `MGBA_INPUT` 位序。
   * 返回的帧缓冲和音频视图会被下一帧覆盖。
   */
  runFrame(inputMask: number): MgbaFrameResult {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA 尚未加载 ROM');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.mgba_wasm_set_player_buttons(0, inputMask & 0x3ff);
    const status = wasm.mgba_wasm_run_frame();
    if (status !== STATUS.OK) {
      throw new MgbaCoreError('FRAME_FAILED', `mGBA 运行帧失败：${status}`);
    }

    const framePointer = wasm.mgba_wasm_framebuffer_ptr();
    const frameLength = wasm.mgba_wasm_framebuffer_len();
    const width = wasm.mgba_wasm_framebuffer_width();
    const height = wasm.mgba_wasm_framebuffer_height();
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
        `mGBA 帧缓冲无效：${width}x${height} pointer=${framePointer} length=${frameLength}`,
      );
    }
    this.width = width;
    this.height = height;
    this.frameBuffer = new Uint8Array(wasm.memory.buffer, framePointer, frameLength);

    const audioPointer = wasm.mgba_wasm_audio_ptr();
    const audioLength = wasm.mgba_wasm_audio_len();
    this.audioSamples = audioPointer && audioLength > 0
      ? new Int16Array(wasm.memory.buffer, audioPointer, audioLength)
      : new Int16Array(0);
    this.audioSampleRate = wasm.mgba_wasm_audio_sample_rate();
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

  /** 返回最新 RGBA8888 帧缓冲；下次 `runFrame` 后内容失效。 */
  getFrameBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** 返回最新交错立体声 S16 PCM；下次 `runFrame` 后内容失效。 */
  getAudioSamples(): Int16Array {
    return this.audioSamples;
  }

  /** 返回当前帧声明的视频尺寸。 */
  getVideoSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /** 返回当前帧 PCM 的采样率和声道数。 */
  getAudioFormat(): { sampleRate: number; channels: number } {
    return { sampleRate: this.audioSampleRate, channels: AUDIO_CHANNELS };
  }

  /** 返回已加载 ROM 的系统类型。 */
  getSystem(): MgbaSystem {
    return this.system;
  }

  /** 返回当前待调度的模拟帧率（GBA/GB 约 59.7275fps）。 */
  getFrameRate(): number {
    return MGBA_FRAME_RATE;
  }

  /** 生成独立快照副本；未加载 ROM 或核心拒绝序列化时抛出异常。 */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA 尚未加载 ROM');
    const status = wasm.mgba_wasm_capture_state();
    if (status !== STATUS.OK) {
      throw new MgbaCoreError('STATE_UNAVAILABLE', `mGBA 快照生成失败：${status}`);
    }
    const pointer = wasm.mgba_wasm_state_ptr();
    const length = wasm.mgba_wasm_state_len();
    if (!pointer || length === 0) {
      throw new MgbaCoreError('STATE_UNAVAILABLE', 'mGBA 快照为空');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** 恢复快照；失败时不保留半恢复状态由 mGBA 保证。 */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new MgbaCoreError('STATE_RESTORE_FAILED', 'mGBA 快照为空');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA 尚未加载 ROM');
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) {
      throw new MgbaCoreError('STATE_RESTORE_FAILED', 'mGBA 快照内存分配失败');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const status = wasm.mgba_wasm_restore_state(pointer, state.byteLength);
      if (status !== STATUS.OK) {
        throw new MgbaCoreError('STATE_RESTORE_FAILED', `mGBA 恢复快照失败：${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.frameNumber = 0;
  }

  /** 返回电池 RAM 副本；无电池存档的游戏返回 `null`。 */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    if (!this.loaded) return null;
    const pointer = wasm.mgba_wasm_battery_ptr();
    const length = wasm.mgba_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** 将电池 RAM 写入当前游戏；长度必须与核心声明的存档容量完全一致。 */
  loadBatterySave(data: Uint8Array): void {
    if (data.byteLength === 0) {
      throw new MgbaCoreError('BATTERY_RESTORE_FAILED', 'mGBA battery 数据为空');
    }
    const wasm = this.requireWasm();
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA 尚未加载 ROM');
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) {
      throw new MgbaCoreError('BATTERY_RESTORE_FAILED', 'mGBA battery 内存分配失败');
    }
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const status = wasm.mgba_wasm_load_battery(pointer, data.byteLength);
      if (status !== STATUS.OK) {
        throw new MgbaCoreError('BATTERY_RESTORE_FAILED', `mGBA battery 恢复失败：${status}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** 当前 WASM 是否导出完整金手指 ABI v1；旧二进制返回 `false`。 */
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
   * 原子替换 mGBA 原生金手指列表。
   * 全部条目先校验并在临时 mCheatSet 中解析；非法条目、未加载 ROM 或 ABI 缺失时
   * 抛出异常，且不会破坏当前已生效的金手指。
   */
  applyCheats(entries: readonly MgbaCheatEntry[]): void {
    const wasm = this.wasm;
    const apply = wasm?.mgba_wasm_cheats_apply;
    if (!wasm || typeof apply !== 'function' || !this.supportsCheats()) {
      throw new MgbaCoreError('CHEAT_UNAVAILABLE', 'mGBA ABI 不支持金手指');
    }
    if (!this.loaded) throw new MgbaCoreError('NOT_LOADED', 'mGBA 尚未加载 ROM');
    if (!Array.isArray(entries)) {
      throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA 金手指列表必须是数组');
    }
    if (entries.length > MGBA_CHEAT_ENTRY_LIMIT) {
      throw new MgbaCoreError(
        'CHEAT_APPLY_FAILED',
        `mGBA 金手指条目超过上限：${entries.length} > ${MGBA_CHEAT_ENTRY_LIMIT}`,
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
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA 金手指条目格式无效');
      }
      const enabled = entry.enabled === undefined ? true : entry.enabled;
      if (typeof enabled !== 'boolean') {
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA 金手指启用状态必须是布尔值');
      }
      const bytes = encoder.encode(entry.code);
      if (bytes.length === 0 || bytes.length > 0xffff) {
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA 金手指代码为空或过长');
      }
      if (bytes.includes(0)) {
        throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA 金手指代码包含非法空字节');
      }
      encoded.push({ enabled, bytes });
      totalLength += 3 + bytes.length;
    }

    const pointer = totalLength > 0 ? wasm.malloc(totalLength) : 0;
    if (totalLength > 0 && !pointer) {
      throw new MgbaCoreError('CHEAT_APPLY_FAILED', 'mGBA 金手指内存分配失败');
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
        throw new MgbaCoreError(code, `mGBA 金手指应用失败：${status}`);
      }
    } finally {
      if (pointer) wasm.free(pointer);
    }
  }

  /** 清空 mGBA 原生金手指列表；旧二进制或未初始化时为空操作。 */
  clearCheats(): void {
    const wasm = this.wasm;
    if (!wasm || typeof wasm.mgba_wasm_cheats_clear !== 'function') return;
    wasm.mgba_wasm_cheats_clear();
  }

  /** 释放 mGBA 游戏和运行时；重复调用安全。 */
  dispose(): void {
    try {
      this.wasm?.mgba_wasm_dispose();
    } catch {
      // 已失效的 WASM 也必须释放 JS 引用，避免重复持有大内存对象。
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
    this.audioSamples = new Int16Array(0);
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
    if (!this.wasm) throw new MgbaCoreError('NOT_INITIALIZED', 'mGBA WASM 尚未初始化');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new MgbaCoreError('ABI_MISSING', 'mGBA ABI 缺少可读取的 memory');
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
      throw new MgbaCoreError('ABI_MISSING', `mGBA ABI 缺少导出：${missing.join(', ')}`);
    }
  }
}

export interface MgbaWasmImportOptions {
  /** 供 `clock_time_get` 写入 WASI 结构体；由宿主在实例化后回填。 */
  getMemory?: () => WebAssembly.Memory | null | undefined;
  /** 宿主时钟（毫秒）；默认 Date.now，用于 GBA/GB RTC。 */
  now?: () => number;
}

/**
 * 创建 Emscripten standalone WASM 必需的宿主桩。
 * 这些桩只满足不使用文件系统、动态链接和线程的 mGBA 子集。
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
  return {
    env: {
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
 * 从二进制实例化 mGBA，供 Web、Node 测试和自定义宿主复用。
 * 默认 imports 会自动把 `clock_time_get` 绑定到新实例的 memory。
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

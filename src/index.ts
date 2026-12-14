/**
 * 模块职责：提供不依赖 Cocos、微信或 Node 的 FCEUX Libretro WASM 运行时。
 * 宿主只负责注入 WASM 实例化函数；本模块负责 ROM、输入、RGBA 帧、PCM、快照和
 * battery RAM 的 ABI 封装。实例化后同一时间只能由一个线程驱动 `runFrame`。
 */

/** 项目 NES 输入位序；与正式项目 `NES_BUTTON` 保持一致。 */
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

/** FCEUX WASM 默认视频尺寸；实际尺寸以每帧 ABI 返回值回准。 */
export const FCEUX_DEFAULT_WIDTH = 256;
export const FCEUX_DEFAULT_HEIGHT = 240;
/** FCEUX 2.7.0 `bmap` 中启用的 mapper；最终兼容性仍以 ROM 实际加载结果为准。 */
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

const AUDIO_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;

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
  /** 宿主提供的实例化函数；微信可使用 `WXWebAssembly.instantiate`。 */
  instantiate: FceuxWasmInstanceFactory;
  /** 可选阶段回调，只用于诊断，不允许改变核心状态。 */
  onStage?: (stage: FceuxStage) => void;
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
  | 'RESET_FAILED';

/** 带稳定错误码的核心异常，宿主可据此区分 ABI、ROM 和状态恢复失败。 */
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
}

/**
 * FCEUX WASM 高层封装。
 * 所有返回的帧、音频和 battery 视图只在下一帧或下一次 ABI 调用前有效；
 * 快照 API 会主动复制，调用方可以长期保存。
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

  /** 实例化并初始化 FCEUX；重复调用会直接返回。 */
  async initialize(): Promise<void> {
    if (this.wasm) return;
    this.options.onStage?.('wasm-instantiating');
    const instance = await this.options.instantiate(createFceuxWasmImports());
    this.wasm = instance.exports as unknown as FceuxWasmExports;
    this.verifyExports();
    // Emscripten standalone WASM 必须先执行静态构造器，再调用核心导出。
    this.wasm._initialize?.();
    this.wasm.fceux_wasm_init();
    this.resetRuntimeState();
    this.options.onStage?.('wasm-ready');
  }

  /**
   * 从内存加载 `.nes` ROM。
   * 只允许在 `initialize()` 之后调用；加载失败不会保留半加载状态。
   */
  loadRom(rom: Uint8Array): void {
    if (rom.byteLength === 0) throw new FceuxCoreError('INVALID_ROM', 'FCEUX ROM 为空');
    const wasm = this.requireWasm();
    this.options.onStage?.('rom-loading');
    const pointer = wasm.malloc(rom.byteLength);
    if (!pointer) throw new FceuxCoreError('ROM_LOAD_FAILED', 'FCEUX ROM 内存分配失败');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, rom.byteLength).set(rom);
      const result = wasm.fceux_wasm_load_rom(pointer, rom.byteLength);
      if (result !== 0) {
        throw new FceuxCoreError('ROM_LOAD_FAILED', `FCEUX 加载 ROM 失败：${result}`);
      }
    } finally {
      wasm.free(pointer);
    }
    this.resetRuntimeState();
    this.options.onStage?.('rom-ready');
  }

  /** 重置当前 ROM，保留 WASM 实例。 */
  reset(): void {
    const wasm = this.requireWasm();
    const result = wasm.fceux_wasm_reset();
    if (result !== 0) throw new FceuxCoreError('RESET_FAILED', `FCEUX 重置失败：${result}`);
    this.resetRuntimeState();
  }

  /**
   * 运行一个逻辑帧。
   * 两个输入掩码都使用 `FCEUX_INPUT` 位序；返回的帧缓冲和音频视图会被下一帧覆盖。
   */
  runFrame(inputMask: number, player2Mask = 0): FceuxFrameResult {
    const wasm = this.requireWasm();
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    wasm.fceux_wasm_set_player_buttons(0, inputMask & 0xff);
    wasm.fceux_wasm_set_player_buttons(1, player2Mask & 0xff);
    const result = wasm.fceux_wasm_run_frame();
    if (result !== 0) throw new FceuxCoreError('FRAME_FAILED', `FCEUX 运行帧失败：${result}`);

    const framePointer = wasm.fceux_wasm_framebuffer_ptr();
    const frameLength = wasm.fceux_wasm_framebuffer_len();
    this.width = wasm.fceux_wasm_framebuffer_width();
    this.height = wasm.fceux_wasm_framebuffer_height();
    const expectedFrameBytes = this.width * this.height * BYTES_PER_PIXEL;
    if (!framePointer || frameLength !== expectedFrameBytes) {
      throw new FceuxCoreError(
        'FRAME_FAILED',
        `FCEUX 帧缓冲无效：pointer=${framePointer} length=${frameLength}`,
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

  /** 返回最新 RGBA 帧缓冲；下次 `runFrame` 后内容失效。 */
  getFrameBuffer(): Uint8Array {
    return this.frameBuffer;
  }

  /** 返回最新交错立体声 PCM；下次 `runFrame` 后内容失效。 */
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

  /** 生成独立快照副本；未加载 ROM 或核心拒绝序列化时抛出异常。 */
  saveState(): Uint8Array {
    const wasm = this.requireWasm();
    const length = wasm.fceux_wasm_capture_state();
    const pointer = wasm.fceux_wasm_state_ptr();
    if (!pointer || length === 0) {
      throw new FceuxCoreError('STATE_UNAVAILABLE', 'FCEUX 快照生成失败');
    }
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** 恢复快照；失败时核心状态由 FCEUX 自行保证为未恢复。 */
  loadState(state: Uint8Array): void {
    if (state.byteLength === 0) {
      throw new FceuxCoreError('STATE_RESTORE_FAILED', 'FCEUX 快照为空');
    }
    const wasm = this.requireWasm();
    const pointer = wasm.malloc(state.byteLength);
    if (!pointer) throw new FceuxCoreError('STATE_RESTORE_FAILED', 'FCEUX 快照内存分配失败');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, state.byteLength).set(state);
      const result = wasm.fceux_wasm_restore_state(pointer, state.byteLength);
      if (result !== 0) {
        throw new FceuxCoreError('STATE_RESTORE_FAILED', `FCEUX 恢复快照失败：${result}`);
      }
      this.frameNumber = 0;
    } finally {
      wasm.free(pointer);
    }
  }

  /** 返回 battery RAM 副本；无 battery 的游戏返回 `null`。 */
  getBatterySave(): Uint8Array | null {
    const wasm = this.requireWasm();
    const pointer = wasm.fceux_wasm_battery_ptr();
    const length = wasm.fceux_wasm_battery_len();
    if (!pointer || length === 0) return null;
    return new Uint8Array(wasm.memory.buffer, pointer, length).slice();
  }

  /** 将 battery RAM 写入当前游戏；长度必须与核心声明容量完全一致。 */
  loadBatterySave(data: Uint8Array): void {
    const wasm = this.requireWasm();
    const pointer = wasm.malloc(data.byteLength);
    if (!pointer) throw new FceuxCoreError('BATTERY_RESTORE_FAILED', 'FCEUX battery 内存分配失败');
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.byteLength).set(data);
      const result = wasm.fceux_wasm_load_battery(pointer, data.byteLength);
      if (result !== 0) {
        throw new FceuxCoreError('BATTERY_RESTORE_FAILED', `FCEUX battery 恢复失败：${result}`);
      }
    } finally {
      wasm.free(pointer);
    }
  }

  /** 释放 FCEUX 游戏和 Libretro 运行时；重复调用安全。 */
  dispose(): void {
    try {
      this.wasm?.fceux_wasm_dispose();
    } catch {
      // 已失效的 WASM 也必须释放 JS 引用，避免重复持有大内存对象。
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
    if (!this.wasm) throw new FceuxCoreError('NOT_INITIALIZED', 'FCEUX WASM 尚未初始化');
    return this.wasm;
  }

  private verifyExports(): void {
    const wasm = this.requireWasm();
    const memory = wasm.memory as WebAssembly.Memory | undefined;
    if (!memory || !memory.buffer || typeof memory.buffer.byteLength !== 'number') {
      throw new FceuxCoreError('ABI_MISSING', 'FCEUX ABI 缺少可读取的 memory');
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
      throw new FceuxCoreError('ABI_MISSING', `FCEUX ABI 缺少导出：${missing.join(', ')}`);
    }
  }
}

/**
 * 创建 Emscripten standalone WASM 必需的宿主桩。
 * 这些桩只满足不使用文件系统、时钟和终端的 FCEUX 子集；调用方不得替换为有副作用实现。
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

/** 从二进制实例化 FCEUX，供 Web、Node 测试和自定义宿主复用。 */
export async function instantiateFceuxWasm(
  binary: BufferSource,
  imports: WebAssembly.Imports = createFceuxWasmImports(),
): Promise<WebAssembly.Instance> {
  const result = await WebAssembly.instantiate(binary, imports);
  return result.instance;
}

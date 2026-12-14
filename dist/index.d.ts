/**
 * 模块职责：提供不依赖 Cocos、微信或 Node 的 FCEUX Libretro WASM 运行时。
 * 宿主只负责注入 WASM 实例化函数；本模块负责 ROM、输入、RGBA 帧、PCM、快照和
 * battery RAM 的 ABI 封装。实例化后同一时间只能由一个线程驱动 `runFrame`。
 */
/** 项目 NES 输入位序；与正式项目 `NES_BUTTON` 保持一致。 */
export declare const FCEUX_INPUT: {
    readonly A: number;
    readonly B: number;
    readonly SELECT: number;
    readonly START: number;
    readonly UP: number;
    readonly DOWN: number;
    readonly LEFT: number;
    readonly RIGHT: number;
};
export type FceuxInputButton = keyof typeof FCEUX_INPUT;
/** FCEUX WASM 默认视频尺寸；实际尺寸以每帧 ABI 返回值回准。 */
export declare const FCEUX_DEFAULT_WIDTH = 256;
export declare const FCEUX_DEFAULT_HEIGHT = 240;
/** FCEUX 2.7.0 `bmap` 中启用的 mapper；最终兼容性仍以 ROM 实际加载结果为准。 */
export declare const FCEUX_SUPPORTED_MAPPERS: readonly number[];
export declare const FCEUX_STATE_VERSION = "fceux-libretro-state-v1";
export type FceuxWasmInstanceFactory = (imports: WebAssembly.Imports) => Promise<WebAssembly.Instance>;
export type FceuxStage = 'wasm-instantiating' | 'wasm-ready' | 'rom-loading' | 'rom-ready' | 'disposed';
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
export type FceuxCoreErrorCode = 'NOT_INITIALIZED' | 'INVALID_ROM' | 'ABI_MISSING' | 'ROM_LOAD_FAILED' | 'FRAME_FAILED' | 'STATE_UNAVAILABLE' | 'STATE_RESTORE_FAILED' | 'BATTERY_RESTORE_FAILED' | 'RESET_FAILED';
/** 带稳定错误码的核心异常，宿主可据此区分 ABI、ROM 和状态恢复失败。 */
export declare class FceuxCoreError extends Error {
    readonly code: FceuxCoreErrorCode;
    constructor(code: FceuxCoreErrorCode, message: string);
}
/**
 * FCEUX WASM 高层封装。
 * 所有返回的帧、音频和 battery 视图只在下一帧或下一次 ABI 调用前有效；
 * 快照 API 会主动复制，调用方可以长期保存。
 */
export declare class FceuxCore {
    private readonly options;
    private wasm;
    private frameBuffer;
    private audioSamples;
    private width;
    private height;
    private audioSampleRate;
    private frameNumber;
    constructor(options: FceuxCoreOptions);
    /** 实例化并初始化 FCEUX；重复调用会直接返回。 */
    initialize(): Promise<void>;
    /**
     * 从内存加载 `.nes` ROM。
     * 只允许在 `initialize()` 之后调用；加载失败不会保留半加载状态。
     */
    loadRom(rom: Uint8Array): void;
    /** 重置当前 ROM，保留 WASM 实例。 */
    reset(): void;
    /**
     * 运行一个逻辑帧。
     * 两个输入掩码都使用 `FCEUX_INPUT` 位序；返回的帧缓冲和音频视图会被下一帧覆盖。
     */
    runFrame(inputMask: number, player2Mask?: number): FceuxFrameResult;
    /** 返回最新 RGBA 帧缓冲；下次 `runFrame` 后内容失效。 */
    getFrameBuffer(): Uint8Array;
    /** 返回最新交错立体声 PCM；下次 `runFrame` 后内容失效。 */
    getAudioSamples(): Int16Array;
    /** 返回当前帧声明的视频尺寸。 */
    getVideoSize(): {
        width: number;
        height: number;
    };
    /** 返回当前帧 PCM 的采样率和声道数。 */
    getAudioFormat(): {
        sampleRate: number;
        channels: number;
    };
    /** 生成独立快照副本；未加载 ROM 或核心拒绝序列化时抛出异常。 */
    saveState(): Uint8Array;
    /** 恢复快照；失败时核心状态由 FCEUX 自行保证为未恢复。 */
    loadState(state: Uint8Array): void;
    /** 返回 battery RAM 副本；无 battery 的游戏返回 `null`。 */
    getBatterySave(): Uint8Array | null;
    /** 将 battery RAM 写入当前游戏；长度必须与核心声明容量完全一致。 */
    loadBatterySave(data: Uint8Array): void;
    /** 释放 FCEUX 游戏和 Libretro 运行时；重复调用安全。 */
    dispose(): void;
    private resetRuntimeState;
    private requireWasm;
    private verifyExports;
}
/**
 * 创建 Emscripten standalone WASM 必需的宿主桩。
 * 这些桩只满足不使用文件系统、时钟和终端的 FCEUX 子集；调用方不得替换为有副作用实现。
 */
export declare function createFceuxWasmImports(): WebAssembly.Imports;
/** 从二进制实例化 FCEUX，供 Web、Node 测试和自定义宿主复用。 */
export declare function instantiateFceuxWasm(binary: BufferSource, imports?: WebAssembly.Imports): Promise<WebAssembly.Instance>;
//# sourceMappingURL=index.d.ts.map
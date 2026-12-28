# @nostplay/sfc-core

宿主无关的 Snes9x 2005 WebAssembly 运行时，用于超级任天堂（SFC/SNES）模拟。
运行核心不导入 Cocos、微信、DOM 或 Node API，宿主只需注入 WASM 实例化工厂。

[English](README.md)

> 本包是独立封装 Snes9x 2005 的包，不是 Snes9x 或 libretro 官方发布。
> Snes9x 使用 **Snes9x 许可证**，仅允许非商业/个人使用；商业使用需取得
> Snes9x 版权方许可。`libretro-common` 使用 MIT 许可证。再分发前请阅读
> `NOTICE.md`、`SOURCE.md` 和 `THIRD_PARTY_NOTICES.md`。

## 用法

```ts
import {
  SNES_INPUT,
  SnesCore,
  instantiateSnesWasm,
} from '@nostplay/sfc-core';

const wasmBytes = await fetch('/snes/snes.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new SnesCore({
  instantiate: (imports) => instantiateSnesWasm(wasmBytes, imports),
});
await core.initialize();
core.loadRom(romBytes);

const frame = core.runFrame(SNES_INPUT.A, 0);
// 帧缓冲按显示帧惰性复制，首次读取时把 WASM stride 整理为紧凑 RGBA8888。
const rgba = core.getFrameBuffer();
const pcm = core.getAudioSamples(); // 32040Hz 交错 S16 立体声
```

## WebAssembly ABI

打包核心使用 Snes9x 2005 参考 `_analog_*` ABI：

- `_analog_init` / `_analog_destroy` / `_analog_load_rom`
- `_analog_set_keys` / `_analog_set_keys2`
- `_analog_run_frame`
- `_analog_framebuffer` / `_analog_width` / `_analog_height` / `_analog_stride`
- `_analog_audio_sample_rate` / `_analog_audio_available` / `_analog_audio_read`
- `_analog_save_state` / `_analog_state_buffer` / `_analog_state_size` /
  `_analog_load_state`
- `_analog_save_battery` / `_analog_save_buffer` / `_analog_save_size` /
  `_analog_load_battery`

TypeScript 包装层把 Emscripten 压缩后的导出字母映射为可读方法，并提供最小
Emscripten 宿主导入。

## 说明

- 视频输出为紧凑 RGB565；`getFrameUploadBuffer()` 直接返回 WASM 内存视图供
  零拷贝纹理上传，`getFrameBuffer()` 仅在调用方需要时转换为 RGBA8888。
- 音频为 32040Hz 立体声 S16 PCM；包装层不做 JS 重采样，宿主可按源采样率
  创建 `AudioBuffer`，交由 WebAudio 原生重采样。
- 通过 `_analog_set_keys2` 支持双人手柄。
- 支持即时存档、SRAM 电池存档和 S-RTC/SPC7110 RTC 电池内存；原生
  Action Replay / Game Genie 作弊采用原子列表 ABI。
- 打包 WASM 不依赖 WebAssembly SIMD128。

## 包内容

- `src/index.ts`：宿主无关 TypeScript 包装层。
- `native/snes_wasm.c`：原生宿主适配层与扩展 ABI。
- `wasm/snes.wasm`：Snes9x 2005 WebAssembly 核心。
- `wasm/snes.wasm.br`：供微信原生加载的 Brotli 压缩核心。
- `test/core.test.mjs`：基于合成 LoROM 的 Node 测试。

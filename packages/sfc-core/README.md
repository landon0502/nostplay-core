# @nostplay/sfc-core

A host-agnostic Snes9x 2005 WebAssembly runtime for Super Nintendo
Entertainment System emulation. The package does not import Cocos, WeChat,
DOM or Node APIs in its runtime core. The host injects a WASM instance factory.

[Chinese](README.zh-CN.md)

> This is an independent package wrapping Snes9x 2005, not an official Snes9x
> or libretro release. Snes9x is distributed under the **Snes9x license**,
> which permits non-commercial use and personal use only; commercial use
> requires permission from the Snes9x copyright holders. `libretro-common` is
> MIT. Review `NOTICE.md`, `SOURCE.md` and `THIRD_PARTY_NOTICES.md` before
> redistribution.

## Usage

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
// 帧缓冲按显示帧惰性复制，WASM stride 会在此处整理为紧凑 RGBA8888。
const rgba = core.getFrameBuffer();
const pcm = core.getAudioSamples(); // 32040Hz 交错 S16 立体声
```

## WebAssembly ABI

The packaged core exposes the Snes9x 2005 reference `_analog_*` ABI:

- `_analog_init` / `_analog_destroy` / `_analog_load_rom`
- `_analog_set_keys` / `_analog_set_keys2`
- `_analog_run_frame`
- `_analog_framebuffer` / `_analog_width` / `_analog_height` / `_analog_stride`
- `_analog_audio_sample_rate` / `_analog_audio_available` / `_analog_audio_read`
- `_analog_save_state` / `_analog_state_buffer` / `_analog_state_size` /
  `_analog_load_state`
- `_analog_save_battery` / `_analog_save_buffer` / `_analog_save_size` /
  `_analog_load_battery`

The TypeScript wrapper maps the minified Emscripten export letters to readable
methods and provides the minimal Emscripten host imports.

## Notes

- Video frames are compact RGB565; `getFrameUploadBuffer()` exposes the WASM view
  for zero-copy texture upload and `getFrameBuffer()` converts to RGBA8888 on demand.
- Audio is 32040Hz stereo S16 PCM. The wrapper does not resample; the host
  audio output can create an `AudioBuffer` at the source sample rate and let
  WebAudio resample natively.
- Two SNES controller ports are supported through `_analog_set_keys2`.
- Save states, SRAM battery saves and S-RTC/SPC7110 RTC battery memory are
  supported. Native Action Replay / Game Genie cheats use an atomic list ABI.
- The packaged WASM works without WebAssembly SIMD128.

## Package contents

- `src/index.ts`: host-agnostic TypeScript wrapper.
- `native/snes_wasm.c`: native host adapter and extended ABI.
- `wasm/snes.wasm`: Snes9x 2005 WebAssembly core.
- `wasm/snes.wasm.br`: Brotli-compressed core for WeChat native loading.
- `test/core.test.mjs`: Node tests using a synthetic LoROM.

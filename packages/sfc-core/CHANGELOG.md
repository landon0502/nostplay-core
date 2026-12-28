# @nostplay/sfc-core

## 2.2.0

### Minor Changes

- Emit compact RGB565 frames directly from the Snes9x 2005 core for zero-copy
  RGB565 texture upload (no per-pixel color lookup in WASM); `getFrameBuffer()`
  converts to RGBA8888 only when explicitly requested.
- Expose `_analog_audio_buffer` so the wrapper reads PCM directly from the
  reusable WASM audio buffer without the extra `_analog_audio_read` copy.

## 2.1.0

### Minor Changes

- Add native cheat ABI (`_analog_cheat_*`, `_analog_read_memory`) using the
  Snes9x 2005 Action Replay / Game Genie engine with atomic replacement.
- Add RTC battery memory ABI (`_analog_save_rtc`, `_analog_rtc_buffer`,
  `_analog_rtc_size`, `_analog_load_rtc`) for S-RTC and SPC7110 RTC games.
- Add video/audio frame control and reset ABI (`_analog_set_video_enabled`,
  `_analog_set_audio_enabled`, `_analog_video_updated`, `_analog_reset`).
- Rebuild Snes9x 2005 with function/data sections, section garbage collection
  and stripping (LTO disabled and Binaryen `--roundtrip` LEB canonicalization applied to
  avoid `LEB encoded value overflow` in WeChat device WASM runtimes); use LUT RGB565→RGBA8888 conversion into compact rows and
  expose a zero-copy WASM frame view for texture upload; add local adapter
  source `native/snes_wasm.c`.

## 2.0.0

### Major Changes

- Switch the WebAssembly core to Snes9x 2005 (`libretro/snes9x2005`,
  commit `a79dfe9`) using the reference `_analog_*` ABI: packed RGBA8888
  framebuffer with stride-aware lazy copy, 32040Hz stereo S16 PCM through a
  reusable WASM audio buffer, save states and SRAM battery saves.
- Update the Emscripten host imports to the reference core's minimal module
  `a` contract (heap resize callback, stdio stub, fixed errno stubs and host
  clock).
- Add `wasm/snes.wasm.br` for WeChat native Brotli loading.
- Update NTSC/PAL frame-rate constants to Snes9x 2005 timing (about 60.0985
  fps / 50.4673 fps) and detect PAL from the ROM header.
- Native cheat ABI and RTC battery memory are not exposed by this core build;
  RTC queries return `null` and cheat calls report `CHEAT_UNAVAILABLE`.

## 1.0.1

### Patch Changes

- Optimize WASM hot paths: build with LTO/function-sections and garbage collection, speed up RGB565→RGBA8888 conversion with component lookup tables (SIMD path remains optional and off for device compatibility), pre-reserve audio buffers, and cache WASM framebuffer/audio TypedArray views to reduce per-frame allocations.

## 1.0.0

### Major Changes

- Initial release: host-agnostic Snes9x WebAssembly runtime for Super Nintendo
  Entertainment System emulation, with browser and WeChat mini-game host
  injection.

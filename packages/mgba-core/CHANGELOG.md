# @nostplay/mgba-core

## 1.0.4

### Patch Changes

- Rebind the metadata Int32Array view after `mgba_wasm_step` so frame stepping
  that grows linear memory no longer reads a detached view and reports
  `invalid framebuffer: undefinedxundefined`.

## 1.0.3

### Patch Changes

- Switch all WASM variants to growable linear memory (`ALLOW_MEMORY_GROWTH=1`,
  64 MiB initial, 128 MiB maximum) so 32 MiB GBA ROMs load on WeChat while
  staying within the WXWebAssembly linear-memory limit.
- Bind the instance memory into the core-provided WASM imports so
  `emscripten_resize_heap` can grow memory for hosts that forward imports.

## 1.0.2

### Patch Changes

- Increase the fixed WASM linear memory from 64 MiB to 256 MiB for all
  variants, so full-size 32 MiB GBA ROMs have headroom during loading and can
  run without `ROM_LOAD_FAILED` or memory out-of-bounds errors.

## 1.0.1

### Minor Changes

- Upgrade the embedded mGBA source to the `0.11` branch (`0.11.1`, commit
  `bf6f8760e3e138a855a760e8bfdc6edf4bc21b1b`) and adapt the native ABI to the
  `mColor` / `mAudioBuffer` / `currentVideoSize` APIs.
- Split GBA and GB/GBC into separate WASM cores (`mgba.wasm`,
  `mgba-simd.wasm`, `mgba-gb.wasm`, `mgba-gb-simd.wasm`) with scalar and
  SIMD128 variants to reduce per-platform code size.
- Switch the mGBA build to 16-bit RGB565 output (`COLOR_16_BIT` +
  `COLOR_5_6_5`) and hand mGBA's video buffer directly to hosts as a zero-copy
  RGB565 frame view; add native audio capture toggle and direct audio buffer
  export; refresh metadata after loadState.
- Skip framebuffer validation on video-skipped frames and enable function/data
  sections so unused code is removed from both WASM variants.
- Replace ARM/Thumb instruction-table indirect dispatch with generated direct
  switch dispatch (`native/arm-dispatch/`), improving CPU execution throughput
  by roughly 25-35% on memory/gameplay-heavy workloads.
- Add `mgba_wasm_step` + `mgba_wasm_meta_ptr` combined frame stepping so hosts
  read frame/audio metadata from one WASM memory view instead of ~10 JS/WASM
  calls per frame.
- Remove C++ STL dependencies from the native adapter and canonicalize LEB128
  encoding for WeChat device WASM runtimes.
- Cache framebuffer and PCM TypedArray views across frames instead of recreating
  wrappers every `runFrame`.
- Add `getFrameUploadBuffer()`, `getFrameFormat()` and `getMemoryBytes()` helpers
  for zero-copy texture upload and runtime memory diagnostics.

## 1.0.0

### Major Changes

- Initial release: host-agnostic mGBA 0.10.5 Libretro-memory-style WebAssembly
  runtime for GBA, GB and GBC.
- Adds GBA/GB/GBC ROM loading, RGB565 frame output, stereo PCM,
  10-button input, savestates with RTC extdata, battery save round-trip,
  optional external BIOS injection, and cheat ABI v1 (atomic apply/clear).
- Adds WeChat `WXWebAssembly` and browser host injection patterns, package
  verification and corresponding-source archive tooling.

---
'@nostplay/sfc-core': patch
---

Optimize SFC runtime hot paths: enable WASM LTO/gc-sections, speed up RGB565 to RGBA8888 frame conversion with component lookup tables while keeping the binary SIMD-free for device compatibility, pre-reserve audio collection, and cache framebuffer/audio TypedArray views to avoid per-frame allocations.

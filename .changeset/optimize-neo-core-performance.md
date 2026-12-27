---
'@nostplay/neo-core': patch
---

Optimize Neo Geo runtime hot paths: build the FBNeo subset with LTO, pack 32-bit framebuffer conversion stores, add optional raw XRGB8888 framebuffer output (no WASM-side conversion), toggle audio interpolation and 44.1/48 kHz output, reference ROM/BIOS archives without a second copy, patch plutosvg's setjmp usage for LTO, keep WASM memory bounded at 32 MiB initial / 512 MiB maximum, cache framebuffer/PCM TypedArray views plus video size to avoid per-frame allocations, add fixed frameskip, per-frame video-rendering toggle with `videoUpdated` reporting, hard audio-synthesis toggle (`neo_wasm_set_audio_enabled` / `setAudioEnabled`), memory-usage reporting (`getMemoryBytes`), optional 16-bit RGB565 raw framebuffer output (`colorDepth32: false`, `neo_wasm_set_color_depth32`, `neo_wasm_framebuffer_format`), and trim the WASM by removing the large CJK bitmap font and MAME artwork/SVG renderer (7.6 MB -> 3.6 MB).

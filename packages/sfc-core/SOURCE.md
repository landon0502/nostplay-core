# Corresponding Source

This document identifies the source code for the object code distributed in
`@nostplay/sfc-core` (npm scoped package).

## Exact upstream revision

- Upstream repository: <https://github.com/libretro/snes9x2005>
- Commit: `a79dfe9047e7fec58808aefe48ad2bf499c7af11`
- Commit tree: <https://github.com/libretro/snes9x2005/tree/a79dfe9047e7fec58808aefe48ad2bf499c7af11>
- Upstream archive: <https://github.com/libretro/snes9x2005/archive/a79dfe9047e7fec58808aefe48ad2bf499c7af11.tar.gz>
- Upstream project: Snes9x 2005 (libretro core, based on Snes9x 1.43 and the
  CATSFC/NDSSFC low-power line).
- Upstream license: Snes9x license in `LICENSE` (non-commercial and personal
  use only; see `LICENSE` and `NOTICE.md`), plus libretro-common (MIT).

## Packaged runtime

`wasm/snes.wasm` is the Snes9x 2005 WebAssembly core exposing the reference
`_analog_*` ABI used by the 红白街机厅 SFC runtime:

- `_analog_init`, `_analog_destroy`, `_analog_load_rom`, `_analog_run_frame`
- `_analog_set_keys`, `_analog_set_keys2` (two-player input)
- `_analog_framebuffer`, `_analog_width`, `_analog_height`, `_analog_stride`
  (compact RGB565, stride equals current width)
- `_analog_audio_sample_rate`, `_analog_audio_available`,
  `_analog_audio_read` (32040 Hz stereo S16 PCM)
- `_analog_save_state`, `_analog_save_state_without_battery`,
  `_analog_state_buffer`, `_analog_state_size`, `_analog_load_state`
- `_analog_save_battery`, `_analog_save_buffer`, `_analog_save_size`,
  `_analog_load_battery`
- `_analog_save_rtc`, `_analog_rtc_buffer`, `_analog_rtc_size`,
  `_analog_load_rtc` (20-byte S-RTC / SPC7110 RTC battery memory)
- `_analog_cheat_abi_version`, `_analog_cheats_apply`, `_analog_cheats_clear`,
  `_analog_read_memory` (atomic Action Replay / Game Genie list)
- `_analog_set_video_enabled`, `_analog_set_audio_enabled`,
  `_analog_video_updated`, `_analog_reset`

The WASM module is built from the pinned Snes9x 2005 sources plus the local
adapter in `native/snes_wasm.c` (compact RGB565 output, direct 32040Hz PCM ring,
S-RTC/SPC7110 RTC memory and atomic cheat ABI) with `-O3`, function/data
sections, `--gc-sections` and `--strip-all`. LTO is intentionally disabled
because the LTO-inlined `_analog_load_rom` body triggers a WeChat device WASM
compiler error (`compile[_analog_load_rom] failed: LEB encoded value overflow`).
It imports `emscripten_date_now` and `emscripten_resize_heap` from `env`. The TypeScript wrapper in `src/index.ts`
maps the exports and supplies the minimal host imports. The binary does not
include ROMs, BIOS files or assets.

The previous PocketSNES/snes9x2002 adapter files remain in the repository only
for historical reference and are not part of the packaged runtime; `src/`,
`native/snes_wasm.c` and `wasm/` are the current implementation.

## Packaged binaries

- `wasm/snes.wasm`
  - Size: 709,101 bytes
  - SHA-256: `9664794d33a290cd4217128dd397e233c6378818716f23aed999f51faac99638`
- `wasm/snes.wasm.br` (Brotli, quality 11)
  - Size: 113,347 bytes
  - SHA-256: `ca81800d2d51c9b1f2ef99298907485055f2ec66a1ee59c509310064e1c845d7`

---
'@nostplay/sfc-core': major
---

Add `@nostplay/sfc-core`: a Super Nintendo WebAssembly runtime built from
pinned PocketSNES (libretro/snes9x2002, a Snes9x 1.39 port optimized for
low-power devices), with browser and WeChat mini-game host
injection. Loads `.sfc`/`.smc` ROMs in memory, with dynamic RGBA8888 output,
32040 Hz stereo PCM, two-player 12-button input, NTSC/PAL region and frame
rate reporting, savestates, SRAM saves, atomic Game Genie/Action
Replay cheat ABI v1, PocketSNES special chip support, local compatibility
fixes for 8 MiB/ExHiROM ROMs and PAL detection, and source archive and
package verification scripts. Note: Snes9x uses a non-commercial,
personal-use license; see `LICENSE` and `NOTICE.md`.

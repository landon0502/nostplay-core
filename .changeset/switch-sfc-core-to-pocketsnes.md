---
'@nostplay/sfc-core': patch
---

Switch `@nostplay/sfc-core` to PocketSNES (`libretro/snes9x2002`): roughly 2x
faster on typical 2D titles, about 659 KiB WASM, 7/8 MiB and ExHiROM support,
standard PAL detection, and snes9x2002 cheat handling. Video output is
`256x224` (or `256x239` with overscan); RTC battery queries return `null`.

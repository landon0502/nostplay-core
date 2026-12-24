---
'@nostplay/neo-core': major
---

Add `@nostplay/neo-core`: a Neo Geo AES/MVS WebAssembly runtime built from
pinned FinalBurn Neo (FBNeo, non-commercial license with MAME terms), with
browser and WeChat mini-game host injection. Loads MAME/FBNeo Neo Geo ROM set
ZIP archives directly (`loadRom(romZip, biosZip, { setName })`) together with
the user-supplied `neogeo.zip` BIOS; no ZIP-to-`.neo` converter is bundled.
Provides 304x224 RGBA8888 output, stereo S16 PCM, two-player 10-button input,
AES/MVS and region BIOS profiles, FBNeo savestates, and a 196,608-byte battery
save blob (64 KiB NVRAM + 128 KiB MemoryCard), plus Emscripten memory-archive
and Musashi patches, package verification and corresponding-source archive
tooling. Note: FBNeo's license is non-commercial and requires modified source
to be made public; see `LICENSE`, `NOTICE.md` and `SOURCE.md`.

# Changelog

## Unreleased

- Add the 4-player input ABI to the WASM adapter:
  `fceux_wasm_max_players`, `fceux_wasm_four_player_enabled`, and
  `fceux_wasm_set_four_player`; `fceux_wasm_set_player_buttons` now accepts ports
  0-3, and ports 2/3 are enabled automatically for Four Score / Famicom 4-player
  ROMs detected by FCEUX's CRC32 database or when forced by the host.
- Add `FceuxCore.supportsFourPlayers`, `isFourPlayerEnabled`, and
  `setFourPlayerEnabled`; `runFrame` now accepts up to four joypad masks, with
  safe 2-player fallback for legacy binaries.
- Add the NES cheat ABI to the WASM adapter: `fceux_wasm_cheat_abi_version`,
  `fceux_wasm_cheats_apply`, `fceux_wasm_cheats_clear`, `fceux_wasm_read_ram`,
  and `fceux_wasm_write_ram`, supporting Game Genie/read replacement, conditional
  replacement, periodic zero-page RAM freeze, and direct 2KB internal RAM access.
- Add `FceuxCore.supportsCheats`, `applyCheats`, `clearCheats`, `readRam`, and
  `writeRam`, with atomic validation, cleanup on ROM load/dispose, and safe
  fallback behavior for legacy binaries without cheat exports.
- Rebuild `wasm/fceux.wasm` and update its SHA-256 in `SOURCE.md`.
- Avoid false Git commit checks in `scripts/build-wasm.sh` when the pinned FCEUX
  source checkout is nested inside another Git repository.

## 1.0.0

- Publish the host-agnostic FCEUX Libretro WebAssembly runtime as the standalone
  `@nostplay/nes-core` package.
- Include the fixed upstream commit, local adapter source, GPL notice, WASM hash,
  package verification, and Corresponding Source archive tooling.

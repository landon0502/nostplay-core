# @nostplay/mgba-core

[Chinese](README.zh-CN.md)

A host-agnostic mGBA WebAssembly runtime for GBA, GB and GBC emulation. The
package does not import Cocos, WeChat, DOM, or Node APIs in its runtime core.
The host injects a WASM instance factory and decides how to load, render, and
play audio.

> This is an independent package derived from mGBA. It is not an official mGBA
> release. The mGBA code is licensed under `MPL-2.0`; bundled `blip_buf` is
> `LGPL-2.1-or-later` and `inih` is `BSD-3-Clause`. Review the licenses and
> source obligations before redistribution. See `NOTICE.md`, `SOURCE.md` and
> `THIRD_PARTY_NOTICES.md`.

## Workspace

This package is one member of the `nostplay-rom-cores` pnpm workspace. Run
commands from the workspace root unless stated otherwise:

```bash
pnpm install
pnpm --filter @nostplay/mgba-core run build
pnpm --filter @nostplay/mgba-core run test
```

## Install

```bash
npm install @nostplay/mgba-core
```

## Usage

```ts
import {
  MGBA_INPUT,
  MgbaCore,
  instantiateMgbaWasm,
} from '@nostplay/mgba-core';

const wasmBytes = await fetch('/mgba/mgba.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new MgbaCore({
  instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes); // .gba / .gb / .gbc, auto-detected

const frame = core.runFrame(MGBA_INPUT.A | MGBA_INPUT.R);
console.log(
  frame.system,            // 'gba' | 'gb' | 'gbc'
  frame.width,             // 240 for GBA, 160 for GB/GBC
  frame.height,            // 160 for GBA, 144 for GB/GBC
  frame.audioSampleRate,   // 32768
  frame.audioFrameCount,
);

const frame = core.getFrameBuffer();      // RGB565, invalidated next frame
const pcm = core.getAudioSamples();       // S16 interleaved stereo
```

### Input

`MGBA_INPUT` uses the same low 8-bit layout as `FCEUX_INPUT`:

`A` bit 0, `B` bit 1, `SELECT` bit 2, `START` bit 3, `UP` bit 4, `DOWN` bit 5,
`LEFT` bit 6, `RIGHT` bit 7, `L` bit 8, `R` bit 9. The adapter converts these
to mGBA's internal key enumeration; GB/GBC ignore `L`/`R`.

### Frame rate

GBA and GB share a 59.7275 fps nominal frame rate (`MGBA_FRAME_RATE`). Schedule
frames with a timestamp accumulator rather than assuming a fixed 60 Hz timer,
and pass the actual `audioSampleRate` to the audio pipeline.

### BIOS

By default mGBA uses its built-in HLE BIOS. An optional external BIOS image can
be injected before loading a ROM:

```ts
core.loadBios(biosBytes); // GBA 16KB or GB/GBC 2.5KB/256B image
core.loadRom(romBytes);
```

BIOS validity is checked by mGBA when the ROM loads; an invalid image rejects
`loadRom` with `BIOS_LOAD_FAILED`. Calling `loadBios` after a ROM is loaded
applies and resets immediately.

### Savestates and battery saves

```ts
const state = core.saveState();      // includes SAVESTATE_SAVEDATA | SAVESTATE_RTC
core.loadState(state);

const battery = core.getBatterySave(); // SRAM/Flash/EEPROM, or null
if (battery) core.loadBatterySave(battery); // exact length required
```

The battery save covers SRAM/Flash/EEPROM data. Wall-clock RTC behavior uses
the WASI `clock_time_get` host import; the default `instantiateMgbaWasm` binds
it to `Date.now()`. Savestates also include mGBA's `SAVESTATE_RTC` extdata.
A standalone battery blob does not carry the mGBA RTC suffix in this ABI
version.

### Cheats

`supportsCheats()` reports whether the loaded WASM exposes cheat ABI v1. mGBA
parses raw GBA/GB cheat codes itself:

```ts
if (core.supportsCheats()) {
  core.applyCheats([
    // GBA Action Replay / GameShark style; multiple lines per entry are kept
    // in one mCheatSet.
    { code: '01000000 0001', enabled: true },
    { code: '02000000 0002\n03000000 0003', enabled: false },
  ]);
  core.clearCheats();
}
```

- `MgbaCheatEntry.code`: text code; lines may be separated by `\n`.
- At most `MGBA_CHEAT_ENTRY_LIMIT` (256) entries per call.
- `applyCheats` validates every entry and parses it into temporary
  `mCheatSet`s before replacing the active list; an invalid code throws
  `CHEAT_APPLY_FAILED` and leaves the previous rules untouched.
- `clearCheats()` is idempotent; loading another ROM or disposing clears
  native cheats.

Copy `node_modules/@nostplay/mgba-core/wasm/mgba.wasm` into the host's static
asset pipeline, or expose the package export
`@nostplay/mgba-core/wasm/mgba.wasm` through the bundler.

## Custom hosts

Do not import `wx` in this package. Inject the platform factory from the host.

Browser:

```ts
const core = new MgbaCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

WeChat mini-game (`WXWebAssembly`), keeping the `clock_time_get` memory
binding so RTC works:

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createMgbaWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/mgba/mgba.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new MgbaCore({ instantiate: async () => instance });
```

`mgba.wasm` is a standalone single-threaded WASM (`STANDALONE_WASM=1`,
`FILESYSTEM=0`, no threads/SharedArrayBuffer, 64MB initial memory growing up to 128MB; override at build time with `MGBA_WASM_INITIAL_MEMORY_MB` / `MGBA_WASM_MAXIMUM_MEMORY_MB`), so it
can be placed in a mini-game subpackage and instantiated via
`WXWebAssembly.instantiate`.

## API contract

- `loadRom` accepts in-memory `.gba`, `.gb`, `.gbc` files only; system type is
  detected from the ROM header.
- `runFrame` synchronously advances one emulated frame and accepts one input
  mask.
- `getFrameBuffer` returns RGB565 bytes at `getVideoSize()` dimensions (2 bytes per pixel).
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM at
  `getAudioFormat().sampleRate` (32768 Hz).
- Frame and audio views are invalidated by the next `runFrame`.
- `saveState` and `getBatterySave` return independent copies.
- `loadState` resets the JS frame counter; errors map to stable
  `MgbaCoreError.code` values.
- `getSystem()` returns `'gba' | 'gb' | 'gbc' | 'unknown'`.
- `getFrameRate()` returns `MGBA_FRAME_RATE` (59.7275 fps).
- `supportsCheats`, `applyCheats`, and `clearCheats` implement the optional
  cheat ABI described above.
- `dispose` is idempotent.

## Package layout

```text
src/         TypeScript runtime and WASM adapter
native/      C++ adapter linked against libmgba
wasm/        Packaged mgba.wasm and its SHA-256
scripts/     Build, clean, package verification, source archive tooling
test/        Node test runner suite against dist/ and wasm/
licenses/    Third-party license texts (blip_buf, inih)
dist/        tsc output (generated, not committed)
```

## Release

From the workspace root, after `pnpm install`:

```bash
pnpm --filter @nostplay/mgba-core run test
pnpm --filter @nostplay/mgba-core run verify:package
pnpm --filter @nostplay/mgba-core run source:archive
pnpm --filter @nostplay/mgba-core pack --dry-run
pnpm --filter @nostplay/mgba-core publish
```

The published artifact must ship with the Corresponding Source archive; see
`SOURCE.md` for the exact procedure and legal basis.

## License and source

See `LICENSE` (MPL-2.0), `NOTICE.md`, `THIRD_PARTY_NOTICES.md` and `SOURCE.md`.

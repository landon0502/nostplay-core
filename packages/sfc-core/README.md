# @nostplay/sfc-core

A host-agnostic Snes9x WebAssembly runtime for Super Nintendo Entertainment
System emulation. The package does not import Cocos, WeChat, DOM, or Node APIs
in its runtime core. The host injects a WASM instance factory and decides how
to load, render, and play audio.

[Chinese](README.zh-CN.md)

> This is an independent package derived from Snes9x, not an official Snes9x
> release. Snes9x is distributed under the **Snes9x license**, which permits
> non-commercial use and personal use only; commercial use requires permission
> from the Snes9x copyright holders. Bundled `snes_ntsc` is LGPL-2.1 and
> `libretro-common` is MIT. Review `NOTICE.md`, `SOURCE.md` and
> `THIRD_PARTY_NOTICES.md` before redistribution.

## Workspace

This package is one member of the `nostplay-rom-cores` pnpm workspace. Run
commands from the workspace root unless stated otherwise:

```bash
pnpm install
pnpm --filter @nostplay/sfc-core run build
pnpm --filter @nostplay/sfc-core run test
```

## Install

```bash
npm install @nostplay/sfc-core
```

The packaged `wasm/snes.wasm` is built without WebAssembly SIMD128 so it can
run on older WeChat device WebAssembly runtimes as well as modern browsers.

## Usage

```ts
import {
  SNES_INPUT,
  SnesCore,
  instantiateSnesWasm,
} from '@nostplay/sfc-core';

const wasmBytes = await fetch('/snes/snes.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new SnesCore({
  instantiate: (imports) => instantiateSnesWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes); // in-memory .sfc / .smc

const frame = core.runFrame(SNES_INPUT.A | SNES_INPUT.X);
console.log(
  frame.region,            // 'ntsc' | 'pal'
  frame.width,             // normally 256, hi-res may be larger
  frame.height,            // normally 224
  frame.audioSampleRate,   // 32040
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();       // RGBA8888, invalidated next frame
const pcm = core.getAudioSamples();       // S16 interleaved stereo
```

### Input

`SNES_INPUT` uses the same low 10-bit layout as `NDS_INPUT`:

`A` bit 0, `B` bit 1, `SELECT` bit 2, `START` bit 3, `UP` bit 4, `DOWN` bit 5,
`LEFT` bit 6, `RIGHT` bit 7, `L` bit 8, `R` bit 9, `X` bit 10, `Y` bit 11.

`runFrame(inputMask, player2Mask)` supports two players. Each player has an
independent 12-button mask.

### Video and audio

The default cropped output is `256 x 224` RGBA8888. Some games use overscan or
hi-res/interlaced modes, so read `frame.width`/`frame.height` every frame and
recreate host textures when they change (maximum supported size is
`1024 x 478`). Audio is 32040 Hz stereo S16 PCM; pass the reported
`audioSampleRate` to the host audio pipeline.

### Region and frame rate

Snes9x detects NTSC or PAL from the ROM header. NTSC runs at about 60.0988 fps
and PAL at about 50.007 fps. Use `getRegion()` and `getFrameRate()` with a
timestamp accumulator rather than a fixed 60 Hz timer.

### BIOS

No external BIOS is required for ordinary SNES cartridges. No BIOS files are
bundled. Satellaview/BS-X, Sufami Turbo and MSU-1 companion files are not
part of this ABI.

### Savestates, SRAM and RTC saves

```ts
const state = core.saveState();      // independent copy
core.loadState(state);

const battery = core.getBatterySave(); // SRAM bytes or null
if (battery) core.loadBatterySave(battery); // exact length required

const rtc = core.getRtcSave();         // 20-byte RTC state or null
if (rtc) core.loadRtcSave(rtc);
```

SRAM size is determined by the ROM header and capped at 128KB. `getRtcSave()`
returns `null` for games without S-RTC/SPC7110 RTC; `loadRtcSave()` requires
the exact current size.

### Cheats

`supportsCheats()` reports whether the loaded WASM exposes cheat ABI v1.
Codes are Snes9x cheat strings (raw `AAAAAA=BB`, Game Genie, Action Replay):

```ts
if (core.supportsCheats()) {
  core.applyCheats([
    { code: '7E0010=99', enabled: true },
    { code: '7E0020=11', enabled: false },
  ]);
  core.clearCheats();
}
```

- `SnesCheatEntry.code`: one code per entry; multiple codes may be joined with
  `+`. Every entry is validated with `S9xCheatValidate` before the active list
  is touched.
- At most `SNES_CHEAT_ENTRY_LIMIT` (256) entries per call.
- `applyCheats([])` and `clearCheats()` clear the list; loading another ROM or
  disposing clears native cheats.

Copy `node_modules/@nostplay/sfc-core/wasm/snes.wasm` into the host's static
asset pipeline, or expose the package export
`@nostplay/sfc-core/wasm/snes.wasm` through the bundler.

## Custom hosts

Do not import `wx` in this package. Inject the platform factory from the host.

Browser:

```ts
const core = new SnesCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

WeChat mini-game (`WXWebAssembly`):

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createSnesWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/snes/snes.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new SnesCore({ instantiate: async () => instance });
```

`snes.wasm` is a standalone, single-threaded, fixed-memory WASM
(`STANDALONE_WASM=1`, `FILESYSTEM=0`, no threads/SharedArrayBuffer, 64 MiB
initial memory, about 2.8 MiB binary). It contains the standard Snes9x special
chip support (SuperFX, SA-1, DSP-1~4, CX4, S-DD1, SPC7110, ST010/011, OBC1,
S-RTC). SuperFX/SA-1 titles are the heaviest workloads; test them on target
mini-game devices.

## API contract

- `loadRom` accepts in-memory `.sfc` / `.smc` files only; 512-byte copier
  headers are stripped by the core.
- `runFrame` synchronously advances one frame and accepts P1/P2 input masks.
- `getFrameBuffer` returns RGBA8888 bytes at `getVideoSize()`; dimensions are
  dynamic per frame.
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM at
  `getAudioFormat().sampleRate` (32040 Hz).
- Frame and audio views are invalidated by the next `runFrame`.
- `saveState`, `getBatterySave` and `getRtcSave` return independent copies.
- `loadState` resets the JS frame counter; errors map to stable
  `SnesCoreError.code` values.
- `getRegion()` returns `'ntsc' | 'pal' | 'unknown'`.
- `getFrameRate()` returns the NTSC/PAL frame rate from the core.
- `supportsCheats`, `applyCheats`, and `clearCheats` implement cheat ABI v1.
- `dispose` is idempotent.

## Package layout

```text
src/         TypeScript runtime and WASM adapter
native/      C++ adapter linked against Snes9x
wasm/        Packaged snes.wasm and its SHA-256
scripts/     Build, clean, package verification, source archive tooling
test/        Node test runner suite against dist/ and wasm/
licenses/    Third-party license texts (snes_ntsc, libretro-common)
dist/        tsc output (generated, not committed)
```

## Release

From the workspace root, after `pnpm install`:

```bash
pnpm --filter @nostplay/sfc-core run test
pnpm --filter @nostplay/sfc-core run verify:package
SNES_SOURCE_DIR=/path/to/snes9x pnpm --filter @nostplay/sfc-core run source:archive
pnpm --filter @nostplay/sfc-core pack --dry-run
pnpm --filter @nostplay/sfc-core publish
```

The published artifact must ship with the Corresponding Source archive; see
`SOURCE.md` for the exact procedure and legal basis.

## License and source

See `LICENSE` (Snes9x license, non-commercial/personal use only),
`NOTICE.md`, `THIRD_PARTY_NOTICES.md` and `SOURCE.md`.

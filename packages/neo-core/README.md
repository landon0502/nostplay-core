# @nostplay/neo-core

[Chinese](README.zh-CN.md)

A host-agnostic FinalBurn Neo (FBNeo) WebAssembly runtime for Neo Geo AES and
MVS cartridge emulation. The package does not import Cocos, WeChat, DOM, or
Node APIs in its runtime core. The host injects a WASM instance factory and
decides how to load, render, and play audio.

> This is an independent package derived from FBNeo libretro, not an official
> FBNeo release. FBNeo uses a **non-commercial** license (with additional MAME
> license terms) and requires modified source to be made public. Review
> `LICENSE`, `NOTICE.md`, `SOURCE.md`, and `THIRD_PARTY_NOTICES.md` before
> redistribution.

## Workspace

This package is one member of the `nostplay-rom-cores` pnpm workspace. Run
commands from the workspace root unless stated otherwise:

```bash
pnpm install
pnpm --filter @nostplay/neo-core run build
pnpm --filter @nostplay/neo-core run test
```

## Install

```bash
npm install @nostplay/neo-core
```

## Usage

```ts
import {
  NEO_INPUT,
  NeoCore,
  instantiateNeoWasm,
} from '@nostplay/neo-core';

const wasmBytes = await fetch('/neo/neo.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new NeoCore({
  instantiate: (imports) => instantiateNeoWasm(wasmBytes, imports),
  system: 'aes',   // 'aes' | 'mvs'
  region: 'us',    // 'us' | 'jp' | 'as' | 'eu'
});

await core.initialize();
// romZip is a MAME/FBNeo Neo Geo ROM set (.zip); biosZip is neogeo.zip.
core.loadRom(romZipBytes, biosZipBytes, { setName: 'twinspri' });

const frame = core.runFrame(NEO_INPUT.A | NEO_INPUT.START);
console.log(
  frame.system,            // 'aes' | 'mvs'
  frame.width,             // 304
  frame.height,            // 224
  frame.audioSampleRate,   // ~44100 (use getAudioFormat().sampleRate)
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();     // RGBA8888 304x224
const pcm = core.getAudioSamples();     // S16 interleaved stereo
```

### ROM and BIOS format

- `loadRom` loads a MAME/FBNeo **Neo Geo ROM set ZIP directly** plus the
  matching `neogeo.zip` BIOS archive. No ZIP-to-`.neo` conversion is needed;
  FBNeo's patched zip reader reads both archives from WASM memory.
- `options.setName` is required and must be the FBNeo/MAME driver set name
  (for example `twinspri`, `mslug`, `3countb`). It determines the emulated
  game driver. The optional `.zip` suffix and letter case are normalized.
- A BIOS zip is required and must contain the selected BIOS files (for
  example `sp-s3.sp1` for MVS EUR, `neo-epo.bin` for AES EUR, `neo-po.bin`
  for AES JAP). BIOS and ROMs are never bundled in this package.
- `setSystem('aes' | 'mvs')` and `setRegion(...)` may be called before loading
  a ROM. They select the FBNeo `fbneo-neogeo-mode` BIOS profile; if the BIOS
  archive does not contain a matching BIOS, FBNeo falls back to its DIP
  default. Changes are rejected while a ROM is loaded (`INVALID_ARGUMENT`).

### Screens

FBNeo's default Neo Geo output is cropped to the `304 x 224` visible area and
converted to RGBA8888 by default (`NEO_SCREEN_WIDTH x NEO_SCREEN_HEIGHT`).
Scale it on the host (typically 4:3 or integer scaling). `getVideoSize()`
reports the live dimensions declared by the core.

Performance-sensitive hosts can enable raw frame output with
`new NeoCore({ rawOutput: true })` or `setRawFrameOutput(true)` at runtime.
`getFrameBuffer()` then points directly at FBNeo's XRGB8888 frame buffer
(memory bytes `B,G,R,X`) with no channel conversion; swap R/B in the shader or
sampler. `getFrameFormat()` / `isRawFrameActive()` report the current layout.
If the core falls back to a 16-bit pixel format it still converts and returns
RGBA8888.

### Input

`NEO_INPUT` uses the same low 8 bits as `FCEUX_INPUT` / `MGBA_INPUT` /
`NDS_INPUT` and adds C/D:

`A` bit 0, `B` bit 1, `SELECT` bit 2, `START` bit 3, `UP` bit 4, `DOWN` bit 5,
`LEFT` bit 6, `RIGHT` bit 7, `C` bit 8, `D` bit 9.

`runFrame(inputMask, player2Mask)` supports two players. In MVS mode `SELECT`
maps to the FBNeo coin input; in AES mode it maps to the console Select input.
The wrapper maps the project buttons onto FBNeo's classic Neo Geo RetroPad
layout (`A/B/C/D` -> RetroPad `B/A/Y/X`).

### Frame rate and audio

FBNeo reports Neo Geo timing at about `59.18` fps (both AES and MVS profiles).
Use `getFrameRate()` with a timestamp accumulator rather than a fixed 60 Hz
timer. Audio is stereo interleaved S16 PCM configured for 44.1 kHz by default;
`new NeoCore({ audioSampleRate: 48000 })` or `setAudioSampleRate(48000)` selects
48 kHz before loading a ROM. FBNeo's libretro timing reports roughly 44,089 Hz
for 745 samples/frame at 59.18 fps, so use `getAudioFormat().sampleRate` /
`frame.audioSampleRate` when resampling.

Audio interpolation can be disabled before loading a ROM with
`new NeoCore({ audioInterpolation: 'performance' })` or
`setAudioInterpolation('performance')` (default `'quality'`: 4-point 3rd order
FM interpolation). Disabling interpolation reduces per-frame CPU cost.

For heavy render workloads, `new NeoCore({ frameskip: 1 })` or
`setFrameskip(1)` enables fixed frameskip: skipped frames still advance CPU and
audio while keeping the previous picture, and `frame.videoUpdated` is `false`
so hosts can skip redundant texture uploads.

### Savestates and battery saves

```ts
const state = core.saveState();   // FBNeo libretro serialize blob
core.loadState(state);

const battery = core.getBatterySave(); // 196,608-byte blob or null
if (battery) core.loadBatterySave(battery);
```

The battery blob layout is fixed:
`[NVRAM 64 KiB][MemoryCard 128 KiB]` (196,608 bytes total). `getBatterySave()`
returns `null` when no ROM is loaded; `loadBatterySave()` requires the exact
length. FBNeo's memory card is exposed as an in-memory shared card by the
adapter.

Copy `node_modules/@nostplay/neo-core/wasm/neo.wasm` into the host's static
asset pipeline, or expose the package export
`@nostplay/neo-core/wasm/neo.wasm` through the bundler.

## Custom hosts

Do not import `wx` in this package. Inject the platform factory from the host.

Browser:

```ts
const core = new NeoCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

WeChat mini-game (`WXWebAssembly`):

```ts
import { createNeoWasmImports } from '@nostplay/neo-core';

let memory: WebAssembly.Memory | null = null;
const imports = createNeoWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/neo/neo.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;
const core = new NeoCore({ instantiate: async () => instance });
```

`neo.wasm` is a standalone, single-threaded, software-rendered WASM built with
LTO (`STANDALONE_WASM=1`, `FILESYSTEM=0`, no pthreads/SharedArrayBuffer). It
uses WASM memory growth: initial 32 MiB, maximum 512 MiB. The WASM is about
3.6 MB (artwork/SVG and the large CJK font are trimmed out); Neo Geo ROM ZIPs
are commonly tens of megabytes and are decompressed into WASM linear memory,
so verify available memory on target devices. The import object
includes guard stubs for unused Emscripten/plutosvg exception bridge imports;
normal emulation never calls them.

## API contract

- `loadRom(romZip, biosZip, { setName })` accepts a Neo Geo MAME/FBNeo ROM set
  ZIP and `neogeo.zip` plus the driver set name; cartridge mode only (Neo Geo
  CD is not exposed in this ABI).
- `runFrame` synchronously advances one frame and accepts P1/P2 input masks.
- `getFrameBuffer` returns RGBA8888 bytes at `getVideoSize()` (normally
  304x224); with `rawOutput` enabled on XRGB8888 cores it exposes the core's
  raw BGRX buffer without conversion (see `getFrameFormat()`).
- `setRawFrameOutput`, `setFrameskip`, and `setVideoEnabled` can be toggled at
  runtime; `setAudioEnabled(false)` hard-disables FBNeo sound rendering.
- `colorDepth32: false` uses FBNeo RGB565 rendering (`getFrameFormat()` returns
  `rgb565`), halving framebuffer writes and texture upload size.
- `getMemoryBytes()` reports the current WASM linear memory size.
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM at
  `getAudioFormat().sampleRate`.
- Frame and audio views are invalidated by the next `runFrame`.
- `saveState` and `getBatterySave` return independent copies.
- `loadState` resets the JS frame counter; errors map to stable
  `NeoCoreError.code` values.
- `getSystem()` returns `'aes' | 'mvs' | 'unknown'`.
- `getFrameRate()` returns the FBNeo-reported frame rate (about 59.18).
- `dispose` is idempotent.

## Package layout

```text
src/          TypeScript runtime and WASM adapter
native/       C++ libretro-host adapter (neo_wasm.cpp)
third_party/  FBNeo build patch under third_party/fbneo/
wasm/         Packaged neo.wasm and its SHA-256
scripts/      Build, clean, package verification, source archive tooling
test/         Node test runner suite against dist/ and wasm/
licenses/     Third-party license texts for bundled components
dist/         tsc output (generated, not committed)
```

## Release

From the workspace root, after `pnpm install`:

```bash
pnpm --filter @nostplay/neo-core run test
pnpm --filter @nostplay/neo-core run verify:package
FBNEO_SOURCE_DIR=/path/to/fbneo \
  pnpm --filter @nostplay/neo-core run source:archive
pnpm --filter @nostplay/neo-core pack --dry-run
pnpm --filter @nostplay/neo-core publish
```

## License and source

See `LICENSE` (FB Neo license, non-commercial, with MAME terms),
`NOTICE.md`, `THIRD_PARTY_NOTICES.md`, `SOURCE.md`, and `licenses/`.

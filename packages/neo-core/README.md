# @nostplay/neo-core

[Chinese](README.zh-CN.md)

A host-agnostic Geolith WebAssembly runtime for Neo Geo AES and MVS cartridge
emulation. The package does not import Cocos, WeChat, DOM, or Node APIs in its
runtime core. The host injects a WASM instance factory and decides how to load,
render, and play audio.

> This is an independent package derived from Geolith, not an official Geolith
> release. Source is `BSD-3-Clause`; bundled components carry MIT and
> BSD-3-Clause licenses. Review `NOTICE.md`, `SOURCE.md` and
> `THIRD_PARTY_NOTICES.md` before redistribution.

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
// rom is a .neo file; biosZip is the user-supplied aes.zip or neogeo.zip.
core.loadRom(neoRomBytes, biosZipBytes);

const frame = core.runFrame(NEO_INPUT.A | NEO_INPUT.START);
console.log(
  frame.system,            // 'aes' | 'mvs'
  frame.width,             // 304
  frame.height,            // 224
  frame.audioSampleRate,   // 44100
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();     // RGBA8888 304x224
const pcm = core.getAudioSamples();     // S16 interleaved stereo
```

### ROM and BIOS format

- Geolith cartridge support uses the **TerraOnion `.neo` format only**; MAME
  zip ROM sets are not loaded directly. Convert legally obtained ROM dumps to
  `.neo` with a compatible converter (for example `lithogen`) on the host
  before passing the bytes to `loadRom`.
- A BIOS zip is required: `aes.zip` for AES and `neogeo.zip` for MVS (matching
  a recent MAME set). BIOS and ROMs are never bundled in this package.
- `setSystem('aes' | 'mvs')` and `setRegion(...)` may be called before loading
  a ROM. They reject changes while a ROM is loaded (`INVALID_ARGUMENT`).

### Screens

The LSPC output is cropped by the Geolith defaults: 8 px from each horizontal
side and 8 px top/bottom plus the 16-line vertical border, producing a
`304 x 224` RGBA8888 image (`NEO_SCREEN_WIDTH x NEO_SCREEN_HEIGHT`). Scale it
on the host (typically 4:3 or integer scaling).

### Input

`NEO_INPUT` uses the same low 8 bits as `FCEUX_INPUT` / `MGBA_INPUT` / `NDS_INPUT`
and adds C/D:

`A` bit 0, `B` bit 1, `SELECT` bit 2, `START` bit 3, `UP` bit 4, `DOWN` bit 5,
`LEFT` bit 6, `RIGHT` bit 7, `C` bit 8, `D` bit 9.

`runFrame(inputMask, player2Mask)` supports two players. In MVS mode `SELECT`
inserts coins for the corresponding player; in AES mode `SELECT`/`START` map to
the console's Select/Start system bits.

### Frame rate and audio

AES runs at approximately `59.599484` fps and MVS at `59.185606` fps. Use
`getFrameRate()` with a timestamp accumulator rather than a fixed 60 Hz timer.
Audio is 44100 Hz stereo S16 PCM (Geolith's mixer with its internal Speex
resampler).

### Savestates and battery saves

```ts
const state = core.saveState();   // Geolith GEO state, ~200KB for cart mode
core.loadState(state);

const battery = core.getBatterySave(); // 75,776-byte blob or null
if (battery) core.loadBatterySave(battery);
```

The battery blob layout is fixed:
`[NVRAM 64 KiB][MemoryCard 2 KiB][CartRAM 8 KiB]` (75,776 bytes total). Bytes
beyond the save regions are not included. `getBatterySave()` returns `null`
when no ROM is loaded; `loadBatterySave()` requires the exact 75,776-byte
length.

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
let memory: WebAssembly.Memory | null = null;
const imports = createNeoWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/neo/neo.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new NeoCore({ instantiate: async () => instance });
```

`neo.wasm` is a standalone, single-threaded, software-rendered WASM
(`STANDALONE_WASM=1`, `FILESYSTEM=0`, no pthreads/SharedArrayBuffer). It uses
WASM memory growth: initial 64 MiB, maximum 1 GiB. `.neo` ROMs are commonly
tens to hundreds of MB and are held in WASM linear memory, so verify available
memory on target mini-game devices.

## API contract

- `loadRom` accepts `.neo` ROM bytes plus a BIOS zip; cartridge mode only
  (Neo Geo CD is not exposed in this ABI).
- `runFrame` synchronously advances one frame and accepts P1/P2 input masks.
- `getFrameBuffer` returns RGBA8888 bytes at `getVideoSize()` (304x224).
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM at 44100 Hz.
- Frame and audio views are invalidated by the next `runFrame`.
- `saveState` and `getBatterySave` return independent copies.
- `loadState` resets the JS frame counter; errors map to stable
  `NeoCoreError.code` values.
- `getSystem()` returns `'aes' | 'mvs' | 'unknown'`.
- `getFrameRate()` returns 59.599484 (AES) or 59.185606 (MVS).
- `dispose` is idempotent.

## Package layout

```text
src/         TypeScript runtime and WASM adapter
native/      C++ adapter and Emscripten build patch
wasm/        Packaged neo.wasm and its SHA-256
scripts/     Build, clean, package verification, source archive tooling
test/        Node test runner suite against dist/ and wasm/
licenses/    Third-party license texts
dist/        tsc output (generated, not committed)
```

## Release

From the workspace root, after `pnpm install`:

```bash
pnpm --filter @nostplay/neo-core run test
pnpm --filter @nostplay/neo-core run verify:package
pnpm --filter @nostplay/neo-core run source:archive
pnpm --filter @nostplay/neo-core pack --dry-run
pnpm --filter @nostplay/neo-core publish
```

## License and source

See `LICENSE` (BSD-3-Clause), `NOTICE.md`, `THIRD_PARTY_NOTICES.md` and
`SOURCE.md`.

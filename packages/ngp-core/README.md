# @nostplay/ngp-core

[Chinese](README.zh-CN.md)

A host-agnostic Beetle NGP (Mednafen NGP) WebAssembly runtime for Neo Geo
Pocket and Neo Geo Pocket Color emulation. The package does not import Cocos,
WeChat, DOM, or Node APIs in its runtime core. The host injects a WASM instance
factory and decides how to load, render, and play audio.

> This is an independent package derived from Beetle NGP / Mednafen NGP, not an
> official release. Source is `GPL-2.0-or-later`; Blip_Buffer/T6W28 audio code
> is `LGPL-2.1-or-later` and `libretro-common` is MIT. Review `NOTICE.md`,
> `SOURCE.md` and `THIRD_PARTY_NOTICES.md` before redistribution.

## Workspace

This package is one member of the `nostplay-rom-cores` pnpm workspace. Run
commands from the workspace root unless stated otherwise:

```bash
pnpm install
pnpm --filter @nostplay/ngp-core run build
pnpm --filter @nostplay/ngp-core run test
```

## Install

```bash
npm install @nostplay/ngp-core
```

## Usage

```ts
import {
  NGP_INPUT,
  NgpCore,
  instantiateNgpWasm,
} from '@nostplay/ngp-core';

const wasmBytes = await fetch('/ngp/ngp.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new NgpCore({
  instantiate: (imports) => instantiateNgpWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes); // .ngp / .ngc / .ngpc, auto-detected

const frame = core.runFrame(NGP_INPUT.A | NGP_INPUT.OPTION);
console.log(
  frame.system,            // 'ngp' | 'ngpc'
  frame.width,             // 160
  frame.height,            // 152
  frame.audioSampleRate,   // 44100
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();     // RGBA8888 160x152
const pcm = core.getAudioSamples();     // S16 interleaved stereo
```

### Input

`NGP_INPUT` keeps A/B and directions aligned with the other NostPlay cores:

`A` bit 0, `B` bit 1, `OPTION` bit 2, `UP` bit 4, `DOWN` bit 5, `LEFT` bit 6,
`RIGHT` bit 7.

### Frame rate and audio

The upstream core declares `60.25` fps (`NGP_FRAME_RATE`) and outputs 44100 Hz
stereo S16 PCM. Schedule frames with a timestamp accumulator using
`getFrameRate()` and pass the reported `audioSampleRate` to the host audio
pipeline.

### BIOS

The core uses Mednafen NGP's compiled-in open-source HLE BIOS; no external BIOS
file is required. No ROMs or commercial BIOS images are bundled.

### Savestates and Flash saves

```ts
const state = core.saveState();   // independent copy, tens of KB
core.loadState(state);

const battery = core.getBatterySave(); // beet/Mednafen flash file bytes or null
if (battery) core.loadBatterySave(battery);
```

`getBatterySave()` captures the emulated flash contents in the format used by
Beetle NGP (`FLASH_VALID_ID = 0x0053`). `loadBatterySave()` validates the flash
header and restores both the ROM flash blocks and the persistence buffer.

### Cheats

Cheat ABI is not implemented in this version; the package exposes no cheat
methods.

Copy `node_modules/@nostplay/ngp-core/wasm/ngp.wasm` into the host's static
asset pipeline, or expose the package export
`@nostplay/ngp-core/wasm/ngp.wasm` through the bundler.

## Custom hosts

Do not import `wx` in this package. Inject the platform factory from the host.

Browser:

```ts
const core = new NgpCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

WeChat mini-game (`WXWebAssembly`):

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createNgpWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/ngp/ngp.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new NgpCore({ instantiate: async () => instance });
```

`ngp.wasm` is a standalone, single-threaded, fixed-memory WASM
(`STANDALONE_WASM=1`, `FILESYSTEM=0`, no threads/SharedArrayBuffer, 32 MiB
initial memory), small enough (about 236 KiB) for a mini-game subpackage.

## API contract

- `loadRom` accepts in-memory `.ngp` / `.ngc` ROM files only; system type is
  detected from the header `mode` byte.
- `runFrame` synchronously advances one frame and accepts one input mask.
- `getFrameBuffer` returns RGBA8888 bytes at `getVideoSize()` (160x152).
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM at 44100 Hz.
- Frame and audio views are invalidated by the next `runFrame`.
- `saveState` and `getBatterySave` return independent copies.
- `loadState` resets the JS frame counter; errors map to stable
  `NgpCoreError.code` values.
- `getSystem()` returns `'ngp' | 'ngpc' | 'unknown'`.
- `dispose` is idempotent.

## Package layout

```text
src/         TypeScript runtime and WASM adapter
native/      C++ adapter + in-memory Flash implementation
wasm/        Packaged ngp.wasm and its SHA-256
scripts/     Build, clean, package verification, source archive tooling
test/        Node test runner suite against dist/ and wasm/
licenses/    Third-party license texts
dist/        tsc output (generated, not committed)
```

## Release

From the workspace root, after `pnpm install`:

```bash
pnpm --filter @nostplay/ngp-core run test
pnpm --filter @nostplay/ngp-core run verify:package
pnpm --filter @nostplay/ngp-core run source:archive
pnpm --filter @nostplay/ngp-core pack --dry-run
pnpm --filter @nostplay/ngp-core publish
```

## License and source

See `LICENSE` (GPL-2.0), `NOTICE.md`, `THIRD_PARTY_NOTICES.md` and `SOURCE.md`.

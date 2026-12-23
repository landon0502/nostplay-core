# @nostplay/nds-core

[Chinese](README.zh-CN.md)

A host-agnostic melonDS WebAssembly runtime for Nintendo DS emulation. The
package does not import Cocos, WeChat, DOM, or Node APIs in its runtime core.
The host injects a WASM instance factory and decides how to load, render, and
play audio.

> This is an independent package derived from melonDS. It is not an official
> melonDS release. melonDS is licensed under `GPL-3.0-or-later`; bundled
> components carry `LGPL-2.1-or-later`, MIT, BSD and public-domain licenses.
> Review `NOTICE.md`, `SOURCE.md` and `THIRD_PARTY_NOTICES.md` before
> redistribution.

## Workspace

This package is one member of the `nostplay-rom-cores` pnpm workspace. Run
commands from the workspace root unless stated otherwise:

```bash
pnpm install
pnpm --filter @nostplay/nds-core run build
pnpm --filter @nostplay/nds-core run test
```

## Install

```bash
npm install @nostplay/nds-core
```

## Usage

```ts
import {
  NDS_INPUT,
  NdsCore,
  instantiateNdsWasm,
} from '@nostplay/nds-core';

const wasmBytes = await fetch('/nds/nds.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new NdsCore({
  instantiate: (imports) => instantiateNdsWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes); // .nds, in memory

// Bottom-screen touch: 0..255 x 0..191, applied next frame
core.setTouch(128, 96, true);
const frame = core.runFrame(NDS_INPUT.A | NDS_INPUT.X);

console.log(
  frame.width,          // 256
  frame.height,         // 384 (top screen rows 0..191, bottom screen 192..383)
  frame.audioSampleRate,// 48000
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();           // RGBA8888 256x384
const top = core.getScreenBuffer('top');      // 256x192
const bottom = core.getScreenBuffer('bottom');// 256x192
const pcm = core.getAudioSamples();           // S16 interleaved stereo
```

### Screens

The framebuffer is a single RGBA8888 image of `256 x 384`: rows `0..191` are
the top screen and rows `192..383` are the bottom screen. Hosts can upload the
combined image or crop the two `getScreenRect('top' | 'bottom')` regions and lay
them out separately. Crop/rearrange on the host; touch coordinates always refer
to the bottom screen (`0..255 x 0..191`).

### Input

`NDS_INPUT` uses the same low 10-bit layout as `MGBA_INPUT`:

`A` bit 0, `B` bit 1, `SELECT` bit 2, `START` bit 3, `UP` bit 4, `DOWN` bit 5,
`LEFT` bit 6, `RIGHT` bit 7, `L` bit 8, `R` bit 9, `X` bit 10, `Y` bit 11.

Additional controls:

```ts
core.setTouch(x, y, pressed);
core.setLidClosed(false);
```

### Frame rate

NDS runs at approximately 59.8261 fps (`NDS_FRAME_RATE`). Schedule frames with
a timestamp accumulator instead of assuming a fixed 60 Hz timer, and pass the
actual `audioSampleRate` (48000 Hz) to the audio pipeline.

### BIOS, firmware and RTC

By default melonDS uses its built-in FreeBIOS and generated firmware, so a ROM
can boot without external BIOS files. Optional external images can be injected
before loading a ROM:

```ts
core.loadBios({
  arm9: arm9BiosBytes,       // 4 KiB (0x1000)
  arm7: arm7BiosBytes,       // 16 KiB (0x4000)
  firmware: firmwareBytes,   // optional firmware image
});
core.loadRom(romBytes);
```

Invalid BIOS sizes reject `loadBios` with `INVALID_ARGUMENT`; BIOS injection is
only allowed before `loadRom`. RTC starts from `setDateTime(date)` when given,
otherwise from the host `Date` at `loadRom` time. `setDateTime` may be called
again after loading to adjust the clock.

### Savestates and battery saves

```ts
const state = core.saveState();          // ~19MB for an NDS game
core.loadState(state);

const battery = core.getBatterySave();    // EEPROM/Flash, or null
if (battery) core.loadBatterySave(battery); // exact length required
```

Savestate capture allocates a large buffer (melonDS serializes full main RAM)
and is measured in tens of megabytes; persist it only when storage quotas
allow. Battery saves are much smaller (typically 512B–1MB) and are the
recommended persistence format. `getBatterySave()` returns `null` for homebrew
or games without save memory.

### Cheats

`supportsCheats()` reports whether the loaded WASM exposes cheat ABI v1.
Codes use melonDS AR format, one pair per line:

```ts
if (core.supportsCheats()) {
  core.applyCheats([
    { code: '00000000 00000000', enabled: true },
    { code: '10000000 00000001\n20000000 00000002', enabled: false },
  ]);
  core.clearCheats();
}
```

- `NdsCheatEntry.code`: lines of `XXXXXXXX YYYYYYYY` hex pairs; multiple lines
  stay in one AR code entry. `#` starts a comment line.
- At most `NDS_CHEAT_ENTRY_LIMIT` (256) entries per call.
- `applyCheats` parses every entry before replacing the active list; an invalid
  code throws `CHEAT_APPLY_FAILED` and leaves the previous rules untouched.
- `applyCheats([])` and `clearCheats()` clear the list; loading another ROM or
  disposing clears native cheats.

Copy `node_modules/@nostplay/nds-core/wasm/nds.wasm` into the host's static
asset pipeline, or expose the package export
`@nostplay/nds-core/wasm/nds.wasm` through the bundler.

## Custom hosts

Do not import `wx` in this package. Inject the platform factory from the host.

Browser:

```ts
const core = new NdsCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

WeChat mini-game (`WXWebAssembly`), keeping the `clock_time_get` memory
binding:

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createNdsWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/nds/nds.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new NdsCore({ instantiate: async () => instance });
```

`nds.wasm` is a standalone, single-threaded, software-rendering WASM
(`STANDALONE_WASM=1`, `FILESYSTEM=0`, no pthreads/SharedArrayBuffer). It uses
WASM memory growth: initial 64 MiB, maximum 1 GiB. The base core plus a loaded
ROM consumes roughly 25–40 MiB beyond the ROM size, plus ~19–32 MiB transiently
while capturing a savestate. Large NDS ROMs (tens to hundreds of MB) require
the host device to have enough linear-memory headroom; test memory limits on
your target mini-game devices.

## API contract

- `loadRom` accepts in-memory `.nds` files only; ROM/BIOS parsing follows
  melonDS.
- `runFrame` synchronously advances one emulated frame and accepts one input
  mask; touch/lid state set before the call applies to that frame.
- `getFrameBuffer` returns RGBA8888 bytes at `getVideoSize()` (256x384).
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM at
  `getAudioFormat().sampleRate` (48000 Hz).
- Frame and audio views are invalidated by the next `runFrame`; because WASM
  memory can grow during `loadRom`, refresh stored views after loading.
- `saveState` and `getBatterySave` return independent copies.
- `loadState` resets the JS frame counter; errors map to stable
  `NdsCoreError.code` values.
- `getSystem()` returns `'nds' | 'unknown'`.
- `getFrameRate()` returns `NDS_FRAME_RATE` (59.8261 fps).
- `supportsCheats`, `applyCheats`, and `clearCheats` implement cheat ABI v1.
- `dispose` is idempotent.

## Package layout

```text
src/         TypeScript runtime and WASM adapter
native/      C++ adapter + melonDS Platform implementation
wasm/        Packaged nds.wasm and its SHA-256
scripts/     Build, clean, package verification, source archive tooling
test/        Node test runner suite against dist/ and wasm/
licenses/    Third-party license texts
dist/        tsc output (generated, not committed)
```

## Release

From the workspace root, after `pnpm install`:

```bash
pnpm --filter @nostplay/nds-core run test
pnpm --filter @nostplay/nds-core run verify:package
pnpm --filter @nostplay/nds-core run source:archive
pnpm --filter @nostplay/nds-core pack --dry-run
pnpm --filter @nostplay/nds-core publish
```

The published artifact must ship with the Corresponding Source archive; see
`SOURCE.md` for the exact procedure and legal basis.

## License and source

See `LICENSE` (GPL-3.0), `NOTICE.md`, `THIRD_PARTY_NOTICES.md` and `SOURCE.md`.

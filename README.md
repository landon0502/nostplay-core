# nostplay-fceux-wasm

A host-agnostic FCEUX Libretro WebAssembly runtime for NES emulation. The package
does not import Cocos, WeChat, DOM, or Node APIs in its runtime core. The host
injects a WASM instance factory and decides how to load, render, and play audio.

> This is an independent package derived from FCEUX. It is not an official
> FCEUX release. The distributed runtime is licensed under
> `GPL-2.0-or-later`; review the license and source obligations before
> redistribution or incorporation into another product.

## Install

```bash
npm install nostplay-fceux-wasm
```

## Usage

```ts
import {
  FCEUX_INPUT,
  FceuxCore,
  instantiateFceuxWasm,
} from 'nostplay-fceux-wasm';

// The host obtains the packaged wasm file and passes its bytes to the runtime.
const wasmBytes = await fetch('/fceux/fceux.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new FceuxCore({
  instantiate: (imports) => instantiateFceuxWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes);

const frame = core.runFrame(FCEUX_INPUT.START);
console.log(frame.width, frame.height, frame.audioFrameCount);

// Player 2 is an independent joypad mask.
core.runFrame(FCEUX_INPUT.START, FCEUX_INPUT.A | FCEUX_INPUT.RIGHT);
```

Copy `node_modules/nostplay-fceux-wasm/wasm/fceux.wasm` into the host's static
asset pipeline, or expose the package export
`nostplay-fceux-wasm/wasm/fceux.wasm` through the bundler.

## Custom hosts

Do not import `wx` in this package. Inject the platform factory from the host:

```ts
const core = new FceuxCore({
  instantiate: async (imports) => {
    await loadFceuxSubpackage();
    const result = await WXWebAssembly.instantiate('fceux/fceux.wasm', imports);
    return 'instance' in result ? result.instance : result;
  },
});
```

## API contract

- `loadRom` accepts an in-memory `.nes` file only.
- `runFrame` synchronously advances one frame and accepts independent P1/P2 masks.
- `getFrameBuffer` returns RGBA8888 bytes.
- `getAudioSamples` returns signed 16-bit interleaved stereo PCM.
- Frame and audio views are invalidated by the next `runFrame`.
- `saveState` and `getBatterySave` return independent copies.
- `dispose` is idempotent.
- `FCEUX_SUPPORTED_MAPPERS` lists the 235 mapper entries enabled in this
  packaged FCEUX 2.7.0 build.

Input mask bits are A, B, SELECT, START, UP, DOWN, LEFT, RIGHT from bit 0 to
bit 7. The WASM adapter translates them to Libretro joypad IDs.

## License and source

The runtime is distributed under `GPL-2.0-or-later` because it contains FCEUX.
See:

- `LICENSE` for the complete GNU GPL version 2 text.
- `NOTICE.md` for the open-source statement and redistribution obligations.
- `THIRD_PARTY_NOTICES.md` for upstream attribution.
- `SOURCE.md` for the exact commit, local changes, WASM hash, and rebuild steps.

Before `npm publish`, generate the release source archive and attach it to the
same release page:

```bash
npm test
npm run verify:package
npm run source:archive
npm pack --dry-run
npm publish
```

No ROMs or game content are included in this package. This notice is not legal
advice. Distribution through app stores, mini-game platforms, or other closed
channels requires an independent GPL compliance review.

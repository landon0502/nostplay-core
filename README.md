# nostplay-rom-cores

Host-agnostic Libretro WebAssembly ROM cores, packaged as a pnpm workspace. Each
core is a standalone, framework-free npm package: the host injects a WASM
instance factory and owns rendering, audio, and input plumbing.

English | [Chinese](README.zh-CN.md)

## Packages

| Package | Core | Upstream | License | Status |
| --- | --- | --- | --- | --- |
| [`@nostplay/nes-core`](packages/nes-core/README.md) | FCEUX (NES / Famicom) | [libretro-fceux](https://github.com/negativeExponent/libretro-fceux) @ `358c0f9` | `GPL-2.0-or-later` | 1.0.0 |
| [`@nostplay/mgba-core`](packages/mgba-core/README.md) | mGBA (GBA / GB / GBC) | [mGBA](https://github.com/mgba-emu/mgba) @ `26b7884` (0.10.5) | `MPL-2.0 AND LGPL-2.1-or-later AND BSD-3-Clause` | 1.0.0 |
| [`@nostplay/nds-core`](packages/nds-core/README.md) | melonDS (NDS) | [melonDS](https://github.com/melonDS-emu/melonDS) @ `b86390e` (1.1) | `GPL-3.0-or-later AND LGPL-2.1-or-later AND MIT AND BSD-3-Clause AND BSD-2-Clause AND Unlicense` | 1.0.0 |
| [`@nostplay/ngp-core`](packages/ngp-core/README.md) | Beetle NGP (Neo Geo Pocket / Color) | [beetle-ngp-libretro](https://github.com/libretro/beetle-ngp-libretro) @ `a50d5ac` | `GPL-2.0-or-later AND LGPL-2.1-or-later AND MIT` | 1.0.0 |
| [`@nostplay/neo-core`](packages/neo-core/README.md) | FinalBurn Neo (Neo Geo AES / MVS) | [fbneo](https://github.com/libretro/fbneo) @ `88e7f4a` | FB Neo License (non-commercial, with MAME terms) | 1.0.2 |
| [`@nostplay/sfc-core`](packages/sfc-core/README.md) | PocketSNES (SNES) | [snes9x2002](https://github.com/libretro/snes9x2002) @ `42779d0` | Snes9x License (non-commercial, personal use only) | 1.0.1 |

New cores follow the same layout and naming (`@nostplay/<platform>-core`) and
are added under `packages/` as separate workspace packages.

> Snes9x is distributed under its non-commercial, personal-use license; see
> `packages/sfc-core/NOTICE.md` before redistribution.
>
> FBNeo is distributed under its non-commercial license with additional MAME
> license terms and requires modified source to be made public; see
> `packages/neo-core/NOTICE.md` and `packages/neo-core/SOURCE.md`.

## Layout

```text
packages/
  nes-core/           FCEUX Libretro WASM runtime (NES)
  mgba-core/          mGBA WASM runtime (GBA / GB / GBC)
  nds-core/           melonDS WASM runtime (NDS)
  ngp-core/           Beetle NGP WASM runtime (Neo Geo Pocket / Color)
  neo-core/           FinalBurn Neo (FBNeo) WASM runtime (Neo Geo AES / MVS)
  sfc-core/          PocketSNES (snes9x2002) WASM runtime (SNES)
    src/              TypeScript runtime (no Cocos / WeChat / DOM / Node in core)
    native/           C++ WASM adapter
    wasm/             Packaged binary + SHA-256
    scripts/          Build, clean, verify, source archive
    third_party/      Local patch applied to the pinned upstream tree
    test/             node:test suite against dist/ and wasm/
pnpm-workspace.yaml   Workspace members and catalog settings
package.json          Workspace root: orchestration scripts only, never published
```

## Getting started

```bash
pnpm install
pnpm build          # build every package
pnpm test           # build + test every package
```

Scope a command to one package:

```bash
pnpm --filter @nostplay/mgba-core run build
pnpm --filter @nostplay/mgba-core run test
pnpm --filter @nostplay/mgba-core run verify:package
```

## Conventions for a new core

1. Copy the shape of an existing package — do not share runtime code between
   cores; each ships its own WASM adapter and its own license notices.
2. Keep `name: @nostplay/<platform>-core`, `license` matching the upstream core,
   and a full `files` whitelist so the published tarball is reproducible.
3. Keep the WASM binary pinned by hash (`wasm/<core>.sha256`), and keep
   `SOURCE.md` naming the exact upstream commit plus the Corresponding Source
   archive procedure.
4. Add the package to the table above and, if it needs shared tooling, express
   it with the `workspace:` protocol.
5. Keep every package's README in English (`README.md`) and Chinese
   (`README.zh-CN.md`).

## Versioning and release

Versions are managed with [Changesets](https://github.com/changesets/changesets):

```bash
pnpm changeset            # describe a change (choose affected packages)
pnpm changeset version    # apply version bumps and changelogs
pnpm release              # build workspace, then publish via changesets
```

Publish a single package:

```bash
pnpm run release:nes-core
pnpm run release:mgba-core
pnpm run release:nds-core
pnpm run release:ngp-core
pnpm run release:neo-core
pnpm run release:sfc-core
```

Every published core carries license obligations inherited from its upstream
emulator. A distributor must ship the Corresponding Source archive alongside
the npm artifact — see each package's `SOURCE.md`.

No ROMs, game data, or BIOS files are part of this repository.

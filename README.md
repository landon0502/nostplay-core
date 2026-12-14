# nostplay-rom-cores

Host-agnostic Libretro WebAssembly ROM cores, packaged as a pnpm workspace. Each
core is a standalone, framework-free npm package: the host injects a WASM
instance factory and owns rendering, audio, and input plumbing.

## Packages

| Package | Core | Upstream | License | Status |
| --- | --- | --- | --- | --- |
| [`@nostplay/nes-core`](packages/nes-core/README.md) | FCEUX (NES / Famicom) | [libretro-fceux](https://github.com/negativeExponent/libretro-fceux) @ `358c0f9` | `GPL-2.0-or-later` | 1.0.0 |

Planned cores follow the same layout and naming (`@nostplay/<platform>-core`), and will be
added under `packages/` as separate packages in this workspace.

## Layout

```text
packages/
  nes-core/           FCEUX Libretro WASM runtime
    src/              TypeScript runtime (no Cocos / WeChat / DOM / Node in core)
    native/           C++ WASM adapter
    wasm/             Packaged binary + SHA-256
    scripts/          Build, clean, verify, source archive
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
pnpm --filter @nostplay/nes-core run build
pnpm --filter @nostplay/nes-core run test
pnpm --filter @nostplay/nes-core run verify:package
```

## Conventions for a new core

1. Copy the shape of `packages/nes-core` — do not share runtime code between
   cores; each ships its own WASM adapter and its own license notices.
2. Keep `name: @nostplay/<platform>-core`, `license` matching the upstream core, and full
   `files` whitelist so the published tarball is reproducible.
3. Keep the WASM binary pinned by hash (`wasm/<core>.sha256`), and keep
   `SOURCE.md` naming the exact upstream commit plus the Corresponding Source
   archive procedure.
4. Add the package to the table above and, if it needs shared tooling, express it
   with the `workspace:` protocol.

## Versioning and release

Versions are managed with [Changesets](https://github.com/changesets/changesets):

```bash
pnpm changeset            # describe a change (choose affected packages)
pnpm changeset version    # apply version bumps and changelogs
pnpm release              # build workspace, then publish via changesets
```

Every published core carries GPL obligations inherited from its upstream
emulator. A distributor must ship the Corresponding Source archive alongside the
npm artifact — see each package's `SOURCE.md`.

No ROMs, game data, or BIOS files are part of this repository.

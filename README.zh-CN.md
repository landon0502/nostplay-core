# nostplay-rom-cores

与宿主无关的 Libretro WebAssembly ROM 核心集合，以 pnpm workspace 形式管理。
每个核心都是独立、无框架依赖的 npm 包：宿主注入 WASM 实例化工厂，并负责
渲染、音频和输入管线。

[English](README.md) | 中文

## 包含的包

| 包 | 核心 | 上游 | 许可证 | 状态 |
| --- | --- | --- | --- | --- |
| [`@nostplay/nes-core`](packages/nes-core/README.md) | FCEUX (NES / Famicom) | [libretro-fceux](https://github.com/negativeExponent/libretro-fceux) @ `358c0f9` | `GPL-2.0-or-later` | 1.0.0 |
| [`@nostplay/mgba-core`](packages/mgba-core/README.md) | mGBA (GBA / GB / GBC) | [mGBA](https://github.com/mgba-emu/mgba) @ `26b7884` (0.10.5) | `MPL-2.0 AND LGPL-2.1-or-later AND BSD-3-Clause` | 1.0.0 |
| [`@nostplay/nds-core`](packages/nds-core/README.md) | melonDS (NDS) | [melonDS](https://github.com/melonDS-emu/melonDS) @ `b86390e` (1.1) | `GPL-3.0-or-later AND LGPL-2.1-or-later AND MIT AND BSD-3-Clause AND BSD-2-Clause AND Unlicense` | 1.0.0 |
| [`@nostplay/ngp-core`](packages/ngp-core/README.md) | Beetle NGP (Neo Geo Pocket / Color) | [beetle-ngp-libretro](https://github.com/libretro/beetle-ngp-libretro) @ `a50d5ac` | `GPL-2.0-or-later AND LGPL-2.1-or-later AND MIT` | 1.0.0 |
| [`@nostplay/neo-core`](packages/neo-core/README.md) | FinalBurn Neo (Neo Geo AES / MVS) | [fbneo](https://github.com/libretro/fbneo) @ `88e7f4a` | FB Neo License (non-commercial, with MAME terms) | 1.0.2 |
| [`@nostplay/sfc-core`](packages/sfc-core/README.md) | PocketSNES (SNES) | [snes9x2002](https://github.com/libretro/snes9x2002) @ `42779d0` | Snes9x 许可证（仅非商业/个人使用） | 1.0.1 |

新核心沿用相同结构和命名（`@nostplay/<platform>-core`），作为独立 workspace
包放在 `packages/` 下。

> Snes9x 采用非商业/个人使用许可证，再分发前请阅读
> `packages/sfc-core/NOTICE.md`。
>
> FBNeo 采用非商业许可证（附带 MAME 条款），并要求公开修改后的源码；再分发前请
> 阅读 `packages/neo-core/NOTICE.md` 与 `packages/neo-core/SOURCE.md`。

## 目录结构

```text
packages/
  nes-core/           FCEUX Libretro WASM 运行时（NES）
  mgba-core/          mGBA WASM 运行时（GBA / GB / GBC）
  nds-core/           melonDS WASM 运行时（NDS）
  ngp-core/           Beetle NGP WASM 运行时（Neo Geo Pocket / Color）
  neo-core/           FinalBurn Neo（FBNeo）WASM 运行时（Neo Geo AES / MVS）
  sfc-core/          PocketSNES（snes9x2002）WASM 运行时（SNES）
    src/              TypeScript 运行时（核心不依赖 Cocos / 微信 / DOM / Node）
    native/           C++ WASM 适配层
    wasm/             打包的二进制与 SHA-256
    scripts/          构建、清理、校验与源码归档脚本
    third_party/      应用到固定上游源码的本地补丁
    test/             node:test 测试套件（针对 dist/ 和 wasm/）
pnpm-workspace.yaml   workspace 成员与目录设置
package.json          根工程：仅编排脚本，不发布
```

## 快速开始

```bash
pnpm install
pnpm build          # 构建全部包
pnpm test           # 构建并测试全部包
```

只对单个包执行命令：

```bash
pnpm --filter @nostplay/mgba-core run build
pnpm --filter @nostplay/mgba-core run test
pnpm --filter @nostplay/mgba-core run verify:package
```

## 新核心约定

1. 参照现有包结构 —— 各核心之间不共享运行时代码，每个包自带 WASM 适配层和
   许可证声明。
2. `name` 使用 `@nostplay/<platform>-core`，`license` 与上游一致，并保持完整
   的 `files` 白名单，确保发布的 tarball 可复现。
3. 使用哈希锁定 WASM 二进制（`wasm/<core>.sha256`），并在 `SOURCE.md` 中写明
   精确的上游 commit 与对应源码归档流程。
4. 将新包加入上表；需要共享工具时使用 `workspace:` 协议。
5. 每个包的 README 保持英文版（`README.md`）和中文版（`README.zh-CN.md`）。

## 版本与发布

版本由 [Changesets](https://github.com/changesets/changesets) 管理：

```bash
pnpm changeset            # 描述本次变更（选择受影响的包）
pnpm changeset version    # 应用版本号与 CHANGELOG
pnpm release              # 构建 workspace 后通过 changesets 发布
```

只发布单个包：

```bash
pnpm run release:nes-core
pnpm run release:mgba-core
pnpm run release:nds-core
pnpm run release:ngp-core
pnpm run release:neo-core
pnpm run release:sfc-core
```

每个已发布核心都继承上游模拟器的许可证义务。分发时必须将对应源码归档与
npm 产物一起提供，详见各包的 `SOURCE.md`。

本仓库不包含任何 ROM、游戏数据或 BIOS 文件。

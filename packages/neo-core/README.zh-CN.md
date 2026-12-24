# @nostplay/neo-core

[English](README.md) | 中文

面向 Neo Geo AES / MVS 卡带模拟的、与宿主无关的 FinalBurn Neo（FBNeo）
WebAssembly 运行时。本包运行时核心不依赖 Cocos、微信、DOM 或 Node API。宿主负责
注入 WASM 实例化工厂，并自行决定 ROM 加载、画面渲染与音频播放方式。

> 本包是基于 FBNeo libretro 的独立封装，并非 FBNeo 官方发布。FBNeo 使用
> **非商业**许可证（并附带 MAME 许可证条款），且要求公开修改后的源码。再分发前
> 请评估 `LICENSE`、`NOTICE.md`、`SOURCE.md` 和 `THIRD_PARTY_NOTICES.md`。

## 工作区

本包是 `nostplay-rom-cores` pnpm workspace 的成员。除特别说明外，请在工作区
根目录执行命令：

```bash
pnpm install
pnpm --filter @nostplay/neo-core run build
pnpm --filter @nostplay/neo-core run test
```

## 安装

```bash
npm install @nostplay/neo-core
```

## 用法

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
// romZip 为 MAME/FBNeo Neo Geo ROM 集（.zip）；biosZip 为 neogeo.zip。
core.loadRom(romZipBytes, biosZipBytes, { setName: 'twinspri' });

const frame = core.runFrame(NEO_INPUT.A | NEO_INPUT.START);
console.log(
  frame.system,            // 'aes' | 'mvs'
  frame.width,             // 304
  frame.height,            // 224
  frame.audioSampleRate,   // 约 44100（请使用 getAudioFormat().sampleRate）
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();     // RGBA8888 304x224
const pcm = core.getAudioSamples();     // S16 交错立体声
```

### ROM 与 BIOS 格式

- `loadRom` 直接加载 MAME/FBNeo **Neo Geo ROM 集 ZIP** 以及匹配的
  `neogeo.zip` BIOS 归档，无需先把 ZIP 转成 `.neo`。本包补丁后的 ZIP 读取器会
  从 WASM 内存中读取这两个归档。
- 必须通过 `options.setName` 传入 FBNeo/MAME 驱动 set 名（例如 `twinspri`、
  `mslug`、`3countb`），用于确定模拟的游戏驱动。可选 `.zip` 后缀和大小写会被
  规范化。
- 必须提供 BIOS zip，并包含所选模式需要的 BIOS 文件（例如 MVS EUR 使用
  `sp-s3.sp1`，AES EUR 使用 `neo-epo.bin`，AES JAP 使用 `neo-po.bin`）。本包
  从不打包 BIOS 或 ROM。
- `setSystem('aes' | 'mvs')` 和 `setRegion(...)` 可在加载 ROM 前调用，用于选择
  FBNeo 的 `fbneo-neogeo-mode` BIOS 配置；若 BIOS 归档中没有匹配文件，FBNeo 会
  回退到默认 DIP。已加载 ROM 后修改会被拒绝（`INVALID_ARGUMENT`）。

### 画面

FBNeo 的 Neo Geo 默认输出会裁剪到 `304 x 224` 可见区域，格式为 RGBA8888
（`NEO_SCREEN_WIDTH x NEO_SCREEN_HEIGHT`）。缩放由宿主完成（通常为 4:3 或整数
倍缩放）。`getVideoSize()` 返回核心当前声明的实际尺寸。

### 输入

`NEO_INPUT` 的低 8 位与 `FCEUX_INPUT` / `MGBA_INPUT` / `NDS_INPUT` 相同，并扩展
C/D：

`A` bit 0、`B` bit 1、`SELECT` bit 2、`START` bit 3、`UP` bit 4、`DOWN` bit 5、
`LEFT` bit 6、`RIGHT` bit 7、`C` bit 8、`D` bit 9。

`runFrame(inputMask, player2Mask)` 支持双人。MVS 模式下 `SELECT` 映射为 FBNeo
投币键；AES 模式下映射为主机 Select 键。封装层把项目按键映射到 FBNeo 的 Neo
Geo Classic RetroPad 布局（`A/B/C/D` -> RetroPad `B/A/Y/X`）。

### 帧率与音频

FBNeo 对 Neo Geo 报告的帧率约为 `59.18` fps（AES/MVS 均如此）。请使用
`getFrameRate()` 配合时间戳累加器调度，不要使用固定 60Hz 定时器。音频为立体声
交错 S16 PCM，按 44.1 kHz 配置；FBNeo 的 libretro timing 在 59.18 fps、每帧
745 采样下报告约 44,089 Hz，因此重采样时请使用
`getAudioFormat().sampleRate` / `frame.audioSampleRate`。

### 即时存档与电池存档

```ts
const state = core.saveState();   // FBNeo libretro 序列化数据
core.loadState(state);

const battery = core.getBatterySave(); // 196,608 字节 blob 或 null
if (battery) core.loadBatterySave(battery);
```

电池 blob 布局固定为：
`[NVRAM 64 KiB][MemoryCard 128 KiB]`（共 196,608 字节）。无 ROM 加载时
`getBatterySave()` 返回 `null`；`loadBatterySave()` 要求长度精确匹配。适配层
以内存共享存储方式暴露 FBNeo 的内存卡。

将 `node_modules/@nostplay/neo-core/wasm/neo.wasm` 复制到宿主的静态资源管线，或
通过打包器暴露包导出 `@nostplay/neo-core/wasm/neo.wasm`。

## 自定义宿主

本包不 import `wx`，由宿主注入平台工厂。

浏览器：

```ts
const core = new NeoCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

微信小游戏（`WXWebAssembly`）：

```ts
import { createNeoWasmImports } from '@nostplay/neo-core';

let memory: WebAssembly.Memory | null = null;
const imports = createNeoWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/neo/neo.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;
const core = new NeoCore({ instantiate: async () => instance });
```

`neo.wasm` 是独立、单线程、软件渲染的 WASM（`STANDALONE_WASM=1`、
`FILESYSTEM=0`、无线程/SharedArrayBuffer）。它使用 WASM 内存增长：初始 64 MiB，
最大 1 GiB。WASM 约 7.4 MB；Neo Geo ROM ZIP 常见为几十 MB，解压后驻留 WASM
线性内存，请在目标设备上确认可用内存。导入对象中包含未使用的
Emscripten/plutosvg 异常桥接桩，正常模拟不会调用它们。

## API 契约

- `loadRom(romZip, biosZip, { setName })` 接受 Neo Geo MAME/FBNeo ROM 集 ZIP、
  `neogeo.zip` 以及驱动 set 名；仅支持卡带模式（本 ABI 不暴露 Neo Geo CD）。
- `runFrame` 同步推进一帧，接受 P1/P2 输入掩码。
- `getFrameBuffer` 返回 `getVideoSize()`（通常 304x224）尺寸的 RGBA8888 字节。
- `getAudioSamples` 返回 `getAudioFormat().sampleRate` 的有符号 16 位交错立体
  声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效。
- `saveState` 和 `getBatterySave` 返回独立拷贝。
- `loadState` 重置 JS 帧计数；错误映射为稳定的 `NeoCoreError.code`。
- `getSystem()` 返回 `'aes' | 'mvs' | 'unknown'`。
- `getFrameRate()` 返回 FBNeo 报告的帧率（约 59.18）。
- `dispose` 幂等。

## 包结构

```text
src/         TypeScript 运行时与 WASM 适配层
native/      C++ libretro 宿主适配层（neo_wasm.cpp）
third_party/ FBNeo 构建补丁（third_party/fbneo/）
wasm/        打包的 neo.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
licenses/    内置组件的第三方许可证文本
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/neo-core run test
pnpm --filter @nostplay/neo-core run verify:package
FBNEO_SOURCE_DIR=/path/to/fbneo \
  pnpm --filter @nostplay/neo-core run source:archive
pnpm --filter @nostplay/neo-core pack --dry-run
pnpm --filter @nostplay/neo-core publish
```

## 许可证与源码

见 `LICENSE`（FB Neo 非商业许可证及 MAME 条款）、`NOTICE.md`、
`THIRD_PARTY_NOTICES.md`、`SOURCE.md` 和 `licenses/`。

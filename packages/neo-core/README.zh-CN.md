# @nostplay/neo-core

面向 Neo Geo AES / MVS 卡带模拟的、与宿主无关的 Geolith WebAssembly 运行时，
并内置独立的 lithogen WASM 转换器，可在内存中把 MAME Neo Geo `.zip` 转为
TerraOnion `.neo`。本包运行时核心不依赖 Cocos、微信、DOM 或 Node API。宿主负责
注入 WASM 实例化工厂，并自行决定 ROM 加载、画面渲染与音频播放方式。

> 本包是基于 Geolith 的独立封装，并非 Geolith 官方发布。源码采用
> `BSD-3-Clause`；内含组件涉及 MIT 与 BSD-3-Clause。再分发前请评估
> `NOTICE.md`、`SOURCE.md` 和 `THIRD_PARTY_NOTICES.md`。

[English](README.md) | 中文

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
// rom 为 .neo 格式文件，biosZip 为用户提供的 aes.zip 或 neogeo.zip。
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
const pcm = core.getAudioSamples();     // S16 交错立体声
```

### 转换 MAME ZIP ROM 集

本包附带 `wasm/lithogen.wasm`（BSD-3-Clause）与内存转换封装。可在加载前把合法
获取的 MAME ROM 集 ZIP 转成 `.neo` 字节，或通过 `NeoCore` 传入候选 MAME set 名：

```ts
import {
  NeoCore,
  NeoZipConverter,
  instantiateLithogenWasm,
  instantiateNeoWasm,
} from '@nostplay/neo-core';

const lithogenBytes = await fetch('/neo/lithogen.wasm').then((response) =>
  response.arrayBuffer(),
);
const neoWasmBytes = await fetch('/neo/neo.wasm').then((response) =>
  response.arrayBuffer(),
);
const converter = new NeoZipConverter(await instantiateLithogenWasm(lithogenBytes));

// 显式转换（返回独立的 .neo 字节）：
const neoBytes = converter.convert(zipBytes, 'mslug');
// 按顺序尝试候选 set 名；只有 UNKNOWN_ROMSET 会继续下一个：
const neoBytes2 = converter.convertFirst(zipBytes, ['mslug', 'mslugbh']);

// 也可以让 NeoCore 在 loadRom 时自动转换：
const core = new NeoCore({
  instantiate: (imports) => instantiateNeoWasm(neoWasmBytes, imports),
  zipConverter: converter,
});
await core.initialize();
core.loadRom(zipBytes, biosZipBytes, { setNames: ['mslug', 'mslugbh'] });
```

转换失败会抛出 `NeoZipConversionError`，带稳定的 `.code`（`EMPTY_ZIP`、
`OUT_OF_MEMORY`、`OUTPUT_IO`、`INVALID_ARGUMENT`，或 lithogen 状态名，如
`ZIP_OPEN_FAILED`、`UNKNOWN_ROMSET`、`MISSING_ROM`、`CRC_MISMATCH`、
`UNSUPPORTED_RECIPE`）。`NeoCore.loadRom` 会把转换失败映射为 `NeoCoreError`
的 `ZIP_CONVERSION_FAILED`；传入 ZIP 但未配置 `zipConverter` 时抛出
`ZIP_CONVERTER_REQUIRED`，未提供 `setNames` 时抛出 `INVALID_ARGUMENT`。

### ROM 与 BIOS 格式

- Geolith 卡带直接支持 **TerraOnion `.neo` 格式**。MAME `.zip` ROM 集可由内置
  lithogen 转换器（`NeoZipConverter`）在内存中转换；未配置 `zipConverter` 时，
  `loadRom` 仅接受 `.neo` 字节。宿主仅可使用其合法拥有的 ROM dump。
- 必须提供 BIOS zip：AES 使用 `aes.zip`，MVS 使用 `neogeo.zip`（与较新的 MAME
  集匹配）。本包从不打包 BIOS 或 ROM。
- `setSystem('aes' | 'mvs')` 和 `setRegion(...)` 可在加载 ROM 前调用；已加载 ROM
  时修改会被拒绝（`INVALID_ARGUMENT`）。

### 画面

LSPC 输出使用 Geolith 默认裁剪：左右各裁去 8 像素 overscan，上下各裁去 8 像素
及 16 行垂直边框，得到 `304 x 224` 的 RGBA8888 图像（
`NEO_SCREEN_WIDTH x NEO_SCREEN_HEIGHT`）。缩放由宿主完成（通常为 4:3 或整数
倍缩放）。

### 输入

`NEO_INPUT` 的低 8 位与 `FCEUX_INPUT` / `MGBA_INPUT` / `NDS_INPUT` 相同，并扩展
C/D：

`A` bit 0、`B` bit 1、`SELECT` bit 2、`START` bit 3、`UP` bit 4、`DOWN` bit 5、
`LEFT` bit 6、`RIGHT` bit 7、`C` bit 8、`D` bit 9。

`runFrame(inputMask, player2Mask)` 支持双人。MVS 模式下 `SELECT` 为对应玩家投币；
AES 模式下 `SELECT`/`START` 映射到主机的 Select/Start 系统位。

### 帧率与音频

AES 帧率约 `59.599484` fps，MVS 约 `59.185606` fps。请使用 `getFrameRate()`
配合时间戳累加器调度，不要使用固定 60Hz 定时器。音频为 44100Hz 立体声 S16 PCM
（Geolith 混音器 + 内部 Speex 重采样器）。

### 即时存档与电池存档

```ts
const state = core.saveState();   // Geolith GEO 状态，卡带模式约 200KB
core.loadState(state);

const battery = core.getBatterySave(); // 75,776 字节 blob 或 null
if (battery) core.loadBatterySave(battery);
```

电池 blob 布局固定为：
`[NVRAM 64 KiB][MemoryCard 2 KiB][CartRAM 8 KiB]`（共 75,776 字节）。未包含
存档区域之外的数据。无 ROM 加载时 `getBatterySave()` 返回 `null`；
`loadBatterySave()` 要求长度精确为 75,776 字节。

将 `node_modules/@nostplay/neo-core/wasm/neo.wasm` 复制到宿主的静态资源管线；需要
ZIP 转换时同时复制 `node_modules/@nostplay/neo-core/wasm/lithogen.wasm`，或通过
打包器暴露包导出 `@nostplay/neo-core/wasm/neo.wasm` 与
`@nostplay/neo-core/wasm/lithogen.wasm`。转换器也可从子路径
`@nostplay/neo-core/zip-converter` 导入。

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
let memory: WebAssembly.Memory | null = null;
const imports = createNeoWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/neo/neo.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new NeoCore({ instantiate: async () => instance });
```

微信小游戏中如需 ZIP 转换，可按同样方式实例化转换器并把实例传给
`NeoZipConverter`：

```ts
import {
  NeoZipConverter,
  createLithogenWasmImports,
} from '@nostplay/neo-core';

const result = await WXWebAssembly.instantiate(
  'subpackages/neo/lithogen.wasm',
  createLithogenWasmImports(),
);
const instance = 'instance' in result ? result.instance : result;
const zipConverter = new NeoZipConverter(instance);
```

`neo.wasm` 与 `lithogen.wasm` 均为独立、单线程的 WASM（`STANDALONE_WASM=1`、
`FILESYSTEM=0`、无线程/SharedArrayBuffer）。两者均使用 WASM 内存增长：初始
64 MiB，最大 1 GiB。`.neo` ROM 与 ZIP 输入常见为几十到几百 MB，并常驻 WASM
线性内存，请在目标小游戏设备上确认可用内存。

## API 契约

- `loadRom` 接受 `.neo` ROM 字节与 BIOS zip；若在 `NeoCoreOptions` 中配置了
  `zipConverter` 且传入 `options.setNames`，也接受 MAME `.zip` 字节并在加载前
  转为 `.neo`。仅支持卡带模式（本 ABI 不暴露 Neo Geo CD）。
- `NeoZipConverter` 提供 `convert(zip, setName)`、`convertFirst(zip, candidates)`
  与 `getSupportedSetCount()`；`instantiateLithogenWasm`、
  `createLithogenWasmImports`、`NeoZipConversionError`、`lithogenStatusName`
  与 `isZipArchive` 用于自定义宿主和诊断。
- `runFrame` 同步推进一帧，接受 P1/P2 输入掩码。
- `getFrameBuffer` 返回 `getVideoSize()`（304x224）尺寸的 RGBA8888 字节。
- `getAudioSamples` 返回 44100Hz 的有符号 16 位交错立体声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效。
- `saveState` 和 `getBatterySave` 返回独立拷贝。
- `loadState` 重置 JS 帧计数；错误映射为稳定的 `NeoCoreError.code`。
- `getSystem()` 返回 `'aes' | 'mvs' | 'unknown'`。
- `getFrameRate()` 返回 59.599484（AES）或 59.185606（MVS）。
- `dispose` 幂等。

## 包结构

```text
src/         TypeScript 运行时、ZIP 转换器与 WASM 适配层
native/      C++ 适配层与 Emscripten 构建补丁
third_party/ lithogen 封装、内存补丁、许可证与上游元数据
wasm/        打包的 neo.wasm、lithogen.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
licenses/    第三方许可证文本
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/neo-core run test
pnpm --filter @nostplay/neo-core run verify:package
pnpm --filter @nostplay/neo-core run source:archive
pnpm --filter @nostplay/neo-core pack --dry-run
pnpm --filter @nostplay/neo-core publish
```

## 许可证与源码

见 `LICENSE`（Geolith，BSD-3-Clause）、`third_party/lithogen/LICENSE`
（lithogen 转换器，BSD-3-Clause）、`NOTICE.md`、`THIRD_PARTY_NOTICES.md` 和
`SOURCE.md`。

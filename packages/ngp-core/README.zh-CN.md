# @nostplay/ngp-core

面向 Neo Geo Pocket / Neo Geo Pocket Color 模拟的、与宿主无关的 Beetle NGP
（Mednafen NGP）WebAssembly 运行时。本包运行时核心不依赖 Cocos、微信、DOM 或
Node API。宿主负责注入 WASM 实例化工厂，并自行决定 ROM 加载、画面渲染与音频
播放方式。

> 本包是基于 Beetle NGP / Mednafen NGP 的独立封装，并非官方发布。源码采用
> `GPL-2.0-or-later`；Blip_Buffer/T6W28 音频代码采用 `LGPL-2.1-or-later`，
> `libretro-common` 采用 MIT。再分发前请评估 `NOTICE.md`、`SOURCE.md` 和
> `THIRD_PARTY_NOTICES.md`。

[English](README.md) | 中文

## 工作区

本包是 `nostplay-rom-cores` pnpm workspace 的成员。除特别说明外，请在工作区
根目录执行命令：

```bash
pnpm install
pnpm --filter @nostplay/ngp-core run build
pnpm --filter @nostplay/ngp-core run test
```

## 安装

```bash
npm install @nostplay/ngp-core
```

## 用法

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
core.loadRom(romBytes); // .ngp / .ngc / .ngpc，自动识别

const frame = core.runFrame(NGP_INPUT.A | NGP_INPUT.OPTION);
console.log(
  frame.system,            // 'ngp' | 'ngpc'
  frame.width,             // 160
  frame.height,            // 152
  frame.audioSampleRate,   // 44100
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();     // RGBA8888 160x152
const pcm = core.getAudioSamples();     // S16 交错立体声
```

### 输入

`NGP_INPUT` 的 A/B 与方向键与其它 NostPlay 核心保持一致：

`A` bit 0、`B` bit 1、`OPTION` bit 2、`UP` bit 4、`DOWN` bit 5、`LEFT` bit 6、
`RIGHT` bit 7。

### 帧率与音频

上游核心声明帧率 `60.25` fps（`NGP_FRAME_RATE`），输出 44100Hz 立体声 S16 PCM。
请使用 `getFrameRate()` 配合时间戳累加器调度帧，并将 `audioSampleRate` 传给宿主
音频管线。

### BIOS

本核心使用 Mednafen NGP 编译内置的开源 HLE BIOS，无需外部 BIOS 文件。本包不包含
任何 ROM 或商业 BIOS 镜像。

### 即时存档与 Flash 存档

```ts
const state = core.saveState();   // 独立拷贝，约几十 KB
core.loadState(state);

const battery = core.getBatterySave(); // Beetle NGP/Mednafen flash 文件字节或 null
if (battery) core.loadBatterySave(battery);
```

`getBatterySave()` 按照 Beetle NGP 使用的格式（`FLASH_VALID_ID = 0x0053`）捕获
模拟 Flash 内容。`loadBatterySave()` 会校验 flash 文件头，并同时恢复 ROM flash
数据块与持久化缓冲区。

### 金手指

本版本未实现金手指 ABI，包不暴露任何金手指方法。

将 `node_modules/@nostplay/ngp-core/wasm/ngp.wasm` 复制到宿主的静态资源管线，或
通过打包器暴露包导出 `@nostplay/ngp-core/wasm/ngp.wasm`。

## 自定义宿主

本包不 import `wx`，由宿主注入平台工厂。

浏览器：

```ts
const core = new NgpCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

微信小游戏（`WXWebAssembly`）：

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createNgpWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/ngp/ngp.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new NgpCore({ instantiate: async () => instance });
```

`ngp.wasm` 是独立、单线程、固定内存的 WASM（`STANDALONE_WASM=1`、
`FILESYSTEM=0`、无线程/SharedArrayBuffer、初始内存 32 MiB），体积约 236 KiB，
适合放在小游戏分包中。

## API 契约

- `loadRom` 仅接受内存中的 `.ngp` / `.ngc` ROM 文件；系统类型由 ROM 头 `mode`
  字节识别。
- `runFrame` 同步推进一帧，接受一个输入掩码。
- `getFrameBuffer` 返回 `getVideoSize()`（160x152）尺寸的 RGBA8888 字节。
- `getAudioSamples` 返回 44100Hz 的有符号 16 位交错立体声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效。
- `saveState` 和 `getBatterySave` 返回独立拷贝。
- `loadState` 重置 JS 帧计数；错误映射为稳定的 `NgpCoreError.code`。
- `getSystem()` 返回 `'ngp' | 'ngpc' | 'unknown'`。
- `dispose` 幂等。

## 包结构

```text
src/         TypeScript 运行时与 WASM 适配层
native/      C++ 适配层 + 内存 Flash 实现
wasm/        打包的 ngp.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
licenses/    第三方许可证文本
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/ngp-core run test
pnpm --filter @nostplay/ngp-core run verify:package
pnpm --filter @nostplay/ngp-core run source:archive
pnpm --filter @nostplay/ngp-core pack --dry-run
pnpm --filter @nostplay/ngp-core publish
```

## 许可证与源码

见 `LICENSE`（GPL-2.0）、`NOTICE.md`、`THIRD_PARTY_NOTICES.md` 和 `SOURCE.md`。

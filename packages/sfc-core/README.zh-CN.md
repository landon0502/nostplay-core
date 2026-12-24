# @nostplay/sfc-core

面向 Super Nintendo Entertainment System 模拟的、与宿主无关的 PocketSNES
（libretro snes9x2002）WebAssembly 运行时，针对小游戏运行时等低性能设备做了
优化。本包运行时核心不依赖 Cocos、微信、DOM 或 Node API。宿主负责注入 WASM
实例化工厂，并自行决定 ROM 加载、画面渲染与音频播放方式。

[English](README.md)

> 本包是基于 PocketSNES（Snes9x 2002）的独立封装，并非 Snes9x 或
> PocketSNES 官方发布。Snes9x 采用 **Snes9x 许可证**，仅允许非商业用途及
> 个人使用；商业使用需获得 Snes9x 版权持有者许可。`libretro-common` 采用
> MIT。再分发前请评估 `NOTICE.md`、`SOURCE.md` 和 `THIRD_PARTY_NOTICES.md`。

## 工作区

本包是 `nostplay-rom-cores` pnpm workspace 的成员。除特别说明外，请在工作区
根目录执行命令：

```bash
pnpm install
pnpm --filter @nostplay/sfc-core run build
pnpm --filter @nostplay/sfc-core run test
```

## 安装

```bash
npm install @nostplay/sfc-core
```

打包的 `wasm/snes.wasm` 默认不启用 WebAssembly SIMD128，确保旧版微信真机
`WXWebAssembly` 运行时也能正常实例化，同时在现代浏览器中保持兼容运行。

## 用法

```ts
import {
  SNES_INPUT,
  SnesCore,
  instantiateSnesWasm,
} from '@nostplay/sfc-core';

const wasmBytes = await fetch('/snes/snes.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new SnesCore({
  instantiate: (imports) => instantiateSnesWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes); // 内存中的 .sfc / .smc

const frame = core.runFrame(SNES_INPUT.A | SNES_INPUT.X);
console.log(
  frame.region,            // 'ntsc' | 'pal'
  frame.width,             // 256
  frame.height,            // 224，启用 overscan 时为 239
  frame.audioSampleRate,   // 32040
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();       // RGBA8888，下一帧后失效
const pcm = core.getAudioSamples();       // S16 交错立体声
```

### 输入

`SNES_INPUT` 的低 10 位与 `NDS_INPUT` 相同：

`A` bit 0、`B` bit 1、`SELECT` bit 2、`START` bit 3、`UP` bit 4、`DOWN` bit 5、
`LEFT` bit 6、`RIGHT` bit 7、`L` bit 8、`R` bit 9、`X` bit 10、`Y` bit 11。

`runFrame(inputMask, player2Mask)` 支持双人，每位玩家使用独立的 12 键掩码。

### 视频与音频

PocketSNES 默认输出 `256 x 224` RGBA8888，游戏启用 overscan 时输出
`256 x 239`。请每帧读取 `frame.width`/`frame.height`，尺寸变化时重建宿主
纹理（最大支持 `256 x 239`）。音频为 32040Hz 立体声 S16 PCM；请将实际
`audioSampleRate` 传给宿主音频管线。

### 区域与帧率

PocketSNES 根据 ROM 头识别 NTSC 或 PAL。NTSC 帧率约 59.9227fps，PAL 约
50.3197fps。请使用 `getRegion()` / `getFrameRate()` 配合时间戳累加器调度，
不要固定 60Hz。

### BIOS

普通 SNES 卡带无需外部 BIOS，本包不包含任何 BIOS 文件。Satellaview/BS-X、
Sufami Turbo 与 MSU-1 伴生文件不在本 ABI 范围内。

### 即时存档、SRAM 与 RTC 存档

```ts
const state = core.saveState();      // 独立拷贝
core.loadState(state);

const battery = core.getBatterySave(); // SRAM 字节，或 null
if (battery) core.loadBatterySave(battery); // 长度必须完全匹配

const rtc = core.getRtcSave();         // PocketSNES 核心返回 null
if (rtc) core.loadRtcSave(rtc);
```

SRAM 大小由 ROM 头决定，最大 128KB。PocketSNES 的 libretro 胶水未暴露 RTC
电池内存，因此 `getRtcSave()` 返回 `null`，`loadRtcSave()` 会抛出
`RTC_RESTORE_FAILED`。S-RTC 状态仍包含在 `saveState()` 快照中。

### 金手指

`supportsCheats()` 返回当前 WASM 是否导出金手指 ABI v1。代码使用 Snes9x
金手指文本（原始 `AAAAAA=BB`、Game Genie、Action Replay）：

```ts
if (core.supportsCheats()) {
  core.applyCheats([
    { code: '7E0010=99', enabled: true },
    { code: '7E0020=11', enabled: false },
  ]);
  core.clearCheats();
}
```

- `SnesCheatEntry.code`：每条一个代码；多个代码可用 `+` 连接。替换生效列表前
  会用 `S9xProActionReplayToRaw` / `S9xGameGenieToRaw` 校验全部条目。
- 单次调用最多 `SNES_CHEAT_ENTRY_LIMIT`（256）条；PocketSNES 原生最多接受
  75 个金手指代码，超出时会返回 `CHEAT_APPLY_FAILED`。
- `applyCheats([])` 与 `clearCheats()` 清空列表；加载其他 ROM 或 `dispose()`
  也会清空原生金手指。

将 `node_modules/@nostplay/sfc-core/wasm/snes.wasm` 复制到宿主的静态资源管线，
或通过打包器暴露包导出 `@nostplay/sfc-core/wasm/snes.wasm`。

## 自定义宿主

本包不 import `wx`，由宿主注入平台工厂。

浏览器：

```ts
const core = new SnesCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

微信小游戏（`WXWebAssembly`）：

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createSnesWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/snes/snes.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new SnesCore({ instantiate: async () => instance });
```

`snes.wasm` 是独立、单线程、固定内存的 WASM（`STANDALONE_WASM=1`、
`FILESYSTEM=0`、无线程/SharedArrayBuffer、初始内存 64 MiB，体积约 659 KiB）。
内含 PocketSNES 特殊芯片支持（SuperFX、SA-1、DSP-1~4、CX4、S-DD1、S-RTC）。
本核心不支持 SPC7110、OBC1、ST010/011、MSU-1、BS-X 与 Sufami Turbo。
SuperFX/SA-1 游戏负载最重，请在目标小游戏设备上实测。

## API 契约

- `loadRom` 仅接受内存中的 `.sfc` / `.smc` 文件；512 字节 copier header 由核心
  处理。
- `runFrame` 同步推进一帧，接受 P1/P2 输入掩码。
- `getFrameBuffer` 返回 `getVideoSize()` 尺寸的 RGBA8888 字节；尺寸按帧动态变化
  （`256x224` 或 `256x239`）。
- `getAudioSamples` 返回 `getAudioFormat().sampleRate`（32040Hz）的有符号 16 位
  交错立体声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效。
- `saveState`、`getBatterySave`、`getRtcSave` 返回独立拷贝。
- `loadState` 重置 JS 帧计数；错误映射为稳定的 `SnesCoreError.code`。
- `getRegion()` 返回 `'ntsc' | 'pal' | 'unknown'`。
- `getFrameRate()` 返回核心当前 NTSC/PAL 帧率。
- `supportsCheats`、`applyCheats`、`clearCheats` 实现金手指 ABI v1。
- `dispose` 幂等。

## 包结构

```text
src/         TypeScript 运行时与 WASM 适配层
native/      链接 PocketSNES（snes9x2002）的 C++ 适配层
wasm/        打包的 snes.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
third_party/ 应用到固定 snes9x2002 源码的本地兼容补丁
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
licenses/    第三方许可证文本（libretro-common）
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/sfc-core run test
pnpm --filter @nostplay/sfc-core run verify:package
SNES9X2002_SOURCE_DIR=/path/to/snes9x2002 pnpm --filter @nostplay/sfc-core run source:archive
pnpm --filter @nostplay/sfc-core pack --dry-run
pnpm --filter @nostplay/sfc-core publish
```

发布产物必须附带对应源码归档；具体流程与法律依据见 `SOURCE.md`。

## 许可证与源码

见 `LICENSE`（Snes9x 许可证，仅非商业/个人使用）、`NOTICE.md`、
`THIRD_PARTY_NOTICES.md` 和 `SOURCE.md`。

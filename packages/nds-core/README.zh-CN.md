# @nostplay/nds-core

面向 Nintendo DS 模拟的、与宿主无关的 melonDS WebAssembly 运行时。本包运行时
核心不依赖 Cocos、微信、DOM 或 Node API。宿主负责注入 WASM 实例化工厂，并自行
决定 ROM 加载、画面渲染与音频播放方式。

> 本包是基于 melonDS 的独立封装，并非 melonDS 官方发布。melonDS 采用
> `GPL-3.0-or-later`；内含组件涉及 `LGPL-2.1-or-later`、MIT、BSD 与公有领域
> 许可证。再分发前请评估 `NOTICE.md`、`SOURCE.md` 和 `THIRD_PARTY_NOTICES.md`。

[English](README.md) | 中文

## 工作区

本包是 `nostplay-rom-cores` pnpm workspace 的成员。除特别说明外，请在工作区
根目录执行命令：

```bash
pnpm install
pnpm --filter @nostplay/nds-core run build
pnpm --filter @nostplay/nds-core run test
```

## 安装

```bash
npm install @nostplay/nds-core
```

## 用法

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
core.loadRom(romBytes); // 内存中的 .nds 文件

// 下屏触摸：0..255 x 0..191，在下一帧生效
core.setTouch(128, 96, true);
const frame = core.runFrame(NDS_INPUT.A | NDS_INPUT.X);

console.log(
  frame.width,          // 256
  frame.height,         // 384（上屏 0..191，下屏 192..383）
  frame.audioSampleRate,// 48000
  frame.audioFrameCount,
);

const rgba = core.getFrameBuffer();           // RGBA8888 256x384
const top = core.getScreenBuffer('top');      // 256x192
const bottom = core.getScreenBuffer('bottom');// 256x192
const pcm = core.getAudioSamples();           // S16 交错立体声
```

### 屏幕

帧缓冲是一张 `256 x 384` 的 RGBA8888 图像：第 `0..191` 行为上屏，第
`192..383` 行为下屏。宿主可直接上传整张图，也可裁剪
`getScreenRect('top' | 'bottom')` 两个区域分别布局。裁剪/重排由宿主完成；触摸
坐标始终使用下屏坐标系（`0..255 x 0..191`）。

### 输入

`NDS_INPUT` 的低 10 位与 `MGBA_INPUT` 相同：

`A` bit 0、`B` bit 1、`SELECT` bit 2、`START` bit 3、`UP` bit 4、`DOWN` bit 5、
`LEFT` bit 6、`RIGHT` bit 7、`L` bit 8、`R` bit 9、`X` bit 10、`Y` bit 11。

额外控制：

```ts
core.setTouch(x, y, pressed);
core.setLidClosed(false);
```

### 帧率

NDS 运行帧率约 59.8261fps（`NDS_FRAME_RATE`）。请使用时间戳累加器调度，不要
假设固定 60Hz 定时器，并将实际 `audioSampleRate`（48000Hz）传给音频管线。

### BIOS、固件与 RTC

默认使用 melonDS 内置 FreeBIOS 与生成固件，因此无需外部 BIOS 即可启动。也可在
加载 ROM 前注入可选外部镜像：

```ts
core.loadBios({
  arm9: arm9BiosBytes,       // 4 KiB (0x1000)
  arm7: arm7BiosBytes,       // 16 KiB (0x4000)
  firmware: firmwareBytes,   // 可选固件镜像
});
core.loadRom(romBytes);
```

BIOS 尺寸非法时 `loadBios` 抛出 `INVALID_ARGUMENT`；只能在 `loadRom` 前注入
BIOS。RTC 优先使用 `setDateTime(date)` 设置的时间，否则在 `loadRom` 时使用宿主
`Date`。加载后仍可再次调用 `setDateTime` 调整时钟。

### 即时存档与电池存档

```ts
const state = core.saveState();          // NDS 游戏约 19MB
core.loadState(state);

const battery = core.getBatterySave();    // EEPROM/Flash，或 null
if (battery) core.loadBatterySave(battery); // 长度必须完全匹配
```

即时存档捕获需要分配较大缓冲区（melonDS 会序列化完整主内存），通常在几十 MB
量级；仅在存储配额允许时持久化。电池存档小得多（通常 512B–1MB），是推荐的
持久化格式。对于 homebrew 或无存档内存的游戏，`getBatterySave()` 返回 `null`。

### 金手指

`supportsCheats()` 返回当前 WASM 是否导出金手指 ABI v1。代码使用 melonDS AR
格式，每行一对十六进制数：

```ts
if (core.supportsCheats()) {
  core.applyCheats([
    { code: '00000000 00000000', enabled: true },
    { code: '10000000 00000001\n20000000 00000002', enabled: false },
  ]);
  core.clearCheats();
}
```

- `NdsCheatEntry.code`：每行 `XXXXXXXX YYYYYYYY` 十六进制对；多行属于同一条
  AR 代码。`#` 开头为注释行。
- 单次调用最多 `NDS_CHEAT_ENTRY_LIMIT`（256）条。
- `applyCheats` 在替换生效列表前解析全部条目；非法代码抛出
  `CHEAT_APPLY_FAILED`，并保持原有规则不变。
- `applyCheats([])` 和 `clearCheats()` 清空列表；加载其他 ROM 或调用
  `dispose()` 也会清空原生金手指。

将 `node_modules/@nostplay/nds-core/wasm/nds.wasm` 复制到宿主的静态资源管线，
或通过打包器暴露包导出 `@nostplay/nds-core/wasm/nds.wasm`。

## 自定义宿主

本包不 import `wx`，由宿主注入平台工厂。

浏览器：

```ts
const core = new NdsCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

微信小游戏（`WXWebAssembly`），保留 `clock_time_get` 的 memory 绑定：

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createNdsWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/nds/nds.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new NdsCore({ instantiate: async () => instance });
```

`nds.wasm` 是独立、单线程、软件渲染的 WASM（`STANDALONE_WASM=1`、
`FILESYSTEM=0`、无线程/SharedArrayBuffer）。它使用 WASM 内存增长：初始
64 MiB，最大 1 GiB。除 ROM 外，基础核心约占用 25–40 MiB；捕获即时存档时还会
额外瞬时占用约 19–32 MiB。大型 NDS ROM（几十到几百 MB）需要宿主设备具备足够
的线性内存余量；请在目标小游戏设备上实测内存上限。

## API 契约

- `loadRom` 仅接受内存中的 `.nds` 文件；ROM/BIOS 解析由 melonDS 完成。
- `runFrame` 同步推进一个模拟帧，接受一个输入掩码；调用前设置的触摸/合盖状态
  作用于该帧。
- `getFrameBuffer` 返回 `getVideoSize()`（256x384）尺寸的 RGBA8888 字节。
- `getAudioSamples` 返回 `getAudioFormat().sampleRate`（48000Hz）的有符号 16 位
  交错立体声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效；由于 `loadRom` 期间 WASM 内存可能
  增长，加载后需重新获取已保存的视图。
- `saveState` 和 `getBatterySave` 返回独立拷贝。
- `loadState` 重置 JS 帧计数；错误映射为稳定的 `NdsCoreError.code`。
- `getSystem()` 返回 `'nds' | 'unknown'`。
- `getFrameRate()` 返回 `NDS_FRAME_RATE`（59.8261fps）。
- `supportsCheats`、`applyCheats`、`clearCheats` 实现金手指 ABI v1。
- `dispose` 幂等。

## 包结构

```text
src/         TypeScript 运行时与 WASM 适配层
native/      C++ 适配层 + melonDS Platform 实现
wasm/        打包的 nds.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
licenses/    第三方许可证文本
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/nds-core run test
pnpm --filter @nostplay/nds-core run verify:package
pnpm --filter @nostplay/nds-core run source:archive
pnpm --filter @nostplay/nds-core pack --dry-run
pnpm --filter @nostplay/nds-core publish
```

发布产物必须附带对应源码归档；具体流程与法律依据见 `SOURCE.md`。

## 许可证与源码

见 `LICENSE`（GPL-3.0）、`NOTICE.md`、`THIRD_PARTY_NOTICES.md` 和 `SOURCE.md`。

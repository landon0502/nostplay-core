# @nostplay/mgba-core

面向 GBA / GB / GBC 模拟的、与宿主无关的 mGBA WebAssembly 运行时。本包运行时
核心不依赖 Cocos、微信、DOM 或 Node API。宿主负责注入 WASM 实例化工厂，并自行
决定 ROM 加载、画面渲染与音频播放方式。

> 本包是基于 mGBA 的独立封装，并非 mGBA 官方发布。mGBA 代码采用 `MPL-2.0`；
> 内含的 `blip_buf` 采用 `LGPL-2.1-or-later`，`inih` 采用 `BSD-3-Clause`。
> 再分发前请评估许可证及源码提供义务，详见 `NOTICE.md`、`SOURCE.md` 和
> `THIRD_PARTY_NOTICES.md`。

[English](README.md) | 中文

## 工作区

本包是 `nostplay-rom-cores` pnpm workspace 的成员。除特别说明外，请在工作区
根目录执行命令：

```bash
pnpm install
pnpm --filter @nostplay/mgba-core run build
pnpm --filter @nostplay/mgba-core run test
```

## 安装

```bash
npm install @nostplay/mgba-core
```

## 用法

```ts
import {
  MGBA_INPUT,
  MgbaCore,
  instantiateMgbaWasm,
} from '@nostplay/mgba-core';

const wasmBytes = await fetch('/mgba/mgba.wasm').then((response) =>
  response.arrayBuffer(),
);

const core = new MgbaCore({
  instantiate: (imports) => instantiateMgbaWasm(wasmBytes, imports),
});

await core.initialize();
core.loadRom(romBytes); // 自动识别 .gba / .gb / .gbc

const frame = core.runFrame(MGBA_INPUT.A | MGBA_INPUT.R);
console.log(
  frame.system,            // 'gba' | 'gb' | 'gbc'
  frame.width,             // GBA 为 240，GB/GBC 为 160
  frame.height,            // GBA 为 160，GB/GBC 为 144
  frame.audioSampleRate,   // 32768
  frame.audioFrameCount,
);

const frame = core.getFrameBuffer();      // RGB565，下一帧后失效
const pcm = core.getAudioSamples();       // S16 交错立体声
```

### 输入

`MGBA_INPUT` 的低 8 位布局与 `FCEUX_INPUT` 相同：

`A` bit 0、`B` bit 1、`SELECT` bit 2、`START` bit 3、`UP` bit 4、`DOWN` bit 5、
`LEFT` bit 6、`RIGHT` bit 7、`L` bit 8、`R` bit 9。适配层会将这些位转换为 mGBA
内部按键枚举；GB/GBC 忽略 `L`/`R`。

### 帧率

GBA 与 GB 标称帧率均为 59.7275fps（`MGBA_FRAME_RATE`）。请使用时间戳累加器
调度帧，不要假设固定 60Hz 定时器，并将实际 `audioSampleRate` 传给音频管线。

### BIOS

默认使用 mGBA 内置 HLE BIOS。可选地在加载 ROM 前注入外部 BIOS 镜像：

```ts
core.loadBios(biosBytes); // GBA 16KB，或 GB/GBC 2.5KB/256B 镜像
core.loadRom(romBytes);
```

mGBA 会在加载 ROM 时校验 BIOS；非法镜像会让 `loadRom` 抛出
`BIOS_LOAD_FAILED`。若在已加载 ROM 后调用 `loadBios`，会立即应用并复位。

### 即时存档与电池存档

```ts
const state = core.saveState();      // 包含 SAVESTATE_SAVEDATA | SAVESTATE_RTC
core.loadState(state);

const battery = core.getBatterySave(); // SRAM/Flash/EEPROM，或 null
if (battery) core.loadBatterySave(battery); // 长度必须完全匹配
```

电池存档覆盖 SRAM/Flash/EEPROM 数据。挂钟 RTC 行为使用 WASI
`clock_time_get` 宿主导入；默认 `instantiateMgbaWasm` 会将其绑定到
`Date.now()`。即时存档也包含 mGBA 的 `SAVESTATE_RTC` 扩展数据。本 ABI 版本的
独立电池 blob 不包含 mGBA 的 RTC 后缀。

### 金手指

`supportsCheats()` 返回当前 WASM 是否导出金手指 ABI v1。mGBA 自行解析原始
GBA/GB 金手指代码：

```ts
if (core.supportsCheats()) {
  core.applyCheats([
    // GBA Action Replay / GameShark 风格；同一入口中的多行会保存在
    // 同一个 mCheatSet 中。
    { code: '01000000 0001', enabled: true },
    { code: '02000000 0002\n03000000 0003', enabled: false },
  ]);
  core.clearCheats();
}
```

- `MgbaCheatEntry.code`：文本代码，多行可用 `\n` 分隔。
- 单次调用最多 `MGBA_CHEAT_ENTRY_LIMIT`（256）条。
- `applyCheats` 会在替换生效列表前校验每条并将其解析进临时 `mCheatSet`；
  非法代码会抛出 `CHEAT_APPLY_FAILED`，并保持原有规则不变。
- `clearCheats()` 幂等；加载其他 ROM 或调用 `dispose()` 也会清空原生金手指。

将 `node_modules/@nostplay/mgba-core/wasm/mgba.wasm` 复制到宿主的静态资源管线，
或通过打包器暴露包导出 `@nostplay/mgba-core/wasm/mgba.wasm`。

## 自定义宿主

本包不 import `wx`，由宿主注入平台工厂。

浏览器：

```ts
const core = new MgbaCore({
  instantiate: async (imports) => {
    const result = await WebAssembly.instantiate(wasmBytes, imports);
    return result.instance;
  },
});
```

微信小游戏（`WXWebAssembly`），保留 `clock_time_get` 的 memory 绑定以支持 RTC：

```ts
let memory: WebAssembly.Memory | null = null;
const imports = createMgbaWasmImports({ getMemory: () => memory });
const result = await WXWebAssembly.instantiate('subpackages/mgba/mgba.wasm', imports);
const instance = 'instance' in result ? result.instance : result;
memory = instance.exports.memory as WebAssembly.Memory;

const core = new MgbaCore({ instantiate: async () => instance });
```

`mgba.wasm` 是独立单线程 WASM（`STANDALONE_WASM=1`、`FILESYSTEM=0`、无线程/
SharedArrayBuffer、初始 64MB 内存并按需增长至 128MB，构建时可用 `MGBA_WASM_INITIAL_MEMORY_MB` / `MGBA_WASM_MAXIMUM_MEMORY_MB` 覆盖），可放在小游戏分包中并通过
`WXWebAssembly.instantiate` 实例化。

## API 契约

- `loadRom` 仅接受内存中的 `.gba`、`.gb`、`.gbc` 文件；系统类型由 ROM 头自动
  识别。
- `runFrame` 同步推进一个模拟帧，接受一个输入掩码。
- `getFrameBuffer` 返回 `getVideoSize()` 尺寸的 RGB565 字节（每像素 2 字节）。
- `getAudioSamples` 返回 `getAudioFormat().sampleRate`（32768Hz）的有符号 16 位
  交错立体声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效。
- `saveState` 和 `getBatterySave` 返回独立拷贝。
- `loadState` 重置 JS 帧计数；错误映射为稳定的 `MgbaCoreError.code`。
- `getSystem()` 返回 `'gba' | 'gb' | 'gbc' | 'unknown'`。
- `getFrameRate()` 返回 `MGBA_FRAME_RATE`（59.7275fps）。
- `supportsCheats`、`applyCheats`、`clearCheats` 实现可选金手指 ABI。
- `dispose` 幂等。

## 包结构

```text
src/         TypeScript 运行时与 WASM 适配层
native/      链接 libmgba 的 C++ 适配层
wasm/        打包的 mgba.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
licenses/    第三方许可证文本（blip_buf、inih）
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/mgba-core run test
pnpm --filter @nostplay/mgba-core run verify:package
pnpm --filter @nostplay/mgba-core run source:archive
pnpm --filter @nostplay/mgba-core pack --dry-run
pnpm --filter @nostplay/mgba-core publish
```

发布产物必须附带对应源码归档；具体流程与法律依据见 `SOURCE.md`。

## 许可证与源码

见 `LICENSE`（MPL-2.0）、`NOTICE.md`、`THIRD_PARTY_NOTICES.md` 和 `SOURCE.md`。

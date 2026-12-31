# @nostplay/nes-core

面向 NES 模拟的、与宿主无关的 FCEUX Libretro WebAssembly 运行时。本包运行时
核心不依赖 Cocos、微信、DOM 或 Node API。宿主负责注入 WASM 实例化工厂，并自行
决定 ROM 加载、画面渲染与音频播放方式。

> 本包是基于 FCEUX 的独立封装，并非 FCEUX 官方发布。运行时代码采用
> `GPL-2.0-or-later` 许可证；在再分发或集成到其它产品前，请先评估许可证与
> 源码提供义务。

[English](README.md) | 中文

## 工作区

本包是 `nostplay-rom-cores` pnpm workspace 的成员。除特别说明外，请在工作区
根目录执行命令：

```bash
pnpm install
pnpm --filter @nostplay/nes-core run build
pnpm --filter @nostplay/nes-core run test
```

## 安装

```bash
npm install @nostplay/nes-core
```

## 用法

```ts
import {
  FCEUX_INPUT,
  FceuxCore,
  instantiateFceuxWasm,
} from '@nostplay/nes-core';

// 宿主取得打包的 wasm 文件并将其字节传入运行时。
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

// 玩家 2 使用独立的按键掩码。
core.runFrame(FCEUX_INPUT.START, FCEUX_INPUT.A | FCEUX_INPUT.RIGHT);

// Four Score / 四打适配器启用时读取玩家 3、4。
core.runFrame(0, 0, FCEUX_INPUT.START, FCEUX_INPUT.A | FCEUX_INPUT.LEFT);
```

### 四人输入

NES 通过 Four Score / Famicom 四打适配器支持 4 人输入。FCEUX 会按内置
CRC32 数据库自动识别兼容 ROM，`loadRom` 后可用 `isFourPlayerEnabled()` 查询；
不在数据库内的 ROM 可调用 `setFourPlayerEnabled(true)` 强制开启 NES Four Score。

- `runFrame` 最多接受 4 个独立手柄掩码（P1-P4）；未启用四打时端口 2/3 输入会被忽略。
- 旧版二进制没有四打 ABI 时 `supportsFourPlayers()` 返回 `false`，
  `setFourPlayerEnabled` 变为空操作，`runFrame` 按双人核心行为运行。

### 金手指（Game Genie / RAM 代码）

`supportsCheats()` 返回当前 WASM 是否导出金手指 ABI。对于旧版 `1.0.0` 二进制，
相关方法仍然存在并会安全降级（`supportsCheats() === false`、`readRam() === -1`、
`writeRam() === false`，`applyCheats()` 抛出 `CHEAT_UNAVAILABLE`）。

```ts
if (core.supportsCheats()) {
  // 原子替换整个原生金手指列表。条目在写入核心前完成校验，
  // 非法调用不会影响之前已生效的列表。
  core.applyCheats([
    // 读替换（Game Genie / PATCH）：compare 为 -1 表示无条件。
    { address: 0x8f3a, value: 0x42, compare: -1, mode: 1, enabled: true },
    // 条件读替换：仅当读取值等于 0x33 时才替换。
    { address: 0x0010, value: 0x77, compare: 0x33, mode: 1, enabled: true },
    // 周期写 RAM（FREEZE，零页地址）。
    { address: 0x0020, value: 0x5a, mode: 0, enabled: true },
  ]);

  // 直接读写 NES 内置 2KB RAM（0x0000–0x07FF）。
  const hp = core.readRam(0x0043);
  core.writeRam(0x0043, 0xff);

  core.clearCheats();
}
```

- `FceuxCheatEntry`：`address`（`0x0000`–`0xFFFF`）、`value`
  （`0x00`–`0xFF`）、可选 `compare`（默认 `-1`，或 `0x00`–`0xFF`）、可选
  `mode`（`0` = 周期写 RAM，`1` = 读替换；零页地址默认 `0`，其余默认 `1`）、
  可选 `enabled`（默认 `true`）。
- 单次调用最多 `FCEUX_CHEAT_ENTRY_LIMIT`（256）条。
- `clearCheats()` 幂等；加载其他 ROM 或调用 `dispose()` 也会清空原生金手指。
- `readRam()` / `writeRam()` 仅覆盖 NES 内置 2KB RAM；越界、未加载 ROM 或旧版
  二进制分别返回 `-1` / `false`。

将 `node_modules/@nostplay/nes-core/wasm/fceux.wasm` 复制到宿主的静态资源管线，
或通过打包器暴露包导出 `@nostplay/nes-core/wasm/fceux.wasm`。

## 自定义宿主

本包不 import `wx`，由宿主注入平台工厂：

```ts
const core = new FceuxCore({
  instantiate: async (imports) => {
    await loadFceuxSubpackage();
    const result = await WXWebAssembly.instantiate('fceux/fceux.wasm', imports);
    return 'instance' in result ? result.instance : result;
  },
});
```

## API 契约

- `loadRom` 仅接受内存中的 `.nes` 文件。
- `runFrame` 同步推进一帧，接受最多 4 个独立的 P1-P4 输入掩码；未启用四打时忽略 P3/P4。
- `getFrameBuffer` 返回 RGBA8888 字节。
- `getAudioSamples` 返回有符号 16 位交错立体声 PCM。
- 帧缓冲和音频视图在下次 `runFrame` 后失效。
- `saveState` 和 `getBatterySave` 返回独立拷贝。
- `supportsCheats`、`applyCheats`、`clearCheats`、`readRam`、`writeRam` 实现
  可选的金手指 ABI；`applyCheats` 原子替换 FCEUX 原生金手指列表，非法条目会
  抛出异常。
- `dispose` 幂等。
- `FCEUX_SUPPORTED_MAPPERS` 列出本包打包的 FCEUX 2.7.0 构建启用的 235 个
  mapper 条目。

输入掩码从 bit 0 到 bit 7 依次为 A、B、SELECT、START、UP、DOWN、LEFT、RIGHT。
WASM 适配层会将其转换为 Libretro 按键 ID。

## 包结构

```text
src/         TypeScript 运行时与 WASM 适配层
native/      编译进 WASM 二进制的 C++ 适配层
wasm/        打包的 fceux.wasm 及其 SHA-256
scripts/     构建、清理、包校验与源码归档工具
test/        针对 dist/ 和 wasm/ 的 Node 测试套件
dist/        tsc 输出（自动生成，不提交）
```

## 发布

在工作区根目录执行（先完成 `pnpm install`）：

```bash
pnpm --filter @nostplay/nes-core run test
pnpm --filter @nostplay/nes-core run verify:package
pnpm --filter @nostplay/nes-core run source:archive
pnpm --filter @nostplay/nes-core pack --dry-run
pnpm --filter @nostplay/nes-core publish
```

发布产物必须附带对应源码归档；具体流程与法律依据见 `SOURCE.md`。

## 许可证与源码

由于包含 FCEUX，运行时以 `GPL-2.0-or-later` 分发。详见：

- `LICENSE`：GNU GPL 第 2 版完整文本。
- `NOTICE.md`：开源声明与再分发义务。
- `THIRD_PARTY_NOTICES.md`：上游归属声明。
- `SOURCE.md`：精确 commit、本地修改、WASM 哈希与重建步骤。

本包不包含任何 ROM 或游戏内容。本说明不构成法律意见；通过应用商店、小游戏
平台或其它闭源渠道分发前，需进行独立的 GPL 合规审查。

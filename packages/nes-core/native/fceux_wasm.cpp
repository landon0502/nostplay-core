// FCEUX Libretro 的最小 WASM 宿主 ABI。
// 只保留加载内存 ROM、逐帧运行、RGBA 帧缓冲、输入和快照，不依赖 DOM/文件系统。

#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>
#include <string.h>
#include <vector>

#include <string>

#include "libretro.h"
#include "types.h"
#include "fceu.h"
#include "cheat.h"
#include "driver.h"

extern "C" void fceux_wasm_set_rom(const uint8_t* data, size_t size);

namespace {
constexpr unsigned kMaxWidth = 512;
constexpr unsigned kMaxHeight = 480;
constexpr size_t kFrameBytes = kMaxWidth * kMaxHeight * 4;
constexpr size_t kCheatEntryBytes = 8;
constexpr size_t kMaxCheatEntries = 256;
constexpr uint32_t kInternalRamSize = 0x800;

uint32_t gButtons[2] = {0, 0};

struct CheatEntry {
  uint32_t address;
  uint8_t value;
  uint8_t enabled;
  int compare;
  uint8_t mode;
};

/**
 * 解码 ABI 单条金手指（8 字节小端）：
 * [0..1] address u16，[2] value u8，[3] enabled u8(0/1)，
 * [4..5] compare i16(-1 表示无条件)，[6] mode u8(0=周期写 RAM, 1=读替换)，[7] 保留。
 */
bool decodeCheatEntry(const uint8_t* data, CheatEntry* out) {
  const uint32_t address =
      static_cast<uint32_t>(data[0]) | (static_cast<uint32_t>(data[1]) << 8);
  const uint32_t value = data[2];
  const uint32_t enabled = data[3];
  const uint32_t compareRaw =
      static_cast<uint32_t>(data[4]) | (static_cast<uint32_t>(data[5]) << 8);
  const int compare = compareRaw >= 0x8000u
      ? static_cast<int>(compareRaw) - 0x10000
      : static_cast<int>(compareRaw);
  const uint32_t mode = data[6];
  if (enabled > 1u || compare < -1 || compare > 0xFF || mode > 1u) return false;
  out->address = address;
  out->value = static_cast<uint8_t>(value);
  out->enabled = static_cast<uint8_t>(enabled);
  out->compare = compare;
  out->mode = static_cast<uint8_t>(mode);
  return true;
}
bool gInitialized = false;
bool gLoaded = false;
unsigned gFrameWidth = 256;
unsigned gFrameHeight = 240;
bool gFrameReady = false;
uint8_t gFrame[kFrameBytes];
std::vector<uint8_t> gState;
std::vector<int16_t> gAudio;

void wasmLog(enum retro_log_level level, const char* fmt, ...) {
  (void)level;
  (void)fmt;
}

void videoCallback(const void* data, unsigned width, unsigned height, size_t pitch) {
  if (!data || data == RETRO_HW_FRAME_BUFFER_VALID) return;
  if (width == 0 || height == 0 || width > kMaxWidth || height > kMaxHeight) return;

  // FRONTEND_SUPPORTS_ARGB888 下 FCEUX 输出 32 位 XRGB 像素，转换为 Cocos 需要的 RGBA。
  const unsigned* source = static_cast<const unsigned*>(data);
  const size_t sourcePitch = pitch / sizeof(unsigned);
  for (unsigned y = 0; y < height; ++y) {
    const unsigned* row = source + y * sourcePitch;
    uint8_t* target = gFrame + y * width * 4;
    for (unsigned x = 0; x < width; ++x) {
      const unsigned color = row[x];
      target[x * 4 + 0] = static_cast<uint8_t>((color >> 16) & 0xff);
      target[x * 4 + 1] = static_cast<uint8_t>((color >> 8) & 0xff);
      target[x * 4 + 2] = static_cast<uint8_t>(color & 0xff);
      target[x * 4 + 3] = 0xff;
    }
  }
  gFrameWidth = width;
  gFrameHeight = height;
  gFrameReady = true;
}

size_t audioBatchCallback(const int16_t* data, size_t frames) {
  if (!data || frames == 0) {
    gAudio.clear();
    return 0;
  }
  gAudio.assign(data, data + frames * 2);
  return frames;
}

void inputPollCallback() {}

int16_t inputStateCallback(unsigned port, unsigned device, unsigned index, unsigned id) {
  if (port > 1 || device != RETRO_DEVICE_JOYPAD || index != 0) return 0;
  const uint32_t buttons = gButtons[port];
  uint32_t bit = 0;
  switch (id) {
    case RETRO_DEVICE_ID_JOYPAD_A: bit = 1u << 0; break;
    case RETRO_DEVICE_ID_JOYPAD_B: bit = 1u << 1; break;
    case RETRO_DEVICE_ID_JOYPAD_SELECT: bit = 1u << 2; break;
    case RETRO_DEVICE_ID_JOYPAD_START: bit = 1u << 3; break;
    case RETRO_DEVICE_ID_JOYPAD_UP: bit = 1u << 4; break;
    case RETRO_DEVICE_ID_JOYPAD_DOWN: bit = 1u << 5; break;
    case RETRO_DEVICE_ID_JOYPAD_LEFT: bit = 1u << 6; break;
    case RETRO_DEVICE_ID_JOYPAD_RIGHT: bit = 1u << 7; break;
    case RETRO_DEVICE_ID_JOYPAD_MASK: {
      // gButtons 使用项目 NES 位序，Libretro bitmask 使用自己的按钮位序，必须显式转换。
      uint32_t mask = 0;
      if (buttons & (1u << 0)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_A;
      if (buttons & (1u << 1)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_B;
      if (buttons & (1u << 2)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_SELECT;
      if (buttons & (1u << 3)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_START;
      if (buttons & (1u << 4)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_UP;
      if (buttons & (1u << 5)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_DOWN;
      if (buttons & (1u << 6)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_LEFT;
      if (buttons & (1u << 7)) mask |= 1u << RETRO_DEVICE_ID_JOYPAD_RIGHT;
      return static_cast<int16_t>(mask & 0xffffu);
    }
    default: return 0;
  }
  return (buttons & bit) ? 1 : 0;
}

bool environmentCallback(unsigned command, void* data) {
  switch (command) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
      const auto format = *static_cast<retro_pixel_format*>(data);
      return format == RETRO_PIXEL_FORMAT_XRGB8888;
    }
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
      static_cast<retro_log_callback*>(data)->log = wasmLog;
      return true;
    case RETRO_ENVIRONMENT_GET_MESSAGE_INTERFACE_VERSION:
      *static_cast<unsigned*>(data) = 1;
      return true;
    case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:
      *static_cast<unsigned*>(data) = 2;
      return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
      *static_cast<bool*>(data) = false;
      return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE:
      *static_cast<bool*>(data) = true;
      return true;
    case RETRO_ENVIRONMENT_GET_VFS_INTERFACE:
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_GAME_INFO_EXT:
    case RETRO_ENVIRONMENT_GET_HW_RENDER_INTERFACE:
    case RETRO_ENVIRONMENT_GET_LANGUAGE:
    case RETRO_ENVIRONMENT_GET_VARIABLE:
    case RETRO_ENVIRONMENT_GET_TARGET_REFRESH_RATE:
      return false;
    case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS:
      return true;
    case RETRO_ENVIRONMENT_SET_VARIABLE:
    case RETRO_ENVIRONMENT_SET_MESSAGE:
    case RETRO_ENVIRONMENT_SET_MESSAGE_EXT:
    case RETRO_ENVIRONMENT_SET_PERFORMANCE_LEVEL:
    case RETRO_ENVIRONMENT_SET_MEMORY_MAPS:
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO:
    case RETRO_ENVIRONMENT_SET_GEOMETRY:
    case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS:
    case RETRO_ENVIRONMENT_SET_CONTROLLER_INFO:
    case RETRO_ENVIRONMENT_SET_SUPPORT_ACHIEVEMENTS:
    case RETRO_ENVIRONMENT_SET_CONTENT_INFO_OVERRIDE:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_INTL:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2_INTL:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_DISPLAY:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_UPDATE_DISPLAY_CALLBACK:
    case RETRO_ENVIRONMENT_SET_SUPPORT_NO_GAME:
      return true;
    default:
      return false;
  }
}
}  // namespace

extern "C" {

void fceux_wasm_cheats_clear();

/** 初始化 Libretro 前端回调和 FCEUX 核心。 */
void fceux_wasm_init() {
  if (gInitialized) return;
  retro_set_environment(environmentCallback);
  retro_set_video_refresh(videoCallback);
  retro_set_audio_sample_batch(audioBatchCallback);
  retro_set_input_poll(inputPollCallback);
  retro_set_input_state(inputStateCallback);
  retro_init();
  retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
  retro_set_controller_port_device(1, RETRO_DEVICE_JOYPAD);
  gInitialized = true;
}

/** 从 WASM 内存复制 ROM 并以虚拟文件名 memory.nes 启动。 */
int fceux_wasm_load_rom(const uint8_t* data, size_t size) {
  if (!gInitialized) fceux_wasm_init();
  if (!data || size == 0) return -1;
  fceux_wasm_set_rom(data, size);
  retro_game_info info = {};
  info.path = "memory.nes";
  info.data = data;
  info.size = size;
  if (!retro_load_game(&info)) return -2;
  gLoaded = true;
  gFrameReady = false;
  // 新 ROM 不允许继承上一个游戏的读替换处理器和周期写入列表。
  fceux_wasm_cheats_clear();
  return 0;
}

/** 金手指 ABI 版本；后续扩展时递增，0 表示不支持。 */
unsigned fceux_wasm_cheat_abi_version() { return 1; }

/**
 * 原子替换 FCEUX 原生金手指列表。
 * 返回 0 成功；-1 参数无效；-2 尚未加载 ROM。校验失败时保留现有列表。
 */
int fceux_wasm_cheats_apply(const uint8_t* data, size_t count) {
  if (!gLoaded) return -2;
  if (count > kMaxCheatEntries) return -1;
  if (count > 0 && !data) return -1;
  CheatEntry entries[kMaxCheatEntries];
  for (size_t i = 0; i < count; ++i) {
    if (!decodeCheatEntry(data + i * kCheatEntryBytes, &entries[i])) return -1;
  }
  FCEU_DeleteAllCheats();
  for (size_t i = 0; i < count; ++i) {
    const CheatEntry& entry = entries[i];
    FCEUI_AddCheat("", entry.address, entry.value, entry.compare, entry.mode,
                   entry.enabled, false);
  }
  // 批量添加后统一重建读处理器，避免逐条 RebuildSubCheats 叠加。
  FCEU_PowerCheats();
  // WASM 无文件系统，禁止退出时尝试写 .cht 文件。
  savecheats = 0;
  return 0;
}

void fceux_wasm_cheats_clear() {
  if (!gInitialized) return;
  FCEU_DeleteAllCheats();
  savecheats = 0;
}

/** 直接读取 NES 内置 2KB RAM；越界或未加载 ROM 返回 -1。 */
int fceux_wasm_read_ram(uint32_t address) {
  if (!gLoaded || !RAM || address >= kInternalRamSize) return -1;
  return static_cast<int>(RAM[address]);
}

/** 直接写入 NES 内置 2KB RAM；越界、未加载 ROM 或值超界返回 0。 */
int fceux_wasm_write_ram(uint32_t address, uint32_t value) {
  if (!gLoaded || !RAM || address >= kInternalRamSize || value > 0xffu) return 0;
  RAM[address] = static_cast<uint8_t>(value);
  return 1;
}

int fceux_wasm_reset() {
  if (!gLoaded) return -1;
  retro_reset();
  gFrameReady = false;
  gAudio.clear();
  gButtons[0] = 0;
  gButtons[1] = 0;
  return 0;
}

/** 分别写入 P1/P2 输入；端口越界时忽略，避免损坏核心状态。 */
void fceux_wasm_set_player_buttons(uint32_t port, uint32_t mask) {
  if (port > 1) return;
  gButtons[port] = mask & 0xffu;
}

void fceux_wasm_set_buttons(uint32_t mask) {
  fceux_wasm_set_player_buttons(0, mask);
}

int fceux_wasm_run_frame() {
  if (!gLoaded) return -1;
  gAudio.clear();
  retro_run();
  return gFrameReady ? 0 : -2;
}

const uint8_t* fceux_wasm_framebuffer_ptr() { return gFrame; }
size_t fceux_wasm_framebuffer_len() { return static_cast<size_t>(gFrameWidth) * gFrameHeight * 4; }
unsigned fceux_wasm_framebuffer_width() { return gFrameWidth; }
unsigned fceux_wasm_framebuffer_height() { return gFrameHeight; }
const int16_t* fceux_wasm_audio_ptr() { return gAudio.empty() ? nullptr : gAudio.data(); }
size_t fceux_wasm_audio_len() { return gAudio.size(); }
unsigned fceux_wasm_audio_sample_rate() { return 44100; }
unsigned fceux_wasm_audio_channels() { return 2; }

/** 生成完整 FCEUX 快照，并返回快照长度。 */
size_t fceux_wasm_capture_state() {
  if (!gLoaded) return 0;
  const size_t size = retro_serialize_size();
  if (size == 0) return 0;
  gState.resize(size);
  return retro_serialize(gState.data(), gState.size()) ? gState.size() : 0;
}

const uint8_t* fceux_wasm_state_ptr() { return gState.empty() ? nullptr : gState.data(); }
size_t fceux_wasm_state_len() { return gState.size(); }

int fceux_wasm_restore_state(const uint8_t* data, size_t size) {
  if (!gLoaded || !data || size == 0) return -1;
  return retro_unserialize(data, size) ? 0 : -2;
}

const uint8_t* fceux_wasm_battery_ptr() {
  if (!gLoaded) return nullptr;
  return static_cast<const uint8_t*>(retro_get_memory_data(RETRO_MEMORY_SAVE_RAM));
}

int fceux_wasm_load_battery(const uint8_t* data, size_t size) {
  if (!gLoaded || !data || size == 0) return -1;
  void* destination = retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);
  const size_t capacity = retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
  if (!destination || size != capacity) return -2;
  memcpy(destination, data, size);
  return 0;
}

size_t fceux_wasm_battery_len() {
  if (!gLoaded) return 0;
  return retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
}

void fceux_wasm_dispose() {
  if (gInitialized) fceux_wasm_cheats_clear();
  if (gLoaded) {
    retro_unload_game();
    gLoaded = false;
  }
  if (gInitialized) {
    retro_deinit();
    gInitialized = false;
  }
  gFrameReady = false;
  gState.clear();
  gAudio.clear();
  gButtons[0] = 0;
  gButtons[1] = 0;
}

}  // extern "C"

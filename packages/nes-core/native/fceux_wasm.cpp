// Minimal WASM host ABI for FCEUX Libretro.
// Keep only in-memory ROM loading, frame stepping, RGBA framebuffer, input and snapshots; no DOM/filesystem.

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
#include "cart.h"
#include "driver.h"
#include "retro_wrapper.h"

namespace {
constexpr unsigned kMaxWidth = 512;
constexpr unsigned kMaxHeight = 480;
constexpr size_t kFrameBytes = kMaxWidth * kMaxHeight * 4;
constexpr size_t kCheatEntryBytes = 8;
constexpr size_t kMaxCheatEntries = 256;
constexpr uint32_t kInternalRamSize = 0x800;
constexpr unsigned kMaxPlayers = 4;
// FCEUX 驱动用 eoptions 位标记 NES Four Score 输入，与驱动内 32768 判断保持一致。
constexpr int kEOFourScore = 32768;

// 玩家 0-3 各占 8 位；端口 2/3 仅在 Four Score 或 Famicom 四打适配器启用时被 FCEUX 读取。
uint32_t gButtons[kMaxPlayers] = {0, 0, 0, 0};
bool gForceFourPlayer = false;
// 记录当前 ROM 是否被 FCEUX 的 CRC32 数据库识别为 Four Score 游戏，避免强制开关覆盖自动识别结果。
bool gDbFourScore = false;
// 内存 ROM 由 file.cpp 的 FCEUX_WASM_MEMORY_ROM 分支读取，加载完成后立即清空，避免悬空引用。
const uint8_t* gRomData = nullptr;
size_t gRomSize = 0;

struct CheatEntry {
  uint32_t address;
  uint8_t value;
  uint8_t enabled;
  int compare;
  uint8_t mode;
};

/**
 * Decode one ABI cheat entry (8 bytes, little-endian):
 * [0..1] address u16，[2] value u8，[3] enabled u8(0/1)，
 * [4..5] compare i16 (-1 means unconditional), [6] mode u8 (0=periodic RAM write, 1=read replacement), [7] reserved.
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

  // FRONTEND_SUPPORTS_ARGB888 makes FCEUX output 32-bit XRGB pixels; convert to RGBA for Cocos.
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
  if (port >= kMaxPlayers || device != RETRO_DEVICE_JOYPAD || index != 0) return 0;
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
      // gButtons uses the project NES bit order while Libretro bitmask uses its own; convert explicitly.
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

/**
 * 启用驱动层的端口 2/3 采样。
 * 驱动按 ROM CRC 自动识别 Four Score / Famicom 四打适配器，也允许宿主通过 gForceFourPlayer 强制开启。
 * set_input() 会无条件关闭 Four Score，因此在启用端口后按需恢复。
 */
void applyFourPlayerPorts() {
  if (!gLoaded) return;
  if (gForceFourPlayer) {
    eoptions |= kEOFourScore;
  } else {
    eoptions &= ~kEOFourScore;
  }
  retro_set_controller_port_device(2, RETRO_DEVICE_JOYPAD);
  retro_set_controller_port_device(3, RETRO_DEVICE_JOYPAD);
  if (!gForceFourPlayer && gDbFourScore) FCEUI_SetInputFourscore(true);
}
}  // namespace

extern "C" {

void fceux_wasm_cheats_clear();

/** file.cpp 的内存 ROM 分支通过以下两个入口读取宿主注册的 ROM 缓冲区。 */
const uint8_t* fceux_wasm_rom_data() { return gRomData; }
size_t fceux_wasm_rom_size() { return gRomSize; }

/** Initialize Libretro frontend callbacks and the FCEUX core. */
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

/** Copy a ROM from WASM memory and boot it with virtual filename memory.nes. */
int fceux_wasm_load_rom(const uint8_t* data, size_t size) {
  if (!gInitialized) fceux_wasm_init();
  if (!data || size == 0) return -1;
  gRomData = data;
  gRomSize = size;
  retro_game_info info = {};
  info.path = "memory.nes";
  info.data = data;
  info.size = size;
  const bool loaded = retro_load_game(&info);
  gRomData = nullptr;
  gRomSize = 0;
  if (!loaded) {
    gDbFourScore = false;
    return -2;
  }
  gLoaded = true;
  gFrameReady = false;
  // A new ROM must not inherit the previous game's read handlers or periodic write list.
  fceux_wasm_cheats_clear();
  gDbFourScore = FCEUI_GetInputFourscore();
  applyFourPlayerPorts();
  return 0;
}

/** 当前 ABI 支持的最大玩家数。 */
unsigned fceux_wasm_max_players() { return kMaxPlayers; }

/** 当前 ROM 是否启用四打输入（自动识别或宿主强制）；未加载时返回 0。 */
int fceux_wasm_four_player_enabled() {
  if (!gLoaded) return 0;
  if (gForceFourPlayer || gDbFourScore) return 1;
  return (GameInfo && GameInfo->inputfc == SIFC_4PLAYER) ? 1 : 0;
}

/** 强制开启/关闭 NES Four Score；关闭后仍保留驱动按 ROM CRC 自动识别的结果。 */
void fceux_wasm_set_four_player(uint32_t enabled) {
  gForceFourPlayer = enabled != 0;
  applyFourPlayerPorts();
}

/** Cheat ABI version; increment on extensions, 0 means unsupported. */
unsigned fceux_wasm_cheat_abi_version() { return 1; }

/**
 * Atomically replace the native FCEUX cheat list.
 * Returns 0 on success; -1 invalid argument; -2 ROM not loaded. Failed validation keeps the existing list.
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
  // Rebuild read handlers once after batch add to avoid stacking RebuildSubCheats per entry.
  FCEU_PowerCheats();
  // WASM has no filesystem; never try to write .cht files on exit.
  savecheats = 0;
  return 0;
}

void fceux_wasm_cheats_clear() {
  if (!gInitialized) return;
  FCEU_DeleteAllCheats();
  savecheats = 0;
}

/** Read NES internal 2KB RAM directly; returns -1 on out-of-range or unloaded ROM. */
int fceux_wasm_read_ram(uint32_t address) {
  if (!gLoaded || !RAM || address >= kInternalRamSize) return -1;
  return static_cast<int>(RAM[address]);
}

/** Write NES internal 2KB RAM directly; returns 0 on out-of-range, unloaded ROM or invalid value. */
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
  for (unsigned i = 0; i < kMaxPlayers; ++i) gButtons[i] = 0;
  return 0;
}

/** Write player 0-3 input separately; out-of-range ports are ignored to avoid corrupting core state. */
void fceux_wasm_set_player_buttons(uint32_t port, uint32_t mask) {
  if (port >= kMaxPlayers) return;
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

/** Generate a complete FCEUX snapshot and return its length. */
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
  for (unsigned i = 0; i < kMaxPlayers; ++i) gButtons[i] = 0;
  gForceFourPlayer = false;
  gDbFourScore = false;
}

}  // extern "C"

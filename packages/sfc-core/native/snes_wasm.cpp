// Minimal WASM host ABI for PocketSNES (libretro snes9x2002), a lightweight
// Snes9x 1.39 port for Super Nintendo Entertainment System emulation.
// Reuses the upstream libretro glue via callbacks; no DOM, filesystem,
// threads, or external BIOS are required. Video is converted to RGBA8888.

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <stdlib.h>

#include <algorithm>
#include <cmath>
#include <string>
#include <vector>

#include <libretro.h>

extern "C" {
#include "snes9x.h"
#include "memmap.h"
#include "apu.h"
#include "cheats.h"
}

extern "C" {
void retro_set_environment(retro_environment_t cb);
void retro_set_video_refresh(retro_video_refresh_t cb);
void retro_set_audio_sample(retro_audio_sample_t cb);
void retro_set_audio_sample_batch(retro_audio_sample_batch_t cb);
void retro_set_input_poll(retro_input_poll_t cb);
void retro_set_input_state(retro_input_state_t cb);
void retro_init(void);
void retro_deinit(void);
void retro_reset(void);
bool retro_load_game(const struct retro_game_info* info);
void retro_unload_game(void);
void retro_run(void);
unsigned retro_get_region(void);
void retro_get_system_av_info(struct retro_system_av_info* info);
size_t retro_serialize_size(void);
bool retro_serialize(void* data, size_t size);
bool retro_unserialize(const void* data, size_t size);
void* retro_get_memory_data(unsigned type);
size_t retro_get_memory_size(unsigned type);
void retro_cheat_reset(void);
void retro_cheat_set(unsigned index, bool enabled, const char* codeline);

extern SCheatData Cheat;
}

extern "C" {

enum SnesWasmStatus {
  SNES_WASM_OK = 0,
  SNES_WASM_ERR_NOT_INITIALIZED = 1,
  SNES_WASM_ERR_INVALID_ROM = 2,
  SNES_WASM_ERR_ROM_LOAD_FAILED = 3,
  SNES_WASM_ERR_FRAME_FAILED = 4,
  SNES_WASM_ERR_STATE_UNAVAILABLE = 5,
  SNES_WASM_ERR_STATE_RESTORE_FAILED = 6,
  SNES_WASM_ERR_BATTERY_RESTORE_FAILED = 7,
  SNES_WASM_ERR_RESET_FAILED = 8,
  SNES_WASM_ERR_INVALID_ARGUMENT = 9,
  SNES_WASM_ERR_NOT_LOADED = 11,
  SNES_WASM_ERR_CHEAT_UNAVAILABLE = 12,
  SNES_WASM_ERR_CHEAT_APPLY_FAILED = 13,
};

enum SnesWasmRegion {
  SNES_WASM_REGION_UNKNOWN = 0,
  SNES_WASM_REGION_NTSC = 1,
  SNES_WASM_REGION_PAL = 2,
};

}  // extern "C"

namespace {

// PocketSNES renders 256 pixels wide and 224 lines (or 239 with overscan);
// the libretro glue keeps Settings.SupportHiRes disabled.
constexpr unsigned kMaxWidth = 256;
constexpr unsigned kMaxHeight = 239;
constexpr size_t kFrameBytes = static_cast<size_t>(kMaxWidth) * kMaxHeight * 4;
constexpr size_t kMaxRomBytes = 16u * 1024u * 1024u;
constexpr size_t kMaxStateBytes = 16u * 1024u * 1024u;
constexpr size_t kMaxBatteryBytes = 256u * 1024u;
constexpr size_t kMaxRtcBytes = 64;
constexpr uint32_t kAudioChannels = 2;
constexpr uint32_t kAudioSampleRate = 32040;
constexpr uint32_t kCheatAbiVersion = 1;
constexpr size_t kMaxCheatEntries = 256;

struct SnesWasmState {
  bool initialized = false;
  bool coreReady = false;
  bool loaded = false;
  uint32_t buttons[2] = {0, 0};
  unsigned width = 256;
  unsigned height = 224;
  std::vector<uint8_t> frame;
  std::vector<int16_t> audio;
  std::vector<uint8_t> state;
  std::vector<uint8_t> battery;
  std::vector<uint8_t> rtc;
};

SnesWasmState gState;

retro_log_printf_t gLogCallback = nullptr;
unsigned gFrameWidth = 256;
unsigned gFrameHeight = 224;

void noopLog(enum retro_log_level level, const char* fmt, ...) {
  (void)level;
  (void)fmt;
}

bool envCallback(unsigned cmd, void* data) {
  switch (cmd) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
      if (!data) return false;
      return *static_cast<enum retro_pixel_format*>(data) == RETRO_PIXEL_FORMAT_RGB565;
    }
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: {
      if (!data) return false;
      static_cast<struct retro_log_callback*>(data)->log = noopLog;
      return true;
    }
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE: {
      if (data) *static_cast<bool*>(data) = false;
      return true;
    }
    default:
      return false;
  }
}

#ifdef __wasm_simd128__
using U16x8 = unsigned short __attribute__((vector_size(16)));
using U16x4 = unsigned short __attribute__((vector_size(8)));
using U32x4 = unsigned int __attribute__((vector_size(16)));

/** 把 4 个 RGB565 像素并行扩展为 RGBA8888。 */
static inline U32x4 expandRgb565(U32x4 pixel) {
  const U32x4 mask5 = {0x1fu, 0x1fu, 0x1fu, 0x1fu};
  const U32x4 mask6 = {0x3fu, 0x3fu, 0x3fu, 0x3fu};
  const U32x4 alpha = {0xff000000u, 0xff000000u, 0xff000000u, 0xff000000u};
  U32x4 r = (pixel >> 11) & mask5;
  U32x4 g = (pixel >> 5) & mask6;
  U32x4 b = pixel & mask5;
  r = (r << 3) | (r >> 2);
  g = (g << 2) | (g >> 4);
  b = (b << 3) | (b >> 2);
  return r | (g << 8) | (b << 16) | alpha;
}
#endif

uint32_t gR5Lut[32];
uint32_t gG6Lut[64];
uint32_t gB5Lut[32];

/** 初始化不依赖 SIMD 的 RGB565 分量查找表，保证旧设备运行时可用。 */
void initVideoLut() {
  for (unsigned value = 0; value < 32; ++value) {
    const uint32_t expanded = (value << 3) | (value >> 2);
    gR5Lut[value] = expanded;
    gB5Lut[value] = (expanded << 16) | 0xff000000u;
  }
  for (unsigned value = 0; value < 64; ++value) {
    gG6Lut[value] = ((value << 2) | (value >> 4)) << 8;
  }
}

/** 单行 RGB565 → RGBA8888 转换；WASM SIMD 下每轮处理 8 像素。 */
static inline void convertRgb565Row(const uint16_t* row, uint8_t* target, unsigned width) {
  unsigned x = 0;
#ifdef __wasm_simd128__
  for (; x + 8 <= width; x += 8) {
    U16x8 packed;
    memcpy(&packed, row + x, sizeof(packed));
    const U16x4 low = {packed[0], packed[1], packed[2], packed[3]};
    const U16x4 high = {packed[4], packed[5], packed[6], packed[7]};
    const U32x4 lowExpanded = expandRgb565(__builtin_convertvector(low, U32x4));
    const U32x4 highExpanded = expandRgb565(__builtin_convertvector(high, U32x4));
    memcpy(target + x * 4, &lowExpanded, 16);
    memcpy(target + x * 4 + 16, &highExpanded, 16);
  }
#endif
  uint32_t* out = reinterpret_cast<uint32_t*>(target + x * 4);
  const unsigned remaining = width - x;
  for (unsigned index = 0; index < remaining; ++index) {
    const uint16_t color = row[x + index];
    out[index] = gR5Lut[color >> 11]
        | gG6Lut[(color >> 5) & 0x3f]
        | gB5Lut[color & 0x1f];
  }
}

void videoCallback(const void* data, unsigned width, unsigned height, size_t pitch) {
  if (!data || width == 0 || height == 0) return;
  if (width > kMaxWidth || height > kMaxHeight) return;
  if (pitch < static_cast<size_t>(width) * sizeof(uint16_t)) return;
  for (unsigned y = 0; y < height; ++y) {
    const uint8_t* source = static_cast<const uint8_t*>(data) + static_cast<size_t>(y) * pitch;
    convertRgb565Row(
        reinterpret_cast<const uint16_t*>(source),
        gState.frame.data() + static_cast<size_t>(y) * width * 4,
        width);
  }
  gState.width = width;
  gState.height = height;
  gFrameWidth = width;
  gFrameHeight = height;
}

size_t audioBatchCallback(const int16_t* data, size_t frames) {
  if (!data || frames == 0) return frames;
  // 直接追加到预留容量，避免 vector::resize 对新增元素先清零再拷贝。
  gState.audio.insert(gState.audio.end(), data, data + frames * kAudioChannels);
  return frames;
}

void inputPollCallback() {}

int16_t inputStateCallback(unsigned port, unsigned device, unsigned index, unsigned id) {
  if (port > 1 || device != RETRO_DEVICE_JOYPAD || index != 0) return 0;
  const uint32_t mask = gState.buttons[port];
  switch (id) {
    case RETRO_DEVICE_ID_JOYPAD_A: return (mask & (1u << 0)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_B: return (mask & (1u << 1)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_SELECT: return (mask & (1u << 2)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_START: return (mask & (1u << 3)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_UP: return (mask & (1u << 4)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_DOWN: return (mask & (1u << 5)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_LEFT: return (mask & (1u << 6)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_RIGHT: return (mask & (1u << 7)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_L: return (mask & (1u << 8)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_R: return (mask & (1u << 9)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_X: return (mask & (1u << 10)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_Y: return (mask & (1u << 11)) ? 1 : 0;
    default: return 0;
  }
}

void registerCallbacks() {
  retro_set_environment(envCallback);
  retro_set_video_refresh(videoCallback);
  retro_set_audio_sample_batch(audioBatchCallback);
  retro_set_audio_sample(nullptr);
  retro_set_input_poll(inputPollCallback);
  retro_set_input_state(inputStateCallback);
}

void unloadGame() {
  if (gState.coreReady) {
    // PocketSNES keeps its cheat list in globals across retro_deinit calls;
    // clear it while the previous game's memory map is still valid.
    S9xDeleteCheats();
    retro_unload_game();
    retro_deinit();
    gState.coreReady = false;
  }
  gState.loaded = false;
  gState.buttons[0] = 0;
  gState.buttons[1] = 0;
  gState.width = 256;
  gState.height = 224;
  gFrameWidth = 256;
  gFrameHeight = 224;
  gState.audio.clear();
  gState.state.clear();
  gState.battery.clear();
  gState.rtc.clear();
}

uint32_t regionCode() {
  return retro_get_region() == RETRO_REGION_PAL ? SNES_WASM_REGION_PAL : SNES_WASM_REGION_NTSC;
}

struct CheatSpec {
  uint32_t address;
  uint8_t byte;
  bool enabled;
};

bool isHexChar(char c) {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

/** Strip whitespace and AR separators (`=`, `:`) for Pro Action Replay codes. */
std::string normalizeActionReplay(const std::string& code) {
  std::string normalized;
  for (char c : code) {
    if (c == ' ' || c == '\t' || c == '=' || c == ':') continue;
    normalized.push_back(c);
  }
  return normalized;
}

bool parseCheatCode(const std::string& raw, uint32_t* address, uint8_t* byte) {
  std::string trimmed;
  for (char c : raw) {
    if (c == ' ' || c == '\t') continue;
    trimmed.push_back(c);
  }
  if (trimmed.empty()) return false;

  const std::string ar = normalizeActionReplay(trimmed);
  if (ar.size() == 8 && std::all_of(ar.begin(), ar.end(), isHexChar)) {
    const uint32_t data = static_cast<uint32_t>(strtoul(ar.c_str(), nullptr, 16));
    *address = data >> 8;
    *byte = static_cast<uint8_t>(data & 0xff);
    return true;
  }

  return S9xGameGenieToRaw(trimmed.c_str(), address, byte) == nullptr;
}

bool parseCheatEntries(const uint8_t* data, size_t length, std::vector<CheatSpec>* out) {
  size_t offset = 0;
  while (offset < length) {
    if (length - offset < 3) return false;
    const uint8_t enabled = data[offset];
    if (enabled > 1) return false;
    const uint16_t lineLength = static_cast<uint16_t>(data[offset + 1]) |
        (static_cast<uint16_t>(data[offset + 2]) << 8);
    offset += 3;
    if (lineLength == 0 || lineLength > length - offset) return false;
    std::string code(reinterpret_cast<const char*>(data + offset), lineLength);
    if (code.find('\0') != std::string::npos) return false;
    offset += lineLength;

    // Snes9x cheat strings may combine multiple codes with `+`.
    size_t start = 0;
    while (start <= code.size()) {
      const size_t plus = code.find('+', start);
      const size_t end = plus == std::string::npos ? code.size() : plus;
      const std::string part = code.substr(start, end - start);
      uint32_t address = 0;
      uint8_t byte = 0;
      if (!parseCheatCode(part, &address, &byte)) return false;
      out->push_back({address, byte, enabled != 0});
      if (plus == std::string::npos) break;
      start = plus + 1;
    }
  }
  return !out->empty() && out->size() <= MAX_CHEATS;
}

}  // namespace

extern "C" {

void snes_wasm_init(void) {
  unloadGame();
  initVideoLut();
  gState.frame.assign(kFrameBytes, 0);
  gState.audio.reserve(4096);
  gLogCallback = noopLog;
  registerCallbacks();
  retro_init();
  gState.coreReady = true;
  gState.initialized = true;
}

void snes_wasm_dispose(void) {
  unloadGame();
  gState.frame.clear();
  gState.initialized = false;
}

int snes_wasm_load_rom(const uint8_t* data, size_t length) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!data || length == 0 || length > kMaxRomBytes) return SNES_WASM_ERR_INVALID_ROM;

  unloadGame();
  registerCallbacks();
  retro_init();
  gState.coreReady = true;

  struct retro_game_info info;
  memset(&info, 0, sizeof(info));
  info.path = "";
  info.data = data;
  info.size = length;
  info.meta = "";
  if (!retro_load_game(&info)) {
    retro_deinit();
    gState.coreReady = false;
    return SNES_WASM_ERR_ROM_LOAD_FAILED;
  }

  gState.loaded = true;
  gState.audio.reserve(4096);
  gState.buttons[0] = 0;
  gState.buttons[1] = 0;
  gState.width = 256;
  gState.height = 224;
  gFrameWidth = 256;
  gFrameHeight = 224;
  memset(gState.frame.data(), 0, gState.frame.size());
  gState.audio.clear();
  return SNES_WASM_OK;
}

int snes_wasm_reset(void) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  retro_reset();
  gState.audio.clear();
  return SNES_WASM_OK;
}

void snes_wasm_set_player_buttons(unsigned port, uint32_t mask) {
  if (!gState.initialized || port > 1) return;
  gState.buttons[port] = mask & 0xfff;
}

int snes_wasm_run_frame(void) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  gState.audio.clear();
  retro_run();
  return SNES_WASM_OK;
}

uint32_t snes_wasm_framebuffer_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.frame.data()));
}

uint32_t snes_wasm_framebuffer_len(void) {
  return static_cast<uint32_t>(gState.width * gState.height * 4);
}

uint32_t snes_wasm_framebuffer_width(void) { return gState.width; }
uint32_t snes_wasm_framebuffer_height(void) { return gState.height; }

uint32_t snes_wasm_audio_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio.data()));
}

uint32_t snes_wasm_audio_len(void) {
  return static_cast<uint32_t>(gState.audio.size());
}

uint32_t snes_wasm_audio_sample_rate(void) {
  if (!gState.initialized) return 0;
  return kAudioSampleRate;
}

uint32_t snes_wasm_audio_channels(void) { return kAudioChannels; }

int snes_wasm_region(void) {
  if (!gState.initialized) return SNES_WASM_REGION_UNKNOWN;
  return static_cast<int>(regionCode());
}

uint32_t snes_wasm_frame_rate_micro(void) {
  if (!gState.initialized) return 0;
  struct retro_system_av_info info;
  memset(&info, 0, sizeof(info));
  retro_get_system_av_info(&info);
  return static_cast<uint32_t>(std::llround(info.timing.fps * 1000000.0));
}

int snes_wasm_capture_state(void) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  gState.state.clear();
  const size_t size = retro_serialize_size();
  if (size == 0 || size > kMaxStateBytes) return SNES_WASM_ERR_STATE_UNAVAILABLE;
  gState.state.resize(size);
  if (!retro_serialize(gState.state.data(), size)) {
    gState.state.clear();
    return SNES_WASM_ERR_STATE_UNAVAILABLE;
  }
  return SNES_WASM_OK;
}

uint32_t snes_wasm_state_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.state.data()));
}

uint32_t snes_wasm_state_len(void) {
  return static_cast<uint32_t>(gState.state.size());
}

int snes_wasm_restore_state(const uint8_t* data, size_t length) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  if (!data || length == 0 || length > kMaxStateBytes) {
    return SNES_WASM_ERR_STATE_RESTORE_FAILED;
  }
  if (!retro_unserialize(data, length)) return SNES_WASM_ERR_STATE_RESTORE_FAILED;
  gState.audio.clear();
  return SNES_WASM_OK;
}

uint32_t snes_wasm_battery_ptr(void) {
  gState.battery.clear();
  if (!gState.loaded) return 0;
  const size_t size = retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
  const void* data = retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);
  if (!data || size == 0 || size > kMaxBatteryBytes) return 0;
  const uint8_t* bytes = static_cast<const uint8_t*>(data);
  gState.battery.assign(bytes, bytes + size);
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.battery.data()));
}

uint32_t snes_wasm_battery_len(void) {
  return static_cast<uint32_t>(gState.battery.size());
}

int snes_wasm_load_battery(const uint8_t* data, size_t length) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return SNES_WASM_ERR_BATTERY_RESTORE_FAILED;
  const size_t expected = retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
  void* target = retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);
  if (!target || expected == 0 || length != expected) {
    return SNES_WASM_ERR_BATTERY_RESTORE_FAILED;
  }
  memcpy(target, data, length);
  gState.battery.assign(data, data + length);
  return SNES_WASM_OK;
}

uint32_t snes_wasm_rtc_ptr(void) {
  gState.rtc.clear();
  if (!gState.loaded) return 0;
  const size_t size = retro_get_memory_size(RETRO_MEMORY_RTC);
  const void* data = retro_get_memory_data(RETRO_MEMORY_RTC);
  if (!data || size == 0 || size > kMaxRtcBytes) return 0;
  const uint8_t* bytes = static_cast<const uint8_t*>(data);
  gState.rtc.assign(bytes, bytes + size);
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.rtc.data()));
}

uint32_t snes_wasm_rtc_len(void) {
  return static_cast<uint32_t>(gState.rtc.size());
}

int snes_wasm_load_rtc(const uint8_t* data, size_t length) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return SNES_WASM_ERR_BATTERY_RESTORE_FAILED;
  const size_t expected = retro_get_memory_size(RETRO_MEMORY_RTC);
  void* target = retro_get_memory_data(RETRO_MEMORY_RTC);
  if (!target || expected == 0 || length != expected) {
    return SNES_WASM_ERR_BATTERY_RESTORE_FAILED;
  }
  memcpy(target, data, length);
  gState.rtc.assign(data, data + length);
  return SNES_WASM_OK;
}

uint32_t snes_wasm_cheat_abi_version(void) {
  return kCheatAbiVersion;
}

int snes_wasm_cheats_apply(const uint8_t* data, size_t length) {
  if (!gState.initialized) return SNES_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return SNES_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return SNES_WASM_ERR_CHEAT_APPLY_FAILED;
  std::vector<CheatSpec> entries;
  if (!parseCheatEntries(data, length, &entries)) return SNES_WASM_ERR_CHEAT_APPLY_FAILED;
  S9xDeleteCheats();
  for (const CheatSpec& entry : entries) {
    const uint32 before = Cheat.num_cheats;
    S9xAddCheat(TRUE, TRUE, entry.address, entry.byte);
    if (Cheat.num_cheats != before + 1) {
      S9xDeleteCheats();
      return SNES_WASM_ERR_CHEAT_APPLY_FAILED;
    }
    if (entry.enabled) {
      S9xEnableCheat(before);
    } else {
      S9xDisableCheat(before);
    }
  }
  S9xApplyCheats();
  return SNES_WASM_OK;
}

void snes_wasm_cheats_clear(void) {
  if (!gState.initialized || !gState.loaded) return;
  S9xDeleteCheats();
}

}  // extern "C"

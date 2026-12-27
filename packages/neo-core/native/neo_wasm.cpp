// Minimal host ABI for FinalBurn Neo (FBNeo) running as standalone WASM.
// Provides in-memory MAME Neo Geo ZIP + BIOS loading, frame stepping,
// RGBA framebuffer, stereo PCM, input, snapshots and battery saves.
// No filesystem, DOM, WeChat or threads are used at runtime.

#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdarg.h>
#include <string.h>
#include <stdlib.h>

#include <algorithm>
#include <string>
#include <vector>

extern "C" {
#include "libretro.h"
}

#include "tchar.h"
extern "C" {
#include "burn.h"
#include "state.h"
}

// FBNeo libretro frameskip globals (defined in retro_common.cpp).
extern UINT32 nFrameskip;
extern UINT32 nFrameskipType;

namespace {

enum NeoWasmStatus {
  NEO_WASM_OK = 0,
  NEO_WASM_ERR_NOT_INITIALIZED = 1,
  NEO_WASM_ERR_INVALID_ROM = 2,
  NEO_WASM_ERR_ROM_LOAD_FAILED = 3,
  NEO_WASM_ERR_FRAME_FAILED = 4,
  NEO_WASM_ERR_STATE_UNAVAILABLE = 5,
  NEO_WASM_ERR_STATE_RESTORE_FAILED = 6,
  NEO_WASM_ERR_BATTERY_RESTORE_FAILED = 7,
  NEO_WASM_ERR_RESET_FAILED = 8,
  NEO_WASM_ERR_INVALID_ARGUMENT = 9,
  NEO_WASM_ERR_BIOS_LOAD_FAILED = 10,
  NEO_WASM_ERR_NOT_LOADED = 11,
};

enum NeoWasmSystem {
  NEO_WASM_SYSTEM_UNKNOWN = 0,
  NEO_WASM_SYSTEM_AES = 1,
  NEO_WASM_SYSTEM_MVS = 2,
};

enum NeoWasmRegion {
  NEO_WASM_REGION_US = 0,
  NEO_WASM_REGION_JP = 1,
  NEO_WASM_REGION_AS = 2,
  NEO_WASM_REGION_EU = 3,
};

constexpr unsigned kDefaultScreenWidth = 304;
constexpr unsigned kDefaultScreenHeight = 224;
constexpr unsigned kMaxScreenWidth = 1024;
constexpr unsigned kMaxScreenHeight = 512;
constexpr unsigned kAudioChannels = 2;
constexpr uint32_t kDefaultAudioSampleRate = 44'100;
constexpr size_t kMaxStateBytes = 128u * 1024u * 1024u;
constexpr size_t kNvramSize = 0x10000;
constexpr size_t kMemcardSize = 0x20000;
constexpr size_t kBatterySize = kNvramSize + kMemcardSize;
constexpr size_t kMaxErrorBytes = 8192;

// Archives are backed by the caller-owned buffers passed into load_rom; they stay
// alive until that function returns and are not copied into a second WASM heap block.
struct MemoryArchive {
  std::string name;
  const uint8_t* data = nullptr;
  size_t size = 0;
};

struct NeoWasmState {
  bool initialized = false;
  bool loaded = false;
  int system = NEO_WASM_SYSTEM_AES;
  int region = NEO_WASM_REGION_US;
  // 0 = performance (audio interpolation disabled), 1 = quality (4-point interpolation).
  int audioInterpolation = 1;
  // FBNeo core option `fbneo-samplerate`; only 44100 or 48000 are supported.
  int audioSampleRateTarget = 44100;
  bool rawOutput = false;
  // FBNeo 内部颜色深度：true 输出 XRGB8888，false 输出 RGB565 原始帧以降低渲染带宽。
  bool colorDepth32 = true;
  const uint8_t* rawFrame = nullptr;
  uint32_t rawFramePitch = 0;
  bool rawFrameValid = false;
  bool videoEnabled = true;
  bool audioEnabled = true;
  bool videoUpdated = false;
  // 0 = render every frame, N > 0 = render every (N + 1)th frame.
  int frameskip = 0;
  uint32_t buttons[2] = {0, 0};
  unsigned width = kDefaultScreenWidth;
  unsigned height = kDefaultScreenHeight;
  uint32_t audioSampleRate = kDefaultAudioSampleRate;
  uint32_t frameRateMilli = 59'185;
  uint32_t audioPointer = 0;
  uint32_t audioLength = 0;
  unsigned pixelFormat = RETRO_PIXEL_FORMAT_XRGB8888;
  std::vector<MemoryArchive> archives;
  std::vector<uint8_t> frame;
  std::vector<uint8_t> state;
  std::vector<uint8_t> battery;
  std::string lastError;
};

NeoWasmState gState;

void clearError() {
  gState.lastError.clear();
}

void appendError(const char* text) {
  if (!text || !*text) return;
  if (!gState.lastError.empty()) gState.lastError += '\n';
  gState.lastError += text;
  if (gState.lastError.size() > kMaxErrorBytes) {
    gState.lastError.erase(0, gState.lastError.size() - kMaxErrorBytes);
  }
}

void appendErrorf(const char* fmt, ...) {
  if (!fmt) return;
  char buffer[1024];
  va_list args;
  va_start(args, fmt);
  vsnprintf(buffer, sizeof(buffer), fmt, args);
  va_end(args);
  appendError(buffer);
}

bool isZipMagic(const uint8_t* data, size_t length) {
  if (!data || length < 4) return false;
  return data[0] == 0x50 && data[1] == 0x4b
      && ((data[2] == 0x03 && data[3] == 0x04)
        || (data[2] == 0x05 && data[3] == 0x06));
}

std::string normalizeSetName(const char* raw) {
  std::string name = raw ? raw : "";
  size_t start = 0;
  while (start < name.size() && (name[start] == ' ' || name[start] == '\t')) start++;
  size_t end = name.size();
  while (end > start && (name[end - 1] == ' ' || name[end - 1] == '\t')) end--;
  name = name.substr(start, end - start);
  for (char& c : name) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  }
  if (name.size() > 4 && name.compare(name.size() - 4, 4, ".zip") == 0) {
    name.resize(name.size() - 4);
  }
  return name;
}

bool endsWithIgnoreCase(const std::string& text, const char* suffix) {
  const size_t n = strlen(suffix);
  if (text.size() < n) return false;
  for (size_t i = 0; i < n; i++) {
    char a = text[text.size() - n + i];
    char b = suffix[i];
    if (a >= 'A' && a <= 'Z') a = static_cast<char>(a - 'A' + 'a');
    if (b >= 'A' && b <= 'Z') b = static_cast<char>(b - 'A' + 'a');
    if (a != b) return false;
  }
  return true;
}

const char* neoModeOption() {
  if (gState.system == NEO_WASM_SYSTEM_MVS) {
    if (gState.region == NEO_WASM_REGION_JP) return "MVS_JAP";
    if (gState.region == NEO_WASM_REGION_US) return "MVS_USA";
    return "MVS_EUR";
  }
  if (gState.region == NEO_WASM_REGION_JP) return "AES_JAP";
  return "AES_EUR";
}

bool getVariable(const char* key, const char** value) {
  if (!key || !value) return false;
  static const struct {
    const char* key;
    const char* value;
  } fixed[] = {
    { "fbneo-memcard-mode", "shared" },
    { "fbneo-allow-patched-romsets", "disabled" },
    { "fbneo-hiscores", "disabled" },
    { "fbneo-sample-interpolation", "4-point 3rd order" },
    { "fbneo-fm-interpolation", "4-point 3rd order" },
    { "fbneo-lowpass-filter", "disabled" },
    { "fbneo-force-60hz", "disabled" },
    { "fbneo-vertical-mode", "disabled" },
    { "fbneo-resolution", "640x480" },
    { "fbneo-fixed-frameskip", "0" },
    { "fbneo-cpu-speed-adjust", "100%" },
    { "fbneo-diagnostic-input", "None" },
  };
  if (strcmp(key, "fbneo-allow-depth-32") == 0) {
    *value = gState.colorDepth32 ? "enabled" : "disabled";
    return true;
  }
  if (strcmp(key, "fbneo-neogeo-mode") == 0) {
    *value = neoModeOption();
    return true;
  }
  if (strcmp(key, "fbneo-samplerate") == 0) {
    *value = gState.audioSampleRateTarget == 48000 ? "48000" : "44100";
    return true;
  }
  if (strcmp(key, "fbneo-sample-interpolation") == 0) {
    *value = gState.audioInterpolation == 0 ? "disabled" : "4-point 3rd order";
    return true;
  }
  if (strcmp(key, "fbneo-fm-interpolation") == 0) {
    *value = gState.audioInterpolation == 0 ? "disabled" : "4-point 3rd order";
    return true;
  }
  for (const auto& item : fixed) {
    if (strcmp(key, item.key) == 0) {
      *value = item.value;
      return true;
    }
  }
  return false;
}

void RETRO_CALLCONV retroLogCallback(enum retro_log_level level, const char* fmt, ...) {
  if (!fmt) return;
  char buffer[1024];
  va_list args;
  va_start(args, fmt);
  vsnprintf(buffer, sizeof(buffer), fmt, args);
  va_end(args);
  if (level >= RETRO_LOG_WARN) {
    appendError(buffer);
  }
}

bool RETRO_CALLCONV environmentCallback(unsigned cmd, void* data) {
  switch (cmd) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: {
      if (!data) return false;
      auto* cb = static_cast<struct retro_log_callback*>(data);
      cb->log = retroLogCallback;
      return true;
    }
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: {
      if (!data) return false;
      *static_cast<const char**>(data) = "/_fbneo_";
      return true;
    }
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: {
      if (!data) return false;
      *static_cast<const char**>(data) = "/_fbneo_save_";
      return true;
    }
    case RETRO_ENVIRONMENT_GET_AUDIO_VIDEO_ENABLE: {
      if (!data) return false;
      // Bit 0 = video enabled, bit 1 = audio enabled, bit 3 = hard disable audio.
      // 静音/无音频输出时使用 hard disable，让 FBNeo 直接跳过声音模拟（pBurnSoundOut = NULL）。
      int flags = 0;
      if (gState.videoEnabled) flags |= 1;
      if (gState.audioEnabled) flags |= 2;
      else flags |= 8;
      *static_cast<int*>(data) = flags;
      return true;
    }
    case RETRO_ENVIRONMENT_GET_TARGET_REFRESH_RATE: {
      if (!data) return false;
      *static_cast<float*>(data) = 59.185606f;
      return true;
    }
    case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS:
      return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
      if (!data) return false;
      auto* var = static_cast<struct retro_variable*>(data);
      const char* value = nullptr;
      if (!getVariable(var->key, &value)) {
        var->value = nullptr;
        return false;
      }
      var->value = value;
      return true;
    }
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
      if (!data) return false;
      const auto format = *static_cast<const enum retro_pixel_format*>(data);
      if (format == RETRO_PIXEL_FORMAT_XRGB8888
          || format == RETRO_PIXEL_FORMAT_RGB565
          || format == RETRO_PIXEL_FORMAT_0RGB1555) {
        gState.pixelFormat = format;
        return true;
      }
      return false;
    }
    case RETRO_ENVIRONMENT_SET_MESSAGE: {
      if (data) {
        auto* msg = static_cast<struct retro_message*>(data);
        if (msg->msg) appendError(msg->msg);
      }
      return true;
    }
    case RETRO_ENVIRONMENT_SET_MESSAGE_EXT: {
      if (data) {
        auto* msg = static_cast<struct retro_message_ext*>(data);
        if (msg->msg) appendError(msg->msg);
      }
      return true;
    }
    case RETRO_ENVIRONMENT_SET_SERIALIZATION_QUIRKS:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_DISPLAY:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_UPDATE_DISPLAY_CALLBACK:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2:
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS:
    case RETRO_ENVIRONMENT_SET_VARIABLES:
    case RETRO_ENVIRONMENT_SET_VARIABLE:
    case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS:
    case RETRO_ENVIRONMENT_SET_CONTROLLER_INFO:
    case RETRO_ENVIRONMENT_SET_SUBSYSTEM_INFO:
    case RETRO_ENVIRONMENT_SET_GEOMETRY:
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO:
    case RETRO_ENVIRONMENT_SET_MEMORY_MAPS:
    case RETRO_ENVIRONMENT_SET_ROTATION:
    case RETRO_ENVIRONMENT_SET_MINIMUM_AUDIO_LATENCY:
    case RETRO_ENVIRONMENT_SET_AUDIO_BUFFER_STATUS_CALLBACK:
    case RETRO_ENVIRONMENT_SET_DISK_CONTROL_INTERFACE:
    case RETRO_ENVIRONMENT_SET_DISK_CONTROL_EXT_INTERFACE:
    case RETRO_ENVIRONMENT_SHUTDOWN:
      return true;
    case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:
    case RETRO_ENVIRONMENT_GET_MESSAGE_INTERFACE_VERSION:
    case RETRO_ENVIRONMENT_GET_SAVESTATE_CONTEXT:
    case RETRO_ENVIRONMENT_GET_RUMBLE_INTERFACE:
    case RETRO_ENVIRONMENT_GET_VFS_INTERFACE:
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
    default:
      return false;
  }
}

void RETRO_CALLCONV videoRefreshCallback(
    const void* data, unsigned width, unsigned height, size_t pitch) {
  if (!data || width == 0 || height == 0) return;
  if (width > kMaxScreenWidth || height > kMaxScreenHeight) return;
  gState.width = width;
  gState.height = height;
  gState.videoUpdated = true;
  const uint8_t* src = static_cast<const uint8_t*>(data);
  // Raw output hands the core-owned BGRX buffer straight to JS without a copy;
  // callers must swizzle channels in their shader.
  if (gState.rawOutput
      && gState.pixelFormat == RETRO_PIXEL_FORMAT_XRGB8888
      && pitch == static_cast<size_t>(width) * 4) {
    gState.rawFrame = src;
    gState.rawFramePitch = static_cast<uint32_t>(pitch);
    gState.rawFrameValid = true;
    return;
  }
  // 16 位色深时直接把 FBNeo 的 RGB565 帧缓冲暴露给宿主，避免逐像素转换。
  if (gState.rawOutput
      && gState.pixelFormat == RETRO_PIXEL_FORMAT_RGB565
      && pitch == static_cast<size_t>(width) * 2) {
    gState.rawFrame = src;
    gState.rawFramePitch = static_cast<uint32_t>(pitch);
    gState.rawFrameValid = true;
    return;
  }
  gState.rawFrameValid = false;
  gState.rawFrame = nullptr;
  gState.rawFramePitch = 0;
  const size_t size = static_cast<size_t>(width) * height * 4;
  if (gState.frame.size() != size) gState.frame.resize(size);
  uint8_t* dst = gState.frame.data();
  if (gState.pixelFormat == RETRO_PIXEL_FORMAT_XRGB8888) {
    for (unsigned y = 0; y < height; y++) {
      const uint32_t* row = reinterpret_cast<const uint32_t*>(src + y * pitch);
      uint32_t* out = reinterpret_cast<uint32_t*>(
          dst + static_cast<size_t>(y) * width * 4);
      for (unsigned x = 0; x < width; x++) {
        const uint32_t pixel = row[x];
        // WASM is little-endian: pack BGRX input into one RGBA 32-bit store.
        out[x] = ((pixel >> 16) & 0xffu)
            | (pixel & 0xff00u)
            | ((pixel & 0xffu) << 16)
            | 0xff000000u;
      }
    }
  } else if (gState.pixelFormat == RETRO_PIXEL_FORMAT_RGB565) {
    for (unsigned y = 0; y < height; y++) {
      const uint16_t* row = reinterpret_cast<const uint16_t*>(src + y * pitch);
      uint32_t* out = reinterpret_cast<uint32_t*>(
          dst + static_cast<size_t>(y) * width * 4);
      for (unsigned x = 0; x < width; x++) {
        const uint16_t pixel = row[x];
        const uint32_t r = ((pixel >> 11) & 0x1f) * 255 / 31;
        const uint32_t g = ((pixel >> 5) & 0x3f) * 255 / 63;
        const uint32_t b = (pixel & 0x1f) * 255 / 31;
        out[x] = r | (g << 8) | (b << 16) | 0xff000000u;
      }
    }
  } else {
    for (unsigned y = 0; y < height; y++) {
      const uint16_t* row = reinterpret_cast<const uint16_t*>(src + y * pitch);
      uint32_t* out = reinterpret_cast<uint32_t*>(
          dst + static_cast<size_t>(y) * width * 4);
      for (unsigned x = 0; x < width; x++) {
        const uint16_t pixel = row[x];
        const uint32_t r = ((pixel >> 10) & 0x1f) * 255 / 31;
        const uint32_t g = ((pixel >> 5) & 0x1f) * 255 / 31;
        const uint32_t b = (pixel & 0x1f) * 255 / 31;
        out[x] = r | (g << 8) | (b << 16) | 0xff000000u;
      }
    }
  }
}

size_t RETRO_CALLCONV audioBatchCallback(const int16_t* data, size_t frames) {
  if (!data || frames == 0) {
    gState.audioPointer = 0;
    gState.audioLength = 0;
    return 0;
  }
  gState.audioPointer = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(data));
  gState.audioLength = static_cast<uint32_t>(frames * kAudioChannels);
  return frames;
}

void RETRO_CALLCONV audioSampleCallback(int16_t, int16_t) {}
void RETRO_CALLCONV inputPollCallback() {}

uint32_t mapPlayerButtons(unsigned port) {
  if (port > 1) return 0;
  const uint32_t mask = gState.buttons[port] & 0x3ff;
  uint32_t out = 0;
  if (mask & (1u << 0)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_B;      // A
  if (mask & (1u << 1)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_A;      // B
  if (mask & (1u << 2)) {
    if (gState.system == NEO_WASM_SYSTEM_MVS) {
      out |= 1u << RETRO_DEVICE_ID_JOYPAD_SELECT;                   // coin
    } else {
      out |= 1u << RETRO_DEVICE_ID_JOYPAD_L3;                       // AES select
    }
  }
  if (mask & (1u << 3)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_START;
  if (mask & (1u << 4)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_UP;
  if (mask & (1u << 5)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_DOWN;
  if (mask & (1u << 6)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_LEFT;
  if (mask & (1u << 7)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_RIGHT;
  if (mask & (1u << 8)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_Y;      // C
  if (mask & (1u << 9)) out |= 1u << RETRO_DEVICE_ID_JOYPAD_X;      // D
  return out;
}

int16_t RETRO_CALLCONV inputStateCallback(
    unsigned port, unsigned device, unsigned index, unsigned id) {
  (void)index;
  if (port > 1 || device != RETRO_DEVICE_JOYPAD) return 0;
  const uint32_t mask = mapPlayerButtons(port);
  if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return static_cast<int16_t>(mask & 0xffff);
  if (id < 16) return (mask & (1u << id)) ? 1 : 0;
  return 0;
}

void unloadGame() {
  if (gState.loaded) {
    retro_unload_game();
  }
  gState.loaded = false;
  gState.rawFrame = nullptr;
  gState.rawFramePitch = 0;
  gState.rawFrameValid = false;
  gState.archives.clear();
  gState.frame.clear();
  gState.state.clear();
  gState.battery.clear();
  gState.audioPointer = 0;
  gState.audioLength = 0;
  gState.buttons[0] = 0;
  gState.buttons[1] = 0;
}

struct BatteryScanContext {
  uint8_t* out = nullptr;
  const uint8_t* in = nullptr;
};

BatteryScanContext* gBatteryContext = nullptr;

int __cdecl batteryReadAreaCallback(struct BurnArea* area) {
  if (!area || !area->Data || !area->szName || !gBatteryContext || !gBatteryContext->out) return 0;
  if (strcmp(area->szName, "NVRAM") == 0) {
    const size_t count = std::min<size_t>(area->nLen, kNvramSize);
    memcpy(gBatteryContext->out, area->Data, count);
  } else if (strcmp(area->szName, "Memory card") == 0) {
    const size_t count = std::min<size_t>(area->nLen, kMemcardSize);
    memcpy(gBatteryContext->out + kNvramSize, area->Data, count);
  }
  return 0;
}

int __cdecl batteryWriteAreaCallback(struct BurnArea* area) {
  if (!area || !area->Data || !area->szName || !gBatteryContext || !gBatteryContext->in) return 0;
  if (strcmp(area->szName, "NVRAM") == 0) {
    const size_t count = std::min<size_t>(area->nLen, kNvramSize);
    memcpy(area->Data, gBatteryContext->in, count);
  } else if (strcmp(area->szName, "Memory card") == 0) {
    const size_t count = std::min<size_t>(area->nLen, kMemcardSize);
    memcpy(area->Data, gBatteryContext->in + kNvramSize, count);
  }
  return 0;
}

void refreshBattery() {
  gState.battery.assign(kBatterySize, 0);
  if (!gState.loaded) return;
  BatteryScanContext ctx;
  ctx.out = gState.battery.data();
  gBatteryContext = &ctx;
  BurnAcb = batteryReadAreaCallback;
  BurnAreaScan(ACB_NVRAM | ACB_READ, nullptr);
  BurnAreaScan(ACB_MEMCARD | ACB_READ, nullptr);
  gBatteryContext = nullptr;
}

}  // namespace

extern "C" {

int fbneo_wasm_archive_lookup(const char* path, const unsigned char** data, unsigned int* length) {
  if (!path || !data || !length) return 0;
  const std::string pathString(path);
  const char* prefix = "/_fbneo_/fbneo/";
  if (pathString.compare(0, strlen(prefix), prefix) != 0) return 0;
  if (pathString.find("/patched/") != std::string::npos) return 0;
  std::string name = pathString.substr(strlen(prefix));
  if (name.empty()) return 0;
  if (name.find('/') != std::string::npos) return 0;
  if (endsWithIgnoreCase(name, ".zip")) name.resize(name.size() - 4);
  for (char& c : name) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  }
  for (const auto& archive : gState.archives) {
    if (archive.name == name && archive.data && archive.size > 0) {
      *data = archive.data;
      *length = static_cast<unsigned int>(archive.size);
      return 1;
    }
  }
  return 0;
}

extern "C" void neo_wasm_dispose(void);

void neo_wasm_init(void) {
  if (gState.initialized) {
    neo_wasm_dispose();
  }
  gState = NeoWasmState();
  gState.system = NEO_WASM_SYSTEM_AES;
  gState.region = NEO_WASM_REGION_US;
  gState.frame.assign(kDefaultScreenWidth * kDefaultScreenHeight * 4, 0);
  retro_set_environment(environmentCallback);
  retro_set_video_refresh(videoRefreshCallback);
  retro_set_audio_sample(audioSampleCallback);
  retro_set_audio_sample_batch(audioBatchCallback);
  retro_set_input_poll(inputPollCallback);
  retro_set_input_state(inputStateCallback);
  retro_init();
  nFrameskipType = 0;
  nFrameskip = 1;
  gState.initialized = true;
}

void neo_wasm_dispose(void) {
  if (!gState.initialized) return;
  unloadGame();
  retro_deinit();
  gState.initialized = false;
}

int neo_wasm_set_system(int mode) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NEO_WASM_ERR_INVALID_ARGUMENT;
  if (mode != 0 && mode != 1) {
    return NEO_WASM_ERR_INVALID_ARGUMENT;
  }
  gState.system = mode == 0 ? NEO_WASM_SYSTEM_AES : NEO_WASM_SYSTEM_MVS;
  return NEO_WASM_OK;
}

int neo_wasm_set_region(int region) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NEO_WASM_ERR_INVALID_ARGUMENT;
  if (region < NEO_WASM_REGION_US || region > NEO_WASM_REGION_EU) {
    return NEO_WASM_ERR_INVALID_ARGUMENT;
  }
  gState.region = region;
  return NEO_WASM_OK;
}

int neo_wasm_load_rom(const uint8_t* romData, size_t romLength,
                      const uint8_t* biosData, size_t biosLength,
                      const char* setName) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  clearError();
  if (gState.loaded) unloadGame();

  if (!romData || !isZipMagic(romData, romLength)) {
    appendError("Neo Geo ROM must be a non-empty MAME/FBNeo ZIP archive");
    return NEO_WASM_ERR_INVALID_ROM;
  }
  if (!biosData || !isZipMagic(biosData, biosLength)) {
    appendError("Neo Geo BIOS must be a non-empty neogeo.zip archive");
    return NEO_WASM_ERR_BIOS_LOAD_FAILED;
  }
  const std::string set = normalizeSetName(setName);
  if (set.empty()) {
    appendError("Neo Geo ROM set name is required");
    return NEO_WASM_ERR_INVALID_ARGUMENT;
  }

  gState.archives.clear();
  MemoryArchive romArchive;
  romArchive.name = set;
  romArchive.data = romData;
  romArchive.size = romLength;
  gState.archives.push_back(std::move(romArchive));
  MemoryArchive biosArchive;
  biosArchive.name = "neogeo";
  biosArchive.data = biosData;
  biosArchive.size = biosLength;
  gState.archives.push_back(std::move(biosArchive));

  gState.buttons[0] = 0;
  gState.buttons[1] = 0;
  gState.audioPointer = 0;
  gState.audioLength = 0;

  std::string virtualPath = set + ".zip";
  struct retro_game_info info;
  memset(&info, 0, sizeof(info));
  info.path = virtualPath.c_str();
  info.data = nullptr;
  info.size = 0;
  info.meta = nullptr;

  retro_load_game(&info);
  if (nBurnDrvActive == ~0U) {
    appendErrorf("FBNeo failed to load ROM set '%s'", set.c_str());
    gState.archives.clear();
    return NEO_WASM_ERR_ROM_LOAD_FAILED;
  }

  struct retro_system_av_info av;
  memset(&av, 0, sizeof(av));
  retro_get_system_av_info(&av);
  gState.width = av.geometry.base_width > 0
    ? static_cast<unsigned>(av.geometry.base_width) : kDefaultScreenWidth;
  gState.height = av.geometry.base_height > 0
    ? static_cast<unsigned>(av.geometry.base_height) : kDefaultScreenHeight;
  if (gState.width > kMaxScreenWidth) gState.width = kMaxScreenWidth;
  if (gState.height > kMaxScreenHeight) gState.height = kMaxScreenHeight;
  gState.audioSampleRate = av.timing.sample_rate > 0
    ? static_cast<uint32_t>(av.timing.sample_rate + 0.5) : kDefaultAudioSampleRate;
  gState.frameRateMilli = av.timing.fps > 0
    ? static_cast<uint32_t>(av.timing.fps * 1000.0 + 0.5) : 59186;
  gState.frame.assign(static_cast<size_t>(gState.width) * gState.height * 4, 0);
  gState.loaded = true;
  gState.archives.clear();
  // retro_load_game's check_variables() resets frameskip from options; restore our selection.
  if (gState.frameskip > 0) {
    nFrameskipType = 1;
    nFrameskip = static_cast<UINT32>(gState.frameskip + 1);
  }
  return NEO_WASM_OK;
}

int neo_wasm_reset(void) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  clearError();
  retro_reset();
  if (!gState.loaded) return NEO_WASM_ERR_RESET_FAILED;
  gState.audioPointer = 0;
  gState.audioLength = 0;
  return NEO_WASM_OK;
}

void neo_wasm_set_player_buttons(unsigned port, uint32_t mask) {
  if (!gState.initialized || port > 1) return;
  gState.buttons[port] = mask & 0x3ff;
}

int neo_wasm_run_frame(void) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  gState.audioPointer = 0;
  gState.audioLength = 0;
  gState.videoUpdated = false;
  retro_run();
  if (!gState.loaded) return NEO_WASM_ERR_FRAME_FAILED;
  return NEO_WASM_OK;
}

uint32_t neo_wasm_framebuffer_ptr(void) {
  if (gState.rawFrameValid && gState.rawFrame) {
    return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.rawFrame));
  }
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.frame.data()));
}
uint32_t neo_wasm_framebuffer_len(void) {
  if (gState.rawFrameValid) {
    return static_cast<uint32_t>(gState.rawFramePitch * gState.height);
  }
  return static_cast<uint32_t>(gState.frame.size());
}
uint32_t neo_wasm_framebuffer_width(void) { return gState.width; }
uint32_t neo_wasm_framebuffer_height(void) { return gState.height; }
int neo_wasm_framebuffer_is_raw(void) { return gState.rawFrameValid ? 1 : 0; }
// 0 = converted RGBA8888, 1 = raw XRGB8888/BGRX, 2 = raw RGB565.
int neo_wasm_framebuffer_format(void) {
  if (!gState.rawFrameValid) return 0;
  if (gState.pixelFormat == RETRO_PIXEL_FORMAT_RGB565) return 2;
  return 1;
}
int neo_wasm_frame_video_updated(void) { return gState.videoUpdated ? 1 : 0; }

int neo_wasm_set_frameskip(int skip) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (skip < 0 || skip > 5) return NEO_WASM_ERR_INVALID_ARGUMENT;
  gState.frameskip = skip;
  nFrameskipType = skip > 0 ? 1 : 0;  // 1 = fixed frameskip
  nFrameskip = skip > 0 ? static_cast<UINT32>(skip + 1) : 1;
  return NEO_WASM_OK;
}

int neo_wasm_set_video_enabled(int enabled) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  gState.videoEnabled = enabled != 0;
  return NEO_WASM_OK;
}

int neo_wasm_set_audio_enabled(int enabled) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  gState.audioEnabled = enabled != 0;
  return NEO_WASM_OK;
}

int neo_wasm_set_color_depth32(int enabled) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  gState.colorDepth32 = enabled != 0;
  return NEO_WASM_OK;
}

int neo_wasm_set_raw_output(int enabled) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  gState.rawOutput = enabled != 0;
  gState.rawFrame = nullptr;
  gState.rawFramePitch = 0;
  gState.rawFrameValid = false;
  return NEO_WASM_OK;
}

int neo_wasm_set_audio_interpolation(int mode) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NEO_WASM_ERR_INVALID_ARGUMENT;
  if (mode != 0 && mode != 1) return NEO_WASM_ERR_INVALID_ARGUMENT;
  gState.audioInterpolation = mode;
  return NEO_WASM_OK;
}

int neo_wasm_set_audio_sample_rate(int sampleRate) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NEO_WASM_ERR_INVALID_ARGUMENT;
  if (sampleRate != 44100 && sampleRate != 48000) {
    return NEO_WASM_ERR_INVALID_ARGUMENT;
  }
  gState.audioSampleRateTarget = sampleRate;
  return NEO_WASM_OK;
}

uint32_t neo_wasm_audio_ptr(void) { return gState.audioPointer; }
uint32_t neo_wasm_audio_len(void) { return gState.audioLength; }
uint32_t neo_wasm_audio_sample_rate(void) { return gState.audioSampleRate; }
uint32_t neo_wasm_audio_channels(void) { return kAudioChannels; }

int neo_wasm_system_type(void) {
  if (!gState.loaded) return NEO_WASM_SYSTEM_UNKNOWN;
  return gState.system;
}

uint32_t neo_wasm_frame_rate_milli(void) {
  return gState.frameRateMilli;
}

int neo_wasm_capture_state(void) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  gState.state.clear();
  size_t size = retro_serialize_size();
  if (size == 0 || size > kMaxStateBytes) return NEO_WASM_ERR_STATE_UNAVAILABLE;
  gState.state.resize(size);
  if (!retro_serialize(gState.state.data(), size)) {
    gState.state.clear();
    return NEO_WASM_ERR_STATE_UNAVAILABLE;
  }
  return NEO_WASM_OK;
}

uint32_t neo_wasm_state_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.state.data()));
}
uint32_t neo_wasm_state_len(void) {
  return static_cast<uint32_t>(gState.state.size());
}

int neo_wasm_restore_state(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  if (!data || length == 0 || length > kMaxStateBytes) {
    return NEO_WASM_ERR_STATE_RESTORE_FAILED;
  }
  if (!retro_unserialize(data, length)) return NEO_WASM_ERR_STATE_RESTORE_FAILED;
  gState.audioPointer = 0;
  gState.audioLength = 0;
  return NEO_WASM_OK;
}

uint32_t neo_wasm_battery_ptr(void) {
  if (!gState.loaded) return 0;
  refreshBattery();
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.battery.data()));
}
uint32_t neo_wasm_battery_len(void) {
  if (!gState.loaded) return 0;
  return static_cast<uint32_t>(kBatterySize);
}

int neo_wasm_load_battery(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  if (!data || length != kBatterySize) return NEO_WASM_ERR_BATTERY_RESTORE_FAILED;
  BatteryScanContext ctx;
  ctx.in = data;
  gBatteryContext = &ctx;
  BurnAcb = batteryWriteAreaCallback;
  BurnAreaScan(ACB_NVRAM | ACB_WRITE, nullptr);
  BurnAreaScan(ACB_MEMCARD | ACB_WRITE, nullptr);
  gBatteryContext = nullptr;
  gState.battery.assign(data, data + length);
  return NEO_WASM_OK;
}

uint32_t neo_wasm_error_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.lastError.data()));
}
uint32_t neo_wasm_error_len(void) {
  return static_cast<uint32_t>(gState.lastError.size());
}

}  // extern "C"

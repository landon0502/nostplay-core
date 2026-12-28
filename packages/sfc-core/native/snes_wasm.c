/* Snes9x 2005 WASM host adapter: packed RGBA frame output, 32040Hz PCM ring,
 * save state, SRAM battery, S-RTC/SPC7110 RTC memory and atomic cheat ABI. */
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <stdlib.h>
#include <time.h>
#include <libretro.h>
#include "snes9x.h"
#include "memmap.h"
#include "ppu.h"
#include "apu.h"
#include "cheats.h"
#include "srtc.h"
#include "spc7110.h"

extern void retro_init(void);
extern void retro_deinit(void);
extern void retro_reset(void);
extern bool retro_load_game(const struct retro_game_info* info);
extern void retro_unload_game(void);
extern void retro_run(void);
extern void retro_set_environment(retro_environment_t cb);
extern void retro_set_video_refresh(retro_video_refresh_t cb);
extern void retro_set_audio_sample_batch(retro_audio_sample_batch_t cb);
extern void retro_set_audio_sample(retro_audio_sample_t cb);
extern void retro_set_input_poll(retro_input_poll_t cb);
extern void retro_set_input_state(retro_input_state_t cb);
extern size_t retro_serialize_size(void);
extern bool retro_serialize(void* data, size_t size);
extern bool retro_unserialize(const void* data, size_t size);
extern void* retro_get_memory_data(unsigned type);
extern size_t retro_get_memory_size(unsigned type);
extern SCheatData Cheat;

#define FRAME_STRIDE 512
#define FRAME_MAX_HEIGHT 512
#define AUDIO_CAPACITY_FRAMES 4096
#define RTC_BUFFER_SIZE 20
#define MAX_CHEAT_SPECS 800

static int g_initialized = 0;
static int g_runtime_ready = 0;
static int g_loaded = 0;
static int g_video_enabled = 1;
static int g_audio_enabled = 1;
static int g_video_updated = 0;
static uint32_t g_buttons[2] = {0, 0};
static uint16_t g_frame[FRAME_STRIDE * FRAME_MAX_HEIGHT];
static uint32_t g_width = 256;
static uint32_t g_height = 224;
static int16_t g_audio[AUDIO_CAPACITY_FRAMES * 2];
static uint32_t g_audio_frames = 0;
static uint8_t* g_state = NULL;
static size_t g_state_size = 0;
static uint8_t* g_battery = NULL;
static size_t g_battery_size = 0;
static uint8_t g_rtc[RTC_BUFFER_SIZE];
static size_t g_rtc_size = 0;

struct CheatSpec {
  uint32_t address;
  uint8_t byte;
  uint8_t enabled;
};
static struct CheatSpec g_cheat_specs[MAX_CHEAT_SPECS];

static void log_noop(enum retro_log_level level, const char* fmt, ...) {
  (void)level;
  (void)fmt;
}

static void ensure_output_buffer(size_t size) {
  if (size == 0) return;
  if (!g_state || g_state_size < size) {
    uint8_t* next = (uint8_t*)realloc(g_state, size);
    if (next) g_state = next;
  }
  g_state_size = size;
}

/* 直接按行拷贝紧凑 RGB565，stride 等于当前宽度，供 Cocos RGB565 纹理零拷贝上传。 */
static void convert_frame(const void* data, unsigned width, unsigned height, size_t pitch) {
  if (!data || width == 0 || height == 0) return;
  if (width > FRAME_STRIDE || height > FRAME_MAX_HEIGHT) return;
  if (pitch < (size_t)width * 2) return;
  g_width = width;
  g_height = height;
  for (unsigned y = 0; y < height; ++y) {
    const uint8_t* row = (const uint8_t*)data + (size_t)y * pitch;
    memcpy(g_frame + (size_t)y * width, row, (size_t)width * sizeof(uint16_t));
  }
  g_video_updated = 1;
}

static void video_cb(const void* data, unsigned width, unsigned height, size_t pitch) {
  if (!data) return;
  convert_frame(data, width, height, pitch);
}

static size_t audio_batch_cb(const int16_t* data, size_t frames) {
  if (!data || frames == 0) return frames;
  if (g_audio_enabled) {
    size_t freeFrames = AUDIO_CAPACITY_FRAMES - g_audio_frames;
    size_t copyFrames = frames < freeFrames ? frames : freeFrames;
    if (copyFrames > 0) {
      memcpy(g_audio + (size_t)g_audio_frames * 2, data, copyFrames * 2 * sizeof(int16_t));
      g_audio_frames += (uint32_t)copyFrames;
    }
  }
  return frames;
}

static void input_poll_cb(void) {}

static int16_t input_state_cb(unsigned port, unsigned device, unsigned index, unsigned id) {
  if (port > 1 || device != RETRO_DEVICE_JOYPAD || index != 0) return 0;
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
    case RETRO_DEVICE_ID_JOYPAD_X: bit = 1u << 8; break;
    case RETRO_DEVICE_ID_JOYPAD_Y: bit = 1u << 9; break;
    case RETRO_DEVICE_ID_JOYPAD_L: bit = 1u << 10; break;
    case RETRO_DEVICE_ID_JOYPAD_R: bit = 1u << 11; break;
    default: return 0;
  }
  return (g_buttons[port] & bit) ? 1 : 0;
}

static bool env_cb(unsigned cmd, void* data) {
  switch (cmd) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
      return data && *(enum retro_pixel_format*)data == RETRO_PIXEL_FORMAT_RGB565;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
      if (!data) return false;
      ((struct retro_log_callback*)data)->log = log_noop;
      return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
      if (data) *(bool*)data = false;
      return true;
    case RETRO_ENVIRONMENT_GET_AUDIO_VIDEO_ENABLE:
      if (!data) return false;
      *(int*)data = (g_video_enabled ? 1 : 0) | (g_audio_enabled ? 2 : 0) | (g_audio_enabled ? 0 : 8);
      return true;
    default:
      return false;
  }
}

static void register_callbacks(void) {
  retro_set_environment(env_cb);
  retro_set_video_refresh(video_cb);
  retro_set_audio_sample_batch(audio_batch_cb);
  retro_set_audio_sample(NULL);
  retro_set_input_poll(input_poll_cb);
  retro_set_input_state(input_state_cb);
}

static void clear_game_state(void) {
  if (g_loaded) {
    S9xDeleteCheats();
    retro_unload_game();
    g_loaded = 0;
  }
  if (g_runtime_ready) {
    retro_deinit();
    g_runtime_ready = 0;
  }
  g_video_updated = 0;
  g_audio_frames = 0;
  g_buttons[0] = 0;
  g_buttons[1] = 0;
  Cheat.num_cheats = 0;
}

static int hex_value(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static int is_hex_string(const char* s, int len) {
  for (int i = 0; i < len; ++i) if (hex_value(s[i]) < 0) return 0;
  return 1;
}

/* 解析单条代码：Action Replay 允许 AAAAAA=VV 或 8 位十六进制；Game Genie 为 XXXX-XXXX。 */
static int parse_single_cheat(const char* raw, int len, struct CheatSpec* out) {
  char buf[64];
  if (len <= 0 || len >= (int)sizeof(buf)) return 0;
  int compact_len = 0;
  for (int i = 0; i < len; ++i) {
    char c = raw[i];
    if (c == '=' || c == ':' || c == ' ' || c == '\t') continue;
    buf[compact_len++] = c;
  }
  if (compact_len == 0) return 0;
  buf[compact_len] = 0;
  if (compact_len == 8 && is_hex_string(buf, 8)) {
    uint32_t data = 0;
    for (int i = 0; i < 8; ++i) data = (data << 4) | (uint32_t)hex_value(buf[i]);
    out->address = data >> 8;
    out->byte = (uint8_t)(data & 0xffu);
    out->enabled = 1;
    return 1;
  }
  /* Game Genie 保留连字符格式给 Snes9x 解析器。 */
  char genie[16];
  int gi = 0;
  for (int i = 0; i < len && gi < (int)sizeof(genie) - 1; ++i) {
    char c = raw[i];
    if (c == ' ' || c == '\t') continue;
    genie[gi++] = c;
  }
  genie[gi] = 0;
  if (gi == 9 && genie[4] == '-') {
    uint32_t address = 0;
    uint8_t byte = 0;
    if (S9xGameGenieToRaw(genie, &address, &byte) == NULL) {
      out->address = address;
      out->byte = byte;
      out->enabled = 1;
      return 1;
    }
  }
  return 0;
}

static int parse_cheat_entries(const uint8_t* data, size_t length, int* out_count) {
  size_t offset = 0;
  int count = 0;
  while (offset < length) {
    if (length - offset < 3) return 0;
    uint8_t enabled = data[offset];
    if (enabled > 1) return 0;
    uint16_t lineLength = (uint16_t)data[offset + 1] | ((uint16_t)data[offset + 2] << 8);
    offset += 3;
    if (lineLength == 0 || lineLength > length - offset) return 0;
    const char* code = (const char*)(data + offset);
    offset += lineLength;
    size_t start = 0;
    while (start <= lineLength) {
      size_t plus = start;
      while (plus < lineLength && code[plus] != '+') ++plus;
      size_t partLen = plus - start;
      if (partLen == 0) return 0;
      if (count >= MAX_CHEAT_SPECS) return 0;
      struct CheatSpec spec;
      memset(&spec, 0, sizeof(spec));
      if (!parse_single_cheat(code + start, (int)partLen, &spec)) return 0;
      spec.enabled = enabled;
      g_cheat_specs[count++] = spec;
      if (plus >= lineLength) break;
      start = plus + 1;
    }
  }
  *out_count = count;
  return 1;
}

int _analog_init(void) {
  if (g_initialized) return 1;
  g_video_enabled = 1;
  g_audio_enabled = 1;
  g_loaded = 0;
  register_callbacks();
  retro_init();
  g_runtime_ready = 1;
  g_initialized = 1;
  return 1;
}

void _analog_destroy(void) {
  clear_game_state();
  free(g_state);
  g_state = NULL;
  g_state_size = 0;
  free(g_battery);
  g_battery = NULL;
  g_battery_size = 0;
  g_rtc_size = 0;
  g_audio_frames = 0;
  g_initialized = 0;
}

int _analog_load_rom(const uint8_t* data, size_t length) {
  if (!g_initialized || !data || length == 0) return 0;
  if (g_loaded) clear_game_state();
  register_callbacks();
  if (!g_runtime_ready) {
    retro_init();
    g_runtime_ready = 1;
  }
  struct retro_game_info info;
  memset(&info, 0, sizeof(info));
  info.path = "";
  info.data = data;
  info.size = length;
  info.meta = "";
  if (!retro_load_game(&info)) {
    return 0;
  }
  g_loaded = 1;
  g_width = (uint32_t)IPPU.RenderedScreenWidth;
  g_height = (uint32_t)IPPU.RenderedScreenHeight;
  if (g_width == 0) g_width = 256;
  if (g_height == 0) g_height = 224;
  g_video_updated = 0;
  g_audio_frames = 0;
  Cheat.num_cheats = 0;
  return 1;
}

int _analog_reset(void) {
  if (!g_loaded) return 0;
  retro_reset();
  g_video_updated = 0;
  g_audio_frames = 0;
  return 1;
}

void _analog_set_keys(uint32_t keys) {
  g_buttons[0] = keys & 0xfffu;
}

void _analog_set_keys2(uint32_t keys1, uint32_t keys2) {
  g_buttons[0] = keys1 & 0xfffu;
  g_buttons[1] = keys2 & 0xfffu;
}

void _analog_set_video_enabled(int enabled) {
  g_video_enabled = enabled ? 1 : 0;
}

void _analog_set_audio_enabled(int enabled) {
  g_audio_enabled = enabled ? 1 : 0;
  if (!g_audio_enabled) g_audio_frames = 0;
}

void _analog_run_frame(void) {
  if (!g_loaded) return;
  g_video_updated = 0;
  g_audio_frames = 0;
  retro_run();
}

uint32_t _analog_framebuffer(void) { return (uint32_t)(uintptr_t)g_frame; }
uint32_t _analog_width(void) { return g_width; }
uint32_t _analog_height(void) { return g_height; }
uint32_t _analog_stride(void) { return g_width; }
uint32_t _analog_video_updated(void) { return (uint32_t)g_video_updated; }

uint32_t _analog_audio_sample_rate(void) { return 32040; }

uint32_t _analog_audio_buffer(void) { return (uint32_t)(uintptr_t)g_audio; }

uint32_t _analog_audio_available(void) { return g_audio_frames; }

uint32_t _analog_audio_read(uint32_t pointer, uint32_t frames) {
  if (!pointer || frames == 0 || g_audio_frames == 0) return 0;
  uint32_t available = g_audio_frames;
  uint32_t toRead = frames < available ? frames : available;
  memcpy((void*)(uintptr_t)pointer, g_audio, (size_t)toRead * 2 * sizeof(int16_t));
  if (toRead < available) {
    memmove(g_audio, g_audio + (size_t)toRead * 2, (size_t)(available - toRead) * 2 * sizeof(int16_t));
  }
  g_audio_frames = available - toRead;
  return toRead;
}

int _analog_save_state(void) {
  if (!g_loaded) return 0;
  size_t size = retro_serialize_size();
  if (size == 0) return 0;
  ensure_output_buffer(size);
  if (!g_state) return 0;
  if (!retro_serialize(g_state, size)) return 0;
  g_state_size = size;
  return 1;
}

int _analog_save_state_without_battery(void) {
  return _analog_save_state();
}

uint32_t _analog_state_buffer(void) { return (uint32_t)(uintptr_t)g_state; }
uint32_t _analog_state_size(void) { return (uint32_t)g_state_size; }

int _analog_load_state(const uint8_t* data, size_t length) {
  if (!g_loaded || !data || length == 0) return 0;
  if (!retro_unserialize(data, length)) return 0;
  g_video_updated = 0;
  g_audio_frames = 0;
  return 1;
}

int _analog_save_battery(void) {
  if (!g_loaded) { g_battery_size = 0; return 0; }
  size_t size = retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
  void* data = retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);
  if (!data || size == 0) { g_battery_size = 0; return 0; }
  uint8_t* next = (uint8_t*)realloc(g_battery, size);
  if (!next) return 0;
  g_battery = next;
  memcpy(g_battery, data, size);
  g_battery_size = size;
  return (int)size;
}

uint32_t _analog_save_buffer(void) { return (uint32_t)(uintptr_t)g_battery; }
uint32_t _analog_save_size(void) { return (uint32_t)g_battery_size; }

int _analog_load_battery(const uint8_t* data, size_t length) {
  if (!g_loaded || !data || length == 0) return 0;
  size_t expected = retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
  void* target = retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);
  if (!target || expected == 0 || length != expected) return 0;
  memcpy(target, data, expected);
  return 1;
}

int _analog_save_rtc(void) {
  if (!g_loaded) { g_rtc_size = 0; return 0; }
  memset(g_rtc, 0, sizeof(g_rtc));
  if (Settings.SRTC) {
    S9xUpdateSrtcTime();
    memcpy(g_rtc, rtc.data, 13);
    g_rtc[13] = rtc.count_enable ? 1 : 0;
    g_rtc[14] = rtc.needs_init ? 1 : 0;
    g_rtc_size = RTC_BUFFER_SIZE;
    return (int)g_rtc_size;
  }
  if (Settings.SPC7110RTC) {
    S9xUpdateRTC();
    memcpy(g_rtc, rtc_f9.reg, 16);
    g_rtc[16] = rtc_f9.init ? 1 : 0;
    g_rtc[17] = rtc_f9.control;
    g_rtc_size = RTC_BUFFER_SIZE;
    return (int)g_rtc_size;
  }
  g_rtc_size = 0;
  return 0;
}

uint32_t _analog_rtc_buffer(void) { return (uint32_t)(uintptr_t)g_rtc; }
uint32_t _analog_rtc_size(void) { return (uint32_t)g_rtc_size; }

int _analog_load_rtc(const uint8_t* data, size_t length) {
  if (!g_loaded || !data || length != RTC_BUFFER_SIZE) return 0;
  if (Settings.SRTC) {
    memcpy(rtc.data, data, 13);
    rtc.count_enable = data[13] != 0;
    rtc.needs_init = data[14] != 0;
    rtc.index = -1;
    rtc.mode = 0;
    rtc.system_timestamp = time(NULL);
    return 1;
  }
  if (Settings.SPC7110RTC) {
    memcpy(rtc_f9.reg, data, 16);
    rtc_f9.init = data[16] != 0;
    rtc_f9.control = data[17];
    rtc_f9.index = -1;
    rtc_f9.last_used = time(NULL);
    return 1;
  }
  return 0;
}

int _analog_cheat_abi_version(void) { return 1; }

int _analog_cheats_apply(const uint8_t* data, size_t length) {
  if (!g_loaded || !data || length == 0) return 13;
  int count = 0;
  if (!parse_cheat_entries(data, length, &count) || count == 0) return 13;
  S9xDeleteCheats();
  for (int i = 0; i < count; ++i) {
    S9xAddCheat(g_cheat_specs[i].enabled != 0, false,
                g_cheat_specs[i].address, g_cheat_specs[i].byte);
  }
  Settings.ApplyCheats = true;
  S9xApplyCheats();
  return 0;
}

void _analog_cheats_clear(void) {
  if (!g_loaded) return;
  S9xDeleteCheats();
  S9xApplyCheats();
}

int _analog_read_memory(uint32_t address) {
  if (!g_loaded) return -1;
  return (int)S9xGetByte(address);
}


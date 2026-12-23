// Minimal WASM host ABI for Beetle NGP (Mednafen NGP).
// Reuse upstream libretro.c core glue, injecting video/audio/input via callbacks, with in-memory buffers
// for Flash saves; no filesystem, DOM, WeChat or threads.

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <stdlib.h>

#include <algorithm>
#include <memory>
#include <vector>

#include <libretro.h>

#include "mednafen/ngp/neopop.h"
#include "mednafen/ngp/rom.h"
#include "mednafen/ngp/flash.h"
#include "mednafen/ngp/mem.h"
#include "mednafen/ngp/system.h"
#include "mednafen/state.h"
#include "mednafen/general.h"

extern "C" {
void retro_set_environment(retro_environment_t cb);
void retro_set_video_refresh(retro_video_refresh_t cb);
void retro_set_audio_sample_batch(retro_audio_sample_batch_t cb);
void retro_set_input_poll(retro_input_poll_t cb);
void retro_set_input_state(retro_input_state_t cb);
void retro_init(void);
void retro_deinit(void);
void retro_reset(void);
bool retro_load_game(const struct retro_game_info* info);
void retro_unload_game(void);
void retro_run(void);
size_t retro_serialize_size(void);
bool retro_serialize(void* data, size_t size);
bool retro_unserialize(const void* data, size_t size);
void retro_set_controller_port_device(unsigned in_port, unsigned device);
}

extern "C" {

enum NgpWasmStatus {
  NGP_WASM_OK = 0,
  NGP_WASM_ERR_NOT_INITIALIZED = 1,
  NGP_WASM_ERR_INVALID_ROM = 2,
  NGP_WASM_ERR_ROM_LOAD_FAILED = 3,
  NGP_WASM_ERR_FRAME_FAILED = 4,
  NGP_WASM_ERR_STATE_UNAVAILABLE = 5,
  NGP_WASM_ERR_STATE_RESTORE_FAILED = 6,
  NGP_WASM_ERR_BATTERY_RESTORE_FAILED = 7,
  NGP_WASM_ERR_RESET_FAILED = 8,
  NGP_WASM_ERR_INVALID_ARGUMENT = 9,
  NGP_WASM_ERR_NOT_LOADED = 11,
};

enum NgpWasmSystem {
  NGP_WASM_SYSTEM_UNKNOWN = 0,
  NGP_WASM_SYSTEM_NGP = 1,
  NGP_WASM_SYSTEM_NGPC = 2,
};

}  // extern "C"

namespace {

constexpr unsigned kWidth = 160;
constexpr unsigned kHeight = 152;
constexpr uint32_t kSampleRate = 44100;
constexpr uint32_t kChannels = 2;
constexpr size_t kMaxRomBytes = 16u * 1024u * 1024u;
constexpr size_t kMaxStateBytes = 8u * 1024u * 1024u;
constexpr size_t kMaxBatteryBytes = 4u * 1024u * 1024u;

struct NgpWasmState {
  bool initialized = false;
  bool loaded = false;
  uint32_t buttons = 0;
  int system = NGP_WASM_SYSTEM_UNKNOWN;
  std::vector<uint8_t> frame;
  std::vector<int16_t> audio;
  std::vector<uint8_t> state;
  std::vector<uint8_t> flash;
};

NgpWasmState gState;
std::vector<uint8_t> gIncomingFlash;

void resetVideo() {
  gState.frame.assign(kWidth * kHeight * 4, 0);
}

// ---- libretro frontend callbacks ----

bool envCb(unsigned cmd, void* data) {
  switch (cmd) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
      // Upstream libretro.c asks for RGB565; accepting it sets RETRO_PIX_DEPTH=16.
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

void videoCb(const void* data, unsigned width, unsigned height, size_t pitch) {
  if (!data) return;
  if (width != kWidth || height != kHeight) return;
  const uint8_t* source = static_cast<const uint8_t*>(data);
  uint8_t* target = gState.frame.data();
  for (unsigned y = 0; y < height; ++y) {
    const uint16_t* row = reinterpret_cast<const uint16_t*>(source + y * pitch);
    for (unsigned x = 0; x < width; ++x) {
      const uint16_t c = row[x];
      const uint8_t r = static_cast<uint8_t>((c >> 11) & 0x1f);
      const uint8_t g = static_cast<uint8_t>((c >> 5) & 0x3f);
      const uint8_t b = static_cast<uint8_t>(c & 0x1f);
      uint8_t* out = target + (y * width + x) * 4;
      out[0] = static_cast<uint8_t>((r << 3) | (r >> 2));
      out[1] = static_cast<uint8_t>((g << 2) | (g >> 4));
      out[2] = static_cast<uint8_t>((b << 3) | (b >> 2));
      out[3] = 0xff;
    }
  }
}

size_t audioBatchCb(const int16_t* data, size_t frames) {
  if (!data || frames == 0) return frames;
  const size_t base = gState.audio.size();
  gState.audio.resize(base + frames * kChannels);
  memcpy(gState.audio.data() + base, data, frames * kChannels * sizeof(int16_t));
  return frames;
}

void inputPollCb() {}

int16_t inputStateCb(unsigned port, unsigned device, unsigned index, unsigned id) {
  if (port != 0 || device != RETRO_DEVICE_JOYPAD || index != 0) return 0;
  const uint32_t mask = gState.buttons;
  // Project bit order: A0 B1 OPTION2 UP4 DOWN5 LEFT6 RIGHT7
  // Upstream mapping: JOYPAD_B is NGP A, JOYPAD_A is NGP B, JOYPAD_START is OPTION.
  switch (id) {
    case RETRO_DEVICE_ID_JOYPAD_UP: return (mask & (1u << 4)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_DOWN: return (mask & (1u << 5)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_LEFT: return (mask & (1u << 6)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_RIGHT: return (mask & (1u << 7)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_B: return (mask & (1u << 0)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_A: return (mask & (1u << 1)) ? 1 : 0;
    case RETRO_DEVICE_ID_JOYPAD_START: return (mask & (1u << 2)) ? 1 : 0;
    default: return 0;
  }
}

}  // namespace

// ---- replacements for excluded mednafen/ngp/system.c ----

extern "C" {

bool system_comms_read(uint8_t* buffer) { (void)buffer; return false; }
bool system_comms_poll(uint8_t* buffer) { (void)buffer; return false; }
void system_comms_write(uint8_t data) { (void)data; }

bool system_io_flash_read(uint8_t* buffer, uint32_t bufferLength) {
  if (!buffer || bufferLength == 0 || gIncomingFlash.empty()) return false;
  const size_t copyLength = std::min<size_t>(bufferLength, gIncomingFlash.size());
  memcpy(buffer, gIncomingFlash.data(), copyLength);
  return true;
}

bool system_io_flash_write(uint8_t* buffer, uint32_t bufferLength) {
  if (!buffer || bufferLength == 0) return false;
  gState.flash.assign(buffer, buffer + bufferLength);
  return true;
}

int FLASH_StateAction(void* data, int load, int data_only) {
  int32_t FlashLength = 0;
  uint8_t* flashdata = nullptr;
  SFORMAT FINF_StateRegs[] = {
      {&FlashLength, sizeof(FlashLength), 0x80000000, "FlashLength"},
      {0, 0, 0, 0},
  };
  SFORMAT FLSH_StateRegs[] = {
      {flashdata, static_cast<uint32_t>(FlashLength), 0, "flashdata"},
      {0, 0, 0, 0},
  };

  if (!load) flashdata = make_flash_commit(&FlashLength);

  if (!MDFNSS_StateAction(data, load, data_only, FINF_StateRegs, "FINF", false)) {
    if (flashdata) free(flashdata);
    return 0;
  }

  if (!FlashLength) {
    if (flashdata) free(flashdata);
    return 1;
  }

  if (load) flashdata = static_cast<uint8_t*>(malloc(FlashLength));

  FLSH_StateRegs[0].v = flashdata;
  FLSH_StateRegs[0].size = FlashLength;

  if (!MDFNSS_StateAction(data, load, data_only, FLSH_StateRegs, "FLSH", false)) {
    free(flashdata);
    return 0;
  }

  if (load) {
    memcpy(ngpc_rom.data, ngpc_rom.orig_data, ngpc_rom.length);
    do_flash_read(flashdata);
  }

  free(flashdata);
  return 1;
}

}  // extern "C"

namespace {

void teardown() {
  if (gState.loaded) {
    retro_unload_game();
  }
  gState.loaded = false;
  gState.buttons = 0;
  gState.system = NGP_WASM_SYSTEM_UNKNOWN;
  gState.audio.clear();
  gState.state.clear();
  gIncomingFlash.clear();
  resetVideo();
}

bool validFlashHeader(const uint8_t* data, size_t length) {
  if (!data || length < 8 || length > kMaxBatteryBytes) return false;
  const uint16_t magic = static_cast<uint16_t>(data[0]) |
      (static_cast<uint16_t>(data[1]) << 8);
  if (magic != 0x0053) return false;
  const uint16_t blocks = static_cast<uint16_t>(data[2]) |
      (static_cast<uint16_t>(data[3]) << 8);
  if (blocks > 256) return false;
  const uint32_t total = static_cast<uint32_t>(data[4]) |
      (static_cast<uint32_t>(data[5]) << 8) |
      (static_cast<uint32_t>(data[6]) << 16) |
      (static_cast<uint32_t>(data[7]) << 24);
  if (total < 8 || total > length) return false;
  return true;
}

}  // namespace

extern "C" {

void ngp_wasm_init(void) {
  teardown();
  if (gState.initialized) {
    retro_deinit();
  }
  retro_set_environment(envCb);
  retro_set_video_refresh(videoCb);
  retro_set_audio_sample_batch(audioBatchCb);
  retro_set_input_poll(inputPollCb);
  retro_set_input_state(inputStateCb);
  retro_init();
  gState.initialized = true;
}

void ngp_wasm_dispose(void) {
  teardown();
  if (gState.initialized) {
    retro_deinit();
  }
  gState.initialized = false;
}

int ngp_wasm_load_rom(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!data || length < 0x24 || length > kMaxRomBytes) return NGP_WASM_ERR_INVALID_ROM;

  if (gState.loaded) {
    retro_unload_game();
    gState.loaded = false;
  }
  // A new game starts with blank Flash; the host may then call loadBatterySave to inject a save.
  gIncomingFlash.clear();
  gState.flash.clear();

  std::vector<uint8_t> rom(data, data + length);
  const uint8_t mode = rom[0x23];
  struct retro_game_info info;
  memset(&info, 0, sizeof(info));
  info.path = "";
  info.data = rom.data();
  info.size = rom.size();
  info.meta = "";
  if (!retro_load_game(&info)) {
    return NGP_WASM_ERR_ROM_LOAD_FAILED;
  }

  gState.loaded = true;
  gState.buttons = 0;
  gState.system = (mode & 0x10) ? NGP_WASM_SYSTEM_NGPC : NGP_WASM_SYSTEM_NGP;
  gState.audio.clear();
  resetVideo();
  return NGP_WASM_OK;
}

int ngp_wasm_reset(void) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NGP_WASM_ERR_NOT_LOADED;
  retro_reset();
  gState.audio.clear();
  return NGP_WASM_OK;
}

void ngp_wasm_set_player_buttons(uint32_t mask) {
  if (!gState.initialized) return;
  gState.buttons = mask & 0xff;
}

int ngp_wasm_run_frame(void) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NGP_WASM_ERR_NOT_LOADED;
  gState.audio.clear();
  retro_run();
  return NGP_WASM_OK;
}

uint32_t ngp_wasm_framebuffer_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.frame.data()));
}

uint32_t ngp_wasm_framebuffer_len(void) {
  return static_cast<uint32_t>(gState.frame.size());
}

uint32_t ngp_wasm_framebuffer_width(void) { return kWidth; }
uint32_t ngp_wasm_framebuffer_height(void) { return kHeight; }

uint32_t ngp_wasm_audio_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio.data()));
}

uint32_t ngp_wasm_audio_len(void) {
  return static_cast<uint32_t>(gState.audio.size());
}

uint32_t ngp_wasm_audio_sample_rate(void) { return kSampleRate; }
uint32_t ngp_wasm_audio_channels(void) { return kChannels; }

int ngp_wasm_system_type(void) {
  return gState.loaded ? gState.system : NGP_WASM_SYSTEM_UNKNOWN;
}

int ngp_wasm_capture_state(void) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NGP_WASM_ERR_NOT_LOADED;
  gState.state.clear();
  const size_t size = retro_serialize_size();
  if (size == 0 || size > kMaxStateBytes) return NGP_WASM_ERR_STATE_UNAVAILABLE;
  gState.state.resize(size);
  if (!retro_serialize(gState.state.data(), size)) {
    gState.state.clear();
    return NGP_WASM_ERR_STATE_UNAVAILABLE;
  }
  return NGP_WASM_OK;
}

uint32_t ngp_wasm_state_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.state.data()));
}

uint32_t ngp_wasm_state_len(void) {
  return static_cast<uint32_t>(gState.state.size());
}

int ngp_wasm_restore_state(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NGP_WASM_ERR_NOT_LOADED;
  if (!data || length == 0 || length > kMaxStateBytes) {
    return NGP_WASM_ERR_STATE_RESTORE_FAILED;
  }
  if (!retro_unserialize(data, length)) return NGP_WASM_ERR_STATE_RESTORE_FAILED;
  gState.audio.clear();
  return NGP_WASM_OK;
}

int ngp_wasm_capture_battery(void) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NGP_WASM_ERR_NOT_LOADED;
  gState.flash.clear();
  int32_t length = 0;
  uint8_t* flashdata = make_flash_commit(&length);
  if (!flashdata || length <= 0) {
    if (flashdata) free(flashdata);
    return NGP_WASM_OK;
  }
  if (static_cast<size_t>(length) <= kMaxBatteryBytes) {
    gState.flash.assign(flashdata, flashdata + length);
  }
  free(flashdata);
  return NGP_WASM_OK;
}

uint32_t ngp_wasm_battery_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.flash.data()));
}

uint32_t ngp_wasm_battery_len(void) {
  return static_cast<uint32_t>(gState.flash.size());
}

int ngp_wasm_load_battery(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NGP_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NGP_WASM_ERR_NOT_LOADED;
  if (!validFlashHeader(data, length)) return NGP_WASM_ERR_BATTERY_RESTORE_FAILED;
  gState.flash.assign(data, data + length);
  gIncomingFlash.assign(data, data + length);
  memcpy(ngpc_rom.data, ngpc_rom.orig_data, ngpc_rom.length);
  do_flash_read(const_cast<uint8_t*>(data));
  return NGP_WASM_OK;
}

}  // extern "C"

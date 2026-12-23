// Minimal WASM host ABI for Geolith.
// Calls geolith core C API directly: in-memory .neo ROM and BIOS zip loading, frame stepping,
// RGBA framebuffer, audio mixing, two-player input, snapshots and NVRAM/MemoryCard/CartRAM saves.
// No filesystem, DOM, WeChat or threads.

#include <stdint.h>
#include <stddef.h>
#include <string.h>

#include <algorithm>
#include <memory>
#include <vector>

extern "C" {
#include "geo.h"
#include "geo_neo.h"
#include "geo_lspc.h"
#include "geo_mixer.h"
#include "geo_rtc.h"
}

extern "C" {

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

}  // extern "C"

namespace {

constexpr unsigned kScreenWidth = 304;
constexpr unsigned kScreenHeight = 224;
constexpr unsigned kSourceWidth = LSPC_WIDTH;
constexpr unsigned kSourceHeight = LSPC_SCANLINES;
constexpr unsigned kCropLeft = 8;
constexpr unsigned kCropTop = 8;
constexpr unsigned kTopOffset = 16;
constexpr unsigned kAudioSampleRate = 44100;
constexpr uint32_t kAudioChannels = 2;
constexpr size_t kAudioBufferSamples = 8192;
constexpr size_t kMaxRomBytes = 512u * 1024u * 1024u;
constexpr size_t kMaxBiosBytes = 16u * 1024u * 1024u;
constexpr size_t kMaxStateBytes = 32u * 1024u * 1024u;
constexpr size_t kNvramSize = 0x10000;
constexpr size_t kMemcardSize = 0x800;
constexpr size_t kCartramSize = 0x2000;
constexpr size_t kBatterySize = kNvramSize + kMemcardSize + kCartramSize;

struct NeoWasmState {
  bool initialized = false;
  bool loaded = false;
  int system = SYSTEM_AES;
  int region = REGION_US;
  uint32_t buttons[2] = {0, 0};
  std::vector<uint8_t> rom;
  std::vector<uint8_t> state;
  std::vector<uint8_t> battery;
  std::vector<uint8_t> frame;
  std::vector<int16_t> audio;
  uint32_t video[kSourceWidth * kSourceHeight];
  int16_t audioBuffer[kAudioBufferSamples];
};

NeoWasmState gState;

void geoLogCallback(int level, const char* fmt, ...) {
  (void)level;
  (void)fmt;
}

// Libretro-compatible input callback returning an active-low bitmask.
// bit 0=Up,1=Down,2=Left,3=Right,4=A,5=B,6=C,7=D.
unsigned inputCallback(unsigned port) {
  if (port > 1) return 0xff;
  const uint32_t mask = gState.buttons[port];
  unsigned b = 0xff;
  // Project bit order: A0 B1 SELECT2 START3 UP4 DOWN5 LEFT6 RIGHT7 C8 D9
  if (mask & (1u << 4)) b &= ~0x01u;
  if (mask & (1u << 5)) b &= ~0x02u;
  if (mask & (1u << 6)) b &= ~0x04u;
  if (mask & (1u << 7)) b &= ~0x08u;
  if (mask & (1u << 0)) b &= ~0x10u;
  if (mask & (1u << 1)) b &= ~0x20u;
  if (mask & (1u << 8)) b &= ~0x40u;
  if (mask & (1u << 9)) b &= ~0x80u;
  if (!(b & 0x01) && !(b & 0x02)) b |= 0x03;
  if (!(b & 0x04) && !(b & 0x08)) b |= 0x0c;
  return b;
}

unsigned statACallback(void) {
  unsigned c = 0x07;
  if (gState.system == SYSTEM_MVS) {
    if (gState.buttons[0] & (1u << 2)) c &= 0x06; // Coin 1
    if (gState.buttons[1] & (1u << 2)) c &= 0x05; // Coin 2
    c |= 0x18; // Coin slots 3/4 unused on MVS
  }
  return c;
}

unsigned statBCallback(void) {
  unsigned s = 0x0f;
  if (gState.system != SYSTEM_MVS) {
    if (gState.buttons[0] & (1u << 2)) s &= 0x0d; // P1 Select
    if (gState.buttons[0] & (1u << 3)) s &= 0x0e; // P1 Start
    if (gState.buttons[1] & (1u << 2)) s &= 0x07; // P2 Select
    if (gState.buttons[1] & (1u << 3)) s &= 0x0b; // P2 Start
  }
  return s;
}

unsigned sysTypeCallback(void) {
  return 0xc0;
}

unsigned dipSwitchCallback(void) {
  return 0xff;
}

void audioCallback(size_t samples) {
  // samples is the number of int16 elements (interleaved stereo).
  const size_t count = std::min<size_t>(samples, kAudioBufferSamples);
  gState.audio.assign(gState.audioBuffer, gState.audioBuffer + count);
}

void unloadGame() {
  if (gState.loaded) {
    geo_bios_unload();
  }
  geo_mixer_deinit();
  geo_deinit();
  gState.loaded = false;
  gState.rom.clear();
  gState.state.clear();
  gState.audio.clear();
  gState.buttons[0] = gState.buttons[1] = 0;
}

void refreshBattery() {
  gState.battery.assign(kBatterySize, 0);
  if (!gState.loaded) return;
  size_t size = 0;
  const uint8_t* nvram = static_cast<const uint8_t*>(geo_mem_ptr(GEO_MEMTYPE_NVRAM, &size));
  if (nvram && size == kNvramSize) {
    memcpy(gState.battery.data(), nvram, kNvramSize);
  }
  const uint8_t* memcard = static_cast<const uint8_t*>(geo_mem_ptr(GEO_MEMTYPE_MEMCARD, &size));
  if (memcard && size == kMemcardSize) {
    memcpy(gState.battery.data() + kNvramSize, memcard, kMemcardSize);
  }
  const uint8_t* cartram = static_cast<const uint8_t*>(geo_mem_ptr(GEO_MEMTYPE_CARTRAM, &size));
  if (cartram && size == kCartramSize) {
    memcpy(gState.battery.data() + kNvramSize + kMemcardSize, cartram, kCartramSize);
  }
}

void captureVideo() {
  uint8_t* out = gState.frame.data();
  for (unsigned y = 0; y < kScreenHeight; ++y) {
    const uint32_t* row = gState.video +
        (kTopOffset + kCropTop + y) * kSourceWidth + kCropLeft;
    uint8_t* target = out + y * kScreenWidth * 4;
    for (unsigned x = 0; x < kScreenWidth; ++x) {
      const uint32_t color = row[x];
      target[x * 4 + 0] = static_cast<uint8_t>((color >> 16) & 0xff);
      target[x * 4 + 1] = static_cast<uint8_t>((color >> 8) & 0xff);
      target[x * 4 + 2] = static_cast<uint8_t>(color & 0xff);
      target[x * 4 + 3] = 0xff;
    }
  }
}

}  // namespace

extern "C" {

void neo_wasm_init(void) {
  unloadGame();
  geo_log_set_callback(geoLogCallback);
  gState.system = SYSTEM_AES;
  gState.region = REGION_US;
  gState.frame.assign(kScreenWidth * kScreenHeight * 4, 0);
  memset(gState.video, 0, sizeof(gState.video));
  memset(gState.audioBuffer, 0, sizeof(gState.audioBuffer));
  gState.audio.clear();
  gState.battery.clear();
  gState.initialized = true;
}

void neo_wasm_dispose(void) {
  unloadGame();
  gState.battery.clear();
  gState.frame.clear();
  gState.initialized = false;
}

int neo_wasm_set_system(int mode) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NEO_WASM_ERR_INVALID_ARGUMENT;
  if (mode != 0 && mode != 1) return NEO_WASM_ERR_INVALID_ARGUMENT;
  gState.system = mode == 0 ? SYSTEM_AES : SYSTEM_MVS;
  return NEO_WASM_OK;
}

int neo_wasm_set_region(int region) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NEO_WASM_ERR_INVALID_ARGUMENT;
  if (region < REGION_US || region > REGION_EU) return NEO_WASM_ERR_INVALID_ARGUMENT;
  gState.region = region;
  return NEO_WASM_OK;
}

int neo_wasm_load_rom(const uint8_t* romData, size_t romLength,
                      const uint8_t* biosData, size_t biosLength) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!romData || romLength < 4096 || romLength > kMaxRomBytes) {
    return NEO_WASM_ERR_INVALID_ROM;
  }
  if (!biosData || biosLength == 0 || biosLength > kMaxBiosBytes) {
    return NEO_WASM_ERR_BIOS_LOAD_FAILED;
  }

  unloadGame();
  gState.loaded = false;
  gState.frame.assign(kScreenWidth * kScreenHeight * 4, 0);

  gState.system = gState.system == SYSTEM_MVS ? SYSTEM_MVS : SYSTEM_AES;
  geo_set_region(gState.region);
  geo_set_system(gState.system);
  geo_init();
  geo_set_div68k(1); // Standard 12MHz
  geo_set_adpcm_wrap(1);
  geo_lspc_set_palette(0);
  geo_lspc_set_sprlimit(96);

  std::vector<uint8_t> bios(biosData, biosData + biosLength);
  if (!geo_bios_load_mem(bios.data(), bios.size())) {
    geo_deinit();
    return NEO_WASM_ERR_BIOS_LOAD_FAILED;
  }

  gState.rom.assign(romData, romData + romLength);
  if (!geo_neo_load(gState.rom.data(), gState.rom.size())) {
    gState.rom.clear();
    geo_bios_unload();
    geo_deinit();
    return NEO_WASM_ERR_INVALID_ROM;
  }

  geo_input_set_callback(0, inputCallback);
  geo_input_set_callback(1, inputCallback);
  geo_input_sys_set_callback(0, statACallback);
  geo_input_sys_set_callback(1, statBCallback);
  geo_input_sys_set_callback(2, sysTypeCallback);
  geo_input_sys_set_callback(3, dipSwitchCallback);

  geo_lspc_set_buffer(gState.video);
  geo_mixer_set_buffer(gState.audioBuffer);
  geo_mixer_set_callback(audioCallback);
  geo_mixer_set_rate(kAudioSampleRate);
  geo_mixer_set_raw(0);
  geo_mixer_init();

  gState.buttons[0] = gState.buttons[1] = 0;
  geo_reset(1);
  gState.loaded = true;
  gState.audio.clear();
  return NEO_WASM_OK;
}

int neo_wasm_reset(void) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  geo_reset(0);
  gState.audio.clear();
  return NEO_WASM_OK;
}

void neo_wasm_set_player_buttons(unsigned port, uint32_t mask) {
  if (!gState.initialized || port > 1) return;
  gState.buttons[port] = mask & 0x3ff;
}

int neo_wasm_run_frame(void) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  gState.audio.clear();
  geo_exec();
  captureVideo();
  return NEO_WASM_OK;
}

uint32_t neo_wasm_framebuffer_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.frame.data()));
}

uint32_t neo_wasm_framebuffer_len(void) {
  return static_cast<uint32_t>(gState.frame.size());
}

uint32_t neo_wasm_framebuffer_width(void) { return kScreenWidth; }
uint32_t neo_wasm_framebuffer_height(void) { return kScreenHeight; }

uint32_t neo_wasm_audio_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio.data()));
}

uint32_t neo_wasm_audio_len(void) {
  return static_cast<uint32_t>(gState.audio.size());
}

uint32_t neo_wasm_audio_sample_rate(void) { return kAudioSampleRate; }
uint32_t neo_wasm_audio_channels(void) { return kAudioChannels; }

int neo_wasm_system_type(void) {
  if (!gState.loaded) return NEO_WASM_SYSTEM_UNKNOWN;
  return gState.system == SYSTEM_MVS ? NEO_WASM_SYSTEM_MVS : NEO_WASM_SYSTEM_AES;
}

uint32_t neo_wasm_frame_rate_milli(void) {
  if (gState.system == SYSTEM_MVS) return 59185606; // 59.185606
  return 59599484; // 59.599484
}

int neo_wasm_capture_state(void) {
  if (!gState.initialized) return NEO_WASM_ERR_NOT_INITIALIZED;
  if (!gState.loaded) return NEO_WASM_ERR_NOT_LOADED;
  gState.state.clear();
  const size_t size = geo_state_size();
  if (size == 0 || size > kMaxStateBytes) return NEO_WASM_ERR_STATE_UNAVAILABLE;
  const void* raw = geo_state_save_raw();
  if (!raw) return NEO_WASM_ERR_STATE_UNAVAILABLE;
  const uint8_t* bytes = static_cast<const uint8_t*>(raw);
  gState.state.assign(bytes, bytes + size);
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
  if (!geo_state_load_raw(data)) return NEO_WASM_ERR_STATE_RESTORE_FAILED;
  gState.audio.clear();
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
  size_t size = 0;
  uint8_t* nvram = static_cast<uint8_t*>(
      const_cast<void*>(geo_mem_ptr(GEO_MEMTYPE_NVRAM, &size)));
  if (!nvram || size != kNvramSize) return NEO_WASM_ERR_BATTERY_RESTORE_FAILED;
  uint8_t* memcard = static_cast<uint8_t*>(
      const_cast<void*>(geo_mem_ptr(GEO_MEMTYPE_MEMCARD, &size)));
  if (!memcard || size != kMemcardSize) return NEO_WASM_ERR_BATTERY_RESTORE_FAILED;
  uint8_t* cartram = static_cast<uint8_t*>(
      const_cast<void*>(geo_mem_ptr(GEO_MEMTYPE_CARTRAM, &size)));
  if (!cartram || size != kCartramSize) return NEO_WASM_ERR_BATTERY_RESTORE_FAILED;
  memcpy(nvram, data, kNvramSize);
  memcpy(memcard, data + kNvramSize, kMemcardSize);
  memcpy(cartram, data + kNvramSize + kMemcardSize, kCartramSize);
  gState.battery.assign(data, data + length);
  return NEO_WASM_OK;
}

}  // extern "C"

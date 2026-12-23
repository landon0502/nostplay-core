// Minimal WASM host ABI for mGBA.
// Calls mGBA public core API directly: in-memory ROM loading, frame stepping, RGBA framebuffer, input,
// audio, snapshots, battery saves, BIOS injection and cheats. No DOM, filesystem or threads.

#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>
#include <string.h>
#include <string>
#include <vector>

#include <mgba/core/blip_buf.h>
#include <mgba/core/cheats.h>
#include <mgba/core/config.h>
#include <mgba/core/core.h>
#include <mgba/core/interface.h>
#include <mgba/core/log.h>
#include <mgba/core/serialize.h>
#include <mgba/internal/gba/input.h>
#include <mgba/internal/gb/input.h>
#include <mgba-util/vfs.h>

extern "C" {

// One-to-one with TS-side MgbaCoreError.code.
enum MgbaWasmStatus {
  MGBA_WASM_OK = 0,
  MGBA_WASM_ERR_NOT_INITIALIZED = 1,
  MGBA_WASM_ERR_INVALID_ROM = 2,
  MGBA_WASM_ERR_ROM_LOAD_FAILED = 3,
  MGBA_WASM_ERR_FRAME_FAILED = 4,
  MGBA_WASM_ERR_STATE_UNAVAILABLE = 5,
  MGBA_WASM_ERR_STATE_RESTORE_FAILED = 6,
  MGBA_WASM_ERR_BATTERY_RESTORE_FAILED = 7,
  MGBA_WASM_ERR_RESET_FAILED = 8,
  MGBA_WASM_ERR_INVALID_ARGUMENT = 9,
  MGBA_WASM_ERR_BIOS_LOAD_FAILED = 10,
  MGBA_WASM_ERR_NOT_LOADED = 11,
  MGBA_WASM_ERR_CHEAT_UNAVAILABLE = 12,
  MGBA_WASM_ERR_CHEAT_APPLY_FAILED = 13,
};

enum MgbaWasmSystem {
  MGBA_WASM_SYSTEM_UNKNOWN = 0,
  MGBA_WASM_SYSTEM_GBA = 1,
  MGBA_WASM_SYSTEM_GB = 2,
  MGBA_WASM_SYSTEM_GBC = 3,
};

}  // extern "C"

namespace {

constexpr unsigned kMaxWidth = 256;
constexpr unsigned kMaxHeight = 224;
constexpr size_t kFrameBytes = kMaxWidth * kMaxHeight * 4;
constexpr unsigned kSampleRate = 32768;
constexpr unsigned kAudioChannels = 2;
constexpr size_t kGbaAudioBufferSamples = 0x4000;
constexpr size_t kGbAudioBufferSamples = 512;
constexpr size_t kMaxRomBytes = 64u * 1024u * 1024u;
constexpr uint32_t kCheatAbiVersion = 1;

struct CheatEntry {
  bool enabled;
  std::vector<std::string> lines;
};

struct MgbaWasmState {
  bool initialized = false;
  bool loaded = false;
  struct mCore* core = nullptr;
  std::vector<uint8_t> rom;
  std::vector<uint8_t> bios;
  std::vector<int16_t> audio;
  std::vector<uint8_t> state;
  std::vector<uint8_t> battery;
  color_t video[kMaxWidth * kMaxHeight];
  uint8_t frame[kFrameBytes];
  unsigned frameWidth = 0;
  unsigned frameHeight = 0;
  enum mPlatform platform = mPLATFORM_NONE;
  enum MgbaWasmSystem system = MGBA_WASM_SYSTEM_UNKNOWN;
  struct mAVStream stream;
};

MgbaWasmState gState;

void noopLogger(struct mLogger* logger, int category, enum mLogLevel level,
                const char* format, va_list args) {
  (void)logger;
  (void)category;
  (void)level;
  (void)format;
  (void)args;
}

struct mLogger gLogger;

// Project input bit order: A,B,SELECT,START,UP,DOWN,LEFT,RIGHT,L,R (bits 0..9).
// mGBA/Libretro button enum order: A,B,SELECT,START,RIGHT,LEFT,UP,DOWN,R,L.
uint32_t translateButtons(uint32_t mask, enum mPlatform platform) {
  uint32_t keys = 0;
  if (mask & (1u << 0)) keys |= 1u << GBA_KEY_A;
  if (mask & (1u << 1)) keys |= 1u << GBA_KEY_B;
  if (mask & (1u << 2)) keys |= 1u << GBA_KEY_SELECT;
  if (mask & (1u << 3)) keys |= 1u << GBA_KEY_START;
  if (mask & (1u << 4)) keys |= 1u << GBA_KEY_UP;
  if (mask & (1u << 5)) keys |= 1u << GBA_KEY_DOWN;
  if (mask & (1u << 6)) keys |= 1u << GBA_KEY_LEFT;
  if (mask & (1u << 7)) keys |= 1u << GBA_KEY_RIGHT;
  if (platform == mPLATFORM_GBA) {
    if (mask & (1u << 8)) keys |= 1u << GBA_KEY_L;
    if (mask & (1u << 9)) keys |= 1u << GBA_KEY_R;
  }
  return keys;
}

void appendBlipSamples(struct blip_t* left, struct blip_t* right) {
  if (!left || !right) return;
  int available = blip_samples_avail(left);
  if (available <= 0) return;
  size_t base = gState.audio.size();
  gState.audio.resize(base + static_cast<size_t>(available) * kAudioChannels);
  blip_read_samples(left, reinterpret_cast<short*>(&gState.audio[base]), available, 1);
  blip_read_samples(right, reinterpret_cast<short*>(&gState.audio[base + 1]), available, 1);
}

void postAudioBuffer(struct mAVStream* stream, struct blip_t* left, struct blip_t* right) {
  (void)stream;
  appendBlipSamples(left, right);
}

void captureVideoFrame() {
  if (!gState.core) return;
  unsigned width = 0;
  unsigned height = 0;
  gState.core->desiredVideoDimensions(gState.core, &width, &height);
  if (width == 0 || height == 0) return;
  if (width > kMaxWidth) width = kMaxWidth;
  if (height > kMaxHeight) height = kMaxHeight;
  for (unsigned y = 0; y < height; ++y) {
    const color_t* source = &gState.video[y * kMaxWidth];
    uint8_t* target = &gState.frame[y * width * 4];
    for (unsigned x = 0; x < width; ++x) {
      const uint32_t color = source[x];
      target[x * 4 + 0] = static_cast<uint8_t>((color >> 0) & 0xff);
      target[x * 4 + 1] = static_cast<uint8_t>((color >> 8) & 0xff);
      target[x * 4 + 2] = static_cast<uint8_t>((color >> 16) & 0xff);
      target[x * 4 + 3] = 0xff;
    }
  }
  gState.frameWidth = width;
  gState.frameHeight = height;
}

void refreshBattery() {
  gState.battery.clear();
  if (!gState.core || !gState.loaded) return;
  void* sram = nullptr;
  size_t size = gState.core->savedataClone(gState.core, &sram);
  if (size > 0 && sram) {
    const uint8_t* bytes = static_cast<const uint8_t*>(sram);
    gState.battery.assign(bytes, bytes + size);
  }
  if (sram) free(sram);
}

void unloadGame() {
  if (gState.core) {
    mCoreConfigDeinit(&gState.core->config);
    gState.core->deinit(gState.core);
    gState.core = nullptr;
  }
  gState.loaded = false;
  gState.rom.clear();
  gState.audio.clear();
  gState.state.clear();
  gState.battery.clear();
  gState.frameWidth = 0;
  gState.frameHeight = 0;
  gState.platform = mPLATFORM_NONE;
  gState.system = MGBA_WASM_SYSTEM_UNKNOWN;
  memset(gState.frame, 0, sizeof(gState.frame));
  memset(gState.video, 0, sizeof(gState.video));
}

bool applyBios() {
  if (gState.bios.empty() || !gState.core) return true;
  struct VFile* vf = VFileFromConstMemory(gState.bios.data(), gState.bios.size());
  if (!vf) return false;
  if (!gState.core->loadBIOS(gState.core, vf, 0)) {
    vf->close(vf);
    return false;
  }
  return true;
}

bool parseCheatEntries(const uint8_t* data, size_t length,
                       std::vector<CheatEntry>* out) {
  size_t offset = 0;
  while (offset < length) {
    if (length - offset < 3) return false;
    const uint8_t enabled = data[offset];
    if (enabled > 1) return false;
    const uint16_t lineLength = static_cast<uint16_t>(data[offset + 1]) |
        (static_cast<uint16_t>(data[offset + 2]) << 8);
    offset += 3;
    if (lineLength == 0 || lineLength > length - offset) return false;
    CheatEntry entry;
    entry.enabled = enabled != 0;
    std::string current;
    for (uint16_t i = 0; i < lineLength; ++i) {
      const char c = static_cast<char>(data[offset + i]);
      if (c == '\0') return false;
      if (c == '\n' || c == '\r') {
        if (!current.empty()) {
          entry.lines.push_back(current);
          current.clear();
        }
      } else {
        current.push_back(c);
      }
    }
    if (!current.empty()) entry.lines.push_back(current);
    offset += lineLength;
    if (entry.lines.empty()) return false;
    out->push_back(entry);
  }
  return true;
}

}  // namespace

extern "C" {

void mgba_wasm_init(void) {
  unloadGame();
  gState.bios.clear();
  gLogger.log = noopLogger;
  mLogSetDefaultLogger(&gLogger);
  gState.initialized = true;
}

int mgba_wasm_load_bios(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!data || length == 0) return MGBA_WASM_ERR_INVALID_ARGUMENT;
  gState.bios.assign(data, data + length);
  if (gState.loaded) {
    if (!applyBios()) return MGBA_WASM_ERR_BIOS_LOAD_FAILED;
    gState.core->reset(gState.core);
  }
  return MGBA_WASM_OK;
}

int mgba_wasm_load_rom(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!data || length == 0 || length > kMaxRomBytes) return MGBA_WASM_ERR_INVALID_ROM;

  unloadGame();
  gState.rom.assign(data, data + length);
  struct VFile* romVf = VFileFromMemory(gState.rom.data(), gState.rom.size());
  if (!romVf) {
    gState.rom.clear();
    return MGBA_WASM_ERR_ROM_LOAD_FAILED;
  }

  struct mCore* core = mCoreFindVF(romVf);
  if (!core) {
    romVf->close(romVf);
    gState.rom.clear();
    return MGBA_WASM_ERR_INVALID_ROM;
  }
  gState.core = core;
  mCoreInitConfig(core, nullptr);
  if (!core->init(core)) {
    mCoreConfigDeinit(&core->config);
    core->deinit(core);
    gState.core = nullptr;
    gState.rom.clear();
    return MGBA_WASM_ERR_ROM_LOAD_FAILED;
  }

  gState.platform = core->platform(core);

  struct mCoreOptions opts;
  memset(&opts, 0, sizeof(opts));
  opts.useBios = !gState.bios.empty();
  opts.skipBios = true;
  opts.volume = 0x100;
  opts.sampleRate = kSampleRate;
  opts.frameskip = 0;
  mCoreConfigSetDefaultValue(&core->config, "idleOptimization", "detect");
  mCoreConfigLoadDefaults(&core->config, &opts);
  mCoreLoadConfig(core);

  core->setVideoBuffer(core, gState.video, kMaxWidth);

  if (gState.platform == mPLATFORM_GBA) {
    core->setAudioBufferSize(core, kGbaAudioBufferSamples);
    } else {
    memset(&gState.stream, 0, sizeof(gState.stream));
    gState.stream.postAudioBuffer = postAudioBuffer;
    core->setAVStream(core, &gState.stream);
    core->setAudioBufferSize(core, kGbAudioBufferSamples);
  }
  if (gState.platform == mPLATFORM_GBA) {
    blip_set_rates(core->getAudioChannel(core, 0), core->frequency(core), kSampleRate);
    blip_set_rates(core->getAudioChannel(core, 1), core->frequency(core), kSampleRate);
    }

  if (!core->loadROM(core, romVf)) {
    // loadROM may fail before mGBA takes ownership of VFile; deinit first, then release the container.
    mCoreConfigDeinit(&core->config);
    core->deinit(core);
    gState.core = nullptr;
    gState.rom.clear();
    return MGBA_WASM_ERR_ROM_LOAD_FAILED;
  }

  if (!applyBios()) {
    unloadGame();
    return MGBA_WASM_ERR_BIOS_LOAD_FAILED;
  }

  core->reset(core);

  if (gState.platform == mPLATFORM_GBA) {
    gState.system = MGBA_WASM_SYSTEM_GBA;
  } else {
    const bool isGbc = gState.rom.size() > 0x143 &&
        (gState.rom[0x143] & 0x80u) != 0;
    gState.system = isGbc ? MGBA_WASM_SYSTEM_GBC : MGBA_WASM_SYSTEM_GB;
  }
  gState.loaded = true;
  gState.frameWidth = 0;
  gState.frameHeight = 0;
  gState.audio.clear();
  refreshBattery();
  return MGBA_WASM_OK;
}

int mgba_wasm_reset(void) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  gState.core->reset(gState.core);
  gState.audio.clear();
  refreshBattery();
  return MGBA_WASM_OK;
}

void mgba_wasm_set_player_buttons(unsigned port, uint32_t mask) {
  if (port != 0 || !gState.core || !gState.loaded) return;
  gState.core->setKeys(gState.core, translateButtons(mask & 0x3ffu, gState.platform));
}

int mgba_wasm_run_frame(void) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  gState.audio.clear();
  gState.core->runFrame(gState.core);
  captureVideoFrame();
  if (gState.platform == mPLATFORM_GBA) {
    appendBlipSamples(gState.core->getAudioChannel(gState.core, 0),
                      gState.core->getAudioChannel(gState.core, 1));
  }
  return MGBA_WASM_OK;
}

uint32_t mgba_wasm_framebuffer_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.frame));
}

uint32_t mgba_wasm_framebuffer_len(void) {
  return static_cast<uint32_t>(gState.frameWidth * gState.frameHeight * 4);
}

uint32_t mgba_wasm_framebuffer_width(void) { return gState.frameWidth; }

uint32_t mgba_wasm_framebuffer_height(void) { return gState.frameHeight; }

uint32_t mgba_wasm_audio_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio.data()));
}

uint32_t mgba_wasm_audio_len(void) {
  return static_cast<uint32_t>(gState.audio.size());
}

uint32_t mgba_wasm_audio_sample_rate(void) { return kSampleRate; }

uint32_t mgba_wasm_audio_channels(void) { return kAudioChannels; }

int mgba_wasm_system_type(void) {
  if (!gState.loaded) return MGBA_WASM_SYSTEM_UNKNOWN;
  return static_cast<int>(gState.system);
}

int mgba_wasm_capture_state(void) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  gState.state.clear();
  struct VFile* vf = VFileMemChunk(nullptr, 0);
  if (!vf) return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  const int flags = SAVESTATE_SAVEDATA | SAVESTATE_RTC;
  if (!mCoreSaveStateNamed(gState.core, vf, flags)) {
    vf->close(vf);
    return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  }
  const ssize_t size = vf->size(vf);
  if (size <= 0) {
    vf->close(vf);
    return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  }
  gState.state.resize(static_cast<size_t>(size));
  vf->seek(vf, 0, SEEK_SET);
  const ssize_t read = vf->read(vf, gState.state.data(), gState.state.size());
  vf->close(vf);
  if (read != size) {
    gState.state.clear();
    return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  }
  return MGBA_WASM_OK;
}

uint32_t mgba_wasm_state_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.state.data()));
}

uint32_t mgba_wasm_state_len(void) {
  return static_cast<uint32_t>(gState.state.size());
}

int mgba_wasm_restore_state(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return MGBA_WASM_ERR_STATE_RESTORE_FAILED;
  struct VFile* vf = VFileFromConstMemory(data, length);
  if (!vf) return MGBA_WASM_ERR_STATE_RESTORE_FAILED;
  const bool success = mCoreLoadStateNamed(gState.core, vf, SAVESTATE_RTC);
  vf->close(vf);
  if (!success) return MGBA_WASM_ERR_STATE_RESTORE_FAILED;
  gState.audio.clear();
  refreshBattery();
  return MGBA_WASM_OK;
}

uint32_t mgba_wasm_battery_ptr(void) {
  refreshBattery();
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.battery.data()));
}

uint32_t mgba_wasm_battery_len(void) {
  return static_cast<uint32_t>(gState.battery.size());
}

int mgba_wasm_load_battery(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return MGBA_WASM_ERR_BATTERY_RESTORE_FAILED;
  refreshBattery();
  if (gState.battery.empty() || length != gState.battery.size()) {
    return MGBA_WASM_ERR_BATTERY_RESTORE_FAILED;
  }
  if (!gState.core->savedataRestore(gState.core, data, length, true)) {
    return MGBA_WASM_ERR_BATTERY_RESTORE_FAILED;
  }
  refreshBattery();
  return MGBA_WASM_OK;
}

uint32_t mgba_wasm_cheat_abi_version(void) {
  return kCheatAbiVersion;
}

int mgba_wasm_cheats_apply(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return MGBA_WASM_ERR_CHEAT_APPLY_FAILED;

  std::vector<CheatEntry> entries;
  if (!parseCheatEntries(data, length, &entries)) {
    return MGBA_WASM_ERR_CHEAT_APPLY_FAILED;
  }

  struct mCheatDevice* device = gState.core->cheatDevice(gState.core);
  if (!device) return MGBA_WASM_ERR_CHEAT_UNAVAILABLE;

  std::vector<struct mCheatSet*> built;
  bool ok = true;
  for (const CheatEntry& entry : entries) {
    struct mCheatSet* set = device->createSet(device, nullptr);
    if (!set) {
      ok = false;
      break;
    }
    set->enabled = entry.enabled;
    for (const std::string& line : entry.lines) {
      if (!set->addLine(set, line.c_str(), 0)) {
        ok = false;
        break;
      }
    }
    built.push_back(set);
    if (!ok) break;
  }

  if (!ok) {
    for (struct mCheatSet* set : built) {
      if (set) {
        set->deinit(set);
      }
    }
    return MGBA_WASM_ERR_CHEAT_APPLY_FAILED;
  }

  mCheatDeviceClear(device);
  for (struct mCheatSet* set : built) {
    mCheatAddSet(device, set);
    if (set->refresh) {
      set->refresh(set, device);
    }
  }
  return MGBA_WASM_OK;
}

void mgba_wasm_cheats_clear(void) {
  if (!gState.initialized || !gState.core || !gState.loaded) return;
  struct mCheatDevice* device = gState.core->cheatDevice(gState.core);
  if (device) {
    mCheatDeviceClear(device);
  }
}

void mgba_wasm_dispose(void) {
  unloadGame();
  gState.bios.clear();
  gState.initialized = false;
}

}  // extern "C"

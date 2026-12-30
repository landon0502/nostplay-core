// Minimal WASM host ABI for mGBA.
// Calls mGBA public core API directly: in-memory ROM loading, frame stepping, RGB565 framebuffer, input,
// audio, snapshots, battery saves, BIOS injection and cheats. No DOM, filesystem, threads or STL.

extern "C" {
#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>
#include <string.h>
#include <stdlib.h>
}

#include <mgba-util/audio-buffer.h>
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
constexpr unsigned kSampleRate = 32768;
constexpr unsigned kAudioChannels = 2;
constexpr size_t kMaxRomBytes = 64u * 1024u * 1024u;
constexpr uint32_t kCheatAbiVersion = 1;

struct MgbaWasmState {
  bool initialized = false;
  bool loaded = false;
  struct mCore* core = nullptr;
  uint8_t* rom = nullptr;
  size_t romSize = 0;
  size_t romCapacity = 0;
  uint8_t* bios = nullptr;
  size_t biosSize = 0;
  size_t biosCapacity = 0;
  int16_t* audio = nullptr;
  size_t audioSize = 0;
  size_t audioCapacity = 0;
  uint8_t* state = nullptr;
  size_t stateSize = 0;
  size_t stateCapacity = 0;
  uint8_t* battery = nullptr;
  size_t batterySize = 0;
  size_t batteryCapacity = 0;
  struct {
    uint32_t videoUpdated;
    uint32_t frameWidth;
    uint32_t frameHeight;
    uint32_t framePointer;
    uint32_t frameLength;
    uint32_t audioPointer;
    uint32_t audioLength;
    uint32_t audioSampleRate;
  } meta;
  mColor video[kMaxWidth * kMaxHeight];
  uint32_t audioSampleRate = kSampleRate;
  unsigned frameWidth = 0;
  unsigned frameHeight = 0;
  bool videoEnabled = true;
  bool audioEnabled = true;
  uint32_t videoUpdated = 0;
  uint32_t lastKeyMask = 0xffffffffu;
  enum mPlatform lastKeyPlatform = mPLATFORM_NONE;
  enum mPlatform platform = mPLATFORM_NONE;
  enum MgbaWasmSystem system = MGBA_WASM_SYSTEM_UNKNOWN;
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

bool ensureBuffer(uint8_t** buffer, size_t* capacity, size_t required) {
  if (required == 0) return true;
  if (*capacity >= required && *buffer) return true;
  size_t next = *capacity ? *capacity : 1024;
  while (next < required) next *= 2;
  uint8_t* resized = static_cast<uint8_t*>(realloc(*buffer, next));
  if (!resized) return false;
  *buffer = resized;
  *capacity = next;
  return true;
}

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

void drainCoreAudio(struct mAudioBuffer* buffer) {
  if (!buffer || !gState.audioEnabled) return;
  const size_t available = mAudioBufferAvailable(buffer);
  if (available == 0) return;
  const size_t samples = available * kAudioChannels;
  if (!ensureBuffer(
          reinterpret_cast<uint8_t**>(&gState.audio),
          &gState.audioCapacity,
          (gState.audioSize + samples) * sizeof(int16_t))) {
    mAudioBufferClear(buffer);
    return;
  }
  const size_t read = mAudioBufferRead(buffer, &gState.audio[gState.audioSize], available);
  gState.audioSize += read * kAudioChannels;
}

void captureVideoFrame() {
  if (!gState.core) return;
  unsigned width = 0;
  unsigned height = 0;
  gState.core->currentVideoSize(gState.core, &width, &height);
  if (width == 0 || height == 0) return;
  if (width > kMaxWidth) width = kMaxWidth;
  if (height > kMaxHeight) height = kMaxHeight;
  // 输出缓冲直接交给 mGBA 软渲染器写入，这里只更新尺寸供 JS 零拷贝上传。
  gState.frameWidth = width;
  gState.frameHeight = height;
}

void refreshBattery() {
  gState.batterySize = 0;
  if (!gState.core || !gState.loaded) return;
  void* sram = nullptr;
  size_t size = gState.core->savedataClone(gState.core, &sram);
  if (size > 0 && sram) {
    if (ensureBuffer(&gState.battery, &gState.batteryCapacity, size)) {
      memcpy(gState.battery, sram, size);
      gState.batterySize = size;
    }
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
  gState.romSize = 0;
  gState.audioSize = 0;
  gState.stateSize = 0;
  gState.batterySize = 0;
  gState.frameWidth = 0;
  gState.frameHeight = 0;
  gState.platform = mPLATFORM_NONE;
  gState.system = MGBA_WASM_SYSTEM_UNKNOWN;
  gState.videoUpdated = 0;
  gState.lastKeyMask = 0xffffffffu;
  gState.lastKeyPlatform = mPLATFORM_NONE;
  memset(gState.video, 0, sizeof(gState.video));
}

bool applyBios() {
  if (gState.biosSize == 0 || !gState.core) return true;
  struct VFile* vf = VFileFromConstMemory(gState.bios, gState.biosSize);
  if (!vf) return false;
  if (!gState.core->loadBIOS(gState.core, vf, 0)) {
    vf->close(vf);
    return false;
  }
  return true;
}

bool addCheatEntry(struct mCheatDevice* device, bool enabled, const uint8_t* data, size_t length,
                   struct mCheatSet** outSet) {
  if (length == 0) return false;
  struct mCheatSet* set = device->createSet(device, nullptr);
  if (!set) return false;
  set->enabled = enabled;
  char line[1024];
  size_t lineLength = 0;
  for (size_t i = 0; i <= length; ++i) {
    const char c = i < length ? static_cast<char>(data[i]) : '\n';
    if (c == '\0') {
      set->deinit(set);
      return false;
    }
    if (c == '\n' || c == '\r') {
      if (lineLength > 0) {
        line[lineLength] = '\0';
        if (!set->addLine(set, line, 0)) {
          set->deinit(set);
          return false;
        }
        lineLength = 0;
      }
      continue;
    }
    if (lineLength + 1 >= sizeof(line)) {
      set->deinit(set);
      return false;
    }
    line[lineLength++] = c;
  }
  *outSet = set;
  return true;
}

}  // namespace

extern "C" {

void mgba_wasm_init(void) {
  unloadGame();
  gState.biosSize = 0;
  gState.videoEnabled = true;
  gState.audioEnabled = true;
  gState.videoUpdated = 0;
  gLogger.log = noopLogger;
  mLogSetDefaultLogger(&gLogger);
  gState.initialized = true;
}

int mgba_wasm_load_bios(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!data || length == 0) return MGBA_WASM_ERR_INVALID_ARGUMENT;
  if (!ensureBuffer(&gState.bios, &gState.biosCapacity, length)) return MGBA_WASM_ERR_BIOS_LOAD_FAILED;
  memcpy(gState.bios, data, length);
  gState.biosSize = length;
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
  if (!ensureBuffer(&gState.rom, &gState.romCapacity, length)) return MGBA_WASM_ERR_ROM_LOAD_FAILED;
  memcpy(gState.rom, data, length);
  gState.romSize = length;
  struct VFile* romVf = VFileFromMemory(gState.rom, gState.romSize);
  if (!romVf) {
    gState.romSize = 0;
    return MGBA_WASM_ERR_ROM_LOAD_FAILED;
  }

  struct mCore* core = mCoreFindVF(romVf);
  if (!core) {
    romVf->close(romVf);
    gState.romSize = 0;
    return MGBA_WASM_ERR_INVALID_ROM;
  }
  gState.core = core;
  mCoreInitConfig(core, nullptr);
  if (!core->init(core)) {
    mCoreConfigDeinit(&core->config);
    core->deinit(core);
    gState.core = nullptr;
    gState.romSize = 0;
    return MGBA_WASM_ERR_ROM_LOAD_FAILED;
  }

  gState.platform = core->platform(core);

  struct mCoreOptions opts;
  memset(&opts, 0, sizeof(opts));
  opts.useBios = gState.biosSize > 0;
  opts.skipBios = true;
  opts.volume = 0x100;
  opts.sampleRate = kSampleRate;
  opts.frameskip = 0;
  mCoreConfigSetDefaultValue(&core->config, "idleOptimization", "detect");
  mCoreConfigLoadDefaults(&core->config, &opts);
  mCoreLoadConfig(core);

  const size_t videoStride = gState.platform == mPLATFORM_GBA ? 240u : 160u;
  core->setVideoBuffer(core, gState.video, videoStride);
  if (core->audioSampleRate) {
    gState.audioSampleRate = core->audioSampleRate(core);
  }

  if (!core->loadROM(core, romVf)) {
    mCoreConfigDeinit(&core->config);
    core->deinit(core);
    gState.core = nullptr;
    gState.romSize = 0;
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
    const bool isGbc = gState.romSize > 0x143 &&
        (gState.rom[0x143] & 0x80u) != 0;
    gState.system = isGbc ? MGBA_WASM_SYSTEM_GBC : MGBA_WASM_SYSTEM_GB;
  }
  gState.loaded = true;
  gState.videoUpdated = 0;
  gState.frameWidth = 0;
  gState.frameHeight = 0;
  gState.audioSize = 0;
  if (core->audioSampleRate) {
    gState.audioSampleRate = core->audioSampleRate(core);
  }
  if (core->getAudioBuffer) {
    struct mAudioBuffer* audio = core->getAudioBuffer(core);
    if (audio) mAudioBufferClear(audio);
  }
  refreshBattery();
  return MGBA_WASM_OK;
}

int mgba_wasm_reset(void) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  gState.core->reset(gState.core);
  gState.audioSize = 0;
  if (gState.core->getAudioBuffer) {
    struct mAudioBuffer* audio = gState.core->getAudioBuffer(gState.core);
    if (audio) mAudioBufferClear(audio);
  }
  gState.lastKeyMask = 0xffffffffu;
  gState.lastKeyPlatform = mPLATFORM_NONE;
  refreshBattery();
  return MGBA_WASM_OK;
}

void mgba_wasm_set_player_buttons(unsigned port, uint32_t mask) {
  if (port != 0 || !gState.core || !gState.loaded) return;
  const uint32_t normalized = mask & 0x3ffu;
  if (normalized == gState.lastKeyMask && gState.platform == gState.lastKeyPlatform) return;
  gState.lastKeyMask = normalized;
  gState.lastKeyPlatform = gState.platform;
  gState.core->setKeys(gState.core, translateButtons(normalized, gState.platform));
}

int mgba_wasm_run_frame(void) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  gState.videoUpdated = 0;
  gState.audioSize = 0;
  gState.core->runFrame(gState.core);
  if (gState.videoEnabled) {
    captureVideoFrame();
    gState.videoUpdated = 1;
  }
  if (gState.core->getAudioBuffer) {
    struct mAudioBuffer* audio = gState.core->getAudioBuffer(gState.core);
    if (gState.audioEnabled) {
      drainCoreAudio(audio);
    } else if (audio) {
      mAudioBufferClear(audio);
    }
  }
  if (gState.core->audioSampleRate) {
    gState.audioSampleRate = gState.core->audioSampleRate(gState.core);
  }
  return MGBA_WASM_OK;
}

void mgba_wasm_set_video_enabled(int enabled) {
  gState.videoEnabled = enabled != 0;
}

void mgba_wasm_set_audio_enabled(int enabled) {
  gState.audioEnabled = enabled != 0;
  if (!gState.audioEnabled) {
    gState.audioSize = 0;
    if (gState.core && gState.core->getAudioBuffer) {
      struct mAudioBuffer* audio = gState.core->getAudioBuffer(gState.core);
      if (audio) mAudioBufferClear(audio);
    }
  }
}

uint32_t mgba_wasm_video_updated(void) { return gState.videoUpdated; }

uint32_t mgba_wasm_framebuffer_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.video));
}

uint32_t mgba_wasm_framebuffer_len(void) {
  return static_cast<uint32_t>(gState.frameWidth * gState.frameHeight * sizeof(mColor));
}

uint32_t mgba_wasm_framebuffer_width(void) { return gState.frameWidth; }

uint32_t mgba_wasm_framebuffer_height(void) { return gState.frameHeight; }

uint32_t mgba_wasm_audio_buffer(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio));
}

uint32_t mgba_wasm_audio_ptr(void) {
  return mgba_wasm_audio_buffer();
}

uint32_t mgba_wasm_audio_len(void) {
  return static_cast<uint32_t>(gState.audioSize);
}

uint32_t mgba_wasm_audio_sample_rate(void) { return gState.audioSampleRate; }

uint32_t mgba_wasm_audio_channels(void) { return kAudioChannels; }

int mgba_wasm_system_type(void) {
  if (!gState.loaded) return MGBA_WASM_SYSTEM_UNKNOWN;
  return static_cast<int>(gState.system);
}

int mgba_wasm_capture_state(void) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  gState.stateSize = 0;
  struct VFile* vf = VFileMemChunk(nullptr, 0);
  if (!vf) return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  const int flags = SAVESTATE_SAVEDATA | SAVESTATE_RTC;
  if (!mCoreSaveStateNamed(gState.core, vf, flags)) {
    vf->close(vf);
    return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  }
  const ssize_t size = vf->size(vf);
  if (size <= 0 || !ensureBuffer(&gState.state, &gState.stateCapacity, static_cast<size_t>(size))) {
    vf->close(vf);
    return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  }
  vf->seek(vf, 0, SEEK_SET);
  const ssize_t read = vf->read(vf, gState.state, static_cast<size_t>(size));
  vf->close(vf);
  if (read != size) return MGBA_WASM_ERR_STATE_UNAVAILABLE;
  gState.stateSize = static_cast<size_t>(size);
  return MGBA_WASM_OK;
}

uint32_t mgba_wasm_state_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.state));
}

uint32_t mgba_wasm_state_len(void) {
  return static_cast<uint32_t>(gState.stateSize);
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
  gState.audioSize = 0;
  if (gState.core->getAudioBuffer) {
    struct mAudioBuffer* audio = gState.core->getAudioBuffer(gState.core);
    if (audio) mAudioBufferClear(audio);
  }
  gState.lastKeyMask = 0xffffffffu;
  gState.lastKeyPlatform = mPLATFORM_NONE;
  captureVideoFrame();
  gState.videoUpdated = 1;
  refreshBattery();
  return MGBA_WASM_OK;
}

uint32_t mgba_wasm_battery_ptr(void) {
  refreshBattery();
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.battery));
}

uint32_t mgba_wasm_battery_len(void) {
  return static_cast<uint32_t>(gState.batterySize);
}

int mgba_wasm_load_battery(const uint8_t* data, size_t length) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return MGBA_WASM_ERR_BATTERY_RESTORE_FAILED;
  refreshBattery();
  if (gState.batterySize == 0 || length != gState.batterySize) {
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

  struct mCheatDevice* device = gState.core->cheatDevice(gState.core);
  if (!device) return MGBA_WASM_ERR_CHEAT_UNAVAILABLE;

  size_t capacity = 16;
  size_t count = 0;
  struct mCheatSet** built = static_cast<struct mCheatSet**>(malloc(sizeof(*built) * capacity));
  if (!built) return MGBA_WASM_ERR_CHEAT_APPLY_FAILED;

  size_t offset = 0;
  bool ok = true;
  while (offset < length) {
    if (length - offset < 3) {
      ok = false;
      break;
    }
    const uint16_t lineLength = static_cast<uint16_t>(data[offset + 1]) |
        (static_cast<uint16_t>(data[offset + 2]) << 8);
    offset += 3;
    if (lineLength == 0 || lineLength > length - offset) {
      ok = false;
      break;
    }
    if (count == capacity) {
      capacity *= 2;
      struct mCheatSet** resized = static_cast<struct mCheatSet**>(realloc(built, sizeof(*built) * capacity));
      if (!resized) {
        ok = false;
        break;
      }
      built = resized;
    }
    struct mCheatSet* set = nullptr;
    if (!addCheatEntry(device, data[offset - 3] != 0, data + offset, lineLength, &set)) {
      ok = false;
      break;
    }
    built[count++] = set;
    offset += lineLength;
  }

  if (!ok || count == 0) {
    for (size_t i = 0; i < count; ++i) {
      if (built[i]) built[i]->deinit(built[i]);
    }
    free(built);
    return MGBA_WASM_ERR_CHEAT_APPLY_FAILED;
  }

  mCheatDeviceClear(device);
  for (size_t i = 0; i < count; ++i) {
    struct mCheatSet* set = built[i];
    mCheatAddSet(device, set);
    if (set->refresh) set->refresh(set, device);
  }
  free(built);
  return MGBA_WASM_OK;
}

void mgba_wasm_cheats_clear(void) {
  if (!gState.initialized || !gState.core || !gState.loaded) return;
  struct mCheatDevice* device = gState.core->cheatDevice(gState.core);
  if (device) mCheatDeviceClear(device);
}

uint32_t mgba_wasm_meta_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(&gState.meta));
}

int mgba_wasm_step(uint32_t inputMask) {
  if (!gState.initialized) return MGBA_WASM_ERR_NOT_INITIALIZED;
  if (!gState.core || !gState.loaded) return MGBA_WASM_ERR_NOT_LOADED;
  mgba_wasm_set_player_buttons(0, inputMask & 0x3ffu);
  const int status = mgba_wasm_run_frame();
  if (status != MGBA_WASM_OK) return status;
  gState.meta.videoUpdated = gState.videoUpdated;
  gState.meta.frameWidth = gState.videoUpdated ? gState.frameWidth : 0;
  gState.meta.frameHeight = gState.videoUpdated ? gState.frameHeight : 0;
  gState.meta.framePointer = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.video));
  gState.meta.frameLength = gState.videoUpdated
      ? gState.frameWidth * gState.frameHeight * sizeof(mColor)
      : 0;
  gState.meta.audioPointer = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio));
  gState.meta.audioLength = gState.audioSize;
  gState.meta.audioSampleRate = gState.audioSampleRate;
  return MGBA_WASM_OK;
}

void mgba_wasm_dispose(void) {
  unloadGame();
  gState.biosSize = 0;
  free(gState.rom); gState.rom = nullptr; gState.romCapacity = 0;
  free(gState.bios); gState.bios = nullptr; gState.biosCapacity = 0;
  free(gState.audio); gState.audio = nullptr; gState.audioCapacity = 0;
  free(gState.state); gState.state = nullptr; gState.stateCapacity = 0;
  free(gState.battery); gState.battery = nullptr; gState.batteryCapacity = 0;
  gState.initialized = false;
}

void _initialize(void) {
  extern void __wasm_call_ctors(void);
  __wasm_call_ctors();
}

}  // extern "C"

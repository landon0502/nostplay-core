// Minimal WASM host ABI for melonDS.
// Calls melonDS core library directly: in-memory ROM loading, frame stepping, dual-screen RGBA framebuffer, input,
// touch, audio, snapshots, battery saves, BIOS/Firmware, time and AR cheats.
// No DOM, filesystem or threads; the page or mini-game provides the WASM host.

#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>
#include <string.h>
#include <stdlib.h>

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

#include "Args.h"
#include "NDS.h"
#include "NDSCart.h"
#include "SPU.h"
#include "Savestate.h"
#include "AREngine.h"
#include "GPU.h"
#include "GPU3D_Soft.h"
#include "SPI_Firmware.h"
#include "MemConstants.h"
#include "Platform.h"

extern "C" {

enum NdsWasmStatus {
  NDS_WASM_OK = 0,
  NDS_WASM_ERR_NOT_INITIALIZED = 1,
  NDS_WASM_ERR_INVALID_ROM = 2,
  NDS_WASM_ERR_ROM_LOAD_FAILED = 3,
  NDS_WASM_ERR_FRAME_FAILED = 4,
  NDS_WASM_ERR_STATE_UNAVAILABLE = 5,
  NDS_WASM_ERR_STATE_RESTORE_FAILED = 6,
  NDS_WASM_ERR_BATTERY_RESTORE_FAILED = 7,
  NDS_WASM_ERR_RESET_FAILED = 8,
  NDS_WASM_ERR_INVALID_ARGUMENT = 9,
  NDS_WASM_ERR_BIOS_LOAD_FAILED = 10,
  NDS_WASM_ERR_NOT_LOADED = 11,
  NDS_WASM_ERR_CHEAT_UNAVAILABLE = 12,
  NDS_WASM_ERR_CHEAT_APPLY_FAILED = 13,
};

enum NdsWasmSystem {
  NDS_WASM_SYSTEM_UNKNOWN = 0,
  NDS_WASM_SYSTEM_NDS = 1,
};

}  // extern "C"

// ---------------------------------------------------------------------------
// Minimal single-threaded melonDS Platform implementation
// ---------------------------------------------------------------------------

namespace melonDS
{
namespace Platform
{

struct FileHandle {
    int unused;
};

struct Thread {
    int unused;
};

struct Semaphore {
    int unused;
};

struct Mutex {
    int unused;
};

struct AACDecoder {
    int unused;
};

struct DynamicLibrary {
    int unused;
};

static FileHandle gDummyFile {};
static Semaphore gDummySemaphore {};
static Mutex gDummyMutex {};

void SignalStop(StopReason reason, void* userdata) {
    (void)reason;
    (void)userdata;
}

std::string GetLocalFilePath(const std::string& filename) {
    return filename;
}

FileHandle* OpenFile(const std::string& path, FileMode mode) {
    (void)path;
    (void)mode;
    return nullptr;
}

FileHandle* OpenLocalFile(const std::string& path, FileMode mode) {
    (void)path;
    (void)mode;
    return nullptr;
}

bool FileExists(const std::string& name) { (void)name; return false; }
bool LocalFileExists(const std::string& name) { (void)name; return false; }
bool CheckFileWritable(const std::string& filepath) { (void)filepath; return false; }
bool CheckLocalFileWritable(const std::string& name) { (void)name; return false; }
bool CloseFile(FileHandle* file) { (void)file; return false; }
bool IsEndOfFile(FileHandle* file) { (void)file; return true; }
bool FileReadLine(char* str, int count, FileHandle* file) {
    (void)str;
    (void)count;
    (void)file;
    return false;
}
u64 FilePosition(FileHandle* file) { (void)file; return 0; }
bool FileSeek(FileHandle* file, s64 offset, FileSeekOrigin origin) {
    (void)file;
    (void)offset;
    (void)origin;
    return false;
}
void FileRewind(FileHandle* file) { (void)file; }
u64 FileRead(void* data, u64 size, u64 count, FileHandle* file) {
    (void)data;
    (void)size;
    (void)count;
    (void)file;
    return 0;
}
bool FileFlush(FileHandle* file) { (void)file; return false; }
u64 FileWrite(const void* data, u64 size, u64 count, FileHandle* file) {
    (void)data;
    (void)size;
    (void)count;
    (void)file;
    return 0;
}
u64 FileWriteFormatted(FileHandle* file, const char* fmt, ...) {
    (void)file;
    (void)fmt;
    return 0;
}
u64 FileLength(FileHandle* file) { (void)file; return 0; }

void Log(LogLevel level, const char* fmt, ...) {
    (void)level;
    (void)fmt;
}

Thread* Thread_Create(std::function<void()> func) {
    // Single-threaded builds do not start a render thread; SoftRenderer defaults Threaded=false.
    (void)func;
    return nullptr;
}
void Thread_Free(Thread* thread) { (void)thread; }
void Thread_Wait(Thread* thread) { (void)thread; }

Semaphore* Semaphore_Create() { return &gDummySemaphore; }
void Semaphore_Free(Semaphore* sema) { (void)sema; }
void Semaphore_Reset(Semaphore* sema) { (void)sema; }
void Semaphore_Wait(Semaphore* sema) { (void)sema; }
bool Semaphore_TryWait(Semaphore* sema, int timeout_ms) {
    (void)sema;
    (void)timeout_ms;
    return false;
}
void Semaphore_Post(Semaphore* sema, int count) {
    (void)sema;
    (void)count;
}

Mutex* Mutex_Create() { return &gDummyMutex; }
void Mutex_Free(Mutex* mutex) { (void)mutex; }
void Mutex_Lock(Mutex* mutex) { (void)mutex; }
void Mutex_Unlock(Mutex* mutex) { (void)mutex; }
bool Mutex_TryLock(Mutex* mutex) { (void)mutex; return true; }

void Sleep(u64 usecs) { (void)usecs; }
u64 GetMSCount() { return 0; }
u64 GetUSCount() { return 0; }

void WriteNDSSave(const u8* savedata, u32 savelen, u32 writeoffset, u32 writelen, void* userdata) {
    (void)savedata;
    (void)savelen;
    (void)writeoffset;
    (void)writelen;
    (void)userdata;
}
void WriteGBASave(const u8* savedata, u32 savelen, u32 writeoffset, u32 writelen, void* userdata) {
    (void)savedata;
    (void)savelen;
    (void)writeoffset;
    (void)writelen;
    (void)userdata;
}
void WriteFirmware(const Firmware& firmware, u32 writeoffset, u32 writelen, void* userdata) {
    (void)firmware;
    (void)writeoffset;
    (void)writelen;
    (void)userdata;
}
void WriteDateTime(int year, int month, int day, int hour, int minute, int second, void* userdata) {
    (void)year;
    (void)month;
    (void)day;
    (void)hour;
    (void)minute;
    (void)second;
    (void)userdata;
}

void MP_Begin(void* userdata) { (void)userdata; }
void MP_End(void* userdata) { (void)userdata; }
int MP_SendPacket(u8* data, int len, u64 timestamp, void* userdata) {
    (void)data;
    (void)len;
    (void)timestamp;
    (void)userdata;
    return 0;
}
int MP_RecvPacket(u8* data, u64* timestamp, void* userdata) {
    (void)data;
    (void)timestamp;
    (void)userdata;
    return 0;
}
int MP_SendCmd(u8* data, int len, u64 timestamp, void* userdata) {
    (void)data;
    (void)len;
    (void)timestamp;
    (void)userdata;
    return 0;
}
int MP_SendReply(u8* data, int len, u64 timestamp, u16 aid, void* userdata) {
    (void)data;
    (void)len;
    (void)timestamp;
    (void)aid;
    (void)userdata;
    return 0;
}
int MP_SendAck(u8* data, int len, u64 timestamp, void* userdata) {
    (void)data;
    (void)len;
    (void)timestamp;
    (void)userdata;
    return 0;
}
int MP_RecvHostPacket(u8* data, u64* timestamp, void* userdata) {
    (void)data;
    (void)timestamp;
    (void)userdata;
    return 0;
}
u16 MP_RecvReplies(u8* data, u64 timestamp, u16 aidmask, void* userdata) {
    (void)data;
    (void)timestamp;
    (void)aidmask;
    (void)userdata;
    return 0;
}

int Net_SendPacket(u8* data, int len, void* userdata) {
    (void)data;
    (void)len;
    (void)userdata;
    return 0;
}
int Net_RecvPacket(u8* data, void* userdata) {
    (void)data;
    (void)userdata;
    return 0;
}

void Camera_Start(int num, void* userdata) { (void)num; (void)userdata; }
void Camera_Stop(int num, void* userdata) { (void)num; (void)userdata; }
void Camera_CaptureFrame(int num, u32* frame, int width, int height, bool yuv, void* userdata) {
    (void)num;
    (void)frame;
    (void)width;
    (void)height;
    (void)yuv;
    (void)userdata;
}

void Mic_Start(void* userdata) { (void)userdata; }
void Mic_Stop(void* userdata) { (void)userdata; }
int Mic_ReadInput(s16* data, int maxlength, void* userdata) {
    (void)data;
    (void)maxlength;
    (void)userdata;
    return 0;
}

AACDecoder* AAC_Init() { return nullptr; }
void AAC_DeInit(AACDecoder* dec) { (void)dec; }
bool AAC_Configure(AACDecoder* dec, int frequency, int channels) {
    (void)dec;
    (void)frequency;
    (void)channels;
    return false;
}
bool AAC_DecodeFrame(AACDecoder* dec, const void* input, int inputlen, void* output, int outputlen) {
    (void)dec;
    (void)input;
    (void)inputlen;
    (void)output;
    (void)outputlen;
    return false;
}

bool Addon_KeyDown(KeyType type, void* userdata) { (void)type; (void)userdata; return false; }
void Addon_RumbleStart(u32 len, void* userdata) { (void)len; (void)userdata; }
void Addon_RumbleStop(void* userdata) { (void)userdata; }
float Addon_MotionQuery(MotionQueryType type, void* userdata) {
    (void)type;
    (void)userdata;
    return 0.0f;
}

DynamicLibrary* DynamicLibrary_Load(const char* lib) { (void)lib; return nullptr; }
void DynamicLibrary_Unload(DynamicLibrary* lib) { (void)lib; }
void* DynamicLibrary_LoadFunction(DynamicLibrary* lib, const char* name) {
    (void)lib;
    (void)name;
    return nullptr;
}

}  // namespace Platform
}  // namespace melonDS

// ---------------------------------------------------------------------------
// Runtime state and ABI
// ---------------------------------------------------------------------------

namespace {

using namespace melonDS;

constexpr unsigned kScreenWidth = 256;
constexpr unsigned kScreenHeight = 192;
constexpr unsigned kFrameWidth = kScreenWidth;
constexpr unsigned kFrameHeight = kScreenHeight * 2;
constexpr unsigned kAudioSampleRate = 48000;
constexpr unsigned kAudioChannels = 2;
constexpr size_t kMaxRomBytes = 512u * 1024u * 1024u;
constexpr size_t kMaxSavestateBytes = 64u * 1024u * 1024u;
constexpr size_t kCheatEntryBytes = 8;
constexpr size_t kMaxCheatEntries = 256;
constexpr uint32_t kCheatAbiVersion = 1;

struct NdsWasmState {
  bool initialized = false;
  bool loaded = false;
  std::unique_ptr<NDS> nds;
  std::vector<uint8_t> bios9;
  std::vector<uint8_t> bios7;
  std::vector<uint8_t> firmware;
  bool datetimeSet = false;
  int year = 2000;
  int month = 1;
  int day = 1;
  int hour = 0;
  int minute = 0;
  int second = 0;
  uint32_t buttons = 0;
  bool touchPressed = false;
  int touchX = 0;
  int touchY = 0;
  bool lidClosed = false;
  uint8_t frame[kFrameWidth * kFrameHeight * 4];
  std::vector<int16_t> audio;
  std::vector<uint8_t> state;
};

NdsWasmState gState;

uint32_t translateButtons(uint32_t mask) {
  // Project bit order: A0 B1 SELECT2 START3 UP4 DOWN5 LEFT6 RIGHT7 L8 R9 X10 Y11
  // melonDS bit order: A0 B1 SELECT2 START3 RIGHT4 LEFT5 UP6 DOWN7 R8 L9 X10 Y11
  uint32_t out = 0;
  if (mask & (1u << 0)) out |= 1u << 0;
  if (mask & (1u << 1)) out |= 1u << 1;
  if (mask & (1u << 2)) out |= 1u << 2;
  if (mask & (1u << 3)) out |= 1u << 3;
  if (mask & (1u << 4)) out |= 1u << 6;
  if (mask & (1u << 5)) out |= 1u << 7;
  if (mask & (1u << 6)) out |= 1u << 5;
  if (mask & (1u << 7)) out |= 1u << 4;
  if (mask & (1u << 8)) out |= 1u << 9;
  if (mask & (1u << 9)) out |= 1u << 8;
  if (mask & (1u << 10)) out |= 1u << 10;
  if (mask & (1u << 11)) out |= 1u << 11;
  return out;
}

void applyDatetime() {
  if (!gState.nds || !gState.datetimeSet) return;
  gState.nds->RTC.SetDateTime(gState.year, gState.month, gState.day,
                              gState.hour, gState.minute, gState.second);
}

void captureVideo() {
  if (!gState.nds) return;
  GPU& gpu = gState.nds->GPU;
  const int front = gpu.FrontBuffer;
  for (unsigned screen = 0; screen < 2; ++screen) {
    const u32* source = gpu.Framebuffer[front][screen].get();
    uint8_t* target = gState.frame + screen * kScreenHeight * kScreenWidth * 4;
    if (!source) {
      memset(target, 0, kScreenHeight * kScreenWidth * 4);
      continue;
    }
    for (unsigned i = 0; i < kScreenWidth * kScreenHeight; ++i) {
      const u32 color = source[i];
      target[i * 4 + 0] = static_cast<uint8_t>((color >> 16) & 0xff);
      target[i * 4 + 1] = static_cast<uint8_t>((color >> 8) & 0xff);
      target[i * 4 + 2] = static_cast<uint8_t>(color & 0xff);
      target[i * 4 + 3] = static_cast<uint8_t>((color >> 24) & 0xff);
    }
  }
}

void captureAudio() {
  gState.audio.clear();
  if (!gState.nds) return;
  int samples = gState.nds->SPU.GetOutputSize();
  if (samples <= 0) return;
  if (samples > 16384) samples = 16384;
  gState.audio.resize(static_cast<size_t>(samples) * kAudioChannels);
  const int got = gState.nds->SPU.ReadOutput(gState.audio.data(), samples);
  if (got < samples) {
    gState.audio.resize(static_cast<size_t>(std::max(got, 0)) * kAudioChannels);
  }
}

void unloadGame() {
  gState.nds.reset();
  gState.loaded = false;
  gState.buttons = 0;
  gState.touchPressed = false;
  gState.touchX = 0;
  gState.touchY = 0;
  gState.lidClosed = false;
  gState.audio.clear();
  gState.state.clear();
  memset(gState.frame, 0, sizeof(gState.frame));
}

bool parseHexWord(const char*& p, u32* out) {
  while (*p && std::isspace(static_cast<unsigned char>(*p))) ++p;
  if (!*p) return false;
  u32 value = 0;
  int digits = 0;
  while (*p) {
    const unsigned char c = static_cast<unsigned char>(*p);
    int d;
    if (c >= '0' && c <= '9') d = c - '0';
    else if (c >= 'a' && c <= 'f') d = c - 'a' + 10;
    else if (c >= 'A' && c <= 'F') d = c - 'A' + 10;
    else break;
    value = (value << 4) | static_cast<u32>(d);
    ++digits;
    ++p;
  }
  if (digits == 0 || digits > 8) return false;
  *out = value;
  return true;
}

bool parseCheatCode(const uint8_t* data, uint16_t length, ARCode* out) {
  std::string text(reinterpret_cast<const char*>(data), length);
  const char* p = text.c_str();
  std::vector<u32> words;
  while (*p) {
    while (*p && std::isspace(static_cast<unsigned char>(*p))) ++p;
    if (!*p) break;
    if (*p == '#') {
      while (*p && *p != '\n') ++p;
      continue;
    }
    u32 a = 0;
    u32 b = 0;
    if (!parseHexWord(p, &a)) return false;
    while (*p && std::isspace(static_cast<unsigned char>(*p)) && *p != '\n') ++p;
    if (*p == '\n' || !*p) return false;
    if (!parseHexWord(p, &b)) return false;
    while (*p && *p != '\n' && !std::isspace(static_cast<unsigned char>(*p))) return false;
    words.push_back(a);
    words.push_back(b);
  }
  if (words.empty() || (words.size() & 1) != 0) return false;
  out->Parent = nullptr;
  out->Name.clear();
  out->Description.clear();
  out->Enabled = true;
  out->Code = std::move(words);
  return true;
}

bool parseCheatEntries(const uint8_t* data, size_t length, std::vector<ARCode>* out) {
  size_t offset = 0;
  while (offset < length) {
    if (length - offset < 3) return false;
    const uint8_t enabled = data[offset];
    if (enabled > 1) return false;
    const uint16_t lineLength = static_cast<uint16_t>(data[offset + 1]) |
        (static_cast<uint16_t>(data[offset + 2]) << 8);
    offset += 3;
    if (lineLength == 0 || lineLength > length - offset) return false;
    ARCode code;
    if (!parseCheatCode(data + offset, lineLength, &code)) return false;
    code.Enabled = enabled != 0;
    out->push_back(std::move(code));
    offset += lineLength;
  }
  return true;
}

}  // namespace

extern "C" {

void nds_wasm_init(void) {
  unloadGame();
  gState.bios9.clear();
  gState.bios7.clear();
  gState.firmware.clear();
  gState.datetimeSet = false;
  gState.initialized = true;
}

void nds_wasm_dispose(void) {
  unloadGame();
  gState.bios9.clear();
  gState.bios7.clear();
  gState.firmware.clear();
  gState.initialized = false;
}

int nds_wasm_load_bios(const uint8_t* arm9, size_t arm9Length,
                       const uint8_t* arm7, size_t arm7Length,
                       const uint8_t* firmware, size_t firmwareLength) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (gState.loaded) return NDS_WASM_ERR_BIOS_LOAD_FAILED;
  if (arm9 && arm9Length != ARM9BIOSSize) return NDS_WASM_ERR_INVALID_ARGUMENT;
  if (arm7 && arm7Length != ARM7BIOSSize) return NDS_WASM_ERR_INVALID_ARGUMENT;
  if (firmware && firmwareLength == 0) return NDS_WASM_ERR_INVALID_ARGUMENT;
  if (arm9 && arm9Length) gState.bios9.assign(arm9, arm9 + arm9Length);
  if (arm7 && arm7Length) gState.bios7.assign(arm7, arm7 + arm7Length);
  if (firmware && firmwareLength) gState.firmware.assign(firmware, firmware + firmwareLength);
  return NDS_WASM_OK;
}

int nds_wasm_set_datetime(int year, int month, int day, int hour, int minute, int second) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  gState.year = year;
  gState.month = month;
  gState.day = day;
  gState.hour = hour;
  gState.minute = minute;
  gState.second = second;
  gState.datetimeSet = true;
  applyDatetime();
  return NDS_WASM_OK;
}

int nds_wasm_load_rom(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!data || length == 0 || length > kMaxRomBytes) return NDS_WASM_ERR_INVALID_ROM;

  unloadGame();

  std::unique_ptr<u8[]> rom(new u8[length]);
  memcpy(rom.get(), data, length);

  NDSCart::NDSCartArgs cartArgs;
  auto cart = NDSCart::ParseROM(std::move(rom), static_cast<u32>(length), nullptr, std::move(cartArgs));
  if (!cart) return NDS_WASM_ERR_INVALID_ROM;

  NDSArgs args;
  args.JIT = std::nullopt;
  args.GDB = std::nullopt;
  args.BitDepth = AudioBitDepth::Auto;
  args.Interpolation = AudioInterpolation::None;
  args.OutputSampleRate = kAudioSampleRate;
  args.Renderer3D = std::make_unique<SoftRenderer>();
  if (!gState.bios9.empty()) {
    auto bios = std::make_unique<ARM9BIOSImage>();
    memcpy(bios->data(), gState.bios9.data(), ARM9BIOSSize);
    args.ARM9BIOS = std::move(bios);
  }
  if (!gState.bios7.empty()) {
    auto bios = std::make_unique<ARM7BIOSImage>();
    memcpy(bios->data(), gState.bios7.data(), ARM7BIOSSize);
    args.ARM7BIOS = std::move(bios);
  }
  if (!gState.firmware.empty()) {
    args.Firmware = Firmware(gState.firmware.data(), static_cast<u32>(gState.firmware.size()));
  }

  std::unique_ptr<NDS> nds;
  try {
    nds = std::make_unique<NDS>(std::move(args));
  } catch (...) {
    return NDS_WASM_ERR_ROM_LOAD_FAILED;
  }
  nds->Reset();
  nds->SetNDSCart(std::move(cart));
  nds->Reset();
  applyDatetime();
  nds->SetupDirectBoot("game.nds");
  nds->Start();

  gState.nds = std::move(nds);
  gState.loaded = true;
  memset(gState.frame, 0, sizeof(gState.frame));
  gState.audio.clear();
  return NDS_WASM_OK;
}

int nds_wasm_reset(void) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!gState.nds || !gState.loaded) return NDS_WASM_ERR_NOT_LOADED;
  gState.nds->Reset();
  applyDatetime();
  if (gState.nds->GetNDSCart()) {
    gState.nds->SetupDirectBoot("game.nds");
  }
  gState.nds->Start();
  gState.audio.clear();
  return NDS_WASM_OK;
}

void nds_wasm_set_player_buttons(uint32_t mask) {
  if (!gState.initialized) return;
  gState.buttons = mask & 0xfff;
}

void nds_wasm_set_touch(int32_t x, int32_t y, int32_t pressed) {
  if (!gState.initialized) return;
  gState.touchPressed = pressed != 0;
  if (x < 0) x = 0;
  if (x > static_cast<int32_t>(kScreenWidth - 1)) x = kScreenWidth - 1;
  if (y < 0) y = 0;
  if (y > static_cast<int32_t>(kScreenHeight - 1)) y = kScreenHeight - 1;
  gState.touchX = x;
  gState.touchY = y;
}

void nds_wasm_set_lid_closed(int32_t closed) {
  if (!gState.initialized) return;
  gState.lidClosed = closed != 0;
  if (gState.nds) gState.nds->SetLidClosed(gState.lidClosed);
}

int nds_wasm_run_frame(void) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!gState.nds || !gState.loaded) return NDS_WASM_ERR_NOT_LOADED;
  gState.nds->SetKeyMask(translateButtons(gState.buttons));
  if (gState.touchPressed) {
    gState.nds->TouchScreen(static_cast<u16>(gState.touchX), static_cast<u16>(gState.touchY));
  } else {
    gState.nds->ReleaseScreen();
  }
  gState.nds->RunFrame();
  captureVideo();
  captureAudio();
  return NDS_WASM_OK;
}

uint32_t nds_wasm_framebuffer_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.frame));
}

uint32_t nds_wasm_framebuffer_len(void) {
  return static_cast<uint32_t>(sizeof(gState.frame));
}

uint32_t nds_wasm_framebuffer_width(void) { return kFrameWidth; }
uint32_t nds_wasm_framebuffer_height(void) { return kFrameHeight; }

uint32_t nds_wasm_audio_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.audio.data()));
}

uint32_t nds_wasm_audio_len(void) {
  return static_cast<uint32_t>(gState.audio.size());
}

uint32_t nds_wasm_audio_sample_rate(void) { return kAudioSampleRate; }
uint32_t nds_wasm_audio_channels(void) { return kAudioChannels; }

int nds_wasm_system_type(void) {
  return gState.loaded ? NDS_WASM_SYSTEM_NDS : NDS_WASM_SYSTEM_UNKNOWN;
}

int nds_wasm_capture_state(void) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!gState.nds || !gState.loaded) return NDS_WASM_ERR_NOT_LOADED;
  gState.state.clear();
  Savestate state;
  if (state.Error) return NDS_WASM_ERR_STATE_UNAVAILABLE;
  gState.nds->DoSavestate(&state);
  if (state.Error) return NDS_WASM_ERR_STATE_UNAVAILABLE;
  const u32 length = state.Length();
  if (length == 0 || length > kMaxSavestateBytes) return NDS_WASM_ERR_STATE_UNAVAILABLE;
  const uint8_t* buffer = static_cast<const uint8_t*>(state.Buffer());
  gState.state.assign(buffer, buffer + length);
  return NDS_WASM_OK;
}

uint32_t nds_wasm_state_ptr(void) {
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.state.data()));
}

uint32_t nds_wasm_state_len(void) {
  return static_cast<uint32_t>(gState.state.size());
}

int nds_wasm_restore_state(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!gState.nds || !gState.loaded) return NDS_WASM_ERR_NOT_LOADED;
  if (!data || length == 0 || length > kMaxSavestateBytes) {
    return NDS_WASM_ERR_STATE_RESTORE_FAILED;
  }
  Savestate state(const_cast<uint8_t*>(data), static_cast<u32>(length), false);
  if (state.Error) return NDS_WASM_ERR_STATE_RESTORE_FAILED;
  if (!gState.nds->DoSavestate(&state) || state.Error) {
    return NDS_WASM_ERR_STATE_RESTORE_FAILED;
  }
  gState.audio.clear();
  return NDS_WASM_OK;
}

uint32_t nds_wasm_battery_ptr(void) {
  if (!gState.nds || !gState.loaded) return 0;
  return static_cast<uint32_t>(reinterpret_cast<uintptr_t>(gState.nds->GetNDSSave()));
}

uint32_t nds_wasm_battery_len(void) {
  if (!gState.nds || !gState.loaded) return 0;
  return gState.nds->GetNDSSaveLength();
}

int nds_wasm_load_battery(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!gState.nds || !gState.loaded) return NDS_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return NDS_WASM_ERR_BATTERY_RESTORE_FAILED;
  const u32 expected = gState.nds->GetNDSSaveLength();
  if (expected == 0 || length != expected) return NDS_WASM_ERR_BATTERY_RESTORE_FAILED;
  gState.nds->SetNDSSave(data, static_cast<u32>(length));
  return NDS_WASM_OK;
}

uint32_t nds_wasm_cheat_abi_version(void) {
  return kCheatAbiVersion;
}

int nds_wasm_cheats_apply(const uint8_t* data, size_t length) {
  if (!gState.initialized) return NDS_WASM_ERR_NOT_INITIALIZED;
  if (!gState.nds || !gState.loaded) return NDS_WASM_ERR_NOT_LOADED;
  if (!data || length == 0) return NDS_WASM_ERR_CHEAT_APPLY_FAILED;
  std::vector<ARCode> entries;
  if (!parseCheatEntries(data, length, &entries)) {
    return NDS_WASM_ERR_CHEAT_APPLY_FAILED;
  }
  gState.nds->AREngine.Cheats = std::move(entries);
  return NDS_WASM_OK;
}

void nds_wasm_cheats_clear(void) {
  if (!gState.initialized || !gState.nds || !gState.loaded) return;
  gState.nds->AREngine.Cheats.clear();
}

}  // extern "C"

// Minimal CHD backend stub for the Neo Geo cartridge-only WASM build.
// CD/CHD images are never loaded by this build (ROMs are cartridge ZIP
// sets), so the libchdr/zstd/lzma CHD backend is omitted to cut WASM size.

#include <stdint.h>
#include <stddef.h>

typedef int32_t INT32;
typedef uint8_t UINT8;
typedef char TCHAR;
#ifndef _T
#define _T(x) x
#endif

#include "cd/cd_chd.h"

ChdImage* ChdOpenFile(const TCHAR* szPath) {
  (void)szPath;
  return NULL;
}

void ChdClose(ChdImage* pImage) { (void)pImage; }
INT32 ChdGetContainerType(ChdImage* pImage) { (void)pImage; return CHD_CONTAINER_NONE; }
INT32 ChdGetNumTracks(ChdImage* pImage) { (void)pImage; return 0; }
const ChdTrack* ChdGetTrack(ChdImage* pImage, INT32 nTrack) {
  (void)pImage;
  (void)nTrack;
  return NULL;
}
const TCHAR* ChdContainerName(INT32 nContainer) {
  (void)nContainer;
  return _T("none");
}
const TCHAR* ChdTrackTypeName(INT32 nType) {
  (void)nType;
  return _T("unknown");
}
INT32 ChdGetVersion(ChdImage* pImage) { (void)pImage; return 0; }
INT32 ChdGetHunkBytes(ChdImage* pImage) { (void)pImage; return 0; }
INT32 ChdGetFramesPerHunk(ChdImage* pImage) { (void)pImage; return 0; }
INT32 ChdGetSha1(ChdImage* pImage, UINT8* pSha1) {
  (void)pImage;
  (void)pSha1;
  return 1;
}
INT32 ChdGetTotalFrames(ChdImage* pImage) { (void)pImage; return 0; }
INT32 ChdReadSector(ChdImage* pImage, INT32 nLba, INT32 nDataType, UINT8* pDest) {
  (void)pImage;
  (void)nLba;
  (void)nDataType;
  (void)pDest;
  return 1;
}
INT32 ChdReadRaw(ChdImage* pImage, INT32 nChdFrame, INT32 nOffset, INT32 nLength, UINT8* pDest) {
  (void)pImage;
  (void)nChdFrame;
  (void)nOffset;
  (void)nLength;
  (void)pDest;
  return 1;
}
INT32 ChdCountAudioTracks(const TCHAR* szPath) {
  (void)szPath;
  return 0;
}

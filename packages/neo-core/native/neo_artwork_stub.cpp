// Minimal no-artwork implementation of burn_artwork.cpp for the Neo Geo
// cartridge-only WASM build. Neo Geo games use no MAME .lay artwork, so the
// full artwork/SVG renderer is omitted to cut WASM code and data size.

#include "burnint.h"
#include "burn_artwork.h"

INT32 bBurnArtworkEnable = 0;
INT32 nBurnArtworkView = 0;
INT32 nBurnArtworkMaxHeight = 2160;
INT32 nBurnArtworkScale = -1;
INT32 nBurnArtworkDefaults = 0;
INT32 bBurnArtworkLayered = 0;

INT32 BurnOutputFind(const char *name) {
  (void)name;
  return -1;
}

void BurnOutputSetHandle(INT32 handle, INT32 value) {
  (void)handle;
  (void)value;
}

void BurnOutputSet(const char *name, INT32 value) {
  (void)name;
  (void)value;
}

void BurnOutputSetIndexed(const char *prefix, INT32 index, INT32 value) {
  (void)prefix;
  (void)index;
  (void)value;
}

INT32 BurnOutputGet(const char *name) {
  (void)name;
  return 0;
}

void BurnOutputReset() {}

INT32 BurnArtworkActive() { return 0; }
void BurnArtworkInit() {}
void BurnArtworkExit() {}
void BurnArtworkFrameBegin() {}
void BurnArtworkFrameEnd() {}
void BurnArtworkScan(INT32 nAction) { (void)nAction; }

INT32 BurnArtworkGetDisplaySize(INT32 *pnWidth, INT32 *pnHeight) {
  (void)pnWidth;
  (void)pnHeight;
  return 0;
}

INT32 BurnArtworkGetAspect(INT32 *pnXAspect, INT32 *pnYAspect) {
  (void)pnXAspect;
  (void)pnYAspect;
  return 0;
}

INT32 BurnArtworkGetBaseSize(INT32 *pnWidth, INT32 *pnHeight) {
  (void)pnWidth;
  (void)pnHeight;
  return 0;
}

INT32 BurnArtworkSetTargetSize(INT32 nWidth, INT32 nHeight) {
  (void)nWidth;
  (void)nHeight;
  return 0;
}

void BurnArtworkNativeSizeChanged() {}

INT32 BurnArtworkGetViewCount() { return 0; }
const char *BurnArtworkGetViewName(INT32 n) { (void)n; return NULL; }
INT32 BurnArtworkGetView() { return 0; }
INT32 BurnArtworkSetView(INT32 n) { (void)n; return 0; }
INT32 BurnArtworkGetToggleCount() { return 0; }
const char *BurnArtworkGetToggleName(INT32 n) { (void)n; return NULL; }
INT32 BurnArtworkGetToggle(INT32 n) { (void)n; return 0; }
INT32 BurnArtworkSetToggle(INT32 n, INT32 nOn) { (void)n; (void)nOn; return 0; }
INT32 BurnArtworkResetSettings() { return 0; }
INT32 BurnArtworkRefresh() { return 0; }
INT32 BurnArtworkSetEnable(INT32 bEnable) { (void)bEnable; return 0; }
INT32 BurnArtworkProbe() { return 0; }
INT32 BurnArtworkGetViewToggleCount(INT32 nView) { (void)nView; return 0; }
const char *BurnArtworkGetViewToggleName(INT32 nView, INT32 n) {
  (void)nView;
  (void)n;
  return NULL;
}
INT32 BurnArtworkGetViewToggle(INT32 nView, INT32 n) { (void)nView; (void)n; return 0; }
INT32 BurnArtworkSetViewToggles(INT32 nView, UINT32 nToggles) {
  (void)nView;
  (void)nToggles;
  return 0;
}

void BurnArtworkSetBuiltinOverlay(
    const BurnArtworkShape *pShapes, INT32 nCount,
    float fX, float fY, float fW, float fH) {
  (void)pShapes;
  (void)nCount;
  (void)fX;
  (void)fY;
  (void)fW;
  (void)fH;
}

void BurnArtworkShowBuiltinOverlay(INT32 bShow) { (void)bShow; }
INT32 BurnArtworkSetLayered(INT32 bLayered) { (void)bLayered; return 0; }
INT32 BurnArtworkGetLayers(BurnArtworkLayers *pLayers) { (void)pLayers; return 0; }

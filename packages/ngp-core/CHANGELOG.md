# @nostplay/ngp-core

## 1.0.0

### Major Changes

- Initial release: host-agnostic Beetle NGP WebAssembly runtime for Neo Geo
  Pocket and Neo Geo Pocket Color.
- Adds in-memory ROM loading, 160x152 RGBA8888 output, 44100 Hz stereo S16 PCM,
  A/B/OPTION + digital pad input, savestates and in-memory Flash battery save
  capture/restore.
- Builds as a small single-threaded standalone WASM suitable for browser and
  WeChat `WXWebAssembly` hosts.
- Adds package verification and corresponding-source archive tooling.

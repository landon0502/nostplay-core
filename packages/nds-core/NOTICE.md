# Open Source Notice

`@nostplay/nds-core` is an independent package derived from melonDS
(<https://github.com/melonDS-emu/melonDS>), pinned at commit
`b86390e4428bf38ce4c1ce0e9ca446d6d25955e8` (tag `1.1`). It is not an official
melonDS release.

## Licensing summary

- melonDS source: GNU General Public License version 3 or later
  (`GPL-3.0-or-later`). The complete license text is in `LICENSE`.
- `FreeBIOS` (custom ARM9/ARM7 BIOS replacement): BSD 3-Clause. Text in
  `licenses/freebios-BSD-3-Clause.txt`.
- `blip_buf` (audio resampling): GNU Lesser General Public License 2.1 or later
  (`LGPL-2.1-or-later`). Text in `licenses/blip_buf-LGPL-2.1.txt`.
- `teakra` (DSP HLE): MIT License. Text in `licenses/teakra-MIT.txt`.
- `FatFs`: ChaN FatFs license. Text in `licenses/fatfs-license.txt`.
- `tiny-AES-c`: Unlicense. Text in `licenses/tiny-AES-Unlicense.txt`.
- `xxhash`: BSD 2-Clause. Text in `licenses/xxhash-BSD-2-Clause.txt`.
- `sha1` (Steve Reid): public domain. Note in
  `licenses/sha1-public-domain.txt`.

The packaged WASM statically links melonDS and its bundled components. The
combined distributed work is subject to GPL-3.0-or-later, and `blip_buf`
carries LGPL-2.1-or-later relinking/source requirements. Distributors must
provide the Corresponding Source archive described in `SOURCE.md`, retain the
license notices, and not impose additional restrictions on redistribution.
GPLv3 also includes anti-tivoization terms; review your distribution channel
(app stores, mini-game platforms, DRM) with legal counsel before release.

No commercial ROMs, Nintendo BIOS dumps or game content are included in this
package. This notice is not legal advice.

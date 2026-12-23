# Open Source Notice

`@nostplay/ngp-core` is an independent package derived from Beetle NGP
(<https://github.com/libretro/beetle-ngp-libretro>), pinned at commit
`a50d5ac288a81f2104ddf43195a4efdd15c72227`. It is not an official
Beetle/Mednafen release.

## Licensing summary

- Beetle NGP / Mednafen NGP source: GNU General Public License version 2 or
  later (`GPL-2.0-or-later`). The complete license text is in `LICENSE`.
- `Blip_Buffer` / `T6W28` audio code: GNU Lesser General Public License 2.1 or
  later (`LGPL-2.1-or-later`). Text in
  `licenses/blip_buf-T6W28-LGPL-2.1.txt`.
- `libretro-common`: MIT. Text in `licenses/libretro-common-MIT.txt`.

The packaged WASM statically links the LGPL-2.1-or-later audio code. The
combined distributed work is subject to GPL-2.0-or-later, and redistributors
must satisfy the LGPL relinking/source requirements as well as GPL source and
notice obligations. The corresponding source archive procedure is documented
in `SOURCE.md`.

No ROMs or commercial BIOS images are included in this package; the compiled
HLE BIOS is Mednafen NGP's open-source implementation. This notice is not
legal advice. Distribution through app stores, mini-game platforms, or other
closed channels requires an independent license compliance review.

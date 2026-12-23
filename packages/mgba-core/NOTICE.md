# Open Source Notice

`@nostplay/mgba-core` is an independent package derived from mGBA
(<https://github.com/mgba-emu/mgba>), pinned at commit
`26b7884bc25a5933960f3cdcd98bac1ae14d42e2` (tag `0.10.5`). It is not an
official mGBA release.

## Licensing summary

- mGBA source: Mozilla Public License 2.0 (`MPL-2.0`). The complete license
  text is in `LICENSE`. Modifications to MPL-covered mGBA files, if any, must
  be made available under MPL-2.0; this package does not modify upstream files.
- `blip_buf` (audio resampling): GNU Lesser General Public License 2.1 or later
  (`LGPL-2.1-or-later`). The complete license text is in
  `licenses/blip_buf-LGPL-2.1.txt`.
- `inih` (INI parser): BSD 3-Clause (`BSD-3-Clause`). The complete license text
  is in `licenses/inih-BSD-3-Clause.txt`.

The packaged WASM statically links `blip_buf` and `inih`. Redistributors must
comply with LGPL-2.1-or-later relinking/source requirements for `blip_buf` as
well as MPL-2.0 notice and source requirements for mGBA. The corresponding
source archive procedure is documented in `SOURCE.md`.

No ROMs, BIOS images or game content are included in this package. This notice
is not legal advice. Distribution through app stores, mini-game platforms, or
other closed channels requires an independent license compliance review.

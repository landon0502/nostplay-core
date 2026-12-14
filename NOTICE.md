# Open Source Notice

`nostplay-fceux-wasm` is an independent WebAssembly packaging and JavaScript
adapter for FCEUX Libretro. It is not an official FCEUX release and is not
endorsed by the FCEUX team.

The distributed runtime contains code derived from FCEUX and the Libretro FCEUX
port. Copyright and license notices for the upstream code remain with their
respective authors and contributors. The local adapter and packaging additions
are Copyright (C) 2026 NostPlay contributors.

## License

This package is distributed under the GNU General Public License, version 2 or
(at your option) any later version (`GPL-2.0-or-later`). The complete GPL-2.0
text is included in `LICENSE`.

The `GPL-2.0-or-later` choice follows the upstream FCEUX source headers. The
Libretro port and this WebAssembly build remain subject to the upstream notices.

## Source And Relinking

The exact upstream commit, local modifications, build flags, packaged WASM
hash, and Corresponding Source procedure are documented in `SOURCE.md`. A
publisher of this package must make the source archive produced by
`npm run source:archive` available from the same release as the npm artifact.

## ROMs And Trademarks

This package contains no ROMs, game data, BIOS files, or other copyrighted game
content. Users are responsible for ensuring that any ROM they load is lawfully
obtained and may be used in their jurisdiction. FCEUX and other project names
are used only to identify the upstream software and do not imply endorsement.
This notice is not legal advice; distributors are responsible for their own GPL
compliance review.

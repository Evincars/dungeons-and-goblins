#!/usr/bin/env bash
# Copies the spell scrolls' icons into the game and pixelates them, as scripts/condition-icons.sh does the conditions'.
#
# scripts/download-scroll-icons.py downloads them from bg3.wiki's Scroll icons category into scripts/bg3_scroll_icons
# (Scroll of Fireball.png…) and matches each to its spell in src/data/scrolls.json. This lays them in public/scrolls, each
# named in lower case with dashes (scroll-of-fireball.png), and beside each a lightly pixelated copy with "_pixelart" added
# (the picture src/data/scrolls.json names).
#
# Needs ImageMagick (magick).  Usage: python3 scripts/download-scroll-icons.py && scripts/scroll-icons.sh
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
[[ -d "$here/bg3_scroll_icons" ]] || { echo "no icons in $here/bg3_scroll_icons: run scripts/download-scroll-icons.py first" >&2; exit 1; }
"$here/condition-icons.sh" scripts/bg3_scroll_icons scrolls

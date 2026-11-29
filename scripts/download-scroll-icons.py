#!/usr/bin/env python3
"""
Stáhne ikonky svitků z bg3.wiki, z kategorie „Scroll icons“ (Scroll of Fireball, Scroll of Misty Step…), stránku po
stránce (odkaz „next page“ pod galerií), stejně jako download-condition-icons.py, a z každé položky galerie vezme originál
souboru (ne zmenšeninu). Uloží je jako PNG pod názvem svitku (bez „ Unfaded Icon“):

    bg3_scroll_icons/<Svitek>.png           (Scroll of Fireball.png, Scroll of Firebolt.png…)
    bg3_scroll_icons/manifest.json          (svitek, kouzlo, soubor, zdroj)

Pak každý svitek spáruje s kouzlem hry (src/data/spell-list.json, podle jména; co se jmenuje jinak, řeší ALIASES) a zapíše
src/data/scrolls.json: pro každé kouzlo, ke kterému svitek je, jméno svitku a jeho ikonku pod public/scrolls (jak ji
pojmenuje scripts/scroll-icons.sh: malými písmeny s pomlčkami, „_pixelart“ na konci). Svitky, ke kterým hra kouzlo nezná,
vypíše a vynechá.

Použití (potřebuje requests, beautifulsoup4 a Pillow):

    python3 scripts/download-scroll-icons.py            # vše, co ještě není staženo, a src/data/scrolls.json
    python3 scripts/download-scroll-icons.py --clean    # nejdřív smaže výstup a stáhne znovu
    python3 scripts/download-scroll-icons.py --json     # jen znovu spáruje už stažené a zapíše src/data/scrolls.json

Pak `scripts/scroll-icons.sh` je zkopíruje do public/scrolls a zpixeluje.
"""
import json
import re
import shutil
import sys
from pathlib import Path

import requests

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from importlib import import_module

# Stránkování kategorie, galerie, stahování a názvy souborů jsou tytéž jako u ikonek stavů.
conditions = import_module("download-condition-icons")

ROOT = Path(__file__).resolve().parent.parent
OUTPUT_DIR = Path(__file__).resolve().parent / "bg3_scroll_icons"
SPELL_LIST = ROOT / "src" / "data" / "spell-list.json"
SCROLLS_JSON = ROOT / "src" / "data" / "scrolls.json"
CATEGORY = "Scroll_icons"

# Přípony a předpony názvu souboru na wiki, které k názvu svitku nepatří („Scroll of Blur Unfaded Icon.png“).
SUFFIX = re.compile(r"(\s+(unfaded|faded|controller|icon|detail|\(\d+\)))+$", re.IGNORECASE)
PREFIX = re.compile(r"^((item|loot|scroll_)\s*)+", re.IGNORECASE)
SCROLL_OF = re.compile(r"^scroll of\s+", re.IGNORECASE)

# Svitky, jejichž kouzlo se ve hře jmenuje jinak („Scroll of Firebolt“ je Fire Bolt, „Enlarge“ Enlarge/Reduce, „Chill Touch“
# Bone Chill, „Jump“ Enhance Leap…).
ALIASES = {
    "firebolt": "fire_bolt",
    "enlarge": "enlarge_reduce",
    "mage armour": "mage_armor",
    "armour of agathys": "armor_of_agathys",
    "chill touch": "chill_touch",
    "jump": "jump",
}


def item_name(file_name: str) -> str:
    """„Scroll_of_Fireball_Unfaded_Icon.png“ -> „Scroll of Fireball“."""
    stem = file_name.rsplit(".", 1)[0].replace("_", " ")
    return PREFIX.sub("", SUFFIX.sub("", stem).strip()).strip()


def slug(name: str) -> str:
    """Jako slug() v scripts/condition-icons.sh: malá písmena, bez apostrofů, vše ostatní pomlčky."""
    name = re.sub(r"[’']", "", name.lower())
    return re.sub(r"[^a-z0-9]+", "-", name).strip("-")


def squash(name: str) -> str:
    """Jméno k porovnání: malými písmeny, jen písmena a číslice („Melf's Acid Arrow“ -> „melfsacidarrow“)."""
    return re.sub(r"[^a-z0-9]", "", re.sub(r"[’']", "", name.lower()))


def spell_ids() -> dict[str, str]:
    """Kouzla hry podle sesmrsknutého jména (src/data/spell-list.json)."""
    spells = json.loads(SPELL_LIST.read_text())["spells"]
    return {squash(entry["name"]): spell for spell, entry in spells.items()}


def spell_of(scroll: str, by_name: dict[str, str], known: set[str]) -> str | None:
    """Kouzlo, které svitek sesílá („Scroll of Fireball“ -> fireball), nebo None, nezná-li ho hra."""
    name = SCROLL_OF.sub("", scroll).strip()
    alias = ALIASES.get(name.lower())
    if alias:
        return alias if alias in known else None
    return by_name.get(squash(name))


def download_all() -> list[dict]:
    """Stáhne všechny ikonky kategorie (co už stažené je, přeskočí); vrátí je s názvem svitku."""
    conditions.CATEGORY_URL = f"{conditions.BASE_URL}/w/index.php?title=Category:{CATEGORY}"
    conditions.OUTPUT_DIR = OUTPUT_DIR
    print(f"=== {conditions.CATEGORY_URL} ===")
    icons: list[dict] = []
    taken: set[str] = set()
    for icon in conditions.all_icons():
        icon["condition"] = item_name(icon["file_name"])
        key = conditions.sanitize(icon["condition"]).lower()
        # Jen svitky (kategorie má i jiné listiny), a z několika souborů téhož svitku jeden.
        if not SCROLL_OF.match(icon["condition"]) or key in taken:
            continue
        taken.add(key)
        try:
            print(f"  [{conditions.download(icon)}] {icon['condition']}")
        except (requests.RequestException, OSError) as error:
            print(f"  [ERR] {icon['condition']} ({icon['url']}): {error}")
            continue
        icons.append(icon)
    return icons


def downloaded() -> list[dict]:
    """Svitky už stažené (z manifestu), pro --json."""
    manifest = OUTPUT_DIR / "manifest.json"
    if not manifest.exists():
        sys.exit(f"nic staženo ({manifest} chybí): spusť skript bez --json")
    return [{"condition": entry["scroll"], "url": entry["url"]} for entry in json.loads(manifest.read_text())]


def write_scrolls(icons: list[dict]) -> None:
    """Spáruje svitky s kouzly a zapíše manifest a src/data/scrolls.json."""
    spells = json.loads(SPELL_LIST.read_text())["spells"]
    by_name = spell_ids()
    known = set(spells)
    manifest: list[dict] = []
    scrolls: dict[str, dict] = {}
    unknown: list[str] = []
    for icon in sorted(icons, key=lambda i: i["condition"]):
        scroll = icon["condition"]
        spell = spell_of(scroll, by_name, known)
        manifest.append({"scroll": scroll, "spell": spell, "url": icon["url"], "file": f"{conditions.sanitize(scroll)}.png"})
        if spell is None:
            unknown.append(scroll)
            continue
        if spell in scrolls:
            continue
        scrolls[spell] = {"name": f"Scroll of {spells[spell]['name']}", "icon": f"/scrolls/{slug(scroll)}_pixelart.png"}
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUTPUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    data = {
        "$comment": "Spell scrolls (made by scripts/download-scroll-icons.py from bg3.wiki's Scroll icons, matched to the spells of "
                    "src/data/spell-list.json by name): for each spell a scroll of it exists for, the scroll's name and its icon "
                    "under public/ (pixelated by scripts/scroll-icons.sh). Only the spells the game casts (src/data/spells.json) "
                    "are made into scrolls in play (rules/Scrolls.ts): read once, cast as the spell, gone.",
        "scrolls": dict(sorted(scrolls.items())),
    }
    SCROLLS_JSON.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"\n{len(scrolls)} svitků spárováno s kouzly -> {SCROLLS_JSON}")
    if unknown:
        print(f"Bez kouzla ve hře ({len(unknown)}): {', '.join(unknown)}")


def main(argv: list[str]) -> None:
    if "--clean" in argv and OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)
    icons = downloaded() if "--json" in argv else download_all()
    write_scrolls(icons)


if __name__ == "__main__":
    main(sys.argv[1:])

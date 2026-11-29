import { isRecord } from '../core/guards';
import { SPELLS, isSpellId } from './Spells';
import type { SpellId } from './Spells';
import scrolls from '../data/scrolls.json';

/**
 * Spell scrolls (src/data/scrolls.json, made by scripts/download-scroll-icons.py: Baldur's Gate 3's scrolls matched to the
 * spells by name). A scroll is read once: it casts its spell as the spell is cast — aimed the same, at its own level, with the
 * reader's own spellcasting — whoever reads it, class or no class, and is gone (systems/SpellSystem.ts `readScroll`). Only the
 * spells the game casts (src/data/spells.json) are made into scrolls.
 */

export type ScrollDef = { spell: SpellId; name: string; icon: string; cost: number; weight: number };

/** A scroll's price (gold): this for a cantrip, doubled for every level of its spell. */
const SCROLL_BASE_PRICE = 15;
/** A scroll weighs this (kg). */
const SCROLL_WEIGHT = 0.1;

function readScrolls(): Map<SpellId, ScrollDef> {
  const list: unknown = scrolls.scrolls;
  const out = new Map<SpellId, ScrollDef>();
  if (!isRecord(list)) return out;
  for (const [spell, raw] of Object.entries(list)) {
    if (!isSpellId(spell) || !isRecord(raw) || typeof raw.name !== 'string' || typeof raw.icon !== 'string') continue;
    out.set(spell, { spell, name: raw.name, icon: raw.icon, cost: SCROLL_BASE_PRICE * 2 ** SPELLS[spell].level, weight: SCROLL_WEIGHT });
  }
  return out;
}

/** Every scroll there is, by the spell it casts. */
export const SCROLLS: ReadonlyMap<SpellId, ScrollDef> = readScrolls();

/** The spells there are scrolls of, in the file's order. */
export const SCROLL_SPELLS: readonly SpellId[] = [...SCROLLS.keys()];

/** The texture key of a scroll's picture. */
export const scrollIconKey = (spell: SpellId): string => `scroll_${spell}`;

/** Whether a spell has a scroll. */
export function isScrollSpell(value: unknown): value is SpellId {
  return isSpellId(value) && SCROLLS.has(value);
}

/** A scroll on the quick bar (`scroll:<spell>`): bound anywhere; its key casts the spell from the first such scroll in the bag. */
const SCROLL_PREFIX = 'scroll:';

export function scrollBinding(spell: SpellId): string {
  return `${SCROLL_PREFIX}${spell}`;
}

export function bindingScrollId(spell: string): SpellId | null {
  if (!spell.startsWith(SCROLL_PREFIX)) return null;
  const id = spell.slice(SCROLL_PREFIX.length);
  return isScrollSpell(id) ? id : null;
}

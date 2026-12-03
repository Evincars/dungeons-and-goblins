import { TICKS_PER_SECOND } from './Spells';

/**
 * The warlock's Pact Magic, as this real-time game plays it: no spell has a recovery of its own. The warlock has a few pact
 * slots (charges, the SRD's pact slots: 1 at 1st level, 2 from 2nd, 3 from 11th, 4 from 17th); each spell of the 1st to the 5th
 * level spends one and is always cast at the warlock's highest slot level (`highestSpellLevel`, rules/Spellbook.ts). A slot
 * comes back by itself every PACT_RECHARGE_SECONDS, at once when the warlock brings a foe down, and a weapon hit from within 5
 * feet brings one back too (at most once every PACT_HIT_GAP_SECONDS): spend the slots, close in, cut the foe down, cast again.
 * Cantrips (Eldritch Blast) keep their own short recovery, and a Mystic Arcanum (a spell of the 6th level and up) its own
 * long one. The arsenal is narrow: a warlock keeps only a few spells on the quick bar (`pactBindLimit`).
 */

const PACT_SLOTS = [{ from: 1, slots: 1 }, { from: 2, slots: 2 }, { from: 11, slots: 3 }, { from: 17, slots: 4 }] as const;

/** The pact slots a warlock of this level has. */
export function pactSlots(heroLevel: number): number {
  let slots = 0;
  for (const step of PACT_SLOTS) if (heroLevel >= step.from) slots = step.slots;
  return slots;
}

/** A spent pact slot comes back by itself after this long (seconds). */
export const PACT_RECHARGE_SECONDS = 5;
export const PACT_RECHARGE_TICKS = PACT_RECHARGE_SECONDS * TICKS_PER_SECOND;
/** A weapon hit from within 5 feet gives a pact slot back, at most once this often (seconds). */
export const PACT_HIT_GAP_SECONDS = 3;
export const PACT_HIT_GAP_TICKS = PACT_HIT_GAP_SECONDS * TICKS_PER_SECOND;
/** Pact slots stop at this spell level; a higher spell (a Mystic Arcanum) is cast at its own level, with its own recovery. */
export const PACT_TOP_LEVEL = 5;

/** Whether a spell of this level is cast from the pact slots (the 1st to the 5th level; not a cantrip, not an arcanum). */
export function isPactLevel(spellLevel: number): boolean {
  return spellLevel >= 1 && spellLevel <= PACT_TOP_LEVEL;
}

/**
 * What a warlock's quick bar holds at most, by group: cantrips (2, 3 from 10th level), pact spells (the 1st to the 5th level
 * together: 2, 3 from 7th) and Mystic Arcanum spells (one from 11th) — at most seven spells: a narrow arsenal, short of the
 * SRD's spells known, so a warlock casting at their highest slot level without end is no wizard with a full bar.
 */
export const PACT_GROUPS = { cantrips: 0, pact: 1, arcanum: 6 } as const;
const CANTRIP_BINDS = [{ from: 1, count: 2 }, { from: 10, count: 3 }] as const;
const PACT_BINDS = [{ from: 1, count: 2 }, { from: 7, count: 3 }] as const;
const ARCANUM_BINDS = [{ from: 11, count: 1 }] as const;

function byLevel(table: readonly { from: number; count: number }[], heroLevel: number): number {
  let count = 0;
  for (const step of table) if (heroLevel >= step.from) count = step.count;
  return count;
}

/** The group a warlock's spell of this level is counted in: cantrips (0), pact spells (1) or Mystic Arcanum (6). */
export function pactGroup(spellLevel: number): number {
  if (spellLevel <= 0) return PACT_GROUPS.cantrips;
  return isPactLevel(spellLevel) ? PACT_GROUPS.pact : PACT_GROUPS.arcanum;
}

/** How many spells of a group a warlock of this level may keep on the quick bar. */
export function pactBindLimit(heroLevel: number, group: number): number {
  if (group === PACT_GROUPS.cantrips) return byLevel(CANTRIP_BINDS, heroLevel);
  if (group === PACT_GROUPS.pact) return byLevel(PACT_BINDS, heroLevel);
  return group === PACT_GROUPS.arcanum ? byLevel(ARCANUM_BINDS, heroLevel) : 0;
}

/** Hex's harvest: a hexed foe the warlock brings down gives back a pact slot and heals them their level + CHA modifier (at least 1). */
export function hexHarvestHealing(heroLevel: number, charismaModifier: number): number {
  return Math.max(1, heroLevel + charismaModifier);
}

/** Pact of the Blade: every this many weapon hits, the blade drinks: the warlock heals half the hit's damage (at least 1). */
export const LIFE_DRINK_EVERY = 3;

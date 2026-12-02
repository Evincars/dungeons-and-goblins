import { hasStyle, isFightingStyle } from './FightingStyles';
import type { Styles } from './FightingStyles';
import type { DndClass } from './DndClasses';

/**
 * The subclasses a hero chooses once, in the level panel (src/rules/Build.ts):
 * the Fighter's Martial Archetypes of the Player's Handbook, at level 3:
 *   champion: weapon attacks that crit on a wider range of the d20, athletics, a second fighting style, survival.
 *   battle_master: superiority dice spent on maneuvers (src/rules/Maneuvers.ts).
 *   eldritch_knight: wizard spells (src/rules/KnightSpells.ts), cast between sword blows.
 * the Wizard's schools of magic (Arcane Traditions, as Baldur's Gate 3 has them), at level 2: abjuration, conjuration,
 * divination, enchantment, evocation, illusion, necromancy, transmutation and bladesinging (src/systems/SchoolSystem.ts);
 * the Rogue's Roguish Archetypes, at level 3: thief (Fast Hands, Supreme Sneak) and assassin (Assassinate);
 * the Warlock's Otherworldly Patrons, at level 1: fiend, great_old_one and archfey, each with features at levels 1, 6 and 10
 * and its own spells to learn (src/rules/Spellbook.ts `SUBCLASS_SPELLS`), as Baldur's Gate 3 has them;
 * the Bard's Colleges, at level 3: lore (Cutting Words), valour (Combat Inspiration, Extra Attack) and swords (Blade Flourish,
 * Extra Attack);
 * the Cleric's Divine Domains, at level 1: life, light, war and tempest, each with features at levels 1, 2, 6 and 8 and its
 * own spells.
 * A subclass's features are in src/data/features.json, marked `needs` its id.
 */
export const FIGHTER_ARCHETYPES = ['champion', 'battle_master', 'eldritch_knight'] as const;
export const WIZARD_SCHOOLS = [
  'abjuration', 'conjuration', 'divination', 'enchantment', 'evocation', 'illusion', 'necromancy', 'transmutation', 'bladesinging',
] as const;
export const ROGUE_ARCHETYPES = ['thief', 'assassin'] as const;
export const WARLOCK_PATRONS = ['fiend', 'great_old_one', 'archfey'] as const;
export const BARD_COLLEGES = ['lore', 'valour', 'swords'] as const;
export const CLERIC_DOMAINS = ['life', 'light', 'war', 'tempest'] as const;
export const ARCHETYPES = [...FIGHTER_ARCHETYPES, ...WIZARD_SCHOOLS, ...ROGUE_ARCHETYPES, ...WARLOCK_PATRONS, ...BARD_COLLEGES, ...CLERIC_DOMAINS] as const;
export type ClericDomain = (typeof CLERIC_DOMAINS)[number];
export type WarlockPatron = (typeof WARLOCK_PATRONS)[number];
export type ArchetypeId = (typeof ARCHETYPES)[number];
export type WizardSchool = (typeof WIZARD_SCHOOLS)[number];

/**
 * The subclasses each class can follow for now. The Battle Master and the Eldritch Knight stay in the rules (and in old
 * builds), but are not offered; with only the Champion left, a Fighter is made a Champion on reaching level 3
 * (`grantArchetype` in src/rules/Build.ts). A Wizard picks any school but Transmutation, which is hard to balance yet
 * (its features stay in the rules).
 */
const PLAYABLE = {
  fighter: ['champion'],
  wizard: WIZARD_SCHOOLS.filter((school) => school !== 'transmutation'),
  rogue: ROGUE_ARCHETYPES, warlock: WARLOCK_PATRONS, bard: BARD_COLLEGES, cleric: CLERIC_DOMAINS,
} as const satisfies Record<DndClass, readonly ArchetypeId[]>;

export function playableArchetypes(cls: DndClass): readonly ArchetypeId[] {
  return PLAYABLE[cls];
}

export function isArchetype(value: unknown): value is ArchetypeId {
  return ARCHETYPES.some((id) => id === value);
}

export function isWizardSchool(value: unknown): value is WizardSchool {
  return WIZARD_SCHOOLS.some((id) => id === value);
}

/** What a hero chose that opens features: their fighting styles, their archetype (or school) and the maneuvers they know. */
export type Picks = Styles & { readonly archetype?: ArchetypeId; readonly maneuvers?: readonly string[] };

/** Words for a choice having been made at all: the first style, the second style, the archetype. */
export const CHOSEN_WORDS = ['style_chosen', 'extra_style_chosen', 'archetype_chosen'] as const;

/**
 * Whether the hero chose this style, archetype or maneuver (a build is a `Picks`; `undefined`: nothing chosen), or, by
 * one of the CHOSEN_WORDS, whether that choice has been made.
 */
export function hasPick(picks: Picks | null | undefined, id: string): boolean {
  if (!picks) return false;
  if (id === 'style_chosen') return picks.fightingStyle !== undefined;
  if (id === 'extra_style_chosen') return picks.extraStyle !== undefined;
  if (id === 'archetype_chosen') return picks.archetype !== undefined;
  if (picks.archetype === id || !!picks.maneuvers?.includes(id)) return true;
  return isFightingStyle(id) && hasStyle(picks, id);
}

export function isClericDomain(value: unknown): value is ClericDomain {
  return CLERIC_DOMAINS.some((id) => id === value);
}

export function isWarlockPatron(value: unknown): value is WarlockPatron {
  return WARLOCK_PATRONS.some((id) => id === value);
}

/** The warlock's patron (null: none chosen, or not a warlock's pick). */
export function patronOf(picks: Picks | null | undefined): WarlockPatron | null {
  const id = picks?.archetype;
  return isWarlockPatron(id) ? id : null;
}

/** The wizard school a hero studies (null: none chosen, or not a wizard's pick). */
export function schoolOf(picks: Picks | null | undefined): WizardSchool | null {
  const id = picks?.archetype;
  return isWizardSchool(id) ? id : null;
}

import type { QuickBinding } from './Spellbook';

/**
 * Spells whose caster picks what they do when binding them, as Chromatic Orb's damage is picked (rules/DamageChoice.ts):
 * Blindness/Deafness blinds or deafens, as bound; Bestow Curse curses the foe's attacks (disadvantage), with the caster's
 * hits (1d8 necrotic more) or its turns (a Wisdom save each round or it loses it); Eyebite puts its foe to sleep, panics it or
 * sickens it. The choice is made in the Skills tab
 * (ui/SpellsPanel.ts: a row of boxes before the level boxes), kept in the binding (`variant`) and cast with it
 * (systems/SpellHolds.ts).
 */

export const SPELL_VARIANTS = ['blinded', 'deafened', 'curse_attacks', 'curse_damage', 'curse_turn', 'eyebite_asleep', 'eyebite_panicked', 'eyebite_sickened'] as const;
export type SpellVariant = (typeof SPELL_VARIANTS)[number];

export function isSpellVariant(value: unknown): value is SpellVariant {
  return SPELL_VARIANTS.some((v) => v === value);
}

/** The choices each such spell offers (the first is what it does when none was picked). */
const CHOICES: Readonly<Record<string, readonly SpellVariant[]>> = {
  blindness: ['blinded', 'deafened'],
  bestow_curse: ['curse_attacks', 'curse_damage', 'curse_turn'],
  eyebite: ['eyebite_asleep', 'eyebite_panicked', 'eyebite_sickened'],
};

/** Each choice's colour (its condition's ring colour for Blindness's; the curses in shades of the curse's violet). */
export const VARIANT_COLOURS = {
  blinded: 0xb4bcc8, deafened: 0x7f8aa0, curse_attacks: 0xc04a8a, curse_damage: 0x8a3ab0, curse_turn: 0x5a4ad0,
  eyebite_asleep: 0x8a7cff, eyebite_panicked: 0x9b4dff, eyebite_sickened: 0xa8c040,
} as const satisfies Record<SpellVariant, number>;

/** Bestow Curse's curses: what the curse holds back (a variant that is one of them). */
export const CURSES = ['curse_attacks', 'curse_damage', 'curse_turn'] as const;
export type CurseKind = (typeof CURSES)[number];

export function isCurse(value: unknown): value is CurseKind {
  return CURSES.some((c) => c === value);
}
const NONE: readonly SpellVariant[] = [];

/** Eyebite's choices: what each lays on the foe (asleep: unconscious until hurt, systems/SleepSpell.ts's sleep). */
export const EYEBITE_HOLDS = { eyebite_asleep: 'asleep', eyebite_panicked: 'feared', eyebite_sickened: 'sickened' } as const;
export type EyebiteVariant = keyof typeof EYEBITE_HOLDS;

export function isEyebite(value: unknown): value is EyebiteVariant {
  return value === 'eyebite_asleep' || value === 'eyebite_panicked' || value === 'eyebite_sickened';
}

/** What a caster may pick for this spell when binding it (none for every other spell). */
export function variantChoices(spell: string): readonly SpellVariant[] {
  return CHOICES[spell] ?? NONE;
}

/** Whether a binding may carry this choice: none given, or one the spell offers. */
export function validVariant(spell: string, variant: unknown): boolean {
  return variant === undefined || (isSpellVariant(variant) && variantChoices(spell).includes(variant));
}

/** What a bound spell does: the choice kept in its binding, else the spell's first. */
export function boundVariant(binding: Pick<QuickBinding, 'spell' | 'variant'>): SpellVariant | undefined {
  const choices = variantChoices(binding.spell);
  if (binding.variant && choices.includes(binding.variant)) return binding.variant;
  return choices[0];
}

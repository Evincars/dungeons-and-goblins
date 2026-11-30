import type { Player } from '../world';
import { THROWABLES } from './Throwables';
import type { ThrowableDef } from './Throwables';
import type { DamageType } from './DamageTypes';

/**
 * What potions drunk leave on a hero for the rules (src/data/throwables.json, `potion` on the hero; systems/Potions.ts gives
 * and runs them down): a Potion of Speed's haste — twice the speed and +2 Armor Class — and the one elixir at work until the
 * next long rest: Hill Giant Strength sets STR to 21 (if it is lower), Barkskin leaves Armor Class at least 16, a resistance
 * elixir halves its kind of damage. The character sheet (rules/CharacterSheet.ts) and resistances (rules/Resistances.ts) ask here.
 */

export type PotionState = Player['potion'];

/** Haste: a hasted hero moves this many times as fast and adds this to their Armor Class. */
export const HASTE_SPEED_FACTOR = 2;
export const HASTE_ARMOR_CLASS = 2;

/** The elixir at work on the hero, if any. */
export function elixirOf(potion: PotionState): ThrowableDef | null {
  return potion && potion.elixir !== '' ? THROWABLES[potion.elixir] : null;
}

/** Whether haste is on: a Potion of Speed's, or the Haste spell a companion holds on the hero (`buffs.haste`). */
export function hasted(potion: PotionState, buffs?: Player['buffs']): boolean {
  return (potion?.haste ?? 0) > 0 || (buffs?.haste ?? 0) > 0;
}

/** The STR score an elixir sets (0: none). */
export function elixirStrength(potion: PotionState): number {
  return elixirOf(potion)?.strength ?? 0;
}

/** The least Armor Class an elixir leaves (0: none). */
export function elixirArmorClass(potion: PotionState): number {
  return elixirOf(potion)?.armorClass ?? 0;
}

/** Whether an elixir makes the hero resist this kind of damage. */
export function elixirResists(potion: PotionState, type: DamageType): boolean {
  const resist = elixirOf(potion)?.resist;
  return !!resist && resist === type;
}

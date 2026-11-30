import type { InventoryItem } from '../world';

/**
 * How much a hero can carry and how a load slows them. As the tabletop game has it (Player's Handbook, Lifting and Carrying),
 * a creature carries up to 15 pounds for every point of its Strength score — in kilograms here, as everything weighs: a STR
 * 8 wizard about 54 kg, a STR 16 fighter about 109 kg, an Elixir of Hill Giant Strength (STR 21) about 143 kg. Up to
 * LOAD_EASY of that they move freely; past it they slow, down to a walk at their whole load (and they cannot sprint then);
 * more than that they can still drag along at a walk.
 */

/** The tabletop's carrying capacity: this many pounds for every point of Strength, and a pound in kilograms. */
export const POUNDS_PER_STRENGTH = 15;
const KG_PER_POUND = 0.45359237;
/** The share of what they can carry a hero carries without being slowed. */
export const LOAD_EASY = 0.8;
/** A fully laden hero walks at this share of their pace. */
export const WALK_PACE = 0.45;

/** Kilograms a hero of this STR score can carry, bag and worn gear together (to a tenth). */
export function carryCapacityKg(strength: number): number {
  return Math.round(strength * POUNDS_PER_STRENGTH * KG_PER_POUND * 10) / 10;
}

/** Everything a hero carries, in kilograms, added up without building anything (it is asked every tick). */
export function loadKg(inventory: readonly (InventoryItem | null)[] | undefined, equipped: Partial<Record<string, InventoryItem>> | undefined): number {
  let kg = 0;
  if (inventory) for (const item of inventory) kg += item?.weight ?? 0;
  if (!equipped) return kg;
  for (const slot in equipped) kg += equipped[slot]?.weight ?? 0;
  return kg;
}

/** How much of their pace a hero keeps under a load of `kg` out of the `capacity` they can carry (1 until LOAD_EASY, down to WALK_PACE at the whole load). */
export function loadPace(kg: number, capacity: number): number {
  const share = kg / Math.max(1, capacity);
  if (share <= LOAD_EASY) return 1;
  if (share >= 1) return WALK_PACE;
  return 1 - ((share - LOAD_EASY) / (1 - LOAD_EASY)) * (1 - WALK_PACE);
}

/** Whether a hero is fully laden (or more): they walk, and cannot sprint. */
export function fullyLaden(kg: number, capacity: number): boolean {
  return kg >= capacity;
}

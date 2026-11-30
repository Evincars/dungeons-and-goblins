import { EQUIP_SLOTS, world, q, isPlayer } from '../world';
import type { Entity, InventoryItem, Player } from '../world';
import { THROWABLES } from '../rules/Throwables';
import type { ThrowableDef, ThrowableId } from '../rules/Throwables';
import { rollDice } from '../rules/Dice';
import { TICKS_PER_SECOND } from '../rules/Spells';
import { MONSTERS } from '../rules/Monsters';
import { spawnFx } from '../entities/FxFactory';
import { playVfx } from '../render/VfxPlayer';
import { HEAL_CROSS_FRAMES, HEAL_CROSS_SHEET, POTION_VFX } from '../render/SpellVfx';
import { text } from '../core/texts';
import { recordEvent } from './CombatLogSystem';
import { logHeal, logLine } from './RollLogSystem';
import { makeInvisible } from './Invisibility';

/**
 * What potions and elixirs do to a body they reach — drunk, or wet by one thrown (src/data/throwables.json `effect`):
 * - a potion of healing heals (a foe as well as a friend): the number over its head in blue, a blue glow and crosses rising;
 * - a Potion of Speed hastes a hero for a minute: twice the speed and +2 Armor Class (rules/Elixirs.ts);
 * - a Potion of Invisibility hides them (systems/Invisibility.ts) until they attack or cast;
 * - an Elixir of Heroism lends 10 temporary hit points;
 * - an elixir (Hill Giant Strength, Barkskin, a resistance) works until the next long rest, one at a time: a new one takes
 *   the last one's place.
 * Only healing does anything to a foe. Weapons coated in poison (`coating`) keep it for its minute, worn or in the bag. The host's work.
 */

/** A potion's glow plays this far above the feet of whoever it reaches. */
const DRINK_LIFT = 8;
/** The blue crosses rising off a body a potion heals (render/SpellVfx.ts): how long they play, how far above the feet. */
const HEAL_CROSS_TICKS = 48;
const HEAL_CROSS_LIFT = 10;

/** A hero's potion state, made the first time a potion works on them. */
function potionOf(hero: Player): NonNullable<Player['potion']> {
  if (!hero.potion) world.addComponent(hero, 'potion', { haste: 0, elixir: '' });
  return hero.potion ?? { haste: 0, elixir: '' };
}

/** The potion's own particles on the body it reached. */
function glowOn(body: Entity, def: ThrowableDef): void {
  const effect = POTION_VFX[def.id].drink;
  if (effect && body.position) playVfx(effect, body.position.x, body.position.y, DRINK_LIFT);
}

/**
 * A potion of healing mends a body (drunk, or wet by its splash): up to its full health, with the blue number over its head, a
 * blue glow and crosses rising, and a line in the combat log. Returns how much it healed.
 */
export function quaff(body: Entity, def: ThrowableDef): number {
  const h = body.health;
  if (!def.heal || !h || !body.position || h.current <= 0) return 0;
  const healed = Math.min(h.max - h.current, Math.max(1, rollDice(def.heal)));
  h.current += healed;
  glowOn(body, def);
  spawnFx(body.position.x, body.position.y, HEAL_CROSS_SHEET, HEAL_CROSS_FRAMES, HEAL_CROSS_TICKS, { yOffset: HEAL_CROSS_LIFT, follow: world.id(body) });
  logHeal(body, healed, 'potion');
  recordEvent(body, 'regain', { item: def.name, amount: healed });
  return healed;
}

/** A Potion of Speed: haste for its time (renewed, not added to, by a second). */
function haste(hero: Player, def: ThrowableDef): void {
  const potion = potionOf(hero);
  potion.haste = Math.max(potion.haste, def.effectTicks);
  logLine(hero, text('roll.hasted'), 'potion');
}

/** An Elixir of Heroism: temporary hit points (the higher of these and what is left of any before, never both). */
function heroism(hero: Player, def: ThrowableDef): void {
  hero.tempHealth = Math.max(hero.tempHealth ?? 0, def.tempHp);
  logLine(hero, text('roll.temp_hp', { amount: def.tempHp }), 'potion');
}

/** An elixir works until the next long rest, in the place of any drunk before. */
function drinkElixir(hero: Player, def: ThrowableDef): void {
  potionOf(hero).elixir = def.id;
  logLine(hero, def.name, 'potion');
}

/** What a potion other than healing does to a hero. */
function affectHero(hero: Player, def: ThrowableDef): boolean {
  if (def.effect === 'haste') haste(hero, def);
  else if (def.effect === 'invisibility') makeInvisible(hero, world.id(hero) ?? -1, def.effectTicks);
  else if (def.effect === 'heroism') heroism(hero, def);
  else if (def.effect === 'elixir') drinkElixir(hero, def);
  else return false;
  glowOn(hero, def);
  return true;
}

/**
 * A potion reaches a body — drunk, or wet by its splash — and does what it does: healing to anyone alive, the rest to a hero
 * only. Returns whether it did anything.
 */
export function applyPotion(body: Entity, def: ThrowableDef): boolean {
  if ((body.health?.current ?? 0) <= 0) return false;
  if (def.effect !== 'heal') return isPlayer(body) && affectHero(body, def);
  quaff(body, def);
  return true;
}

/** Whether a flask's splash harms this body: holy water only undead and fiends; anything else every creature. */
export function harms(def: ThrowableDef, body: Entity): boolean {
  if (!def.creatures) return true;
  const type = body.mobType ? MONSTERS[body.mobType].creature : 'humanoid';
  return def.creatures.includes(type);
}

/** A long rest (or a fall) ends the elixir at work, and haste. */
export function endPotions(hero: Player): void {
  if (hero.potion) world.removeComponent(hero, 'potion');
}

/** A coat of poison on a weapon: its damage on every hit (the poison's own kind), while it lasts. */
export function coatingOf(weapon: InventoryItem | undefined): ThrowableDef | null {
  const coat = weapon?.coating;
  return coat && coat.ticks > 0 ? THROWABLES[coat.kind] : null;
}

/** The whole seconds a weapon's coat of poison has left (0: none), as the inventory and the tooltip count them down. */
export function coatSecondsLeft(weapon: InventoryItem | null | undefined): number {
  const ticks = weapon?.coating?.ticks ?? 0;
  return ticks > 0 ? Math.ceil(ticks / TICKS_PER_SECOND) : 0;
}

/** Puts a poison on a weapon for as long as the poison lasts (a fresh coat takes the place of the last). */
export function coat(weapon: InventoryItem, poison: ThrowableId): void {
  weapon.coating = { kind: poison, ticks: THROWABLES[poison].coatTicks };
}

/** A weapon's coat dries a tick; dry, it is gone. */
function dryCoat(weapon: InventoryItem | null | undefined): void {
  const coat = weapon?.coating;
  if (!weapon || !coat) return;
  if (--coat.ticks <= 0) delete weapon.coating;
}

/**
 * A hero's potions a tick on: haste runs down, and the poison on every weapon they have dries (a coat lasts its minute
 * whether the weapon is in the hand or in the bag).
 */
function runDown(hero: Player): void {
  const potion = hero.potion;
  if (potion && potion.haste > 0) potion.haste--;
  for (const slot of EQUIP_SLOTS) dryCoat(hero.equipped?.[slot]);
  const bag = hero.inventory;
  if (!bag) return;
  for (let i = 0; i < bag.length; i++) dryCoat(bag[i]);
}

/** Host, every tick: each hero's haste and coated weapons run down. */
export function updatePotions(): void {
  for (const hero of q.players) runDown(hero);
}

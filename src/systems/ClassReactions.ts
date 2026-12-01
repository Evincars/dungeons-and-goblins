import { world, q, isActivePlayer, isMob, isPlayer } from '../world';
import type { Entity, Player } from '../world';
import { featureOn } from '../rules/ClassFeatures';
import { characterSheet, spellcastingFor } from '../rules/CharacterSheet';
import { rollCheck, rollDie } from '../rules/Dice';
import type { AttackOutcome, AttackProfile } from '../rules/Combat';
import { feetToPx } from '../rules/Scale';
import { TICKS_PER_SECOND } from '../rules/Spells';
import { immuneTo } from '../rules/Monsters';
import { nearby, Sense } from '../ai/perception/spatial';
import { MAX_MOB_RADIUS } from '../entities/MobFactory';
import { playEffect } from '../assets/Effects';
import { AIM_HEIGHT } from '../entities/ProjectileFactory';
import { text } from '../core/texts';
import { logAbilitySave, logLine } from './RollLogSystem';
import { TURN_TICKS, foeSaveModifier, holdBody } from './SpellHolds';

/**
 * The Rogue's and the Warlock's features that answer what happens in a fight (src/data/features.json):
 * - Uncanny Dodge (rogue 5): the first blow that hits the rogue each round deals half its damage;
 * - Evasion (rogue 7): an area that asks a Dexterity save deals nothing on a success and half on a failure;
 * - Assassinate (assassin 3): attacks on a foe not yet in the fight have advantage, and a hit on it is a critical hit;
 * - Dark One's Blessing (fiend 1): a kill gives temporary hit points, CHA modifier + warlock level;
 * - Dark One's Own Luck (fiend 6), Entropic Ward (great old one 6), Misty Escape (archfey 6): once between rests, a failed
 *   save gets 1d10 more, the first attack against the warlock is at disadvantage, a blow that hurts turns them invisible;
 * - Mortal Reminder (great old one 1): a critical hit frightens the foes near its target who fail a Wisdom save;
 * - Fey Presence (archfey 1): the foes round the warlock save (Wisdom) or flee, frightened, for a round;
 * - Repelling Blast (invocation): Eldritch Blast pushes the foe it hits 10 feet away.
 * What is spent once between rests is kept in `classReactions` (a rest makes it ready, game/Rest.ts).
 */

/** A round: 6 seconds of 60 ticks (as systems/SpellHolds.ts `TURN_TICKS`, written out here: the two modules import each other). */
const ROUND_TICKS = 6 * TICKS_PER_SECOND;
/** Uncanny Dodge halves one blow a round. */
const DODGE_TICKS = ROUND_TICKS;
/** Dark One's Own Luck adds a d10 to a failed save. */
const LUCK_DIE = 10;
/** Mortal Reminder and Fey Presence reach this far (Fey Presence: 10 feet round the warlock). */
const REMINDER_REACH = feetToPx(10);
const PRESENCE_REACH = feetToPx(10);
/** Misty Escape hides the warlock this long. */
const ESCAPE_TICKS = ROUND_TICKS;
/** Repelling Blast pushes 10 feet, over this many ticks. */
const REPEL_DISTANCE = feetToPx(10);
const REPEL_TICKS = 12;

type Reactions = NonNullable<Player['classReactions']>;

const scratch: Entity[] = [];

/** Every reaction ready. */
const freshReactions = (): Reactions => ({ dodge: 0, luck: false, ward: false, escape: false, cutting: 0, flourish: 0, flare: 0, wrath: 0, wrathful: 0, guided: false });

/** The hero's once-between-rests reactions (made ready on first asking). */
export function reactionsOf(hero: Player): Reactions {
  if (!hero.classReactions) world.addComponent(hero, 'classReactions', freshReactions());
  return hero.classReactions ?? freshReactions();
}

/** A rest makes every reaction ready again. */
export function restReactions(hero: Player): void {
  if (hero.classReactions) world.removeComponent(hero, 'classReactions');
}

/** Each hero's Uncanny Dodge comes round again (host, every tick). */
export function updateClassReactions(): void {
  for (const hero of q.players) {
    const r = hero.classReactions;
    if (!r) continue;
    if (r.dodge > 0) r.dodge--;
    if (r.cutting > 0) r.cutting--;
    if (r.flourish > 0) r.flourish--;
    if (r.flare > 0) r.flare--;
    if (r.wrath > 0) r.wrath--;
    if (r.wrathful > 0) r.wrathful--;
  }
}

// ── The rogue ─────────────────────────────────────────────────────────────────

/** Uncanny Dodge: the first blow that hits the rogue this round deals half its damage. Returns the damage they take. */
export function uncannyDodge(hero: Player, damage: number): number {
  if (!featureOn(hero, 'uncanny_dodge')) return damage;
  const r = reactionsOf(hero);
  if (r.dodge > 0) return damage;
  r.dodge = DODGE_TICKS;
  logLine(hero, text('roll.uncanny_dodge'), 'heal');
  return Math.floor(damage / 2);
}

/** What an area that asks a Dexterity save for half deals: with Evasion, nothing on a success and half on a failure. */
export function evadedDamage(hero: Entity, saved: boolean, rolled: number, cantrip: boolean): number {
  const evades = isPlayer(hero) && featureOn(hero, 'evasion');
  if (saved) return evades || cantrip ? 0 : Math.floor(rolled / 2);
  return evades ? Math.floor(rolled / 2) : rolled;
}

/** Whether a foe has not yet joined the fight: it has neither noticed nor engaged the heroes. */
function unaware(target: Entity): boolean {
  const state = target.ai?.state;
  return isMob(target) && state !== 'alert' && state !== 'engage';
}

/** Assassinate: an assassin's attack on a foe not yet in the fight has advantage, and a hit on it is a critical hit. */
export function withAssassinate(attack: AttackProfile, attacker: Entity | undefined, target: Entity): AttackProfile {
  if (!isPlayer(attacker) || !featureOn(attacker, 'assassinate') || !unaware(target)) return attack;
  return { ...attack, mode: attack.mode === 'disadvantage' ? 'normal' : 'advantage', critOnHit: true };
}

// ── The warlock ───────────────────────────────────────────────────────────────

/** Dark One's Blessing: the warlock who brought a foe down gains temporary hit points (CHA modifier + level, at least 1). */
export function darkOnesBlessing(killer: Entity | undefined): void {
  if (!isPlayer(killer) || !isActivePlayer(killer) || !featureOn(killer, 'dark_ones_blessing')) return;
  const gain = Math.max(1, characterSheet(killer).modifiers.charisma + killer.playerStats.level);
  if ((killer.tempHealth ?? 0) >= gain) return;
  killer.tempHealth = gain;
  logLine(killer, text('roll.dark_blessing', { amount: gain }), 'heal');
}

/** Dark One's Own Luck: once between rests, a save the fiend's warlock failed gets 1d10 more. Returns the new total. */
export function ownLuck(hero: Player, total: number, dc: number): number {
  if (total >= dc || !featureOn(hero, 'dark_ones_own_luck')) return total;
  const r = reactionsOf(hero);
  if (r.luck) return total;
  r.luck = true;
  const lucky = total + rollDie(LUCK_DIE);
  logLine(hero, text('roll.own_luck', { total: lucky }), lucky >= dc ? 'heal' : 'miss');
  return lucky;
}

/** Entropic Ward: once between rests, the first attack against the warlock is at disadvantage. */
export function withEntropicWard(attack: AttackProfile, target: Entity): AttackProfile {
  if (!isPlayer(target) || !featureOn(target, 'entropic_ward')) return attack;
  const r = reactionsOf(target);
  if (r.ward) return attack;
  r.ward = true;
  logLine(target, text('roll.entropic_ward'), 'heal');
  return { ...attack, mode: attack.mode === 'advantage' ? 'normal' : 'disadvantage' };
}

/** Misty Escape: once between rests, a blow that hurts the archfey's warlock turns them invisible for a round. */
export function mistyEscape(hero: Player): void {
  if (!featureOn(hero, 'misty_escape') || hero.health.current <= 0) return;
  const r = reactionsOf(hero);
  if (r.escape) return;
  r.escape = true;
  world.addComponent(hero, 'invisible', { ticks: ESCAPE_TICKS, by: world.id(hero) ?? -1 });
  playEffect('cloud_puff', 'white', hero.position.x, hero.position.y, AIM_HEIGHT, 1);
  logLine(hero, text('roll.misty_escape'), 'heal');
}

/** Frightens one foe for a round on a failed Wisdom save against the warlock's spell DC (Mortal Reminder, Fey Presence). */
function frighten(hero: Player, foe: Entity, dc: number): void {
  if (!foe.mobType || (foe.health?.current ?? 0) <= 0) return;
  if (immuneTo(foe.mobType, 'frightened')) return;
  const save = rollCheck(foeSaveModifier(foe, 'wisdom'), dc, 'normal');
  logAbilitySave(foe, 'wisdom', save.total, save.success);
  if (save.success) return;
  holdBody(foe, 'feared', 'fear', world.id(hero) ?? -1, dc, TURN_TICKS);
  // Held by a feature, not by the warlock's concentration on Fear.
  const hold = foe.spellHolds?.feared;
  if (hold) hold.free = true;
}

/** Every live foe within `reach` of (x, y), each frightened on a failed save. */
function frightenAround(hero: Player, x: number, y: number, reach: number): number {
  const dc = spellcastingFor(characterSheet(hero), 'fear').dc;
  let count = 0;
  for (const foe of nearby(x, y, reach + MAX_MOB_RADIUS, Sense.mob, scratch)) {
    if (!isMob(foe) || Math.hypot(foe.position.x - x, foe.position.y - y) > reach) continue;
    frighten(hero, foe, dc);
    count++;
  }
  return count;
}

/** Mortal Reminder: the great old one's warlock lands a critical hit; the foes near its target may be frightened. */
export function mortalReminder(attacker: Entity | undefined, target: Entity, outcome: AttackOutcome): void {
  if (!outcome.critical || !isPlayer(attacker) || !featureOn(attacker, 'mortal_reminder') || !target.position) return;
  frightenAround(attacker, target.position.x, target.position.y, REMINDER_REACH);
}

/** Fey Presence: the foes round the archfey's warlock save (Wisdom) or flee, frightened, for a round. */
export function feyPresence(hero: Player): void {
  playEffect('vortex_ripple', 'mauve', hero.position.x, hero.position.y, AIM_HEIGHT, 1.4);
  frightenAround(hero, hero.position.x, hero.position.y, PRESENCE_REACH);
}

/** Repelling Blast: Eldritch Blast pushes the foe it hit 10 feet away from where it came from. */
export function repel(shooter: Entity | undefined, victim: Entity, from: { x: number; y: number }): void {
  if (!isPlayer(shooter) || !featureOn(shooter, 'repelling_blast') || !victim.position || (victim.health?.current ?? 0) <= 0) return;
  const dx = victim.position.x - from.x;
  const dy = victim.position.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  const step = REPEL_DISTANCE / REPEL_TICKS;
  world.addComponent(victim, 'shove', { x: (dx / d) * step, y: (dy / d) * step, ticks: REPEL_TICKS });
}

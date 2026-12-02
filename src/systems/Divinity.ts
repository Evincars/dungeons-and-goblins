import { world, q, isActivePlayer, isMob, isPlayer } from '../world';
import type { Entity, Player } from '../world';
import { featureOn } from '../rules/ClassFeatures';
import { characterSheet, spellcastingFor } from '../rules/CharacterSheet';
import { rollCheck, rollDie, rollDice } from '../rules/Dice';
import type { DieSides } from '../rules/Dice';
import type { AttackOutcome, AttackProfile } from '../rules/Combat';
import { feetToPx } from '../rules/Scale';
import { TICKS_PER_SECOND } from '../rules/Spells';
import { MONSTERS } from '../rules/Monsters';
import { HOLD_KINDS } from '../rules/Conditions';
import type { HoldKind } from '../rules/Conditions';
import { nearby, Sense } from '../ai/perception/spatial';
import { MAX_MOB_RADIUS } from '../entities/MobFactory';
import { playEffect } from '../assets/Effects';
import { AIM_HEIGHT } from '../entities/ProjectileFactory';
import { text } from '../core/texts';
import { logAbilitySave, logLine } from './RollLogSystem';
import { foeSaveModifier, holdBody, releaseHold } from './SpellHolds';
import { allyAt } from './AllySpells';
import { reactionsOf } from './ClassReactions';
import { hitMob } from './Hits';

/**
 * The Bard's and the Cleric's features that answer what happens in a fight (src/data/features.json):
 * - Bardic Inspiration: the companion under the crosshair (or the bard) adds the inspiration die to their next attack roll
 *   or a save they fail (`inspiration`); with Combat Inspiration (Valour) to that hit's damage too;
 * - Song of Rest: a short rest heals every hero 1d6 (1d8 from level 9) more;
 * - Cutting Words (Lore): once every 12 s the first foe's attack on a hero near the bard loses the inspiration die;
 * - Blade Flourish (Swords): once every 6 s a hit deals the inspiration die more;
 * - Countercharm: the heroes near are freed from charm, fear, entrancement and madness;
 * - Turn Undead and Destroy Undead; Radiance of the Dawn, Warding Flare, Potent Spellcasting (Light); War Priest and Guided
 *   Strike (War); Wrath of the Storm, Destructive Wrath and Thunderbolt Strike (Tempest); Blessed Healer (Life); Divine
 *   Intervention.
 */

/** A round of 6 seconds. */
const ROUND = 6 * TICKS_PER_SECOND;
/** Cutting Words, Blade Flourish and Warding Flare come round again this often; Wrath of the Storm too. */
const CUTTING_TICKS = 2 * ROUND;
const FLOURISH_TICKS = ROUND;
const FLARE_TICKS = 5 * ROUND;
const WRATH_TICKS = 5 * ROUND;
/** Destructive Wrath lasts a round: lightning and thunder deal this share more. */
const WRATHFUL_TICKS = ROUND;
const WRATHFUL_SHARE = 1.5;
/** How far Cutting Words, Bardic Inspiration and Divine Intervention reach; Countercharm, Turn Undead and Radiance of the Dawn. */
const BARD_REACH = feetToPx(60);
const NEAR_REACH = feetToPx(30);
/** Wrath of the Storm answers a blow from this near (hand-to-hand); its dice. */
const MELEE_REACH = 48;
const WRATH_DICE = { count: 2, sides: 8, bonus: 0 } as const;
/** Radiance of the Dawn: 2d10 + the cleric level radiant. */
const DAWN_DICE = { count: 2, sides: 10, bonus: 0 } as const;
/** Guided Strike's bonus to the attack roll. */
const GUIDED_BONUS = 10;
/** Turn Undead holds the undead in flight for a minute; Thunderbolt Strike pushes 10 feet over this many ticks. */
const TURN_TICKS_LONG = 10 * ROUND;
const PUSH = feetToPx(10);
const PUSH_TICKS = 12;
/** Destroy Undead: the most experience an undead may be worth to be destroyed outright, by cleric level. */
const DESTROY_UNDEAD = [{ level: 11, xp: 450 }, { level: 8, xp: 200 }, { level: 5, xp: 100 }] as const;
/** The holds Countercharm and Divine Intervention lift. */
const MIND_HOLDS: readonly HoldKind[] = ['maddened', 'hypnotized', 'feared'];


const scratch: Entity[] = [];

// ── The bard ──────────────────────────────────────────────────────────────────

/** The bard's inspiration die: a d6, a d8 from level 5, a d10 from level 10. */
export function inspirationDie(level: number): DieSides {
  if (level >= 10) return 10;
  return level >= 5 ? 8 : 6;
}

/** Bardic Inspiration: the companion under the crosshair (or the bard, with nobody else near) takes the inspiration die. */
export function bardicInspiration(bard: Player, aim: { x: number; y: number }): void {
  const picked = allyAt(bard, aim.x, aim.y);
  const target = picked !== bard && Math.hypot(picked.position.x - bard.position.x, picked.position.y - bard.position.y) <= BARD_REACH ? picked : bard;
  const valour = featureOn(bard, 'combat_inspiration');
  const inspiration = { sides: inspirationDie(bard.playerStats.level), damage: valour };
  if (target.inspiration) target.inspiration = inspiration;
  else world.addComponent(target, 'inspiration', inspiration);
  playEffect('sparkle_ring', 'amber', target.position.x, target.position.y, AIM_HEIGHT, 1);
  logLine(target, text('roll.inspired'), 'heal');
}

/** An inspired hero's attack: the die added to the roll (and, from a Valour bard, to the hit's damage), and spent. */
export function withInspiration(attack: AttackProfile, attacker: Entity | undefined): AttackProfile {
  const inspired = isPlayer(attacker) ? attacker.inspiration : undefined;
  if (!attacker || !inspired) return attack;
  world.removeComponent(attacker, 'inspiration');
  const bonus = rollDie(inspired.sides);
  const damage = inspired.damage ? { ...attack.damage, bonus: attack.damage.bonus + rollDie(inspired.sides) } : attack.damage;
  return { ...attack, attackBonus: attack.attackBonus + bonus, damage };
}

/** An inspired hero's failed save: the die added, and spent. Returns the new total. */
export function inspiredSave(hero: Player, total: number, dc: number): number {
  const inspired = hero.inspiration;
  if (!inspired || total >= dc) return total;
  world.removeComponent(hero, 'inspiration');
  const lifted = total + rollDie(inspired.sides);
  logLine(hero, text('roll.inspired_save', { total: lifted }), lifted >= dc ? 'heal' : 'miss');
  return lifted;
}

/** Song of Rest: the bard's music adds 1d6 (1d8 from level 9) to every hero's healing in a short rest. */
export function songOfRest(): void {
  let bard: Player | null = null;
  for (const hero of q.players) if (isActivePlayer(hero) && featureOn(hero, 'song_of_rest')) bard = hero;
  if (!bard) return;
  const sides: DieSides = bard.playerStats.level >= 9 ? 8 : 6;
  for (const hero of q.players) {
    if (!isActivePlayer(hero)) continue;
    const healed = Math.min(hero.health.max - hero.health.current, rollDie(sides));
    hero.health.current += healed;
    if (healed > 0) logLine(hero, text('roll.song_of_rest', { amount: healed }), 'heal');
  }
}

/** Cutting Words: a foe attacks a hero; a lore bard near them, ready, takes the inspiration die off the roll. */
export function withCuttingWords(attack: AttackProfile, attacker: Entity | undefined, target: Entity): AttackProfile {
  if (!isMob(attacker) || !isPlayer(target) || !target.position) return attack;
  for (const bard of q.players) {
    if (!isActivePlayer(bard) || !featureOn(bard, 'cutting_words')) continue;
    if (Math.hypot(bard.position.x - target.position.x, bard.position.y - target.position.y) > BARD_REACH) continue;
    const r = reactionsOf(bard);
    if (r.cutting > 0) continue;
    r.cutting = CUTTING_TICKS;
    logLine(bard, text('roll.cutting_words'), 'heal');
    return { ...attack, attackBonus: attack.attackBonus - rollDie(inspirationDie(bard.playerStats.level)) };
  }
  return attack;
}

/** Blade Flourish: a swords bard's hit deals the inspiration die more, once every 6 seconds. */
export function bladeFlourish(attacker: Entity | undefined, outcome: AttackOutcome): AttackOutcome {
  if (!outcome.hit || !isPlayer(attacker) || !featureOn(attacker, 'blade_flourish')) return outcome;
  const r = reactionsOf(attacker);
  if (r.flourish > 0) return outcome;
  r.flourish = FLOURISH_TICKS;
  return { ...outcome, damage: outcome.damage + rollDie(inspirationDie(attacker.playerStats.level)) };
}

/** Countercharm: every hero within 30 feet is freed from charm, fear, entrancement and madness. */
export function countercharm(bard: Player): void {
  playEffect('sparkle_ring', 'mauve', bard.position.x, bard.position.y, AIM_HEIGHT, 1.6);
  for (const hero of q.players) {
    if (!isActivePlayer(hero) || Math.hypot(hero.position.x - bard.position.x, hero.position.y - bard.position.y) > NEAR_REACH) continue;
    for (const kind of MIND_HOLDS) releaseHold(hero, kind);
  }
}

// ── The cleric ────────────────────────────────────────────────────────────────

/** Every live foe within `reach` of the hero. */
function foesNear(hero: Player, reach: number): Entity[] {
  const found: Entity[] = [];
  for (const foe of nearby(hero.position.x, hero.position.y, reach + MAX_MOB_RADIUS, Sense.mob, scratch)) {
    if (isMob(foe) && foe.health.current > 0 && Math.hypot(foe.position.x - hero.position.x, foe.position.y - hero.position.y) <= reach) found.push(foe);
  }
  return found;
}

/** The most experience an undead may be worth for this cleric's Turn Undead to destroy it (0: none yet). */
function destroysUpTo(cleric: Player): number {
  if (!featureOn(cleric, 'destroy_undead')) return 0;
  return DESTROY_UNDEAD.find((tier) => cleric.playerStats.level >= tier.level)?.xp ?? 0;
}

/** Turn Undead: every undead within 30 feet saves (Wisdom) or flees for a minute; a weak one is destroyed (Destroy Undead). */
export function turnUndead(cleric: Player): void {
  const dc = spellcastingFor(characterSheet(cleric), 'sacred_flame').dc;
  const destroys = destroysUpTo(cleric);
  playEffect('sun_spiral', 'amber', cleric.position.x, cleric.position.y, AIM_HEIGHT, 1.6);
  for (const foe of foesNear(cleric, NEAR_REACH)) {
    if (!foe.mobType || MONSTERS[foe.mobType].creature !== 'undead') continue;
    const save = rollCheck(foeSaveModifier(foe, 'wisdom'), dc, 'normal');
    logAbilitySave(foe, 'wisdom', save.total, save.success);
    if (save.success) continue;
    if (MONSTERS[foe.mobType].xp <= destroys) {
      hitMob(foe, cleric, foe.health?.current ?? 1, true, 'radiant');
      continue;
    }
    holdBody(foe, 'feared', 'fear', world.id(cleric) ?? -1, dc, TURN_TICKS_LONG);
    const hold = foe.spellHolds?.feared;
    if (hold) hold.free = true;
  }
}

/** Radiance of the Dawn: every foe within 30 feet takes 2d10 + the cleric level radiant, half on a Constitution save. */
export function radianceOfTheDawn(cleric: Player): void {
  const dc = spellcastingFor(characterSheet(cleric), 'sacred_flame').dc;
  playEffect('sun_spiral', 'white', cleric.position.x, cleric.position.y, AIM_HEIGHT, 2);
  for (const foe of foesNear(cleric, NEAR_REACH)) {
    const save = rollCheck(foeSaveModifier(foe, 'constitution'), dc, 'normal');
    logAbilitySave(foe, 'constitution', save.total, save.success);
    const rolled = rollDice(DAWN_DICE) + cleric.playerStats.level;
    hitMob(foe, cleric, save.success ? Math.floor(rolled / 2) : rolled, true, 'radiant');
  }
}

/** Warding Flare: once every 30 seconds, the first attack against the light cleric is at disadvantage. */
export function withWardingFlare(attack: AttackProfile, target: Entity): AttackProfile {
  if (!isPlayer(target) || !featureOn(target, 'warding_flare')) return attack;
  const r = reactionsOf(target);
  if (r.flare > 0) return attack;
  r.flare = FLARE_TICKS;
  logLine(target, text('roll.warding_flare'), 'heal');
  return { ...attack, mode: attack.mode === 'advantage' ? 'normal' : 'disadvantage' };
}

/** Guided Strike: the war cleric's next attack roll gets +10. */
export function guidedStrike(cleric: Player): void {
  reactionsOf(cleric).guided = true;
  logLine(cleric, text('roll.guided_strike'), 'heal');
}

export function withGuidedStrike(attack: AttackProfile, attacker: Entity | undefined): AttackProfile {
  const r = isPlayer(attacker) ? attacker.classReactions : undefined;
  if (!r?.guided) return attack;
  r.guided = false;
  return { ...attack, attackBonus: attack.attackBonus + GUIDED_BONUS };
}

/** War Priest: the war cleric's next swing makes one more attack. */
export function warPriest(cleric: Player): void {
  cleric.bonusAttack = true;
  logLine(cleric, text('roll.war_priest'), 'heal');
}

/** Wrath of the Storm: once every 30 s, a foe that strikes the tempest cleric in hand-to-hand takes 2d8 lightning (DEX half). */
export function wrathOfTheStorm(cleric: Player, source: Entity): void {
  if (!isMob(source) || source.health.current <= 0 || !featureOn(cleric, 'wrath_of_the_storm')) return;
  if (Math.hypot(source.position.x - cleric.position.x, source.position.y - cleric.position.y) > MELEE_REACH) return;
  const r = reactionsOf(cleric);
  if (r.wrath > 0) return;
  r.wrath = WRATH_TICKS;
  const dc = spellcastingFor(characterSheet(cleric), 'sacred_flame').dc;
  const save = rollCheck(foeSaveModifier(source, 'dexterity'), dc, 'normal');
  logAbilitySave(source, 'dexterity', save.total, save.success);
  const rolled = rollDice(WRATH_DICE);
  playEffect('crackle_ring', 'azure', source.position.x, source.position.y, AIM_HEIGHT, 1);
  hitMob(source, cleric, save.success ? Math.floor(rolled / 2) : rolled, true, 'lightning');
}

/** Destructive Wrath: for a round the tempest cleric's lightning and thunder deal half again as much. */
export function destructiveWrath(cleric: Player): void {
  reactionsOf(cleric).wrathful = WRATHFUL_TICKS;
  playEffect('crackle_ring', 'white', cleric.position.x, cleric.position.y, AIM_HEIGHT, 1.4);
}

/**
 * Damage a hero deals, as their features shape it: Destructive Wrath's lightning and thunder half again; Thunderbolt Strike's
 * lightning pushes the foe 10 feet away.
 */
export function stormDamage(attacker: Entity | undefined, foe: Entity, damage: number, type: string | undefined): number {
  if (!isPlayer(attacker) || (type !== 'lightning' && type !== 'thunder')) return damage;
  if (type === 'lightning' && featureOn(attacker, 'thunderbolt_strike')) push(attacker, foe);
  return (attacker.classReactions?.wrathful ?? 0) > 0 ? Math.floor(damage * WRATHFUL_SHARE) : damage;
}

function push(from: Player, foe: Entity): void {
  if (!foe.position) return;
  const dx = foe.position.x - from.position.x;
  const dy = foe.position.y - from.position.y;
  const d = Math.hypot(dx, dy) || 1;
  world.addComponent(foe, 'shove', { x: (dx / d) * (PUSH / PUSH_TICKS), y: (dy / d) * (PUSH / PUSH_TICKS), ticks: PUSH_TICKS });
}

/** Blessed Healer: a life cleric whose healing spell mended another hero regains 2 + the spell's level. */
export function blessedHealer(cleric: Player, mended: Player, spellLevel: number): void {
  if (cleric === mended || !featureOn(cleric, 'blessed_healer')) return;
  const healed = Math.min(cleric.health.max - cleric.health.current, 2 + spellLevel);
  cleric.health.current += healed;
}

/** Divine Intervention: every hero within 60 feet is healed to full and freed of every hold. */
export function divineIntervention(cleric: Player): void {
  playEffect('sun_spiral', 'amber', cleric.position.x, cleric.position.y, AIM_HEIGHT, 2.4);
  for (const hero of q.players) {
    if (!isActivePlayer(hero) || Math.hypot(hero.position.x - cleric.position.x, hero.position.y - cleric.position.y) > BARD_REACH) continue;
    hero.health.current = hero.health.max;
    for (const kind of HOLD_KINDS) releaseHold(hero, kind);
    logLine(hero, text('roll.divine_intervention'), 'heal');
  }
}

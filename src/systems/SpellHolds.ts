import { featureOn } from '../rules/ClassFeatures';
import { world, isActivePlayer, isMob, isPlayer, isTarget } from '../world';
import type { Entity, Player, SpellHold, StatName } from '../world';
import { HOLD_CONDITION, HOLD_KINDS } from '../rules/Conditions';
import type { HoldKind } from '../rules/Conditions';
import { SPELLS } from '../rules/Spells';
import type { SpellDef, SpellId } from '../rules/Spells';
import { MONSTERS, immuneTo } from '../rules/Monsters';
import { characterSheet, spellcastingFor } from '../rules/CharacterSheet';
import { rollCheck, rollDie } from '../rules/Dice';
import type { D20Mode, DieSides } from '../rules/Dice';
import { feetToPx } from '../rules/Scale';
import { weaponStats } from '../rules/WeaponTable';
import { areaBounds, areaCentre, inArea } from '../rules/SpellArea';
import { nearby, Sense } from '../ai/perception/spatial';
import { MAX_MOB_RADIUS } from '../entities/MobFactory';
import { playVfx } from '../render/VfxPlayer';
import { SPELL_VFX } from '../render/SpellVfx';
import { playEffect } from '../assets/Effects';
import { AIM_HEIGHT } from '../entities/ProjectileFactory';
import { text } from '../core/texts';
import { logAbilitySave, logLine } from './RollLogSystem';
import { recordSpell } from './CombatLogSystem';
import { heroSaveRoll } from './FeatureSystem';
import { foreseenSave } from './SchoolSystem';
import { charm, statusOf } from './ManeuverSystem';
import { concentrate, endConcentration, inTentacles } from './LastingSpells';
import { inWeb } from './Surfaces';
import { markedSaveMode } from './WeaponMarks';
import type { CurseKind } from '../rules/SpellVariants';

/**
 * Spells that hold a body in a condition (`kind: hex` in src/data/spells.json, and a bolt with a `condition`), heroes and foes
 * alike — the heroes cast them on the foe their crosshair is on, and enemy casters on a hero:
 * - Charm Person: charmed (a foe stands by and strikes nobody until it is hurt, systems/ManeuverSystem.ts `charm`);
 * - Tasha's Hideous Laughter: `laughing` — prone and incapacitated, it can't stand up; it saves again each time it is hurt,
 *   with advantage;
 * - Hold Person: `paralyzed` — incapacitated and frozen still (its animation too), it fails Strength and Dexterity saves, attacks
 *   against it have advantage and a hit from within 5 feet is a critical hit (systems/Strike.ts);
 * - Blindness/Deafness: `blinded` (it cannot see: its attacks at disadvantage, attacks against it at advantage) or `deafened`
 *   (it hears no shouts), as the caster bound it;
 * - Crown of Madness: `maddened` — charmed, it attacks the creature nearest it other than its charmer (systems/Madness.ts);
 * - Ray of Enfeeblement: `enfeebled` — its weapon blows that use Strength deal half damage;
 * - Web: `restrained` — it cannot move, its attacks at disadvantage and attacks against it at advantage, its Dexterity saves at
 *   disadvantage, until a Strength check breaks it free (once a round) or it is out of the webs (systems/Surfaces.ts).
 * A held body saves again at the end of each of its turns (every 6 seconds) and is free on a success; a spell held by
 * concentration lets go when its caster's concentration ends. Each condition shows as a ring under the body
 * (systems/ConditionRingSystem.ts), its name and what it does under the pointer (ui/ConditionTip.ts).
 * The 4th to 6th levels':
 * - Banishment: `banished` — gone to another plane (taken off the map, out of every fight) until the spell ends, then back where
 *   it stood;
 * - Eyebite: asleep (unconscious until hurt), `feared` (panicked) or `sickened` (its attacks at disadvantage), as bound;
 * - Flesh to Stone: `petrifying` — restrained as it hardens, a Constitution save each round frees it, the third failure turns it
 *   to stone: `petrified` (incapacitated, frozen, struck at advantage, half damage) while the caster concentrates.
 */

/** A round of the tabletop game: a held body saves again at the end of each of its turns. */
export const TURN_TICKS = 360;
/** A foe within this far of the crosshair (px, round the middle of its body) is the one a hex picks. */
export const FOE_PICK = 20;
/** At the spell's release the foe aimed at is looked for this many times wider (it may have stepped since the cast began). */
const RELEASE_PICK = 2;
/** The middle of a body lies this far above its feet. */
const BODY_MIDDLE = 14;
/** The foes more a hex cast higher takes must stand within this far of the first (30 feet). */
const CLUSTER_FEET = 30;
/** Should a spell's duration be missing from the file, its hold lasts a minute. */
const FALLBACK_TICKS = 60 * 60;

/** What a hex lays on the foe it takes: a hold, a charm, or (Eyebite) sleep. */
export type HexKind = HoldKind | 'charmed' | 'asleep';

const holders = world.with('spellHolds');
const scratch: Entity[] = [];
const picked: Entity[] = [];

// ── What holds a body ─────────────────────────────────────────────────────────

/** The hold of this kind on the body, if any. */
export function holdOf(body: Entity | undefined, kind: HoldKind): SpellHold | undefined {
  const hold = body?.spellHolds?.[kind];
  return hold && hold.ticks > 0 ? hold : undefined;
}

/** Whether a spell holds the body in this condition now. */
export function heldIn(body: Entity | undefined, kind: HoldKind): boolean {
  return holdOf(body, kind) !== undefined;
}

/**
 * Paralysed, in fits of laughter, entranced by Hypnotic Pattern, retching in Stinking Cloud, or losing a turn to Bestow Curse:
 * it neither moves nor acts.
 */
export function incapacitated(body: Entity | undefined): boolean {
  if (heldIn(body, 'banished') || heldIn(body, 'petrified')) return true;
  return heldIn(body, 'paralyzed') || heldIn(body, 'laughing') || heldIn(body, 'hypnotized') || heldIn(body, 'nauseated') || losingTurn(body);
}

/** Frightened by Fear: it flees from whoever frightened it and attacks nobody (systems/AISystem.ts). */
export function fleeing(body: Entity | undefined): Entity | undefined {
  const hold = holdOf(body, 'feared');
  return hold ? world.entity(hold.by) : undefined;
}

/** The holds no save ends (they last their time, or until hurt): Bestow Curse, Hypnotic Pattern, Stinking Cloud's lost round. */
const NO_SAVE: ReadonlySet<HoldKind> = new Set(['cursed', 'hypnotized', 'nauseated', 'hexed', 'banished', 'petrified']);

/** Bestow Curse's curse on turns has taken this round from the body. */
function losingTurn(body: Entity | undefined): boolean {
  return (holdOf(body, 'cursed')?.lost ?? 0) > 0;
}

/** The body is hexed by this caster (Hex). */
export function hexedBy(body: Entity | undefined, casterId: number): boolean {
  return holdOf(body, 'hexed')?.by === casterId;
}

/** The body is cursed by this caster in this way (Bestow Curse). */
export function cursedBy(body: Entity | undefined, curse: CurseKind, casterId?: number): boolean {
  const hold = holdOf(body, 'cursed');
  return !!hold && hold.curse === curse && (casterId === undefined || hold.by === casterId);
}

// ── Slow ──────────────────────────────────────────────────────────────────────

/** Slow: a slowed body walks at this share of its pace, attacks and casts this many times more slowly, -2 to AC and DEX saves. */
export const SLOWED_PACE = 0.5;
export const SLOWED_PERIOD = 2;
const SLOWED_PENALTY = 2;

export function slowed(body: Entity | undefined): boolean {
  return heldIn(body, 'slowed');
}

/** How much slower a body moves: half as fast while slowed. */
export function slowedPace(body: Entity | undefined): number {
  return slowed(body) ? SLOWED_PACE : 1;
}

/** How many times longer a body's attacks and casts take to come again: twice while slowed. */
export function slowedPeriod(body: Entity | undefined): number {
  return slowed(body) ? SLOWED_PERIOD : 1;
}

/** What a slowed body loses from its Armor Class. */
export function slowedArmorPenalty(body: Entity | undefined): number {
  return slowed(body) ? SLOWED_PENALTY : 0;
}

/** What a slowed body loses from its Dexterity saving throws. */
export function slowedSavePenalty(body: Entity | undefined, stat: StatName): number {
  return stat === 'dexterity' && slowed(body) ? SLOWED_PENALTY : 0;
}

/** A foe's saving throw modifier: its monster block's, less what Slow takes from it. */
export function foeSaveModifier(foe: Entity, stat: StatName): number {
  return (foe.mobType ? MONSTERS[foe.mobType].modifiers[stat] : 0) - slowedSavePenalty(foe, stat);
}

/** Held where it stands: incapacitated, or restrained by webs. */
export function rooted(body: Entity | undefined): boolean {
  return incapacitated(body) || heldIn(body, 'restrained') || heldIn(body, 'petrifying');
}

/** Paralysed or turned to stone: frozen still, even its animation. */
export function frozenStill(body: Entity | undefined): boolean {
  return heldIn(body, 'paralyzed') || heldIn(body, 'petrified');
}

/** A paralysed or petrified body fails every Strength and Dexterity saving throw. */
export function failsSave(body: Entity | undefined, stat: StatName): boolean {
  return (stat === 'strength' || stat === 'dexterity') && (heldIn(body, 'paralyzed') || heldIn(body, 'petrified'));
}

/** Turned to stone, a body takes half the damage of every blow and spell (resistance to all damage). */
export function petrifiedDamage(body: Entity, damage: number): number {
  return heldIn(body, 'petrified') ? Math.floor(damage / 2) : damage;
}

/** Struck at advantage: paralysed, restrained (webs, hardening flesh), blinded, or a statue. */
export function heldOpen(body: Entity | undefined): boolean {
  if (heldIn(body, 'paralyzed') || heldIn(body, 'restrained') || heldIn(body, 'blinded')) return true;
  return heldIn(body, 'petrifying') || heldIn(body, 'petrified');
}

/** Striking at disadvantage: restrained, hardening, blinded or sickened (Eyebite). */
export function heldBack(body: Entity | undefined): boolean {
  if (heldIn(body, 'restrained') || heldIn(body, 'blinded')) return true;
  return heldIn(body, 'petrifying') || heldIn(body, 'sickened');
}

// ── Banishment ────────────────────────────────────────────────────────────────

/** Where a banished body waits, far off the map: nothing reaches it, sees it or is seen by it there. */
const ELSEWHERE = -8192;

/** The body goes to another plane: where it stood is kept in the hold, and it waits off the map. */
function banish(body: Entity, hold: SpellHold): void {
  if (!body.position) return;
  hold.x = body.position.x;
  hold.y = body.position.y;
  showBanishment(body.position.x, body.position.y);
  body.position.x = ELSEWHERE;
  body.position.y = ELSEWHERE;
  if (body.velocity) body.velocity.x = body.velocity.y = 0;
}

/** Banishment ends: the body comes back where it stood. */
function returnFromBanishment(body: Entity, hold: SpellHold): void {
  if (!body.position || hold.x === undefined || hold.y === undefined) return;
  body.position.x = hold.x;
  body.position.y = hold.y;
  if (body.bump) body.bump.x = body.bump.y = 0;
  showBanishment(hold.x, hold.y);
}

/** The rift a body is banished through, and comes back out of. */
function showBanishment(x: number, y: number): void {
  const look = SPELL_VFX.banishment?.impact;
  if (look) playVfx(look, x, y, AIM_HEIGHT);
}

/** A restrained body makes its Dexterity saves at disadvantage, and so do the conditions weapon actions leave (systems/WeaponMarks.ts). */
export function saveMode(body: Entity | undefined, stat: StatName): D20Mode {
  if (stat === 'dexterity' && heldIn(body, 'restrained')) return 'disadvantage';
  return markedSaveMode(body, stat);
}

/** The body is held in a condition by a spell for `ticks`, saving against `dc` at the end of each of its turns. */
export function holdBody(body: Entity, kind: HoldKind, spell: SpellId, by: number, dc: number, ticks: number, curse?: CurseKind): void {
  const holds = body.spellHolds ?? {};
  if (!body.spellHolds) world.addComponent(body, 'spellHolds', holds);
  const hold: SpellHold = { spell, ticks: ticks > 0 ? ticks : FALLBACK_TICKS, by, dc, pulse: TURN_TICKS, ...(curse ? { curse } : {}) };
  holds[kind] = hold;
  if (kind === 'banished') banish(body, hold);
  if (rooted(body) && body.velocity) body.velocity.x = body.velocity.y = 0;
}

/** The hold of this kind lets go of the body (said over its head when `told`). */
export function releaseHold(body: Entity, kind: HoldKind, told = true): void {
  const holds = body.spellHolds;
  const hold = holds?.[kind];
  if (!holds || !hold) return;
  if (kind === 'banished') returnFromBanishment(body, hold);
  delete holds[kind];
  if (told) logLine(body, text('roll.hold_ends', { condition: text(`condition.${kind}.name`) }), 'heal');
  if (Object.keys(holds).length === 0) world.removeComponent(body, 'spellHolds');
}

/** Every hold the caster's spell keeps on anyone lets go (their concentration on it ended). */
export function endHoldsOf(casterId: number, spell: SpellId): void {
  for (let i = holders.entities.length - 1; i >= 0; i--) letGoOf(holders.entities[i], casterId, spell);
}

/** Every hold of the caster's spell on one body lets go. */
function letGoOf(body: Entity, casterId: number, spell: SpellId): void {
  for (const kind of HOLD_KINDS) if (heldBy(body.spellHolds?.[kind], casterId, spell)) releaseHold(body, kind);
}

/** Whether a hold is the caster's spell's, still holding. */
const heldBy = (hold: SpellHold | undefined, casterId: number, spell: SpellId): boolean =>
  !!hold && hold.by === casterId && hold.spell === spell && hold.ticks > 0;

/** Whether the caster's spell still holds anyone. */
export function holdsAnyone(casterId: number, spell: SpellId): boolean {
  for (const body of holders) {
    if (HOLD_KINDS.some((kind) => heldBy(body.spellHolds[kind], casterId, spell))) return true;
  }
  return false;
}

// ── Who a hex takes ───────────────────────────────────────────────────────────

/** A body's Intelligence score: a foe's from its monster block, a hero's from their sheet. */
function intelligenceOf(body: Entity): number {
  if (body.mobType) return MONSTERS[body.mobType].abilities.intelligence;
  return isPlayer(body) ? characterSheet(body).scores.intelligence : 0;
}

/** Whether the spell can hold this body at all: of a creature type it takes, clever enough, not immune to its condition. */
export function takes(def: SpellDef, kind: HexKind, body: Entity): boolean {
  // Every hero is a humanoid.
  const type = body.mobType ? MONSTERS[body.mobType].creature : 'humanoid';
  if (def.creatures && !def.creatures.includes(type)) return false;
  if (intelligenceOf(body) < def.minIntelligence) return false;
  const condition = kind === 'charmed' || kind === 'asleep' ? (kind === 'asleep' ? 'unconscious' : 'charmed') : HOLD_CONDITION[kind];
  // Eyebite's sleep takes no undead (they never sleep).
  if (kind === 'asleep' && type === 'undead') return false;
  // The archfey's warlock cannot be charmed (Beguiling Defences).
  if (condition === 'charmed' && isPlayer(body) && featureOn(body, 'beguiling_defences')) return false;
  return !(body.mobType && condition && immuneTo(body.mobType, condition));
}

/** The live foe under the crosshair at (x, y): the one whose body's middle lies nearest it, within `pick` (px). */
export function foeAt(x: number, y: number, pick = FOE_PICK): Entity | undefined {
  let best: Entity | undefined;
  let bestD = pick;
  for (const foe of nearby(x, y + BODY_MIDDLE, pick + MAX_MOB_RADIUS, Sense.mob, scratch)) {
    if (!isMob(foe) || foe.health.current <= 0 || foe.invisible) continue;
    const d = Math.hypot(foe.position.x - x, foe.position.y - BODY_MIDDLE - y);
    if (d > bestD) continue;
    best = foe;
    bestD = d;
  }
  return best;
}

/** Whether the foe stands within the spell's reach of the caster. */
export function foeInReach(caster: Entity, foe: Entity | undefined, def: SpellDef): boolean {
  if (!foe?.position || !caster.position) return false;
  return Math.hypot(foe.position.x - caster.position.x, foe.position.y - caster.position.y) <= def.range;
}

/** How far a foe stands from a point (for picking the nearest; a foe with no place counts as far off). */
function distanceFrom(foe: Entity, x: number, y: number): number {
  return foe.position ? Math.hypot(foe.position.x - x, foe.position.y - y) : Infinity;
}

/** Puts a foe into the picked list (after the first), kept nearest first, no longer than `most`. */
function pickNearer(foe: Entity, x: number, y: number, most: number): void {
  const d = distanceFrom(foe, x, y);
  let at = picked.length;
  while (at > 1 && distanceFrom(picked[at - 1], x, y) > d) at--;
  if (at > most) return;
  picked.splice(at, 0, foe);
  if (picked.length > most) picked.length = most;
}

/**
 * The foes a hex cast at `first` takes: it, and for each level cast above its own one more of those standing nearest it
 * (a reused list: read it at once). The aim guide frames them all before the cast (systems/AimGuideSystem.ts).
 */
export function hexTargets(def: SpellDef, first: Entity): readonly Entity[] {
  picked.length = 0;
  picked.push(first);

  const more = def.targetsPerLevel * Math.max(0, def.level - SPELLS[def.id].level);
  if (more <= 0 || !first.position) return picked;
  const { x, y } = first.position;
  for (const foe of nearby(x, y, feetToPx(CLUSTER_FEET), Sense.mob, scratch)) {
    if (foe === first || !isMob(foe) || foe.health.current <= 0 || foe.invisible) continue;
    pickNearer(foe, x, y, more + 1);
  }
  return picked;
}

/** A foe fighting the heroes makes its save against Charm Person with advantage. */
const fighting = (foe: Entity): boolean => foe.ai?.state === 'engage' || foe.ai?.state === 'alert';

/**
 * A hex the hero casts at the foe under the crosshair (and, cast higher, the foes nearest it): each it can take saves against
 * the caster's spell DC or is held. Returns whether anyone was held (a spell held by concentration holds them from now on).
 */
export function castHex(caster: Player, def: SpellDef, x: number, y: number, kind: HexKind, curse?: CurseKind): boolean {
  if (isAreaHex(def)) return castAreaHex(caster, def, x, y, kind);
  // The foe may have stepped a little since the cast began: it is looked for a little wider.
  const first = foeAt(x, y, FOE_PICK * RELEASE_PICK);
  if (!first || !foeInReach(caster, first, def)) return false;
  const dc = spellcastingFor(characterSheet(caster), def.id).dc;
  const by = world.id(caster) ?? -1;
  // The spell held before ends first, so the holds this cast lays are not let go with it (the same spell cast again).
  if (def.concentration) endConcentration(caster);
  let held: Entity | undefined;
  for (const foe of hexTargets(def, first)) {
    if (hexFoe(caster, def, foe, kind, dc, by, curse)) held ??= foe;
  }
  if (def.concentration && held) concentrate(caster, def.id, world.id(held) ?? -1, def.durationTicks);
  return held !== undefined;
}

/** A hex with an area of its own (Slow, Fear, Hypnotic Pattern): cast at a point, it takes the foes there, not one aimed at. */
export function isAreaHex(def: SpellDef): boolean {
  return def.kind === 'hex' && def.radius > 0;
}

const inAreaScratch: Entity[] = [];
const aimed = { x: 0, y: 0 };
const around = { x: 0, y: 0, r: 0 };

/**
 * The foes an area hex cast towards (x, y) takes: those in its cone from the caster, or in its cube round the point aimed at
 * (no further than the spell's reach); the nearest first, no more than its `most` (0: all of them). A reused list.
 */
export function areaHexTargets(caster: Entity, def: SpellDef, x: number, y: number): readonly Entity[] {
  picked.length = 0;
  if (!caster.position) return picked;
  const from = caster.position;
  const centre = areaCentre(def, from, { x, y }, aimed);
  const bounds = areaBounds(def, from, centre, around);
  const most = def.most > 0 ? def.most : Infinity;
  for (const foe of nearby(bounds.x, bounds.y, bounds.r + MAX_MOB_RADIUS, Sense.mob, inAreaScratch)) {
    if (!isMob(foe) || foe.health.current <= 0 || foe.invisible) continue;
    if (!inArea(def, from, centre, foe.position.x, foe.position.y)) continue;
    pickNearer(foe, centre.x, centre.y, most);
  }
  return picked;
}

/** An area hex: every foe it takes saves or is held; the caster concentrates on it if anyone was. */
function castAreaHex(caster: Player, def: SpellDef, x: number, y: number, kind: HexKind): boolean {
  const dc = spellcastingFor(characterSheet(caster), def.id).dc;
  const by = world.id(caster) ?? -1;
  if (def.concentration) endConcentration(caster);
  let held: Entity | undefined;
  for (const foe of [...areaHexTargets(caster, def, x, y)]) {
    if (hexFoe(caster, def, foe, kind, dc, by)) held ??= foe;
  }
  if (def.concentration && held) concentrate(caster, def.id, world.id(held) ?? -1, def.durationTicks);
  return held !== undefined;
}

/** One foe a hex reaches: its particles on it, then a save, else the hold. Returns whether it was held. */
function hexFoe(caster: Player, def: SpellDef, foe: Entity, kind: HexKind, dc: number, by: number, curse?: CurseKind): boolean {
  showHex(def, foe);
  if (!takes(def, kind, foe)) {
    logLine(foe, text('roll.unaffected'), 'miss');
    return false;
  }
  // A hex with no save (Hex) takes the foe at once.
  if (!def.save) {
    layHold(foe, def, kind, by, dc, curse);
    return true;
  }
  const stat = def.save;
  const modifier = foeSaveModifier(foe, stat);
  const save = kind === 'charmed' && fighting(foe) ? advantageSave(foe, caster, modifier, dc) : foreseenSave(foe, caster, modifier, dc);
  logAbilitySave(foe, stat, save.total, save.success);
  recordSpell(caster, def.id, save.success ? 'saved' : 'auto', 0, save.total);
  if (save.success) return false;
  layHold(foe, def, kind, by, dc, curse);
  return true;
}

/** A foe's save with advantage (Charm Person on a foe it is fighting): the better of two. */
function advantageSave(foe: Entity, caster: Player, modifier: number, dc: number): { total: number; success: boolean } {
  const first = foreseenSave(foe, caster, modifier, dc);
  if (first.success) return first;
  return foreseenSave(foe, caster, modifier, dc);
}

/** The hold takes the body, and it is said over its head; a hero it incapacitates loses the spell they concentrate on. */
function layHold(body: Entity, def: SpellDef, kind: HexKind, by: number, dc: number, curse?: CurseKind): void {
  if (kind === 'charmed') charm(body, by, def.durationTicks);
  else if (kind === 'asleep') fallAsleep(body, by, def.durationTicks);
  else holdBody(body, kind, def.id, by, dc, def.durationTicks, curse);
  logLine(body, curse ? text(`condition.${curse}.name`) : kind === 'asleep' ? text('roll.asleep') : text(`condition.${kind}.name`), 'hit');
  if (isPlayer(body) && incapacitated(body)) endConcentration(body);
}

/** Eyebite's sleep: unconscious until hurt or the time runs out (the same sleep as the Sleep spell's, systems/SleepSpell.ts). */
function fallAsleep(body: Entity, by: number, ticks: number): void {
  const status = statusOf(body, by);
  status.asleep = Math.max(status.asleep ?? 0, ticks > 0 ? ticks : FALLBACK_TICKS);
  if (body.velocity) body.velocity.x = body.velocity.y = 0;
}

/** A hex's particles on the body it reaches (render/SpellVfx.ts), else its library effect there. */
function showHex(def: SpellDef, body: Entity): void {
  if (!body.position) return;
  const look = SPELL_VFX[def.id]?.impact;
  if (look) playVfx(look, body.position.x, body.position.y, AIM_HEIGHT);
  else playEffect(def.effect.shape, def.effect.colour, body.position.x, body.position.y, AIM_HEIGHT, def.effect.scale);
}

/** A bolt with a condition struck (Ray of Enfeeblement): its target is held in it, with no save until its turn ends. */
export function holdOnHit(caster: Entity | undefined, def: SpellDef, target: Entity): void {
  if (!def.condition || def.condition === 'charmed' || !caster) return;
  const dc = isPlayer(caster) ? spellcastingFor(characterSheet(caster), def.id).dc : 0;
  holdBody(target, def.condition, def.id, world.id(caster) ?? -1, dc, def.durationTicks);
  logLine(target, text(`condition.${def.condition}.name`), 'hit');
  if (isPlayer(caster) && def.concentration) concentrate(caster, def.id, world.id(target) ?? -1, def.durationTicks);
}

/**
 * An enemy caster's hex on a hero (Hold Person): a save against its DC (the hero's features and all), else the hero is held.
 * Returns whether they were.
 */
export function hexHero(mob: Entity, def: SpellDef, hero: Player, dc: number): boolean {
  if (!def.condition || def.condition === 'charmed') return false;
  showHex(def, hero);
  if (!takes(def, def.condition, hero)) return false;
  const stat = def.save ?? 'wisdom';
  const save = heroSaveRoll(hero, stat, dc, rollDie, mob);
  logAbilitySave(hero, stat, save.total, save.success);
  if (save.success) return false;
  layHold(hero, def, def.condition, world.id(mob) ?? -1, dc, def.condition === 'cursed' ? 'curse_attacks' : undefined);
  return true;
}

// ── Every round ───────────────────────────────────────────────────────────────

/** The save that ends a hold (a Strength check to break out of webs), shown over the head; `advantage` when hurt. */
function savesOut(body: Entity, kind: HoldKind, hold: SpellHold, advantage: boolean): boolean {
  const stat: StatName = kind === 'restrained' ? 'strength' : SPELLS[hold.spell].save ?? 'wisdom';
  // Breaking free of webs is an ability check: a rogue's Reliable Talent never rolls under 10 for it.
  const reliable = kind === 'restrained' && isPlayer(body) && featureOn(body, 'reliable_talent');
  const save = reliable ? heroSaveRoll(body, stat, hold.dc, reliableDie) : isPlayer(body) ? heroSave(body, stat, hold.dc, advantage) : foeSave(body, stat, hold.dc, advantage);
  logAbilitySave(body, stat, save.total, save.success);
  return save.success;
}

/** Reliable Talent's d20: never under 10. */
const RELIABLE_FLOOR = 10;
const reliableDie = (sides: DieSides): number => (sides === 20 ? Math.max(RELIABLE_FLOOR, rollDie(sides)) : rollDie(sides));

function heroSave(hero: Player, stat: StatName, dc: number, advantage: boolean): { total: number; success: boolean } {
  const first = heroSaveRoll(hero, stat, dc);
  return first.success || !advantage ? first : heroSaveRoll(hero, stat, dc);
}

function foeSave(foe: Entity, stat: StatName, dc: number, advantage: boolean): { total: number; success: boolean } {
  if (failsSave(foe, stat)) return { total: 0, success: false };
  const modifier = foeSaveModifier(foe, stat);
  return rollCheck(modifier, dc, advantage ? 'advantage' : saveMode(foe, stat));
}

/** Whether whoever cast a hold has let go of it: fallen, gone, or no longer concentrating on it. */
function casterLetGo(hold: SpellHold): boolean {
  const caster = world.entity(hold.by);
  if (!caster || caster.removed || (caster.health?.current ?? 0) <= 0) return true;
  return isPlayer(caster) && !hold.free && SPELLS[hold.spell].concentration && caster.concentration?.spell !== hold.spell;
}

/** One hold a tick on: it ends with its time, its caster's hold on it, or (webs) once out of them; each round a save. */
function tickHold(body: Entity, kind: HoldKind, hold: SpellHold): void {
  const out = kind === 'restrained' && body.position ? !inWeb(body.position.x, body.position.y) && !inTentacles(body.position.x, body.position.y) : false;
  if (--hold.ticks <= 0 || out || casterLetGo(hold)) {
    releaseHold(body, kind);
    return;
  }
  if (hold.lost) hold.lost--;
  if (--hold.pulse > 0) return;
  hold.pulse = TURN_TICKS;
  // A curse lasts its time (no save ends it); a curse on turns asks a save each round, failed, the round is lost.
  if (NO_SAVE.has(kind)) {
    if (hold.curse === 'curse_turn' && !savesOut(body, kind, hold, false)) loseTurn(body, hold);
    return;
  }
  if (savesOut(body, kind, hold, false)) releaseHold(body, kind);
  else if (kind === 'petrifying') harden(body, hold);
}

/** Flesh to Stone fails its round's save: once it has failed three, the body turns to stone for the rest of the spell. */
const STONE_AFTER_FAILS = 3;
function harden(body: Entity, hold: SpellHold): void {
  hold.fails = (hold.fails ?? 0) + 1;
  if (hold.fails < STONE_AFTER_FAILS) return;
  releaseHold(body, 'petrifying', false);
  holdBody(body, 'petrified', hold.spell, hold.by, hold.dc, hold.ticks);
  logLine(body, text('condition.petrified.name'), 'hit');
  const look = SPELL_VFX.flesh_to_stone?.impact;
  if (look && body.position) playVfx(look, body.position.x, body.position.y, AIM_HEIGHT);
}

/** Bestow Curse takes this round from the body: it stands still and does nothing until the round is out. */
function loseTurn(body: Entity, hold: SpellHold): void {
  hold.lost = TURN_TICKS;
  if (body.velocity) body.velocity.x = body.velocity.y = 0;
  logLine(body, text('roll.turn_lost'), 'hit');
}

/** Each hold on a body a tick on. */
function tickHolds(body: Entity): void {
  for (const kind of HOLD_KINDS) {
    const hold = body.spellHolds?.[kind];
    if (hold) tickHold(body, kind, hold);
  }
}

/** Whether a body is still there to be held. */
const standing = (body: Entity): boolean => !body.removed && (body.health?.current ?? 0) > 0 && (!isPlayer(body) || isActivePlayer(body));

/** Every held body: its holds run down and are saved against; one held where it stands does not move. */
export function updateSpellHolds(): void {
  for (let i = holders.entities.length - 1; i >= 0; i--) {
    const body = holders.entities[i];
    if (!standing(body)) {
      world.removeComponent(body, 'spellHolds');
      continue;
    }
    tickHolds(body);
    if (rooted(body) && body.velocity) body.velocity.x = body.velocity.y = 0;
  }
}

/** A body in fits of laughter is hurt: it saves again, with advantage, and is free on a success. */
export function shakeOff(body: Entity): void {
  const hold = holdOf(body, 'laughing');
  if (hold && savesOut(body, 'laughing', hold, true)) releaseHold(body, 'laughing');
  // Hurt, a body entranced by Hypnotic Pattern comes to.
  if (heldIn(body, 'hypnotized')) releaseHold(body, 'hypnotized');
}

// ── What holds do to blows ────────────────────────────────────────────────────

/** Whether the attacker's weapon blow uses Strength (Ray of Enfeeblement halves it): a hero's sheet says; a foe's weapon does. */
function strengthBlow(attacker: Entity): boolean {
  if (isPlayer(attacker)) return characterSheet(attacker).attack.ability === 'strength';
  if (!attacker.mobType || !attacker.mobWeapon) return true;
  const rule = weaponStats(attacker.mobWeapon);
  const mods = MONSTERS[attacker.mobType].modifiers;
  if (rule.properties.includes('finesse')) return mods.strength >= mods.dexterity;
  return rule.range !== 'ranged';
}

/** The damage of a weapon blow by an enfeebled attacker using Strength: half of it. */
export function enfeebledDamage(attacker: Entity | undefined, damage: number): number {
  if (!attacker || !heldIn(attacker, 'enfeebled') || !strengthBlow(attacker)) return damage;
  return Math.floor(damage / 2);
}

/** Every live foe that is not this one, the nearest first within `reach` (for a maddened foe, systems/Madness.ts). */
export function nearestOther(body: Entity, reach: number): Entity | undefined {
  if (!body.position) return undefined;
  let best: Entity | undefined;
  let bestD = reach;
  for (const other of nearby(body.position.x, body.position.y, reach, Sense.mob, scratch)) {
    if (other === body || !isTarget(other) || other.health.current <= 0 || !other.ai) continue;
    const d = Math.hypot(other.position.x - body.position.x, other.position.y - body.position.y);
    if (d > bestD) continue;
    best = other;
    bestD = d;
  }
  return best;
}

/** Whether a hero cannot act now: held by a spell (paralysed, laughing) or down on the floor (slipped): no swing, shot nor spell. */
export function heroHeld(hero: Pick<Player, 'spellHolds' | 'knockedDown'>): boolean {
  return incapacitated(hero) || (hero.knockedDown ?? 0) > 0;
}

/** The holds on a body, in the order of HOLD_KINDS (for the HUD's lines and the condition tooltip). */
export function holdsOn(body: Entity): { kind: HoldKind; hold: SpellHold }[] {
  const list: { kind: HoldKind; hold: SpellHold }[] = [];
  for (const kind of HOLD_KINDS) {
    const hold = holdOf(body, kind);
    if (hold) list.push({ kind, hold });
  }
  return list;
}

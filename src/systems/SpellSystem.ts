import { castArcaneGate } from './ArcaneGate';
import { isPactSpell, pactCastLevel, pactOf, pactRecharge, spendPactSlot } from './PactMagic';
import { blessedHealer } from './Divinity';
import { spellName } from '../rules/Names';
import { repel } from './ClassReactions';
import { corpseAt, raiseCorpse, tooMighty } from './SummonSystem';
import { world, q, isActivePlayer, isPlayer, isTarget, QUICK_SLOTS, Team } from '../world';
import { bindingActionId } from '../rules/WeaponActions';
import type { WeaponActionId } from '../rules/WeaponActions';
import { useWeaponAction } from './WeaponActions';
import type { Entity, InventoryItem, Player, SpellEffect } from '../world';
import type { ItemSquare } from '../network/protocol';
import { bindingItemId } from '../rules/Throwables';
import type { ThrowableId } from '../rules/Throwables';
import { bindingScrollId, isScrollSpell } from '../rules/Scrolls';
import { firstOfKind, spendItem, useBarItem as useItemFromBag } from '../game/PlayerActions';
import { SCROLL_READ, SPELL_VFX } from '../render/SpellVfx';
import type { DamageType } from '../rules/DamageTypes';
import { hurtPlayer } from './CombatSystem';
import type { Level } from '../level/Level';
import { bonusSwing, earnBonusAttack, hitMob } from './SwordSystem';
import { bonusShot, holdsBow } from './ArrowSystem';
import { spellSaveMode } from './ManeuverSystem';
import { strike } from './Strike';
import { logHeal, logLine, logSaveDamage } from './RollLogSystem';
import { recordSpell } from './CombatLogSystem';
import { characterSheet, lowestFace, spellcastingFor } from '../rules/CharacterSheet';
import type { CharacterSheet } from '../rules/CharacterSheet';
import { heroClass, spellLevelFor } from '../rules/Classes';
import { bindingFeatureId, featureCooldown, featureOn, featureOfClass, hasClassFeature } from '../rules/ClassFeatures';
import { switchFeat, usedFeature } from './FeatureSystem';
import { foreseeHit, foreseenSave, grimHarvest, savedDamage, sculptAt, spellCast, spellDamageBonus, splitEnchantment } from './SchoolSystem';
import { castBuff, castWater, castZone, chargesWater, conducted, electrify, electrifyArea, reachedPuddle } from './LastingSpells';
import { FEATS, bindingFeatId } from '../rules/Feats';
import { passiveFeats } from '../rules/Build';
import { useFeat } from './FeatActions';
import type { FeatId } from '../rules/Feats';
import { SPELLS, TICKS_PER_SECOND, isSpellId } from '../rules/Spells';
import type { SpellId } from '../rules/Spells';
import { castDef, quickBinding } from '../rules/Spellbook';
import type { QuickBinding } from '../rules/Spellbook';
import type { SpellDef } from '../rules/Spells';
import { MONSTERS } from '../rules/Monsters';
import { MIN_HIT_DAMAGE } from '../rules/Combat';
import type { AttackProfile } from '../rules/Combat';
import { diceRange, plus, rollCheck, rollDice, rollDie } from '../rules/Dice';
import type { Dice } from '../rules/Dice';
import { spawnFx } from '../entities/FxFactory';
import { AIM_HEIGHT, createSpellBolt } from '../entities/ProjectileFactory';
import { playEffect } from '../assets/Effects';
import { areaBounds, areaCentre, fromHands, handsLength, inArea } from '../rules/SpellArea';
import { playVfx } from '../render/VfxPlayer';
import { SPELL_STATS } from '../entities/WeaponStats';
import { MAX_MOB_RADIUS } from '../entities/MobFactory';
import { sound } from '../audio/SoundPlayer';
import { SPELL_IMPACTS, SPELL_SOUNDS } from '../audio/SoundBank';
import { nearby, Sense } from '../ai/perception/spatial';
import { screenToWorld } from '../render/Camera';
import { text } from '../core/texts';
import { notePressed, shotAttack } from './CloseQuarters';
import { withDamageType } from '../rules/DamageChoice';
import { castGrease } from './LastingSpells';
import { castDancingLights } from './DancingLights';
import { igniteGrease } from './Surfaces';
import { castSleep, lull, lulls } from './SleepSpell';
import { allyAt, allyInReach, castOnAlly } from './AllySpells';
import { castFogCloud } from './FogCloud';
import { elementalHit } from './WeaponHits';
import { castHex, foeAt, foeInReach, foeSaveModifier, heroHeld, holdOnHit, isAreaHex, slowedPeriod } from './SpellHolds';
import type { HexKind } from './SpellHolds';
import { revealOnAct } from './Invisibility';
import { castGust } from './GustOfWind';
import { castMistyStep, stepTarget } from './MistyStep';
import { EYEBITE_HOLDS, boundVariant, isCurse, isEyebite } from '../rules/SpellVariants';
import type { CurseKind } from '../rules/SpellVariants';
import type { SpellVariant } from '../rules/SpellVariants';
import type { HoldKind } from '../rules/Conditions';

/**
 * Spells (src/data/spells.json): a quick-bar key casts its square's spell; right click and the cast key cast the one last picked. There are
 * no spell slots — each spell recovers for a while after it is cast. A bolt flies and is rolled to hit; a
 * magic missile's darts always hit; a burst makes everyone in it save against the caster's spell DC (half
 * damage on a success); a heal mends the caster. Each strikes with its effect from the effects library. Buffs, zones and
 * puddles of water last after the cast (systems/LastingSpells.ts).
 */

const bolts = world.with('projectile', 'position', 'velocity');
/** The glint an arrow leaves where it strikes (from the effects library), and its size. */
const ARROW_HIT_EFFECT = 'x_glint';
const ARROW_HIT_COLOUR = 'white';
const ARROW_HIT_SCALE = 0.5;
type Bolt = (typeof bolts)['entities'][number];

/** Bolts reach this far at most beyond their own position to touch a body. */
const BOLT_QUERY_RADIUS = MAX_MOB_RADIUS + SPELL_STATS.reachY;
/** A magic missile's darts leave one after another along the same line, this many ticks apart. */
const DART_GAP_TICKS = 5;
/** "Recovering" and "not yet" are said at most this often while the cast key is held. */
const FEEDBACK_TICKS = 30;
const victims: Entity[] = [];
const aimed = { x: 0, y: 0 };
const facing = { x: 0, y: 1 };
const bounds = { x: 0, y: 0, r: 0 };
/** A healing spell's light rises round a hero from this far above their feet (the ring of it about their waist). */
const HEAL_LIFT = 8;
/** A cone leaves the caster's hands this far above their feet. */
const CONE_HANDS = 12;
/** A fiery bolt ending sets alight grease this near where it ends (px). */
const FIRE_TOUCH = 8;

/** Where a projectile ends: the spell's effect (and a caster's own burst art) where it struck; an arrow glints. */
function burst(bolt: Bolt, struck: boolean): void {
  const p = bolt.position;
  const { arrow, burst: art, impact, spell } = bolt.projectile;
  if (arrow && struck) playEffect(ARROW_HIT_EFFECT, ARROW_HIT_COLOUR, p.x, p.y, AIM_HEIGHT, ARROW_HIT_SCALE);
  if (arrow && struck) sound.playSound('arrow_hit', p.x, p.y);
  if (spell) sound.playSound(SPELL_IMPACTS[bolt.projectile.damageType ?? SPELLS[spell].damageType], p.x, p.y);
  if (art) spawnFx(p.x, p.y, art.sheet, art.count, art.count * art.frameTime, { first: art.first, scale: art.scale, yOffset: AIM_HEIGHT });
  // A spell with particles of its own strikes in them (render/SpellVfx.ts), every other in its library effect.
  const particles = spell ? SPELL_VFX[spell]?.impact : undefined;
  if (particles) playVfx(particles, p.x, p.y, AIM_HEIGHT);
  else if (impact) playEffect(impact.shape, impact.colour, p.x, p.y, AIM_HEIGHT, impact.scale);
  // Fire sets grease alight where it ends.
  if (spell && (bolt.projectile.damageType ?? SPELLS[spell].damageType) === 'fire') igniteGrease(p.x, p.y, FIRE_TOUCH, bolt.projectile.owner ?? -1);
  // An evoker's spell leaves its Sculpt Spells bubble where it landed.
  if (spell && bolt.projectile.owner !== undefined) sculptAt(world.entity(bolt.projectile.owner), spell, p.x, p.y, SPELLS[spell].radius);
  world.addComponent(bolt, 'removed', true);
}

function canCast(caster: Player): boolean {
  return caster.health.current > 0 && caster.respawnTicks === undefined && !caster.swordSwing && !caster.falling && !(caster.castCooldown ?? 0) && !heroHeld(caster);
}

/** What the caster bound to the quick-bar square they picked (known or not yet), if the square holds anything. */
function chosenBinding(caster: Player): QuickBinding | null {
  return quickBinding(caster, caster.playerInput.spellSlot);
}

/** Each spell's recovery runs down a tick. */
function recover(caster: Player): void {
  const recovery = caster.spellbook?.recovery;
  if (!recovery) return;
  for (let i = 0; i < recovery.length; i++) if (recovery[i] > 0) recovery[i]--;
}

/** The point aimed at: this screen's pointer for the local player, the crosshair their browser sent for a guest. */
function aimPoint(caster: Player): { x: number; y: number } {
  if (caster.aimWorld) return caster.aimWorld;
  return screenToWorld(caster.playerInput.mouseX, caster.playerInput.mouseY, aimed);
}

/** Why nothing is cast, said over the caster's head (not every tick while the key is held). */
function refuse(caster: Player, line: string): void {
  logLine(caster, line, 'miss');
  sound.playSound('fail', caster.position.x, caster.position.y);
  caster.castCooldown = FEEDBACK_TICKS;
}

/** What is said when a feature can't be used. */
const FEATURE_REFUSALS = {
  unworked: 'roll.feature_unworked', no_dice: 'roll.no_dice_left', no_ally: 'roll.no_ally', hp_full: 'roll.hp_full', no_foe: 'roll.no_foe', no_room: 'roll.no_room',
  no_charges: 'roll.no_charges', not_singing: 'roll.not_singing',
} as const;

/** The cast key on a class feature: it is used at once if the hero has it, it is worked and its square has recovered. */
function startFeature(caster: Player, id: string, level: Level): void {
  const slot = caster.playerInput.spellSlot;
  const def = featureOfClass(heroClass(caster.heroClass).dndClass, id);
  if (!def || def.kind !== 'active' || !hasClassFeature(caster, id)) {
    refuse(caster, text('roll.no_spell'));
    return;
  }
  const book = caster.spellbook ?? (caster.spellbook = { recovery: Array.from({ length: QUICK_SLOTS }, () => 0) });
  const left = book.recovery[slot] ?? 0;
  if (left > 0) {
    refuse(caster, text('roll.spell_recovering', { seconds: (left / TICKS_PER_SECOND).toFixed(1) }));
    return;
  }
  const result = usedFeature(caster, id, slot, level, aimPoint(caster));
  if (result !== 'ok') {
    refuse(caster, text(FEATURE_REFUSALS[result]));
    return;
  }
  // A feature used by charges (Bladesong) waits on its charges, not on its square.
  book.recovery[slot] = def.charges ? 0 : Math.round(featureCooldown(def, caster.playerStats.level) * TICKS_PER_SECOND);
  caster.castCooldown = SPELL_STATS.cooldown;
}

/** What is said when a feat used from the quick bar can't be. */
const FEAT_REFUSALS = { unworked: 'roll.feature_unworked', no_foe: 'roll.no_foe', not_melee: 'roll.not_melee' } as const;

/** The cast key on a Passive Feat used from the quick bar (Charger): used now if the hero has it and its square has recovered. */
function startFeat(caster: Player, feat: FeatId, level: Level): void {
  const slot = caster.playerInput.spellSlot;
  if (!passiveFeats(heroClass(caster.heroClass), caster.playerStats.level, caster.build).includes(feat)) {
    refuse(caster, text('roll.no_spell'));
    return;
  }
  const book = caster.spellbook ?? (caster.spellbook = { recovery: Array.from({ length: QUICK_SLOTS }, () => 0) });
  const left = book.recovery[slot] ?? 0;
  if (left > 0) {
    refuse(caster, text('roll.spell_recovering', { seconds: (left / TICKS_PER_SECOND).toFixed(1) }));
    return;
  }
  const result = useFeat(caster, feat, level, aimPoint(caster));
  if (result !== 'ok') {
    refuse(caster, text(FEAT_REFUSALS[result]));
    return;
  }
  book.recovery[slot] = Math.round(FEATS[feat].cooldown * TICKS_PER_SECOND);
  caster.castCooldown = SPELL_STATS.cooldown;
}

/** What is said when a weapon action used from the quick bar can't be. */
const ACTION_REFUSALS = {
  no_weapon: 'roll.action_no_weapon', untrained: 'roll.action_untrained', spent: 'roll.action_spent', not_sprinting: 'roll.action_not_sprinting',
} as const;

/** The cast key on a weapon action (systems/WeaponActions.ts): used now, or the hero says why not. */
function startWeaponAction(caster: Player, id: WeaponActionId, level: Level): void {
  const result = useWeaponAction(caster, id, level, aimPoint(caster));
  if (result !== 'ok') refuse(caster, text(ACTION_REFUSALS[result]));
  caster.castCooldown = SPELL_STATS.cooldown;
}

/** The cast key on a toggle Passive Feat: it switches on or off (a short pause before the next press counts). */
function switchFeatFromBar(caster: Player, feat: FeatId): void {
  if (!switchFeat(caster, feat)) {
    refuse(caster, text('roll.no_spell'));
    return;
  }
  caster.castCooldown = SPELL_STATS.cooldown;
}

/**
 * Where a spell about to be cast goes, or null (said over the caster's head; nothing starts and nothing recovers) when it has
 * nowhere to go: a spell for a companion needs one within its reach where it is aimed, a hex a foe under the crosshair within
 * its range, Misty Step a free place to step to (it steps there, found now).
 */
function castTarget(caster: Player, def: SpellDef, level: Level): { x: number; y: number } | null {
  const target = aimPoint(caster);
  if (def.kind === 'ally' && !allyInReach(caster, allyAt(caster, target.x, target.y), def)) {
    refuse(caster, text('roll.no_companion'));
    return null;
  }
  if (def.kind === 'hex' && !isAreaHex(def) && !foeInReach(caster, foeAt(target.x, target.y), def)) {
    refuse(caster, text('roll.no_target'));
    return null;
  }
  // Counterspell is never cast by hand: ready on the quick bar, it reacts by itself (systems/Counterspell.ts).
  if (def.kind === 'counter' || def.kind === 'rebuke') {
    refuse(caster, text('roll.counter_auto', { spell: spellName(def.id) }));
    return null;
  }
  const corpse = def.kind === 'raise' ? corpseAt(caster, target.x, target.y, def.range) : undefined;
  if (def.kind === 'raise' && !corpse) {
    refuse(caster, text('roll.no_corpse'));
    return null;
  }
  // Create Undead raises only a foe weaker than the caster.
  if (corpse && def.raises === 'mummy' && tooMighty(caster, corpse)) {
    refuse(caster, text('roll.corpse_too_mighty'));
    return null;
  }
  if (def.kind !== 'teleport' && def.kind !== 'gate') return target;
  const step = stepTarget(level, caster, def, target.x, target.y);
  if (!step) refuse(caster, text('roll.no_place'));
  return step;
}

/** Scrolls asked to be read from the inventory ("Use"), each read on its reader's next tick: the square it lies on. */
const scrollsToRead = new Map<Player, ItemSquare>();

/** A scroll on a square of the hero's bag is to be read (the inventory's Use, game/PlayerActions.ts): on the host's next tick. */
export function queueScroll(reader: Player, from: ItemSquare): void {
  scrollsToRead.set(reader, from);
}

/** The scroll on a square, if a scroll lies there. */
function scrollOn(reader: Player, from: ItemSquare): InventoryItem | null {
  const item = ('bag' in from ? reader.inventory?.[from.bag] : reader.equipped?.[from.slot]) ?? null;
  return item?.type === 'scroll' && isScrollSpell(item.kind) ? item : null;
}

/**
 * A scroll read (rules/Scrolls.ts): its spell is cast as the spell is — aimed the same, at its own level, with the reader's own
 * spellcasting — by anyone, class or no class, without waiting on any recovery; the scroll crumbles in the reader's hands
 * and is gone (off the quick bar too, if it was the last of its kind). Nothing is read, and the scroll kept, when the spell
 * has nowhere to go. Returns whether it was read.
 */
function readScroll(reader: Player, level: Level, from: ItemSquare): boolean {
  const item = scrollOn(reader, from);
  if (!item || !isScrollSpell(item.kind) || !canCast(reader)) return false;
  const def = castDef(SPELLS[item.kind], SPELLS[item.kind].level, reader.playerStats.level);
  const target = castTarget(reader, def, level);
  if (!target) return false;
  const aim = reader.aimVector ?? facing;
  world.addComponent(reader, 'casting', {
    ticks: 0, dirX: aim.x, dirY: aim.y, released: false, spell: def.id, level: def.level, targetX: target.x, targetY: target.y,
  });
  spendItem(reader, from);
  playVfx(SCROLL_READ, reader.position.x, reader.position.y, AIM_HEIGHT);
  logLine(reader, text('roll.reads', { item: item.name }), 'potion');
  reader.castCooldown = SPELL_STATS.cooldown;
  return true;
}

/** What is said when a potion or flask on the quick bar can't be used. */
const ITEM_REFUSALS = { none: 'roll.none_left', busy: 'roll.hands_busy' } as const;

/**
 * The cast key on a flask or potion (`item:`): the first of its kind in the bag is drunk (a potion, the key tapped) or thrown
 * where the hero aims (held and let go; a flask always). The hero says why not, when it can't be.
 */
function useBarItem(caster: Player, id: ThrowableId): void {
  const target = aimPoint(caster);
  const result = useItemFromBag(caster, id, caster.playerInput.intents.tap, target.x, target.y);
  if (result !== 'ok') refuse(caster, text(ITEM_REFUSALS[result]));
  caster.castCooldown = SPELL_STATS.cooldown;
}

/** The cast key on a scroll (`scroll:`): the first such scroll in the bag is read, or the hero says none is left. */
function readBarScroll(caster: Player, spell: SpellId, level: Level): void {
  const from = firstOfKind(caster, 'scroll', spell);
  if (!from) refuse(caster, text('roll.none_left'));
  else readScroll(caster, level, from);
}

/** The cast key: the spell picked starts (its recovery runs from now), or the caster says why it can't. */
function startCast(caster: Player, level: Level): void {
  if (!caster.playerInput.intents.cast || !canCast(caster)) return;
  const binding = chosenBinding(caster);
  if (!binding && !heroClass(caster.heroClass).spells.length) return;
  const itemId = binding ? bindingItemId(binding.spell) : null;
  if (itemId) {
    useBarItem(caster, itemId);
    return;
  }
  const scrollSpell = binding ? bindingScrollId(binding.spell) : null;
  if (scrollSpell) {
    readBarScroll(caster, scrollSpell, level);
    return;
  }
  const featId = binding ? bindingFeatId(binding.spell) : null;
  if (featId) {
    if (FEATS[featId].passive === 'active') startFeat(caster, featId, level);
    else switchFeatFromBar(caster, featId);
    return;
  }
  const featureId = binding ? bindingFeatureId(binding.spell) : null;
  if (featureId) {
    startFeature(caster, featureId, level);
    return;
  }
  const actionId = binding ? bindingActionId(binding.spell) : null;
  if (actionId) {
    startWeaponAction(caster, actionId, level);
    return;
  }
  // Spells of the wider lists are bound but not worked yet: only those in src/data/spells.json go off.
  // A warlock's pact spell goes off at their highest slot level, whatever level it was bound at (systems/PactMagic.ts).
  const pact = !!binding && isPactSpell(caster, binding.spell);
  const castLevel = pact ? pactCastLevel(caster) : binding?.level ?? 0;
  const def = binding && isSpellId(binding.spell) ? castDef(SPELLS[binding.spell], castLevel, caster.playerStats.level) : null;
  if (!binding || !def) {
    refuse(caster, text('roll.no_spell'));
    return;
  }
  const learntAt = spellLevelFor(heroClass(caster.heroClass), def.id);
  if (caster.playerStats.level < learntAt) {
    refuse(caster, text('roll.spell_locked', { level: learntAt }));
    return;
  }
  const slot = caster.playerInput.spellSlot;
  const book = caster.spellbook ?? (caster.spellbook = { recovery: Array.from({ length: QUICK_SLOTS }, () => 0) });
  if (pact ? !pactReady(caster) : !squareReady(caster, book.recovery[slot] ?? 0)) return;
  const aim = caster.aimVector ?? { x: 0, y: 1 };
  const target = castTarget(caster, def, level);
  if (!target) return;
  const variant = boundVariant(binding);
  world.addComponent(caster, 'casting', {
    ticks: 0, dirX: aim.x, dirY: aim.y, released: false, spell: def.id, level: castLevel, targetX: target.x, targetY: target.y,
    ...(binding.damageType ? { damageType: binding.damageType } : {}), ...(variant ? { variant } : {}),
  });
  // A pact spell spends a pact slot and keeps no recovery of its own; any other recovers on its square, twice as slowly while
  // slowed (Slow).
  if (pact) spendPactSlot(caster);
  else book.recovery[slot] = def.recoveryTicks * slowedPeriod(caster);
  caster.castCooldown = SPELL_STATS.cooldown * slowedPeriod(caster);
}

/** Whether the square's spell has recovered; else the caster says how long it still needs. */
function squareReady(caster: Player, left: number): boolean {
  if (left <= 0) return true;
  refuse(caster, text('roll.spell_recovering', { seconds: (left / TICKS_PER_SECOND).toFixed(1) }));
  return false;
}

/** Whether a warlock has a pact slot ready; else they say how long until the next comes back. */
function pactReady(caster: Player): boolean {
  if ((pactOf(caster)?.charges ?? 0) > 0) return true;
  refuse(caster, text('roll.no_pact_slots', { seconds: (pactRecharge(caster) / TICKS_PER_SECOND).toFixed(1) }));
  return false;
}

/**
 * The condition a hex holds its target in: the one bound (Blindness or Deafness; Eyebite's sleep, panic or sickness), else the
 * spell's own (a curse is `cursed`).
 */
function holdFor(def: SpellDef, variant: SpellVariant | undefined): HexKind {
  if (isEyebite(variant)) return EYEBITE_HOLDS[variant];
  if (variant && !isCurse(variant)) return variant;
  return def.condition ?? 'charmed';
}

/** Animate Dead: the fallen foe aimed at rises as the caster's undead (it may have been cleared away since the cast began). */
function castRaise(caster: Player, def: SpellDef, x: number, y: number): void {
  const corpse = corpseAt(caster, x, y, def.range);
  if (!corpse || (def.raises === 'mummy' && tooMighty(caster, corpse))) return;
  raiseCorpse(caster, corpse, def.raises);
  const look = SPELL_VFX[def.id]?.impact;
  if (look && corpse.position) playVfx(look, corpse.position.x, corpse.position.y, 0);
}

/** Bestow Curse's curse as bound (its first, curse on attacks, when none was). */
function curseOf(def: SpellDef, variant: SpellVariant | undefined): CurseKind | undefined {
  if (def.condition !== 'cursed') return undefined;
  return variant && isCurse(variant) ? variant : 'curse_attacks';
}

export const impactOf = (def: SpellDef): SpellEffect => ({ shape: def.effect.shape, colour: def.effect.colour, scale: def.effect.scale });

/** A bolt of a spell cast with a damage type chosen for it (Chromatic Orb) carries that type; any other its spell's own. */
function chosenType(def: SpellDef): { damageType?: DamageType } {
  return def.damageType === SPELLS[def.id].damageType ? {} : { damageType: def.damageType };
}

/** Eldritch Blast with Agonizing Blast adds the casting ability to its damage; every other bolt rolls its dice. */
function boltDamage(caster: Player, def: SpellDef, sheet: CharacterSheet): Dice {
  const agonizing = def.id === 'eldritch_blast' && featureOn(caster, 'agonizing_blast');
  return agonizing ? plus(def.damage, sheet.modifiers[spellcastingFor(sheet, def.id).ability]) : def.damage;
}

/** A spell's attack with Elemental Adept's floor on its dice, when its type is mastered. */
function adeptDice(sheet: CharacterSheet, def: SpellDef): { lowestFace?: number } {
  const lowest = lowestFace(sheet, def.damageType);
  return lowest > 1 ? { lowestFace: lowest } : {};
}

/** A bolt: rolled to hit (d20 + spell attack against AC) when it strikes. Empowered Evocation adds to its damage. */
function castBolt(caster: Player, def: SpellDef, dirX: number, dirY: number): void {
  const sheet = characterSheet(caster);
  const damage = plus(boltDamage(caster, def, sheet), spellDamageBonus(caster, def.id));
  const attack = { attackBonus: spellcastingFor(sheet, def.id).attack, damage, mode: sheet.attack.mode, ...adeptDice(sheet, def) };
  const bolt = createSpellBolt(caster.position.x, caster.position.y, dirX, dirY, attack, world.id(caster), caster.character?.def,
    { spell: def.id, impact: impactOf(def), castLevel: def.level, ...chosenType(def) });
  notePressed(bolt, caster, def.id);
}

/** Magic missile: its darts fly the aimed line one after another, and each always hits. */
function castMissiles(caster: Player, def: SpellDef, dirX: number, dirY: number): void {
  const sheet = characterSheet(caster);
  const attack = { attackBonus: spellcastingFor(sheet, def.id).attack, damage: plus(def.damage, spellDamageBonus(caster, def.id)), mode: sheet.attack.mode, ...adeptDice(sheet, def) };
  for (let i = 0; i < def.count; i++) {
    createSpellBolt(caster.position.x, caster.position.y, dirX, dirY, attack, world.id(caster), caster.character?.def,
      { spell: def.id, autoHit: true, impact: impactOf(def), wait: i * DART_GAP_TICKS, castLevel: def.level });
  }
}

/**
 * One foe caught in a burst saves against the spell DC (a diviner's Portent die may make it fail): a failure takes all the
 * damage, a success half (a cantrip's nothing, but half with Potent Cantrip).
 */
function burstHits(caster: Player, def: SpellDef, foe: Entity, dc: number): void {
  // A burst always has a save (Dexterity unless its spell names another).
  const modifier = foeSaveModifier(foe, def.save ?? 'dexterity');
  const save = foreseenSave(foe, caster, modifier, dc);
  const rolled = Math.max(MIN_HIT_DAMAGE, rollDice(def.damage, false, rollDie, 0, lowestFace(characterSheet(caster), def.damageType)) + spellDamageBonus(caster, def.id));
  const damage = save.success ? savedDamage(caster, def.level, rolled) : rolled;
  logSaveDamage(foe, save.total, save.success);
  recordSpell(caster, def.id, save.success ? 'saved' : 'auto', damage, save.total);
  if (damage <= 0) return;
  const alive = (foe.health?.current ?? 0) > 0;
  hitMob(foe, caster, damage, true, def.damageType);
  grimHarvest(caster, foe, def.id, def.level, alive);
  splitEnchantment(caster, foe, def.id, damage);
}

/**
 * A burst's art: its particles where possible (render/SpellVfx.ts; played on every screen, render/VfxPlayer.ts) — a cone's
 * or a line's from the caster's hands towards its far end, any other's where it goes off, after its flare in the hands
 * when it has one — else its library effect there (a cone's or a line's at its middle).
 */
export function playBurstArt(caster: { position: { x: number; y: number } }, def: SpellDef, centre: { x: number; y: number }): void {
  const { shape, colour, scale } = def.effect;
  const { x, y } = caster.position;
  const vfx = SPELL_VFX[def.id]?.burst;
  if (vfx && fromHands(def)) {
    const length = handsLength(def);
    playVfx(vfx, x, y, CONE_HANDS, (centre.x - x) / length, (centre.y - y) / length);
    return;
  }
  if (vfx) {
    const dist = Math.hypot(centre.x - x, centre.y - y);
    if (dist > 0) playCastArt(caster, def, (centre.x - x) / dist, (centre.y - y) / dist);
    playVfx(vfx, centre.x, centre.y);
    return;
  }
  const at = fromHands(def) ? { x: (x + centre.x) / 2, y: (y + centre.y) / 2 } : centre;
  playEffect(shape, colour, at.x, at.y, 0, scale);
}

/** A burst's particles on each body it strikes (Chain Lightning's bolt from above), played on every screen. */
export function playStrikeArt(def: SpellDef, x: number, y: number): void {
  const look = SPELL_VFX[def.id]?.strike;
  if (look) playVfx(look, x, y);
}

/** The flare in the caster's hands as a flying spell leaves them (its particles, render/SpellVfx.ts), turned the way it goes. */
export function playCastArt(caster: { position: { x: number; y: number } }, def: SpellDef, dirX: number, dirY: number): void {
  const look = SPELL_VFX[def.id]?.cast;
  if (!look) return;
  const hands = SPELL_STATS.boltSpawnOffset;
  playVfx(look, caster.position.x + dirX * hands, caster.position.y + dirY * hands, AIM_HEIGHT, dirX, dirY);
}

/** Whether a foe is caught by a burst cast from the caster going off at `centre`: its body anywhere in the area. */
function caughtBy(caster: Player, def: SpellDef, centre: { x: number; y: number }, foe: Entity): boolean {
  if (!isTarget(foe) || foe.health.current <= 0) return false;
  return inArea(def, caster.position, centre, foe.position.x, foe.position.y, Math.max(foe.radius.x, foe.radius.y));
}

/**
 * The foes the water conducts a thunder or lightning burst to (electrifyArea reached `puddles` of it): each standing in one
 * outside the area itself saves as if caught, once however many of the puddles they stand in.
 */
function conductToFoes(caster: Player, def: SpellDef, centre: { x: number; y: number }, puddles: number, dc: number): void {
  for (let i = 0; i < puddles; i++) conductThrough(caster, def, centre, i, dc);
}

/** The foes the `index`th puddle a burst reached conducts it to. */
function conductThrough(caster: Player, def: SpellDef, centre: { x: number; y: number }, index: number, dc: number): void {
  const puddle = reachedPuddle(index);
  if (!puddle) return;
  for (const foe of nearby(puddle.position.x, puddle.position.y, puddle.surface.radius + MAX_MOB_RADIUS, Sense.mob, victims)) {
    if (conductsTo(caster, def, centre, foe, index)) strikeOne(caster, def, foe, dc);
  }
}

/**
 * Whether the water conducts the burst to this foe through the `index`th puddle it reached: they stand in it, in none before
 * it, and the area itself has not caught them already.
 */
function conductsTo(caster: Player, def: SpellDef, centre: { x: number; y: number }, foe: Entity, index: number): boolean {
  if (!isTarget(foe) || foe.health.current <= 0) return false;
  const { x, y } = foe.position;
  const inThisOne = conducted(x, y, index + 1) && !conducted(x, y, index);
  return inThisOne && !caughtBy(caster, def, centre, foe);
}

/** One foe a burst catches: its particles on them (Chain Lightning's), then their save. */
function strikeOne(caster: Player, def: SpellDef, foe: Entity, dc: number): void {
  if (foe.position) playStrikeArt(def, foe.position.x, foe.position.y);
  burstHits(caster, def, foe, dc);
}

/**
 * A burst: the effect where it goes off, and a save for every foe its area catches. Thunder and lightning charge the water
 * they reach, and the water conducts them to every foe standing in it.
 */
function castBurst(caster: Player, def: SpellDef, targetX: number, targetY: number, dirX: number, dirY: number): void {
  facing.x = dirX;
  facing.y = dirY;
  aimed.x = targetX;
  aimed.y = targetY;
  const centre = areaCentre(def, caster.position, aimed, { x: 0, y: 0 }, facing);
  playBurstArt(caster, def, centre);
  // A burst round the caster is all in its casting sound; one thrown further off goes off where it lands.
  if (def.range > 0) sound.playSound(SPELL_IMPACTS[def.damageType], centre.x, centre.y);
  const dc = spellcastingFor(characterSheet(caster), def.id).dc;
  const near = areaBounds(def, caster.position, centre, bounds);
  for (const foe of nearby(near.x, near.y, near.r + MAX_MOB_RADIUS, Sense.mob, victims)) {
    if (caughtBy(caster, def, centre, foe)) strikeOne(caster, def, foe, dc);
  }
  if (chargesWater(def.damageType)) conductToFoes(caster, def, centre, electrifyArea(def, caster.position, centre), dc);
  if (def.damageType === 'fire') igniteGrease(centre.x, centre.y, def.radius, world.id(caster) ?? -1);
  sculptAt(caster, def.id, centre.x, centre.y, def.radius);
}

/** The extra points a Disciple of Life adds to a healing spell: 2 + the spell's level. */
const DISCIPLE_OF_LIFE_BASE = 2;

/** A heal: the dice + the casting ability (+ a Disciple of Life's share), for the caster. */
function castHeal(caster: Player, def: SpellDef): void {
  const sheet = characterSheet(caster);
  const disciple = featureOn(caster, 'disciple_of_life') ? DISCIPLE_OF_LIFE_BASE + def.level : 0;
  // Supreme Healing: every die of a healing spell counts at its highest.
  const rolled = featureOn(caster, 'supreme_healing') ? diceRange(def.damage).max : rollDice(def.damage);
  const amount = Math.max(1, rolled + sheet.modifiers[spellcastingFor(sheet, def.id).ability] + disciple);
  if (def.radius <= 0) {
    mendWith(caster, caster, def, amount);
    return;
  }
  // A heal with a radius (Prayer of Healing, the mass heals) mends every hero standing within it, the caster too.
  for (const hero of q.players) {
    if (isActivePlayer(hero) && Math.hypot(hero.position.x - caster.position.x, hero.position.y - caster.position.y) <= def.radius) mendWith(caster, hero, def, amount);
  }
}

/** One hero mended by the caster's healing spell: up to their full health, with its effect, the number and the log line. */
function mendWith(caster: Player, hero: Player, def: SpellDef, amount: number): void {
  const h = hero.health;
  const healed = Math.min(h.max - h.current, amount);
  h.current += healed;
  const light = SPELL_VFX[def.id]?.heal;
  if (light) playVfx(light, hero.position.x, hero.position.y, HEAL_LIFT);
  else playEffect(def.effect.shape, def.effect.colour, hero.position.x, hero.position.y, AIM_HEIGHT, def.effect.scale);
  logHeal(hero, healed);
  recordSpell(caster, def.id, 'heal', healed);
  blessedHealer(caster, hero, def.level);
}

/** War Magic (a cantrip) and Improved War Magic (any spell): a weapon attack follows the cast at once. */
function warMagic(caster: Player, spell: SpellDef): void {
  if (!featureOn(caster, 'improved_war_magic') && !(spell.level === 0 && featureOn(caster, 'war_magic'))) return;
  if (holdsBow(caster)) bonusShot(caster);
  else bonusSwing(caster);
}

/** The spells that flare in the caster's hands as they go off (their `cast` particles, render/SpellVfx.ts). */
const CAST_IN_HANDS: ReadonlySet<SpellDef['kind']> = new Set(['bolt', 'missiles', 'sleep', 'hex', 'raise', 'gate']);

/** The cast reaches its release frame: the spell goes off, by its kind. */
function release(caster: Player, cast: NonNullable<Entity['casting']>): void {
  const base = cast.spell ? SPELLS[cast.spell] : null;
  if (!base) return;
  // Cast with the damage type chosen when it was bound (Chromatic Orb), if any.
  const def = withDamageType(castDef(base, cast.level ?? base.level, caster.playerStats.level), cast.damageType);
  const targetX = cast.targetX ?? caster.position.x;
  const targetY = cast.targetY ?? caster.position.y;
  // Casting a spell ends the caster's invisibility (cast before the spell, so Invisibility on oneself holds).
  revealOnAct(caster);
  // Mage Armour cast while it is on is switched off: nothing went off, so nothing follows from it (a ward, War Magic).
  if (def.kind === 'buff' && !castBuff(caster, def)) return;
  if (CAST_IN_HANDS.has(def.kind)) playCastArt(caster, def, cast.dirX, cast.dirY);
  if (def.kind === 'bolt') castBolt(caster, def, cast.dirX, cast.dirY);
  else if (def.kind === 'sleep') castSleep(caster, def, cast.dirX, cast.dirY);
  else if (def.kind === 'ally') castOnAlly(caster, def, targetX, targetY);
  else if (def.kind === 'fog') castFogCloud(caster, def, targetX, targetY);
  else if (def.kind === 'hex') castHex(caster, def, targetX, targetY, holdFor(def, cast.variant), curseOf(def, cast.variant));
  else if (def.kind === 'gust') castGust(caster, def, cast.dirX, cast.dirY);
  else if (def.kind === 'teleport') castMistyStep(caster, targetX, targetY);
  else if (def.kind === 'raise') castRaise(caster, def, targetX, targetY);
  else if (def.kind === 'gate') castArcaneGate(caster, def, targetX, targetY);
  else if (def.kind === 'missiles') castMissiles(caster, def, cast.dirX, cast.dirY);
  else if (def.kind === 'burst') castBurst(caster, def, targetX, targetY, cast.dirX, cast.dirY);
  else if (def.kind === 'zone') castZone(caster, def, cast.level ?? base.level, targetX, targetY);
  else if (def.kind === 'water') castWater(caster, def, targetX, targetY);
  else if (def.kind === 'surface') castGrease(caster, def, targetX, targetY);
  else if (def.kind === 'lights') castDancingLights(caster, def, targetX, targetY);
  else if (def.kind === 'heal') castHeal(caster, def);
  sound.playSound(SPELL_SOUNDS[def.id], caster.position.x, caster.position.y);
  warMagic(caster, base);
  spellCast(caster, def.id, def.level);
}

/** Starts a cast toward the crosshair, or plays the one under way and lets it go on its release frame. */
function updateCaster(caster: Player, level: Level): void {
  if ((caster.castCooldown ?? 0) > 0) caster.castCooldown = (caster.castCooldown ?? 0) - 1;
  recover(caster);
  const cast = caster.casting;
  const scroll = scrollsToRead.get(caster);
  if (scroll && !cast) {
    scrollsToRead.delete(caster);
    readScroll(caster, level, scroll);
    return;
  }
  if (!cast) {
    startCast(caster, level);
    return;
  }
  cast.ticks++;
  if (!cast.released && cast.ticks >= SPELL_STATS.releaseTick) {
    cast.released = true;
    release(caster, cast);
  }
  if (cast.ticks >= SPELL_STATS.castTicks) world.removeComponent(caster, 'casting');
}

/** The first enemy (not of the bolt's team) whose body the bolt touches. */
function boltVictim(bolt: Bolt): Entity | null {
  const pos = bolt.position;
  for (const mob of nearby(pos.x, pos.y, BOLT_QUERY_RADIUS, Sense.mob, victims)) {
    if (!isTarget(mob) || mob.health.current <= 0 || mob.team === bolt.projectile.team) continue;
    const near = Math.abs(mob.position.x - pos.x) <= mob.radius.x + SPELL_STATS.reachX
      && Math.abs(mob.position.y - pos.y) <= mob.radius.y + SPELL_STATS.reachY;
    if (near) return mob;
  }
  return null;
}

/** A projectile meets a body: a magic missile's dart always hits; anything else is rolled against its AC (a shot past its normal range with disadvantage). */
function strikeWith(bolt: Bolt, victim: Entity): boolean {
  const p = bolt.projectile;
  const shooter = p.owner === undefined ? undefined : world.entity(p.owner);
  const alive = (victim.health?.current ?? 0) > 0;
  // Sleep's mote does not strike: it lulls (systems/SleepSpell.ts).
  if (lulls(p.spell)) {
    lull(victim, p.castLevel ?? SPELLS.sleep.level, shooter);
    return true;
  }
  // A ray that lays a condition (Ray of Enfeeblement) is rolled to hit and holds its target instead of hurting it.
  if (p.spell && SPELLS[p.spell].condition) {
    const laid = strike(victim, shotAttack(p), shooter, p.spell);
    if (laid.hit) holdOnHit(shooter, SPELLS[p.spell], victim);
    return laid.hit;
  }
  if (p.autoHit) {
    const damage = Math.max(MIN_HIT_DAMAGE, rollDice(p.attack.damage, false, rollDie, 0, p.attack.lowestFace));
    if (shooter && p.spell) recordSpell(shooter, p.spell, 'auto', damage);
    hitMob(victim, bolt, damage, true, shotType(p));
    harvestWith(shooter, victim, p, alive);
    if (p.spell) splitEnchantment(shooter, victim, p.spell, damage);
    return true;
  }
  // Past its normal range, or loosed with a foe within 5 feet: with disadvantage (systems/CloseQuarters.ts).
  const attack = shotAttack(p);
  // A diviner's spell attack that missed may be turned into a hit by a Portent die.
  const rolled = strike(victim, attack, shooter, p.spell);
  const outcome = p.spell ? foreseeHit(shooter, victim, attack, rolled) : rolled;
  if (outcome.hit) hitMob(victim, bolt, outcome.damage, false, shotType(p));
  // Repelling Blast: Eldritch Blast pushes the foe away from the warlock.
  if (outcome.hit && p.spell === 'eldritch_blast' && shooter?.position) repel(shooter, victim, shooter.position);
  // An arrow from a bow that deals damage of another kind (fire) deals that too.
  if (outcome.hit && p.arrow) elementalHit(victim, bolt, p.attack, outcome.critical);
  if (outcome.hit) harvestWith(shooter, victim, p, alive);
  // Sharpshooter: an arrow that kills earns a shot more for the next volley.
  if (outcome.hit && p.arrow && alive && (victim.health?.current ?? 1) <= 0 && isPlayer(shooter)) earnBonusAttack(shooter, true);
  if (outcome.hit) drainWith(shooter, p, outcome.damage);
  if (outcome.hit && p.spell) splitEnchantment(shooter, victim, p.spell, outcome.damage);
  return outcome.hit;
}

/** The kind of damage a shot deals: the type chosen for its spell, its spell's own, an arrow's piercing. */
function shotType(p: Bolt['projectile']): DamageType {
  return p.damageType ?? (p.spell ? SPELLS[p.spell].damageType : 'piercing');
}

/** Vampiric Touch: its caster regains a share of the damage it dealt. */
function drainWith(shooter: Entity | undefined, p: Bolt['projectile'], damage: number): void {
  const drain = p.spell ? SPELLS[p.spell].drain : 0;
  if (drain <= 0 || !isPlayer(shooter) || !isActivePlayer(shooter)) return;
  const healed = Math.min(shooter.health.max - shooter.health.current, Math.floor(damage * drain));
  if (healed <= 0) return;
  shooter.health.current += healed;
  logHeal(shooter, healed);
}

/** A spell's projectile struck: Grim Harvest, if it killed and its caster is a necromancer. */
function harvestWith(shooter: Entity | undefined, victim: Entity, p: Bolt['projectile'], alive: boolean): void {
  if (isPlayer(shooter) && p.spell) grimHarvest(shooter, victim, p.spell, p.castLevel ?? SPELLS[p.spell].level, alive);
}

function flyBolt(level: Level, bolt: Bolt): void {
  // A dart queued behind the one before it stays in the caster's hand until its turn.
  if ((bolt.projectile.wait ?? 0) > 0) {
    bolt.projectile.wait = (bolt.projectile.wait ?? 0) - 1;
    return;
  }
  const pos = bolt.position;
  pos.x += bolt.velocity.x;
  pos.y += bolt.velocity.y;
  // A lightning bolt (or a thunderous one) charges the water it flies over.
  const spell = bolt.projectile.spell;
  if (spell && chargesWater(SPELLS[spell].damageType)) electrify(pos.x, pos.y, 0);
  const blocked = spell && SPELLS[spell].overObstacles ? level.blocksWallPoint(pos.x, pos.y) : level.blocksPoint(pos.x, pos.y);
  if (--bolt.projectile.life <= 0 || blocked) {
    burst(bolt, false);
    return;
  }
  // An enemy's shot or spell strikes the heroes; the heroes' strike their foes.
  if (bolt.projectile.team === Team.Mob) {
    const hero = heroVictim(bolt);
    if (hero) burst(bolt, strikeHero(bolt, hero));
    return;
  }
  const victim = boltVictim(bolt);
  if (victim) burst(bolt, strikeWith(bolt, victim));
}

/** The first hero, on their feet, whose body an enemy's shot touches. */
function heroVictim(bolt: Bolt): Player | null {
  const pos = bolt.position;
  for (const hero of q.players) {
    if (!isActivePlayer(hero) || !hero.radius) continue;
    const near = Math.abs(hero.position.x - pos.x) <= hero.radius.x + SPELL_STATS.reachX
      && Math.abs(hero.position.y - pos.y) <= hero.radius.y + SPELL_STATS.reachY;
    if (near) return hero;
  }
  return null;
}

/**
 * An enemy's arrow or spell meets a hero: a dart always hits; anything else is rolled against their Armor Class (past the
 * bow's normal range with disadvantage), as the heroes' own shots are. What gets through hurts by its kind.
 */
function strikeHero(bolt: Bolt, hero: Player): boolean {
  const p = bolt.projectile;
  const shooter = p.owner === undefined ? undefined : world.entity(p.owner);
  const type = shotType(p);
  if (p.autoHit) {
    hurtPlayer(hero, shooter ?? bolt, Math.max(MIN_HIT_DAMAGE, rollDice(p.attack.damage, false, rollDie, 0)), type);
    return true;
  }
  const attack = shotAttack(p);
  const outcome = strike(hero, attack, shooter, p.spell);
  if (outcome.hit) hurtPlayer(hero, shooter ?? bolt, outcome.damage, type);
  if (outcome.hit && p.arrow) elementalHit(hero, bolt, p.attack, outcome.critical);
  return outcome.hit;
}

/** Casting (right mouse / R) toward the crosshair, and flying spell bolts and arrows. */
export function updateSpells(level: Level): void {
  for (const caster of q.players) {
    updateCaster(caster, level);
  }
  for (const bolt of bolts) {
    if (!bolt.removed) flyBolt(level, bolt);
  }
}

import { world, q, isActivePlayer, isMob, QUICK_SLOTS } from '../world';
import type { Container } from 'pixi.js';
import { Sprite, Texture } from 'pixi.js';
import type { Entity, Player } from '../world';
import { SPELLS } from '../rules/Spells';
import type { SpellDef, SpellId } from '../rules/Spells';
import { castDef, quickBinding, spellIconKey } from '../rules/Spellbook';
import { characterSheet, spellcastingFor } from '../rules/CharacterSheet';
import { rollCheck, rollD20, rollDice } from '../rules/Dice';
import { lazyTexture } from '../assets/LazyArt';
import { playEffect } from '../assets/Effects';
import { AIM_HEIGHT } from '../entities/ProjectileFactory';
import { text } from '../core/texts';
import { logLine } from './RollLogSystem';
import { recordSpell } from './CombatLogSystem';
import { hiddenHere } from './Invisibility';
import { logAbilitySave } from './RollLogSystem';
import { foeSaveModifier } from './SpellHolds';
import { hitMob } from './Hits';

/**
 * Counterspell, never cast by hand: a hero who has it on their quick bar, recovered, stops a spell an enemy casts within its
 * reach (60 feet) at once — one of its level or lower (the level it is bound at) always, a higher one on a check with their
 * spellcasting ability against 10 + the spell's level. Spent either way, it recovers its long while (a rare spell), and a
 * Counterspell still recovering does nothing. Over the hero's head its icon rises (`spellFlash`, drawn on every screen) with
 * "Counterspell!"; over the enemy's, what came of its spell.
 */

/** A spell of a higher level than the Counterspell is stopped on a check against this + its level. */
const CHECK_BASE = 10;
/** The icon over the head: how long it shows (ticks), how big it is (px), how far over the head it starts and rises. */
export const FLASH_TICKS = 90;
const FLASH_SIZE = 14;
const FLASH_OVER = 8;
const FLASH_RISE = 10;
const FLASH_FALLBACK = -44;

/** The quick-bar square where the hero keeps this reaction spell recovered (Counterspell, Hellish Rebuke), or -1. */
function readySquare(hero: Player, spell: SpellId): number {
  const book = hero.spellbook;
  if (!book) return -1;
  for (let slot = 0; slot < QUICK_SLOTS; slot++) {
    if (quickBinding(hero, slot)?.spell === spell && (book.recovery[slot] ?? 0) <= 0) return slot;
  }
  return -1;
}

const readyCounter = (hero: Player): number => readySquare(hero, 'counterspell');

/** Whether the hero stands within Counterspell's reach of the caster. */
function inReach(hero: Player, caster: Entity): boolean {
  if (!caster.position) return false;
  return Math.hypot(hero.position.x - caster.position.x, hero.position.y - caster.position.y) <= SPELLS.counterspell.range;
}

/** The first hero ready to counter a spell cast by `caster`, and the square their Counterspell is on. */
function counterer(caster: Entity): { hero: Player; slot: number } | null {
  for (const hero of q.players) {
    if (!isActivePlayer(hero) || !inReach(hero, caster)) continue;
    const slot = readyCounter(hero);
    if (slot >= 0) return { hero, slot };
  }
  return null;
}

/** Whether the hero's Counterspell, cast at `level`, stops a spell of `spellLevel`: always at or under it, else a check. */
function stops(hero: Player, level: number, spellLevel: number): boolean {
  if (spellLevel <= level) return true;
  const sheet = characterSheet(hero);
  const modifier = sheet.modifiers[spellcastingFor(sheet, 'counterspell').ability];
  return rollD20('normal') + modifier >= CHECK_BASE + spellLevel;
}

/**
 * Host: an enemy casts `def`. A hero ready to counter it spends their Counterspell (it recovers), their icon rising over
 * their head; returns whether the spell was stopped (nothing of it goes off).
 */
export function counterspelled(caster: Entity, def: SpellDef): boolean {
  if (def.level === 0) return false;
  const found = counterer(caster);
  if (!found) return false;
  const { hero, slot } = found;
  const level = Math.max(SPELLS.counterspell.level, quickBinding(hero, slot)?.level ?? 0);
  if (hero.spellbook) hero.spellbook.recovery[slot] = SPELLS.counterspell.recoveryTicks;
  flashSpell(hero, 'counterspell');
  logLine(hero, text('roll.counterspell'), 'heal');
  const stopped = stops(hero, level, def.level);
  if (caster.position) playEffect(SPELLS.counterspell.effect.shape, SPELLS.counterspell.effect.colour, caster.position.x, caster.position.y, AIM_HEIGHT, SPELLS.counterspell.effect.scale);
  logLine(caster, text(stopped ? 'roll.countered' : 'roll.counter_failed'), stopped ? 'miss' : 'hit');
  recordSpell(hero, 'counterspell', stopped ? 'auto' : 'saved', 0, 0);
  return stopped;
}

/**
 * Hellish Rebuke, never cast by hand: a foe that hurts a hero who has it ready on the quick bar, within its reach, is wreathed
 * in hellish flames — 2d10 fire (1d10 more a level above the 1st), half on a Dexterity save against the hero's spell DC — and
 * the spell recovers. Its icon rises over the hero's head.
 */
export function hellishRebuke(hero: Player, attacker: Entity): void {
  if (!isMob(attacker) || attacker.health.current <= 0 || !isActivePlayer(hero)) return;
  const slot = readySquare(hero, 'hellish_rebuke');
  if (slot < 0 || !inReachOf(hero, attacker, SPELLS.hellish_rebuke.range)) return;
  const level = Math.max(SPELLS.hellish_rebuke.level, quickBinding(hero, slot)?.level ?? 0);
  const def = castDef(SPELLS.hellish_rebuke, level, hero.playerStats.level);
  if (hero.spellbook) hero.spellbook.recovery[slot] = def.recoveryTicks;
  flashSpell(hero, 'hellish_rebuke');
  const dc = spellcastingFor(characterSheet(hero), 'hellish_rebuke').dc;
  const save = rollCheck(foeSaveModifier(attacker, 'dexterity'), dc, 'normal');
  logAbilitySave(attacker, 'dexterity', save.total, save.success);
  const rolled = Math.max(1, rollDice(def.damage));
  const damage = save.success ? Math.floor(rolled / 2) : rolled;
  playEffect(def.effect.shape, def.effect.colour, attacker.position.x, attacker.position.y, AIM_HEIGHT, def.effect.scale);
  recordSpell(hero, 'hellish_rebuke', save.success ? 'saved' : 'auto', damage, save.total);
  if (damage > 0) hitMob(attacker, hero, damage, true, 'fire');
}

/** Whether the hero stands within `range` of the body. */
function inReachOf(hero: Player, body: Entity, range: number): boolean {
  return !!body.position && Math.hypot(hero.position.x - body.position.x, hero.position.y - body.position.y) <= range;
}

/** A spell's icon rises over the body's head for a moment (every screen draws it, systems/Counterspell.ts `drawSpellFlashes`). */
export function flashSpell(body: Entity, spell: SpellId): void {
  if (body.spellFlash) {
    body.spellFlash.spell = spell;
    body.spellFlash.ticks = FLASH_TICKS;
    return;
  }
  world.addComponent(body, 'spellFlash', { spell, ticks: FLASH_TICKS });
}

const flashing = world.with('spellFlash');

/** Host: the icons over heads run down and go. */
export function updateSpellFlashes(): void {
  for (let i = flashing.entities.length - 1; i >= 0; i--) {
    const body = flashing.entities[i];
    if (--body.spellFlash.ticks <= 0) world.removeComponent(body, 'spellFlash');
  }
}

/** The icons over heads, a pool in the game layer (made afresh on each level's layer). */
const icons: Sprite[] = [];

function iconAt(i: number, gameLayer: Container): Sprite {
  if (icons.length > 0 && (icons[0].destroyed || icons[0].parent !== gameLayer)) icons.length = 0;
  const have = icons[i];
  if (have) return have;
  const icon = new Sprite(Texture.EMPTY);
  icon.anchor.set(0.5, 1);
  gameLayer.addChild(icon);
  icons.push(icon);
  return icon;
}

/** Each frame: every spell flash as its icon over the head, rising and fading as it runs out. */
export function drawSpellFlashes(gameLayer: Container): void {
  let next = 0;
  for (const body of flashing) {
    if (!body.position || hiddenHere(body)) continue;
    const key = spellIconKey(body.spellFlash.spell);
    if (!key) continue;
    const icon = iconAt(next++, gameLayer);
    const texture = lazyTexture(key);
    if (icon.texture !== texture) icon.texture = texture;
    const left = body.spellFlash.ticks / FLASH_TICKS;
    icon.width = icon.height = FLASH_SIZE;
    icon.position.set(Math.round(body.position.x), Math.round(body.position.y + (body.healthBarOffset ?? FLASH_FALLBACK) - FLASH_OVER - FLASH_RISE * (1 - left)));
    icon.zIndex = body.position.y + 1;
    icon.alpha = Math.min(1, left * 3);
    icon.visible = texture !== Texture.EMPTY;
  }
  for (let i = next; i < icons.length; i++) icons[i].visible = false;
}

import { world, q, isActivePlayer, isPlayer } from '../world';
import type { Entity, Player } from '../world';
import { heroClass } from '../rules/Classes';
import { CATALOG, featTaught, highestSpellLevel, isCatalogSpell, spellListOf } from '../rules/Spellbook';
import {
  LIFE_DRINK_EVERY, PACT_HIT_GAP_TICKS, PACT_RECHARGE_TICKS, hexHarvestHealing, isPactLevel, pactSlots,
} from '../rules/PactMagic';
import { characterSheet } from '../rules/CharacterSheet';
import { featureOn } from '../rules/ClassFeatures';
import type { AttackOutcome } from '../rules/Combat';
import { playVfx } from '../render/VfxPlayer';
import { text } from '../core/texts';
import { logHeal, logLine } from './RollLogSystem';
import { hexedBy } from './SpellHolds';

/**
 * The warlock's Pact Magic at play (the rules: rules/PactMagic.ts): a spell of the 1st to the 5th level spends a pact slot and
 * goes off at the warlock's highest slot level; the slots come back on their own, on a kill, and on a weapon hit from close by.
 * Hex harvests the foe it marked: brought down, it gives a slot back and heals the warlock. Pact of the Blade's weapon drinks
 * every third hit. The slots show on the HUD (ui/PassiveHud.ts) and fill again on a rest.
 */

type Pact = NonNullable<Player['pactSlots']>;

/** The warlock's pact particles rise this far above the feet: a slot coming back, a drink of life. */
const BODY_MIDDLE = 14;

function isWarlock(hero: Player): boolean {
  return heroClass(hero.heroClass).dndClass === 'warlock';
}

/** The warlock's pact slots (made full on first asking); undefined for anyone else. */
export function pactOf(hero: Player): Pact | undefined {
  if (!isWarlock(hero)) return undefined;
  if (!hero.pactSlots) world.addComponent(hero, 'pactSlots', { charges: pactSlots(hero.playerStats.level), ticks: 0, hitGap: 0, hits: 0 });
  return hero.pactSlots;
}

/** Whether this spell, cast by this hero, goes off from the pact slots: a warlock's own spell of the 1st to the 5th level. */
export function isPactSpell(hero: Player, spell: string): boolean {
  if (!isWarlock(hero) || !isCatalogSpell(spell) || featTaught(hero, spell)) return false;
  return isPactLevel(CATALOG[spell].level);
}

/** The level a warlock's pact spells go off at: their highest slot level. */
export function pactCastLevel(hero: Player): number {
  return highestSpellLevel(spellListOf(heroClass(hero.heroClass).dndClass, hero.build), hero.playerStats.level);
}

/** Ticks until the warlock's next pact slot comes back by itself (0: all are ready). */
export function pactRecharge(hero: Player): number {
  const pact = hero.pactSlots;
  if (!pact || pact.charges >= pactSlots(hero.playerStats.level)) return 0;
  return PACT_RECHARGE_TICKS - pact.ticks;
}

/** Spends a pact slot for a spell: false (nothing spent) when none is ready. */
export function spendPactSlot(hero: Player): boolean {
  const pact = pactOf(hero);
  if (!pact || pact.charges <= 0) return false;
  pact.charges--;
  return true;
}

/** One pact slot comes back (no more than the warlock has), said over their head when `told`. */
function regain(hero: Player, told: string | null): void {
  const pact = pactOf(hero);
  if (!pact || pact.charges >= pactSlots(hero.playerStats.level)) return;
  pact.charges++;
  if (pact.charges >= pactSlots(hero.playerStats.level)) pact.ticks = 0;
  if (!told) return;
  logLine(hero, told, 'heal');
  playVfx('pact-slot', hero.position.x, hero.position.y, BODY_MIDDLE);
}

/** A rest fills every pact slot. */
export function restPact(hero: Player): void {
  const pact = pactOf(hero);
  if (!pact) return;
  pact.charges = pactSlots(hero.playerStats.level);
  pact.ticks = 0;
  pact.hits = 0;
}

/** Each warlock's slots come back one at a time; the gap between hits that give one back runs down (host, every tick). */
export function updatePactMagic(): void {
  for (const hero of q.players) {
    const pact = hero.pactSlots ?? (isActivePlayer(hero) ? pactOf(hero) : undefined);
    if (!pact) continue;
    if (pact.hitGap > 0) pact.hitGap--;
    const max = pactSlots(hero.playerStats.level);
    if (pact.charges >= max) {
      pact.charges = max;
      pact.ticks = 0;
      continue;
    }
    if (++pact.ticks < PACT_RECHARGE_TICKS) continue;
    pact.ticks = 0;
    pact.charges++;
  }
}

/**
 * A weapon blow of a warlock landed (systems/Strike.ts): from within 5 feet it gives a pact slot back (at most once every
 * PACT_HIT_GAP); with Pact of the Blade every third hit drinks, healing the warlock half the hit's damage.
 */
export function pactBlowLanded(attacker: Entity | undefined, outcome: AttackOutcome, close: boolean): void {
  if (!isPlayer(attacker) || !outcome.hit) return;
  const pact = pactOf(attacker);
  if (!pact) return;
  if (close && pact.hitGap <= 0 && pact.charges < pactSlots(attacker.playerStats.level)) {
    pact.hitGap = PACT_HIT_GAP_TICKS;
    regain(attacker, text('roll.pact_regained'));
  }
  if (!featureOn(attacker, 'pact_boon') || ++pact.hits < LIFE_DRINK_EVERY) return;
  pact.hits = 0;
  lifeDrink(attacker, outcome.damage);
}

/** Pact of the Blade drinks: the warlock heals half the hit's damage (at least 1), up to their maximum. */
function lifeDrink(hero: Player, damage: number): void {
  const healed = Math.min(hero.health.max - hero.health.current, Math.max(1, Math.floor(damage / 2)));
  if (healed <= 0) return;
  hero.health.current += healed;
  logHeal(hero, healed);
  playVfx('life-drink', hero.position.x, hero.position.y, BODY_MIDDLE);
}

/**
 * A warlock brought a foe down (systems/Hits.ts): a pact slot comes back; and if they had hexed it (Hex), its harvest — another
 * slot (Hex is ready to be cast on the next foe) and hit points, their level + CHA modifier.
 */
export function pactKill(killer: Entity | undefined, victim: Entity): void {
  if (!isPlayer(killer) || !isActivePlayer(killer) || !pactOf(killer)) return;
  const id = world.id(killer);
  const hexed = id !== undefined && hexedBy(victim, id);
  regain(killer, hexed ? null : text('roll.pact_regained'));
  if (!hexed) return;
  regain(killer, null);
  const sheet = characterSheet(killer);
  const healed = Math.min(killer.health.max - killer.health.current, hexHarvestHealing(killer.playerStats.level, sheet.modifiers.charisma));
  if (healed > 0) killer.health.current += healed;
  logLine(killer, text('roll.hex_harvest', { amount: healed }), 'heal');
  playVfx('hex-harvest', killer.position.x, killer.position.y, BODY_MIDDLE);
}

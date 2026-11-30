import { q } from '../world';
import type { Player } from '../world';
import { groundNear } from '../entities/LootFactory';
import type { Floor } from '../entities/LootFactory';
import { createBackpack } from '../entities/Backpack';
import { heroName } from '../rules/Names';
import { heroClass } from '../rules/Classes';
import { applyLoadout, bagItems } from './PlayerActions';
import { endUntilRest } from '../systems/LastingSpells';

/**
 * Death in a run. A hero who dies — slain, or at the bottom of a pit — stays down where they fell until the party
 * goes deeper: everything they carried and wore, and their purse, is left in a backpack where they fell for the others to take
 * (entities/Backpack.ts; healing no longer reaches them). While
 * down they get no share of the party's experience or gold, and no say in its votes or loot rolls. Once the whole
 * party is down the run is over (alone, that is the first death). Going deeper brings the fallen back in the next
 * level's safe room with their experience, but no gear and no gold (game/Run.ts `descend`).
 */

const drop = { x: 0, y: 0 };

/** Whether a hero is still in the game: on their feet, not down until the party goes deeper. */
export function isStanding(player: Player): boolean {
  return player.health.current > 0;
}

/** How many heroes are still on their feet. */
export function standingHeroes(): number {
  let count = 0;
  for (const player of q.players) if (isStanding(player)) count++;
  return count;
}

/**
 * Whether every hero is down and done falling (the death played out, the bottom of the pit reached): the run is
 * over. Read from the world alone, so a co-op guest's copy says the same as the host's.
 */
export function partyFallen(): boolean {
  let anyone = false;
  for (const player of q.players) {
    if (isStanding(player) || player.respawnTicks !== 0) return false;
    anyone = true;
  }
  return anyone;
}

/**
 * A hero falls: everything in their bag and on their body, and their gold, goes into a backpack left where they fell (at
 * the pit's edge, for a fall into one); the others open it and take what they want (systems/BackpackSystem.ts).
 */
export function leaveBelongings(player: Player, floor: Floor): void {
  const at = groundNear(player.position.x, player.position.y, floor, drop);
  const items = [...bagItems(player.inventory ?? []), ...Object.values(player.equipped ?? {}).flatMap((item) => (item ? [item] : []))];
  const gold = player.playerStats.gold;
  applyLoadout(player, { inventory: [], equipped: {} });
  player.playerStats.gold = 0;
  const owner = player.playerName || heroName(heroClass(player.heroClass).id);
  if (items.length > 0 || gold > 0) createBackpack(at.x, at.y, owner, items, gold);
  // What lasts until a long rest (Mage Armour, the Third Eye) ends with the fall, and so does concentration.
  endUntilRest(player);
}

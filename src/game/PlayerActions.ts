import { q, isActivePlayer, isPlayer, world } from '../world';
import { pay } from './Purse';
import { THROWABLES, bindingItemId, coats, drinkable, isThrowableId, itemBinding } from '../rules/Throwables';
import type { ThrowableId } from '../rules/Throwables';
import { bindingScrollId, isScrollSpell, scrollBinding } from '../rules/Scrolls';
import { throwItem } from '../systems/ThrowSystem';
import { applyPotion, coat } from '../systems/Potions';
import { heroHeld } from '../systems/SpellHolds';
import { bindingActionId, weaponsWithAction } from '../rules/WeaponActions';
import type { WeaponActionId } from '../rules/WeaponActions';
import type { BagSquare, EquipSlot, Entity, InventoryItem, ItemType, Player, PlayerSlot } from '../world';
import { sound } from '../audio/SoundPlayer';
import { coop } from '../network/CoopSession';
import type { GuestCommand, ItemSquare } from '../network/protocol';
import { logLine } from '../systems/RollLogSystem';
import { text } from '../core/texts';
import { nearby, Sense } from '../ai/perception/spatial';
import { REACH } from '../systems/TargetSystem';
import { fitsSlot, statTotals } from '../entities/Items';
import { isEquipSlot, QUICK_SLOTS } from '../world';
import { MAX_STACK } from '../network/protocol';
import { BASE_SPRINT } from '../entities/PlayerFactory';
import { queueRestRequest } from './Rest';
import { setDownItem } from '../entities/LootFactory';
import type { TextId } from '../core/texts';
import { queueAnswer } from './Party';
import { setSeatPaused } from './Pause';
import { chooseLoot } from './LootRoll';
import { applyCustomization, isCustomizeCommand } from './Customize';
import { EMPTY_SQUARE, UNBOUND, canBind, featSpellBindable, roomToBind, spellListOf } from '../rules/Spellbook';
import type { QuickBinding } from '../rules/Spellbook';
import type { DamageType } from '../rules/DamageTypes';
import { validChoice } from '../rules/DamageChoice';
import { bindingFeatureId, canToggle, hasClassFeature, featureOn } from '../rules/ClassFeatures';
import { FEATS, bindingFeatId } from '../rules/Feats';
import type { FeatId } from '../rules/Feats';
import { passiveFeats } from '../rules/Build';
import { heroClass, weaponProficient } from '../rules/Classes';
import { chooseDeparture } from '../systems/ExitSystem';
import { carryCapacity, characterSheet } from '../rules/CharacterSheet';
import { endMageArmour } from '../systems/LastingSpells';
import { queueScroll } from '../systems/SpellSystem';
import { needsBothHands, strengthNeeded, strongEnough } from '../rules/Equipment';
import { validVariant } from '../rules/SpellVariants';
import type { SpellVariant } from '../rules/SpellVariants';

/**
 * What players do from the shop and inventory panels. In a lone game or on the host it happens at once;
 * a guest's screen only asks, and the host checks the request and carries it out for that character
 * (the host owns the world, so a guest changing its own copy would be undone by the next update).
 */

/** The bag is a grid of this many squares across and down (the inventory shows a few rows at a time and scrolls); one item per square. */
export const INVENTORY_COLS = 6;
export const INVENTORY_ROWS = 20;
export const MAX_INVENTORY = INVENTORY_COLS * INVENTORY_ROWS;
/** Sword tier (how far a swing reaches) with nothing equipped; each point of strength on gear adds one. */
const BASE_SWORD_TIER = 1;
/** What each point of a stat on worn gear gives besides its ability score: ticks of sprint (Constitution) and a share more coins (Charisma). */
const SPRINT_PER_CONSTITUTION = 10;
const LOOT_PER_CHARISMA = 0.05;

export type Loadout = { inventory: BagSquare[]; equipped: Partial<Record<EquipSlot, InventoryItem>> };

/** A square of the inventory screen: one in the bag's grid, or an equipment slot. */
export type ItemPlace = ItemSquare;

/** The backpack's Take all: its gold and every item, in order. */
export const TAKE_ALL = -1;
/** A backpack is within reach a little further than other things (the panel stays open that far, systems/BackpackSystem.ts). */
const BACKPACK_REACH_SHARE = 1.5;

/** A hero can strain under up to this share of what their STR lets them carry (rules/Encumbrance.ts); anything more and they are overloaded. */
const OVERLOAD_SHARE = 1.15;

/** The items in a bag, without its empty squares. */
export function bagItems(inventory: readonly BagSquare[]): InventoryItem[] {
  return inventory.flatMap((square) => (square ? [square] : []));
}

/** The first empty square of the bag (squares past its end count as empty), or -1 when it is full. */
export function freeSquare(inventory: readonly BagSquare[]): number {
  for (let i = 0; i < MAX_INVENTORY; i++) if (!inventory[i]) return i;
  return -1;
}

/** How many of it lie on its square (a stack), one when it is no stack. */
export function stackCount(item: InventoryItem): number {
  return item.count ?? 1;
}

/** What an item weighs, the whole stack of it. */
const weightOf = (item: InventoryItem): number => (item.weight ?? 0) * stackCount(item);

/** Everything a player carries — bag and worn gear — in kilograms. */
export function carriedWeight(player: Pick<Player, 'inventory' | 'equipped'>): number {
  let kg = 0;
  for (const item of player.inventory ?? []) if (item) kg += weightOf(item);
  for (const item of Object.values(player.equipped ?? {})) if (item) kg += weightOf(item);
  return kg;
}

/**
 * Whether two items stack on one square: potions, flasks and scrolls of one kind (a weapon, armour or a coated thing never;
 * each of those is its own).
 */
export function stacks(a: InventoryItem, b: InventoryItem): boolean {
  if (a.type !== b.type || (a.type !== 'consumable' && a.type !== 'scroll')) return false;
  return !!a.kind && a.kind === b.kind && a.name === b.name && !a.coating && !b.coating;
}

/** The square of the bag whose stack an item would join (one of its kind with room left), or -1. */
function stackFor(inventory: readonly BagSquare[], item: InventoryItem): number {
  for (let i = 0; i < inventory.length; i++) {
    const there = inventory[i];
    if (there && stacks(there, item) && stackCount(there) + stackCount(item) <= MAX_STACK) return i;
  }
  return -1;
}

/** Why an item can't go in the bag (no free square nor a stack of its kind, or the hero would be overloaded); null when it can. */
export function bagRefusal(player: Player, item: InventoryItem): TextId | null {
  const inventory = player.inventory ?? [];
  if (stackFor(inventory, item) < 0 && freeSquare(inventory) < 0) return 'roll.bag_full';
  return carriedWeight(player) + weightOf(item) > carryCapacity(player) * OVERLOAD_SHARE ? 'roll.overloaded' : null;
}

/**
 * Puts an item in the bag — onto the stack of its kind (a potion, a flask, a scroll), else into the first empty square — if
 * there is room and it isn't too heavy to carry; returns whether it went in.
 */
export function addToBag(player: Player, item: InventoryItem): boolean {
  const inventory = player.inventory ?? (player.inventory = []);
  if (bagRefusal(player, item)) return false;
  const stack = stackFor(inventory, item);
  const there = stack >= 0 ? inventory[stack] : null;
  if (there) inventory[stack] = { ...there, count: stackCount(there) + stackCount(item) };
  else inventory[freeSquare(inventory)] = item;
  return true;
}

/** Items laid in a bag as they come, those of a kind stacked on one square (a new hero's kit). */
export function stackedBag(items: readonly InventoryItem[]): BagSquare[] {
  const bag: InventoryItem[] = [];
  for (const item of items) {
    const at = bag.findIndex((there) => stacks(there, item) && stackCount(there) + stackCount(item) <= MAX_STACK);
    if (at >= 0) bag[at] = { ...bag[at], count: stackCount(bag[at]) + stackCount(item) };
    else bag.push(item);
  }
  return bag;
}

/**
 * A find for this hero (taken from the floor, or from a chest or a kill): into the bag, said over their head, or —
 * a full bag, too much to carry — refused, and the hero says why. Returns whether they took it.
 */
export function receiveItem(player: Player, item: InventoryItem): boolean {
  const refusal = bagRefusal(player, item);
  const { x, y } = player.position;
  if (refusal) {
    logLine(player, text(refusal), 'miss');
    sound.playSound('fail', x, y);
    return false;
  }
  addToBag(player, structuredClone(item));
  logLine(player, text('roll.received', { item: item.name }), 'gold');
  sound.playSound('pickup', x, y);
  return true;
}

/**
 * One of the item on a square of the bag taken out of the hero's hands (one potion off a stack, the rest left there; the
 * whole item when it is no stack), if there is one there.
 */
function takeOne(player: Player, from: ItemPlace): InventoryItem | null {
  if (!('bag' in from)) return takeOut(player, from);
  const inventory = player.inventory ?? [];
  const there = inventory[from.bag];
  if (!there || stackCount(there) <= 1) return takeOut(player, from);
  const next = [...inventory];
  next[from.bag] = { ...there, count: stackCount(there) - 1 };
  applyLoadout(player, { inventory: next, equipped: player.equipped ?? {} });
  const one = { ...there };
  delete one.count;
  return one;
}

/** The item on a square of the bag (or worn) taken out of the hero's hands, if there is one there. */
function takeOut(player: Player, from: ItemPlace): InventoryItem | null {
  const loadout: Loadout = { inventory: [...(player.inventory ?? [])], equipped: { ...player.equipped } };
  const item = itemAt(loadout, from);
  if (!item) return null;
  if ('bag' in from) loadout.inventory[from.bag] = null;
  else delete loadout.equipped[from.slot];
  applyLoadout(player, { inventory: trimmed(loadout.inventory), equipped: loadout.equipped });
  return item;
}

/** The inventory's "Drop": the item leaves the bag (or the body) and is set down at the hero's feet, to be taken again with E. */
export function dropItem(player: Player, from: ItemPlace): boolean {
  const item = takeOut(player, from);
  if (!item) return false;
  setDownItem(player.position.x, player.position.y, item);
  return true;
}

/** Whether the hero can throw or drink now: on their feet, not held by a spell, their arm free of a swing or a throw. */
function handsFree(player: Player): boolean {
  return isActivePlayer(player) && !heroHeld(player) && (player.attackCooldown ?? 0) <= 0;
}

/** Drinking takes a moment: the hero's arm is busy this long (ticks) after, so one press drinks one potion. */
const DRINK_PAUSE = 30;

/** The item on a square of the hero's bag (or worn), if any. */
function itemOn(player: Player, place: ItemPlace): InventoryItem | undefined {
  return itemAt({ inventory: player.inventory ?? [], equipped: player.equipped ?? {} }, place);
}

/** The first square of the bag holding an item of this type and kind (a flask's or potion's id, a scroll's spell), or null. */
export function firstOfKind(player: Pick<Player, 'inventory'>, type: ItemType, kind: string): ItemPlace | null {
  const bag = player.inventory ?? [];
  for (let i = 0; i < bag.length; i++) if (bag[i]?.type === type && bag[i]?.kind === kind) return { bag: i };
  return null;
}

/** How many items of this type and kind the bag holds (a quick-bar square's count). */
export function countOfKind(inventory: readonly BagSquare[] | undefined, type: ItemType, kind: string): number {
  if (!inventory) return 0;
  let count = 0;
  for (const item of inventory) if (item?.type === type && item.kind === kind) count += stackCount(item);
  return count;
}

/** The quick-bar binding that uses an item of this sort (a flask's or potion's `item:`, a scroll's `scroll:`), if it has one. */
export function bindingOfItem(item: Pick<InventoryItem, 'type' | 'kind'>): string | null {
  if (item.type === 'scroll' && isScrollSpell(item.kind)) return scrollBinding(item.kind);
  return item.type === 'consumable' && isThrowableId(item.kind) ? itemBinding(item.kind) : null;
}

/**
 * The last of a kind was used (drunk, thrown, read): the quick-bar squares holding it are emptied, its icon fading away there
 * (ui/QuickBar.ts). Dropped, sold or given, it stays bound, its count at 0, until another of its kind comes back.
 */
function forgetUsedUp(player: Player, item: InventoryItem): void {
  const binding = bindingOfItem(item);
  const bound = player.spellbook?.bound;
  if (!binding || !bound || !item.kind || firstOfKind(player, item.type, item.kind)) return;
  for (let slot = 0; slot < bound.length; slot++) if (bound[slot]?.spell === binding) putOnSquare(player, slot, EMPTY_SQUARE);
}

/** A thing used up (a scroll read, systems/SpellSystem.ts): out of the bag, and off the quick bar if it was the last of its kind. */
export function spendItem(player: Player, from: ItemPlace): InventoryItem | null {
  const item = takeOne(player, from);
  if (item) forgetUsedUp(player, item);
  return item;
}

/**
 * The inventory's "Throw", aimed in the world (game/ThrowAim.ts), or a flask's quick-bar key: the item leaves the hero's
 * hands towards (x, y), as far as it can be thrown (systems/ThrowSystem.ts). Not while the hero cannot throw. Returns
 * whether it flew.
 */
export function throwFromBag(player: Player, from: ItemPlace, x: number, y: number): boolean {
  if (!handsFree(player)) return false;
  const item = takeOne(player, from);
  if (!item) return false;
  throwItem(player, item, x, y);
  forgetUsedUp(player, item);
  return true;
}

/**
 * The inventory's "Drink" (or "Use"), or a potion's quick-bar key tapped: the potion or elixir works on the hero who drinks
 * it (systems/Potions.ts), and is gone. A flask or a poison is not drunk. Returns whether it was drunk.
 */
export function drinkPotion(player: Player, from: ItemPlace): boolean {
  const kind = itemOn(player, from)?.kind;
  if (!isThrowableId(kind) || !drinkable(kind) || !handsFree(player)) return false;
  const item = takeOne(player, from);
  if (!item) return false;
  const def = THROWABLES[kind];
  logLine(player, text('roll.drinks', { item: def.name }), 'potion');
  sound.playSound('cast_healing_word', player.position.x, player.position.y);
  applyPotion(player, def);
  // A thief's Fast Hands: drinking takes no time.
  if (!featureOn(player, 'fast_hands')) player.attackCooldown = Math.max(player.attackCooldown ?? 0, DRINK_PAUSE);
  forgetUsedUp(player, item);
  return true;
}

/**
 * A flask or potion's quick-bar key: the first of its kind in the bag is drunk (a potion, the key tapped) or thrown at (x, y)
 * (the key held and let go, or a flask, which is never drunk). What happened: done, none left, or the hands are busy.
 */
export function useBarItem(player: Player, id: ThrowableId, tap: boolean, x: number, y: number): 'ok' | 'none' | 'busy' {
  const from = firstOfKind(player, 'consumable', id);
  if (!from) return 'none';
  if (tap && drinkable(id)) return drinkPotion(player, from) ? 'ok' : 'busy';
  return throwFromBag(player, from, x, y) ? 'ok' : 'busy';
}

/**
 * The inventory's "Coat weapon": the poison on one square goes on the weapon on another (worn or in the bag), which deals
 * its damage more on every hit while it lasts (systems/Potions.ts). The poison is gone. Returns whether the weapon was coated.
 */
export function coatWeapon(player: Player, from: ItemPlace, weaponAt: ItemPlace): boolean {
  const poison = itemOn(player, from);
  const weapon = itemOn(player, weaponAt);
  if (!poison || !weapon || weapon.type !== 'weapon' || !isThrowableId(poison.kind) || !coats(poison.kind) || !isActivePlayer(player)) return false;
  const kind = poison.kind;
  if (!takeOne(player, from)) return false;
  coat(weapon, kind);
  logLine(player, text('roll.coated', { item: weapon.name, poison: THROWABLES[kind].name }), 'potion');
  sound.playSound('pickup', player.position.x, player.position.y);
  forgetUsedUp(player, poison);
  return true;
}

/** "Coat weapon": at once here, or asked of the host for a guest. */
export function requestCoat(player: Player, from: ItemPlace, weapon: ItemPlace): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'coat', from, weapon });
  else coatWeapon(player, from, weapon);
}

/** A scroll read from the inventory ("Use", aimed or not): the host casts it on its next tick (systems/SpellSystem.ts). */
export function requestRead(player: Player, from: ItemPlace): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'read', from });
  else queueScroll(player, from);
}

/** "Throw" aimed: at once here, or asked of the host for a guest. */
export function requestThrow(player: Player, from: ItemPlace, x: number, y: number): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'throw', from, x, y });
  else throwFromBag(player, from, x, y);
}

/** "Drink": at once here, or asked of the host for a guest. */
export function requestDrink(player: Player, from: ItemPlace): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'drink', from });
  else drinkPotion(player, from);
}

/** The inventory's "Drop": at once here, or asked of the host for a guest. */
export function requestDrop(player: Player, from: ItemPlace): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'drop', from });
  else dropItem(player, from);
}

/** A bag with its trailing empty squares dropped (the squares themselves stay put). */
function trimmed(inventory: BagSquare[]): BagSquare[] {
  let end = inventory.length;
  while (end > 0 && !inventory[end - 1]) end--;
  inventory.length = end;
  for (let i = 0; i < end; i++) inventory[i] ??= null;
  return inventory;
}

function itemAt(loadout: Loadout, place: ItemPlace): InventoryItem | undefined {
  return ('bag' in place ? loadout.inventory[place.bag] : loadout.equipped[place.slot]) ?? undefined;
}

/** Within the bag the item goes to the square it was dropped on; anything already there takes its old square. */
function bagToBag(next: Loadout, from: number, to: number, item: InventoryItem): Loadout {
  next.inventory[from] = next.inventory[to] ?? null;
  next.inventory[to] = item;
  return next;
}

/** Worn if it fits the slot; what was worn there takes its square in the bag. */
function bagToSlot(next: Loadout, from: number, slot: EquipSlot, item: InventoryItem): Loadout | null {
  if (!fitsSlot(item, slot)) return null;
  next.inventory[from] = next.equipped[slot] ?? null;
  next.equipped[slot] = item;
  return next;
}

/** Between slots (a sword from one hand to the other): both must fit where they end up. */
function slotToSlot(next: Loadout, from: EquipSlot, to: EquipSlot, item: InventoryItem): Loadout | null {
  const worn = next.equipped[to];
  if (!fitsSlot(item, to) || (worn && !fitsSlot(worn, from))) return null;
  next.equipped[to] = item;
  if (worn) next.equipped[from] = worn;
  else delete next.equipped[from];
  return next;
}

/** Taken off onto a bag square: an empty one takes it; an item there that fits the slot swaps into it. */
function slotToBag(next: Loadout, slot: EquipSlot, bag: number, item: InventoryItem): Loadout | null {
  const there = next.inventory[bag];
  if (there && !fitsSlot(there, slot)) return null;
  next.inventory[bag] = item;
  if (there) next.equipped[slot] = there;
  else delete next.equipped[slot];
  return next;
}

/**
 * Dragging an item from one square of the inventory screen to another. Returns the new arrangement, or null
 * when the move is not allowed (a helmet dropped on the legs slot, or nothing was there to move).
 */
export function moveItem(loadout: Loadout, from: ItemPlace, to: ItemPlace): Loadout | null {
  const item = itemAt(loadout, from);
  if (!item || ('bag' in to && (to.bag < 0 || to.bag >= MAX_INVENTORY))) return null;
  const next: Loadout = { inventory: [...loadout.inventory], equipped: { ...loadout.equipped } };
  const moved = 'bag' in from
    ? ('bag' in to ? bagToBag(next, from.bag, to.bag, item) : bagToSlot(next, from.bag, to.slot, item))
    : ('bag' in to ? slotToBag(next, from.slot, to.bag, item) : slotToSlot(next, from.slot, to.slot, item));
  if (moved) trimmed(moved.inventory);
  return moved;
}

/**
 * Why a new arrangement of the worn gear can't be: a weapon that needs both hands with something in the other hand, or
 * armour put on by a hero without the STR it asks for (src/data/armors.json `strength`); null when it can. Only what is
 * newly put on is held to the STR it asks, so a hero who has grown weaker can still take theirs off and move things round it.
 */
export function wearRefusal(before: Loadout['equipped'], after: Loadout['equipped'], strength: number): string | null {
  const { primary, secondary } = after;
  if ((needsBothHands(primary) && secondary) || (needsBothHands(secondary) && primary)) {
    return text('roll.both_hands', { item: (needsBothHands(primary) ? primary : secondary)?.name ?? '' });
  }
  const worn = new Set(Object.values(before).flatMap((item) => (item ? [itemKey(item)] : [])));
  const weak = Object.values(after).find((item) => item && !worn.has(itemKey(item)) && !strongEnough(item, strength));
  return weak ? text('roll.too_weak', { item: weak.name, score: strengthNeeded(weak) }) : null;
}

/** A hero's STR score, gear and all. */
function strengthOf(player: Player): number {
  return characterSheet(player).scores.strength;
}

/**
 * The inventory screen's move (a drag, a double-click) for this hero: the new arrangement, or null when it is not allowed
 * (it doesn't fit, or wearRefusal: then the hero says why).
 */
export function moveWorn(player: Player, from: ItemPlace, to: ItemPlace): Loadout | null {
  const loadout: Loadout = { inventory: player.inventory ?? [], equipped: player.equipped ?? {} };
  const next = moveItem(loadout, from, to);
  if (!next) return null;
  const refusal = wearRefusal(loadout.equipped, next.equipped, strengthOf(player));
  if (!refusal) return next;
  logLine(player, refusal, 'miss');
  sound.playSound('fail', player.position.x, player.position.y);
  return null;
}

/** The player sitting in a room seat, if it is in the world. */
export function playerInSlot(slot: PlayerSlot): Player | undefined {
  for (const player of q.players) if (player.playerSlot === slot) return player;
  return undefined;
}

/** Buys one item for the player (if they can pay, have a free square and can carry it); returns whether it was bought. */
export function buy(player: Player, item: InventoryItem): boolean {
  const { x, y } = player.position;
  if (player.playerStats.gold < item.value || !addToBag(player, { ...item })) {
    sound.playSound('fail', x, y);
    return false;
  }
  player.playerStats.gold -= item.value;
  sound.playSound('buy', x, y);
  return true;
}

/** A trader pays this share of an item's price for it (as in the tabletop game: half). */
export const SELL_SHARE = 0.5;
/** A trader keeps at most this many things heroes sold it, for them to buy back; the oldest goes for a new one. */
export const MAX_RESALE = 32;

/** What a trader pays for an item: its share of the price, at least a gold piece. */
export function sellPrice(item: InventoryItem): number {
  return Math.max(1, Math.floor(item.value * SELL_SHARE));
}

/** Everything a trader offers, in the order its panel lists it: its wares, then what heroes sold it. */
export function shopWares(keeper: Entity): InventoryItem[] {
  const shop = keeper.shopNpc;
  return shop ? [...shop.items, ...(shop.resale ?? [])] : [];
}

/**
 * Buys the trader's offer at `index` (of shopWares): a ware is never sold out, a thing a hero sold it goes back once
 * bought. Returns whether the hero got it.
 */
export function buyFrom(player: Player, keeper: Entity, index: number): boolean {
  const shop = keeper.shopNpc;
  const item = shop ? shopWares(keeper)[index] : undefined;
  if (!shop || !item || !buy(player, item)) return false;
  if (shop.gold !== undefined) shop.gold += item.value;
  const resaleAt = index - shop.items.length;
  if (resaleAt >= 0) shop.resale?.splice(resaleAt, 1);
  return true;
}

/**
 * Sells the item on a square of the hero's bag to the trader: it pays sellPrice (if it has the gold), and keeps the item
 * for buying back.
 */
export function sell(player: Player, keeper: Entity, index: number): boolean {
  const shop = keeper.shopNpc;
  const inventory = player.inventory;
  const item = inventory?.[index];
  if (!shop || !inventory || !item) return false;
  const price = sellPrice(item);
  if (shop.gold !== undefined && shop.gold < price) {
    sound.playSound('fail', player.position.x, player.position.y);
    return false;
  }
  // One of a stack is sold at a time.
  const rest = stackCount(item) - 1;
  inventory[index] = rest > 0 ? { ...item, count: rest } : null;
  player.playerStats.gold += price;
  if (shop.gold !== undefined) shop.gold -= price;
  const resale = shop.resale ?? (shop.resale = []);
  const one = { ...item };
  delete one.count;
  resale.push(one);
  if (resale.length > MAX_RESALE) resale.shift();
  sound.playSound('buy', player.position.x, player.position.y);
  return true;
}

/** Buying from the trade panel: at once here (from the trader in reach), or through the host for a guest. */
export function requestBuy(player: Player, index: number): void {
  if (coop.role === 'guest') {
    coop.sendCommand({ kind: 'buy', index });
    return;
  }
  const keeper = keeperNear(player);
  if (keeper) buyFrom(player, keeper, index);
}

/** Selling a bag square's item from the trade panel: at once here, or through the host for a guest. */
export function requestSell(player: Player, index: number): void {
  if (coop.role === 'guest') {
    coop.sendCommand({ kind: 'sell', index });
    return;
  }
  const keeper = keeperNear(player);
  if (keeper) sell(player, keeper, index);
}

/**
 * Puts the bag and equipment in the given arrangement and works out what the worn gear gives beyond the
 * ability scores the rules read (src/rules/CharacterSheet.ts: attacks, damage, Armor Class): Strength
 * lengthens a swing's reach, Constitution lengthens sprints and Charisma makes enemies drop more coins.
 */
export function applyLoadout(player: Player, loadout: Loadout): void {
  player.inventory = loadout.inventory;
  player.equipped = loadout.equipped;
  const stats = statTotals(loadout.equipped);
  const ps = player.playerStats;
  ps.swordTier = BASE_SWORD_TIER + stats.strength;
  ps.maxSprint = BASE_SPRINT + stats.constitution * SPRINT_PER_CONSTITUTION;
  ps.lootBonus = stats.charisma * LOOT_PER_CHARISMA;
  // Mage Armour works only without body armour: putting some on ends it.
  if ((player.buffs?.mageArmor ?? 0) > 0 && characterSheet(player).armorClass.armor) endMageArmour(player);
}

/**
 * Q: the 1st and 2nd weapon trade hands (a lone weapon in the 2nd hand moves to the 1st). Nothing happens
 * when the 2nd hand holds a shield, which cannot be the weapon fought with; returns whether they swapped.
 */
export function swapWeapons(player: Player): boolean {
  const next = moveItem({ inventory: player.inventory ?? [], equipped: player.equipped ?? {} }, { slot: 'secondary' }, { slot: 'primary' });
  if (!next) return false;
  applyLoadout(player, next);
  return true;
}

/** Rearranging the inventory panel: shown at once, and for a guest also sent to the host to make it real. */
export function requestLoadout(player: Player, loadout: Loadout): void {
  applyLoadout(player, loadout);
  if (coop.role === 'guest') coop.sendCommand({ kind: 'loadout', ...loadout });
}

const itemKey = (item: InventoryItem): string =>
  JSON.stringify([item.type, item.name, item.value, item.gear, item.icon, item.stats, item.base, item.bonus]);

/** Every item a loadout holds, bag and equipment alike, as a sorted list of keys. */
function contents(loadout: Loadout): string[] {
  const items = [...loadout.inventory, ...Object.values(loadout.equipped)];
  return items.flatMap((item) => (item ? [itemKey(item)] : [])).sort();
}

/** A rearrangement may move items between the bag and the equipment slots, never add or remove one. */
export function sameItems(a: Loadout, b: Loadout): boolean {
  const x = contents(a);
  const y = contents(b);
  return x.length === y.length && x.every((key, i) => key === y[i]);
}

/** Equipment goes in a slot of its kind only: a helmet cannot be held as a weapon. */
function slotsFit(equipped: Loadout['equipped']): boolean {
  return Object.entries(equipped).every(([slot, item]) => !item || (isEquipSlot(slot) && fitsSlot(item, slot)));
}

const keepers: Entity[] = [];

/** The shop keeper within reach of the player, if any. */
function keeperNear(player: Player): Entity | undefined {
  const { x, y } = player.position;
  return nearby(x, y, REACH, Sense.usable, keepers).find((e) => !!e.shopNpc);
}

/**
 * Hands the item on a square of the giver's inventory to another player, into the first free square of their
 * bag (if they can carry it). Returns whether it went.
 */
export function giveItem(giver: Player, from: ItemPlace, to: PlayerSlot): boolean {
  const receiver = playerInSlot(to);
  const loadout: Loadout = { inventory: [...(giver.inventory ?? [])], equipped: { ...giver.equipped } };
  const item = itemAt(loadout, from);
  if (!item || !receiver || receiver === giver) return false;
  if (!addToBag(receiver, item)) {
    logLine(giver, text('roll.cannot_carry', { name: receiver.playerName ?? '' }), 'miss');
    sound.playSound('fail', giver.position.x, giver.position.y);
    return false;
  }
  if ('bag' in from) loadout.inventory[from.bag] = null;
  else delete loadout.equipped[from.slot];
  applyLoadout(giver, { inventory: trimmed(loadout.inventory), equipped: loadout.equipped });
  logLine(receiver, text('roll.gift', { item: item.name }), 'gold');
  sound.playSound('pickup', receiver.position.x, receiver.position.y);
  return true;
}

/** The backpack within the hero's reach (a fallen companion's, game/Fallen.ts), if there is one. */
function backpackNear(player: Player): Entity | undefined {
  const { x, y } = player.position;
  return nearby(x, y, REACH * BACKPACK_REACH_SHARE, Sense.usable, keepers).find((e) => !!e.backpack && !e.removed);
}

/** Takes the gold out of a backpack into the hero's purse. */
function takeGold(player: Player, bag: NonNullable<Entity['backpack']>): void {
  if (bag.gold <= 0) return;
  pay(player, bag.gold);
  bag.gold = 0;
}

/**
 * Host: the hero takes the item at `index` of the backpack within their reach into their bag (as anything found is taken,
 * refused when the bag is full or too heavy), or with TAKE_ALL its gold and then every item, in order, until one is refused.
 * The backpack goes once it is empty. Returns how many items were taken.
 */
export function takeFromBackpack(player: Player, index: number): number {
  const entity = backpackNear(player);
  const bag = entity?.backpack;
  if (!entity || !bag || player.health.current <= 0) return 0;
  let taken = 0;
  if (index === TAKE_ALL) {
    takeGold(player, bag);
    while (bag.items.length > 0 && receiveItem(player, bag.items[0])) {
      bag.items.shift();
      taken++;
    }
  } else if (index >= 0 && index < bag.items.length && receiveItem(player, bag.items[index])) {
    bag.items.splice(index, 1);
    taken++;
  }
  if (bag.items.length === 0 && bag.gold <= 0) world.addComponent(entity, 'removed', true);
  return taken;
}

/** The backpack's Take (an item's index) or Take all (TAKE_ALL): at once here, or asked of the host for a guest. */
export function requestTake(player: Player, index: number): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'take', index });
  else takeFromBackpack(player, index);
}

/** The inventory's "Send to": at once here, or asked of the host for a guest. */
export function requestGive(player: Player, from: ItemPlace, to: PlayerSlot): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'give', from, to });
  else giveItem(player, from, to);
}

/** Spells are prepared — put on the quick bar — only in a safe room, as a caster prepares them after a rest. */
export function preparesSpells(player: Player): boolean {
  return !!player.inSafeRoom;
}

/** Whether a binding names a flask, potion or scroll (bound anywhere, at level 0, whether the bag holds one now or not). */
const consumableBinding = (spell: string): boolean => bindingItemId(spell) !== null || bindingScrollId(spell) !== null;

/** Whether this may go on the quick bar now: a spell only in a safe room; a class feature, a Passive Feat, a potion or a scroll anywhere. */
export function mayPrepare(player: Player, spell: string): boolean {
  return bindingFeatureId(spell) !== null || bindingFeatId(spell) !== null || bindingActionId(spell) !== null || consumableBinding(spell)
    || preparesSpells(player);
}

/** A Passive Feat the hero has that is switched or used from the quick bar (Great Weapon Master, Charger) may be bound; at level 0. */
function featBindable(player: Player, feat: FeatId, level: number): boolean {
  const cls = heroClass(player.heroClass);
  const kind = FEATS[feat].passive;
  return level === 0 && (kind === 'toggle' || kind === 'active') && passiveFeats(cls, player.playerStats.level, player.build).includes(feat);
}

/**
 * A weapon action may be bound (at level 0) by a hero proficient with a weapon that unlocks it, whatever they hold now: it is
 * used only with that weapon in the main hand (systems/WeaponActions.ts).
 */
function actionBindable(player: Player, id: WeaponActionId, level: number): boolean {
  if (level !== 0) return false;
  const sheet = characterSheet(player);
  const cls = heroClass(player.heroClass);
  return weaponsWithAction(id).some((base) => weaponProficient(cls, base, sheet.feats.weapons));
}

/**
 * Puts a spell, cast at a level (and, for a spell whose caster picks its damage, of the type chosen), on a quick-bar square
 * if the hero has learnt it, may cast it there and is in a safe room.
 */
export function bindSpell(player: Player, slot: number, spell: string, level: number, damageType?: DamageType, variant?: SpellVariant): boolean {
  if (!validChoice(spell, damageType) || !validVariant(spell, variant)) return false;
  const list = spellListOf(heroClass(player.heroClass).dndClass, player.build);
  if (!Number.isInteger(slot) || slot < 0 || slot >= QUICK_SLOTS || !mayPrepare(player, spell)) return false;
  const feat = bindingFeatId(spell);
  const action = bindingActionId(spell);
  const allowed = consumableBinding(spell) ? level === 0 : action ? actionBindable(player, action, level) : feat ? featBindable(player, feat, level)
    : canBind(list, player.playerStats.level, spell, level, player.build?.spells) || featSpellBindable(player, spell, level);
  if (!allowed) return false;
  const feature = bindingFeatureId(spell);
  if (feature !== null && !hasClassFeature(player, feature)) return false;
  // A wizard keeps only so many cantrips and spells of each level on the bar.
  if (!roomToBind(player, spell, level, slot)) return false;
  putOnSquare(player, slot, { spell, level, ...(damageType ? { damageType } : {}), ...(variant ? { variant } : {}) });
  return true;
}

/** What a square holds from now on, its recovery started afresh. */
function putOnSquare(player: Player, slot: number, binding: QuickBinding): void {
  const book = player.spellbook ?? (player.spellbook = { recovery: Array.from({ length: QUICK_SLOTS }, () => 0) });
  const bound = Array.from({ length: QUICK_SLOTS }, (_, i) => book.bound?.[i] ?? null);
  bound[slot] = binding;
  book.bound = bound;
  book.recovery[slot] = 0;
}

/**
 * Empties a quick-bar square (a right click on it): it holds nothing from now on, not even the class's own spell, until
 * something is bound there again. Allowed anywhere, unlike binding a spell. Returns whether the square was a real one.
 */
export function unbindSpell(player: Player, slot: number): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot >= QUICK_SLOTS) return false;
  putOnSquare(player, slot, EMPTY_SQUARE);
  return true;
}

/**
 * A preset put on the quick bar (game/profile/QuickBarProfile.ts), in a safe room only: every square is emptied, then
 * takes what the preset holds there if the hero may still bind it (a spell they no longer know, or a wizard's level
 * already full, leaves it empty); a square the preset left to the class gets the class's own again. Returns whether it
 * was loaded.
 */
export function loadBindings(player: Player, bound: readonly (QuickBinding | null)[]): boolean {
  if (!preparesSpells(player) || bound.length !== QUICK_SLOTS) return false;
  const book = player.spellbook ?? (player.spellbook = { recovery: Array.from({ length: QUICK_SLOTS }, () => 0) });
  book.bound = Array.from({ length: QUICK_SLOTS }, () => EMPTY_SQUARE);
  bound.forEach((binding, slot) => {
    if (binding && binding.spell !== UNBOUND) bindSpell(player, slot, binding.spell, binding.level, binding.damageType, binding.variant);
  });
  const loaded = book.bound;
  book.bound = loaded.map((binding, slot) => (bound[slot] === null ? null : binding));
  book.recovery.fill(0);
  return true;
}

/** A preset loaded from the inventory: at once here, or asked of the host for a guest. */
export function requestLoadBindings(player: Player, bound: readonly (QuickBinding | null)[]): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'load_bindings', bound: [...bound] });
  else loadBindings(player, bound);
}

/** A right click on a quick-bar square: emptied here at once, or asked of the host for a guest. */
export function requestUnbind(player: Player, slot: number): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'unbind_spell', slot });
  else unbindSpell(player, slot);
}

/** Switches a passive class feature off or on if the hero has it and the game plays it out. */
export function toggleFeature(player: Player, feature: string): boolean {
  if (!canToggle(player, feature)) return false;
  const off = player.featuresOff ?? [];
  player.featuresOff = off.includes(feature) ? off.filter((f) => f !== feature) : [...off, feature];
  return true;
}

/** The Skills tab's click on a passive: at once here, or asked of the host for a guest. */
export function requestToggleFeature(player: Player, feature: string): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'toggle_feature', feature });
  else toggleFeature(player, feature);
}

/** The quick bar: bound at once here, or asked of the host for a guest (whose copy the host's next update corrects if refused). */
export function requestBind(player: Player, slot: number, spell: string, level: number, damageType?: DamageType, variant?: SpellVariant): void {
  if (coop.role === 'guest') coop.sendCommand({ kind: 'bind_spell', slot, spell, level, ...(damageType ? { damageType } : {}), ...(variant ? { variant } : {}) });
  else bindSpell(player, slot, spell, level, damageType, variant);
}

/** Host: carries out what a guest asked for, if it is allowed for that guest's character. */
export function handleGuestCommand(slot: PlayerSlot, command: GuestCommand): void {
  // Answers by seat: whether that seat's hero may still answer is looked at where they are counted.
  if (command.kind === 'vote_answer') return queueAnswer(slot, command.agree, command.dice);
  if (command.kind === 'pause') return setSeatPaused(slot, command.paused);
  if (command.kind === 'loot') return chooseLoot(slot, command.roll, command.need);
  if (command.kind === 'depart') return chooseDeparture(slot, command.choice);
  const player = playerInSlot(slot);
  if (!isPlayer(player) || player.health.current <= 0) return;
  if (command.kind === 'buy' || command.kind === 'sell') {
    const keeper = keeperNear(player);
    if (keeper && command.kind === 'buy') buyFrom(player, keeper, command.index);
    else if (keeper) sell(player, keeper, command.index);
    return;
  }
  if (command.kind === 'drop') {
    dropItem(player, command.from);
    return;
  }
  if (command.kind === 'throw') {
    throwFromBag(player, command.from, command.x, command.y);
    return;
  }
  if (command.kind === 'drink') {
    drinkPotion(player, command.from);
    return;
  }
  if (command.kind === 'read') {
    queueScroll(player, command.from);
    return;
  }
  if (command.kind === 'coat') {
    coatWeapon(player, command.from, command.weapon);
    return;
  }
  if (isCustomizeCommand(command)) {
    applyCustomization(player, command);
    return;
  }
  if (command.kind === 'rest') return queueRestRequest(slot, command.rest, command.dice);
  if (command.kind === 'toggle_feature') {
    toggleFeature(player, command.feature);
    return;
  }
  if (command.kind === 'bind_spell') {
    bindSpell(player, command.slot, command.spell, command.level, command.damageType, command.variant);
    return;
  }
  if (command.kind === 'unbind_spell') {
    unbindSpell(player, command.slot);
    return;
  }
  if (command.kind === 'load_bindings') {
    loadBindings(player, command.bound);
    return;
  }
  if (command.kind === 'give') {
    giveItem(player, command.from, command.to);
    return;
  }
  if (command.kind === 'take') {
    takeFromBackpack(player, command.index);
    return;
  }
  const current: Loadout = { inventory: player.inventory ?? [], equipped: player.equipped ?? {} };
  const proposed: Loadout = { inventory: command.inventory.slice(0, MAX_INVENTORY), equipped: command.equipped };
  const wearable = wearRefusal(current.equipped, proposed.equipped, strengthOf(player)) === null;
  if (sameItems(current, proposed) && slotsFit(proposed.equipped) && wearable) applyLoadout(player, proposed);
}

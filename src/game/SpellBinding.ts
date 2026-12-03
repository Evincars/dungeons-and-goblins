import { QUICK_ROW, QUICK_SLOTS } from '../world';
import type { Player } from '../world';
import { requestBind } from './PlayerActions';
import { quickBinding, roomToBind } from '../rules/Spellbook';
import { shownSquares } from './profile/QuickBarProfile';
import type { QuickBinding } from '../rules/Spellbook';
import { text } from '../core/texts';
import { heroClass } from '../rules/Classes';
import { isPactLevel } from '../rules/PactMagic';

/**
 * Putting a spell on the quick bar: the inventory's Skills tab picks the spell and the level to cast it at, the quick bar
 * comes forward over the inventory (which stays open, shaded) and every square invites a click; a click on one binds the
 * spell there, a click on anything else (or Escape, or the inventory shutting) gives up.
 */

let pending: QuickBinding | null = null;
/** A wizard picked a square with no room for the spell's level: what kind of spell they must put it in place of (null: none refused). */
let refused: string | null = null;
/** Whether the pointer is over a quick-bar square (set by the bar), so a press there is a choice, not a cancel. */
let overSquare = false;

/**
 * Set when a square was picked that the spell may not go on because the wizard keeps all the spells of its level they may
 * (src/rules/Schools.ts): the kind of spell ("level 2 spell") whose square it may take instead. Null otherwise.
 */
export function bindRefusal(): string | null {
  return pending ? refused : null;
}

/** The kind of spell a binding is, as the prompt names it: a cantrip, or a spell of its level (a warlock's: a pact spell, an arcanum). */
export function bindKind(binding: QuickBinding, warlock = false): string {
  if (binding.level === 0) return text('skills.bind_cantrip');
  if (!warlock) return text('skills.bind_level', { level: binding.level });
  return isPactLevel(binding.level) ? text('skills.bind_pact') : text('skills.bind_arcanum');
}

/** The spell being bound, if the player is choosing a square for one. */
export function pendingBinding(): QuickBinding | null {
  return pending;
}

export function setOverQuickSquare(over: boolean): void {
  overSquare = over;
}

/** Any press while binding that is not on a quick-bar square cancels it. */
function onPress(): void {
  if (!overSquare) cancelBinding();
}

/**
 * The click that picked the spell is still going on (its release is yet to come, and the browser's mouse press follows
 * the pointer press that started it), so presses count only once the button has come up.
 */
function onRelease(): void {
  window.removeEventListener('mouseup', onRelease, true);
  if (pending) window.addEventListener('mousedown', onPress, true);
}

function end(): void {
  if (!pending) return;
  pending = null;
  refused = null;
  overSquare = false;
  window.removeEventListener('mousedown', onPress, true);
  window.removeEventListener('mouseup', onRelease, true);
}

/** Waits for a quick-bar square to be picked for this spell (a spell picked while another waits takes its place). */
export function beginBinding(binding: QuickBinding): void {
  end();
  pending = binding;
  window.addEventListener('mouseup', onRelease, true);
}

/** Gives up: nothing is bound. */
export function cancelBinding(): void {
  end();
}

/** The scene is going away: forget the binding. */
export function abandonBinding(): void {
  end();
}

/**
 * A square was picked: the spell goes there. A wizard with no room left for the spell's
 * level keeps choosing, told to pick a square that holds one of that level (whose place it takes).
 */
export function finishBinding(player: Player, slot: number): void {
  if (!pending || slot < 0 || slot >= QUICK_SLOTS) return;
  if (!roomToBind(player, pending.spell, pending.level, slot)) {
    refused = bindKind(pending, heroClass(player.heroClass).dndClass === 'warlock');
    return;
  }
  requestBind(player, slot, pending.spell, pending.level, pending.damageType, pending.variant);
  end();
}

/** The first empty square the quick bar shows (along the first row, then along Shift's), or -1 when every one holds something. */
export function freeQuickSlot(player: Player): number {
  const shown = shownSquares(player.heroClass);
  for (let i = 0; i < 2 * shown; i++) {
    const slot = i < shown ? i : QUICK_ROW + i - shown;
    if (!quickBinding(player, slot)) return slot;
  }
  return -1;
}

/**
 * Puts a spell straight on the first empty square shown (a double click in the Skills tab), giving up any binding waiting for
 * a square; false (nothing bound) when no square is empty or the hero keeps all the spells of its kind they may.
 */
export function appendBinding(player: Player, binding: QuickBinding): boolean {
  const slot = freeQuickSlot(player);
  if (slot < 0 || !roomToBind(player, binding.spell, binding.level, slot)) return false;
  end();
  requestBind(player, slot, binding.spell, binding.level, binding.damageType, binding.variant);
  return true;
}

/**
 * The quick bar's squares, for the inventory to drop a dragged item on (a flask, potion or scroll bound there): the square under
 * a point of the screen, and a square to edge as the place it would land. Set by ui/QuickBar.ts.
 */
export type QuickSquares = {
  /** The slot (row shown counted in) of the square under a point of the screen, or -1. */
  slotAt(x: number, y: number): number;
  /** Edges the square of this slot as where a dragged item would go (-1: none). */
  hint(slot: number): void;
};
let squares: QuickSquares | null = null;

/** The quick bar offers its squares for drops (one bar at a time: the latest). */
export function useQuickSquares(bar: QuickSquares): void {
  squares = bar;
}

/** The bar goes: it stops offering its squares, if they are still the ones offered. */
export function releaseQuickSquares(bar: QuickSquares): void {
  if (squares === bar) squares = null;
}

/** The quick-bar slot under a point of the screen (-1: none, or no bar). */
export function quickSquareAt(x: number, y: number): number {
  return squares?.slotAt(x, y) ?? -1;
}

/** Edges the quick-bar square a dragged item would land in (-1: none). */
export function hintQuickSquare(slot: number): void {
  squares?.hint(slot);
}

/** Whether an item is being dragged out of the inventory (the quick bar then stands back under it, below the item dragged). */
let itemDragged = false;

export function setItemDragged(dragged: boolean): void {
  itemDragged = dragged;
}

export function isItemDragged(): boolean {
  return itemDragged;
}

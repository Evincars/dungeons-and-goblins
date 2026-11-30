import type { ItemSquare } from '../network/protocol';

/**
 * Something being aimed on this screen from the inventory (ui/InventoryOverlay.ts): an item held ready to throw (Throw, or
 * Use on a flask), or a scroll held ready to read (Use on a scroll whose spell is aimed) — which square of the bag (or which
 * worn item) it comes from. While it is, the aim guide shows where it would land and whom it would reach, or where the
 * scroll's spell would go (systems/AimGuideSystem.ts); a left click on the world throws it or reads the scroll there
 * (systems/InputSystem.ts notes the click, systems/ThrowAimSystem.ts sends it), a right click or Escape puts it away. Kept
 * here, not on the hero: a guest's copy of its character is overwritten by every update from the host.
 */

/** What is done with the thing held ready: thrown, or (a scroll) read. */
export type ReadyMode = 'throw' | 'read';

let readied: ItemSquare | null = null;
let mode: ReadyMode = 'throw';
let clicked = false;

/** The hero takes the item on this square in hand, to throw it (or read the scroll) where the next click on the world says. */
export function readyThrow(place: ItemSquare, how: ReadyMode = 'throw'): void {
  readied = 'bag' in place ? { bag: place.bag } : { slot: place.slot };
  mode = how;
  clicked = false;
}

/** The square whose item is held ready, if any. */
export function readiedThrow(): ItemSquare | null {
  return readied;
}

/** What the item held ready is for: a throw, or a scroll read. */
export function readiedMode(): ReadyMode {
  return mode;
}

/** The throw is put away (a right click, Escape, the item gone). Returns whether one was ready. */
export function cancelThrow(): boolean {
  const was = readied !== null;
  readied = null;
  clicked = false;
  return was;
}

/** A click on the world while a throw is ready: it goes on the next tick. */
export function noteThrowClick(): void {
  if (readied) clicked = true;
}

/** The throw (or reading) clicked for, once: the square it comes from and what it is for; the hand is empty after. */
export function takeThrowClick(): { place: ItemSquare; mode: ReadyMode } | null {
  if (!clicked || !readied) return null;
  const taken = { place: readied, mode };
  cancelThrow();
  return taken;
}

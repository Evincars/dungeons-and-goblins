import { localPlayer, q } from '../world';
import type { Entity } from '../world';
import { focusedEntity, REACH } from './TargetSystem';
import { isInventoryOpen, setInventoryOpen } from './InventorySystem';

/**
 * Opening a fallen hero's backpack (entities/Backpack.ts) on this screen: the player's "use" on the one the brackets frame
 * opens the inventory with the backpack beside it (ui/InventoryOverlay.ts, ui/LootPage.ts); it shuts when they walk away,
 * the inventory shuts, or the backpack is emptied. Taking from it goes through the host (game/PlayerActions.ts `requestTake`).
 */

/** Walking further than this from the open backpack shuts it (a little more than the reach that opened it). */
const KEEP_OPEN = REACH * 1.5;

let open: Entity | null = null;

/** The backpack open on this screen, while it is there to take from. */
export function activeBackpack(): Entity | null {
  return open && !open.removed && open.backpack ? open : null;
}

export function closeBackpack(): void {
  open = null;
}

/** This screen's player opens the backpack they use; it shuts once they leave it, close the inventory or it is gone. */
export function updateBackpacks(): void {
  const me = localPlayer();
  const focus = focusedEntity();
  if (me && me.health.current > 0 && me.playerInput.intents.use && focus?.backpack) {
    open = focus;
    setInventoryOpen(true);
  }
  const bag = activeBackpack();
  if (!bag?.position || !me || me.health.current <= 0) {
    open = null;
    return;
  }
  const far = Math.hypot(bag.position.x - me.position.x, bag.position.y - me.position.y) > KEEP_OPEN;
  if (far || !isInventoryOpen()) open = null;
}

/** Whether any backpack lies in this level (for tests and the minimap). */
export function backpackCount(): number {
  let count = 0;
  for (const bag of q.backpacks) if (!bag.removed) count++;
  return count;
}

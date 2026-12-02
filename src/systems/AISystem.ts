import { fleeing } from './SpellHolds';
import { q } from '../world';
import type { Mob } from '../world';
import type { Level } from '../level/Level';
import { formSquads, droppedThisTick } from '../ai/decision/squads';
import { assignRoles } from '../ai/decision/tactics';
import { surround } from '../ai/decision/surround';
import { shareFights } from '../ai/decision/engagement';
import { agentOf } from '../ai/decision/states';
import { cheats } from '../game/Cheats';
import { followLure } from './DecoySystem';
import { isDown } from './Surfaces';
import { followLights } from './DancingLights';
import { followMadness } from './Madness';

/** Frozen by the console (/freeze): every enemy stops where it stands and thinks of nothing. */
function holdStill(): void {
  for (const mob of q.walkingMobs) {
    mob.velocity.x = 0;
    mob.velocity.y = 0;
  }
}

/** Whether the enemy gets to act this tick: alive and not stunned by a hit. It walks on steadily: its stride counts up. */
/** A foe frightened by Fear (systems/SpellHolds.ts) runs straight away from whoever frightened it; returns whether it is. */
function fleeFear(mob: Mob): boolean {
  const from = fleeing(mob)?.position;
  if (!from) return false;
  const dx = mob.position.x - from.x;
  const dy = mob.position.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  const speed = mob.speed ?? 0;
  mob.velocity.x += (dx / d) * speed;
  mob.velocity.y += (dy / d) * speed;
  mob.aimVector ??= { x: 0, y: 1 };
  mob.aimVector.x = dx / d;
  mob.aimVector.y = dy / d;
  return true;
}

function canAct(mob: Mob): boolean {
  if (mob.removed || mob.health.current <= 0 || (mob.freezeTime ?? 0) > 0) return false;
  // Prone (slipped on grease, tripped): it gets up before it does anything else.
  if (isDown(mob)) return false;
  mob.walkTime = (mob.walkTime ?? 0) + 1;
  return true;
}

/**
 * Enemy AI, in three steps: squads form around the players being fought (sharing what they see),
 * squad tactics hand out roles (Yuka Think) and places in the ring round the target, then every enemy runs a
 * tick of its state machine (Yuka StateMachine), which senses, decides and steers (Yuka Vehicle).
 */
export function updateAI(level: Level, tick: number): void {
  if (cheats.foesFrozen) {
    holdStill();
    return;
  }
  const squads = formSquads();
  for (const mob of droppedThisTick()) agentOf(mob).go('idle');
  assignRoles(squads, tick);
  // Who presses in, who waits a turn, who keeps its distance; the waiting look for another hero now and then. Only those
  // pressing in take places in the ring round the hero.
  shareFights(level, squads, tick);
  for (const squad of squads.values()) surround(squad, tick);
  for (const mob of q.walkingMobs) {
    if (!canAct(mob)) continue;
    // A foe frightened by Fear runs from whoever frightened it.
    if (fleeFear(mob)) continue;
    // A foe lured by an illusion goes for the dummy and thinks of nothing else.
    if (followLure(mob)) continue;
    // A foe drawn to Dancing Lights drifts over to stare at them.
    if (followLights(mob)) continue;
    // A foe maddened by Crown of Madness goes for the nearest of its own.
    if (followMadness(mob)) continue;
    agentOf(mob).think(level, tick);
  }
}

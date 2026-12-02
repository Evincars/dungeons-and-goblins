import { world, q, isActivePlayer } from '../world';
import type { Entity, Player } from '../world';
import type { SpellDef } from '../rules/Spells';
import { playVfx } from '../render/VfxPlayer';
import { concentrate } from './LastingSpells';

/**
 * Arcane Gate (`kind: gate` in src/data/spells.json): two linked portals, one where the caster stands and one at the free
 * place in sight they aimed at (the same place Misty Step would take them, systems/MistyStep.ts `stepTarget`, as far as the
 * spell reaches). A hero, or a hero's undead, whose feet come into either portal steps out of the other — once: it must walk
 * out of the portal it arrived at before that one takes it back. Foes do not use them. The portals stay while the caster
 * concentrates (a minute at most); their particles turn over both (systems/VfxSystem.ts).
 */

/** A portal's particles and a step through it rise this far above the feet. */
const BODY_MIDDLE = 14;

const gates = world.with('position', 'arcaneGate');
/** The gate a body last came out of (or stood in when it opened): it does not take them again until they step out of it. */
const arrived = new WeakMap<Entity, Entity>();

/** Opens the gate: one portal at the caster's feet, the other at (x, y); the caster concentrates on it. */
export function castArcaneGate(caster: Player, def: SpellDef, x: number, y: number): void {
  const owner = world.id(caster);
  if (owner === undefined) return;
  const gate = world.add({
    position: { x: caster.position.x, y: caster.position.y },
    arcaneGate: { bx: x, by: y, owner, radius: def.radius },
  });
  // Whoever stands in the near portal as it opens is not whisked away before they have taken a step.
  for (const hero of q.players) if (inPortal(hero, gate.position.x, gate.position.y, def.radius)) arrived.set(hero, gate);
  for (const undead of q.summons) if (inPortal(undead, gate.position.x, gate.position.y, def.radius)) arrived.set(undead, gate);
  playVfx('arcane-gate-open', gate.position.x, gate.position.y, BODY_MIDDLE);
  playVfx('arcane-gate-open', x, y, BODY_MIDDLE);
  concentrate(caster, 'arcane_gate', world.id(gate) ?? -1, def.durationTicks);
}

/** Whether the body's feet stand within the portal at (x, y). */
function inPortal(body: { position: { x: number; y: number } }, x: number, y: number, radius: number): boolean {
  return Math.hypot(body.position.x - x, body.position.y - y) <= radius;
}

/** The body steps out of the other portal, at its middle, and is marked as come from this gate. */
function stepThrough(body: Entity & { position: { x: number; y: number } }, gate: Entity, x: number, y: number): void {
  playVfx('arcane-gate-step', body.position.x, body.position.y, BODY_MIDDLE);
  body.position.x = x;
  body.position.y = y;
  if (body.velocity) body.velocity.x = body.velocity.y = 0;
  if (body.bump) body.bump.x = body.bump.y = 0;
  arrived.set(body, gate);
  playVfx('arcane-gate-step', x, y, BODY_MIDDLE);
}

/** One body at one gate: in a portal it did not just come out of, it steps through; out of both, it may use the gate again. */
function useGate(body: Entity & { position: { x: number; y: number } }, gate: (typeof gates)['entities'][number]): void {
  const { bx, by, radius } = gate.arcaneGate;
  const atA = inPortal(body, gate.position.x, gate.position.y, radius);
  const atB = inPortal(body, bx, by, radius);
  if (!atA && !atB) {
    if (arrived.get(body) === gate) arrived.delete(body);
    return;
  }
  if (arrived.get(body) === gate) return;
  if (atA) stepThrough(body, gate, bx, by);
  else stepThrough(body, gate, gate.position.x, gate.position.y);
}

/** Who may use a gate: the heroes on their feet, and their undead. */
function passGate(gate: (typeof gates)['entities'][number]): void {
  for (const hero of q.players) if (isActivePlayer(hero)) useGate(hero, gate);
  for (const undead of q.summons) if (undead.health.current > 0) useGate(undead, gate);
}

/** Host, every tick: whoever walks into a portal comes out of the other. */
export function updateArcaneGates(): void {
  for (const gate of gates) if (!gate.removed) passGate(gate);
}

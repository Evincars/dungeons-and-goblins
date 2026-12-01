import { world, isActivePlayer, isMob, isPlayer } from '../world';
import type { Entity, Player } from '../world';
import { SPELLS } from '../rules/Spells';
import { characterSheet, spellcastingFor } from '../rules/CharacterSheet';
import { rollCheck } from '../rules/Dice';
import { nearby, Sense } from '../ai/perception/spatial';
import { TURN_TICKS, foeSaveModifier, holdBody, takes } from './SpellHolds';
import { logAbilitySave } from './RollLogSystem';
import type { SpellDef } from '../rules/Spells';
import { playVfx } from '../render/VfxPlayer';
import { aimedWithin, concentrate, endConcentration } from './LastingSpells';

/**
 * Fog Cloud: a sphere of thick fog where the caster aims, for the spell's duration, held by concentration. Whoever is in it is
 * heavily obscured (ai/perception/obscured.ts): attacks into it, out of it and within it are at disadvantage, and enemies
 * cannot see a hero in it or behind it. Its fog (systems/CloudSystem.ts: rolling banks, thick at the rim and thin in the middle,
 * so the fight inside shows; wisps of it drifting, systems/VfxSystem.ts) is scattered by a gust of wind. Darkness is the same
 * cloud of magical darkness (`dark`): black, and no light shines in it (scenes/InGameScene.ts leaves out the lights inside).
 * Stinking Cloud is a cloud of yellow-green gas (`stench`): every round each foe in it makes a Constitution save against the
 * caster's DC or loses the round retching (`nauseated`, systems/SpellHolds.ts); a foe immune to poison never does.
 */

const clouds = world.with('fogCloud', 'position');
type Cloud = (typeof clouds)['entities'][number];

/** Casts Fog Cloud where aimed, within the spell's reach. */
export function castFogCloud(caster: Player, def: SpellDef, targetX: number, targetY: number): void {
  const at = aimedWithin(caster, targetX, targetY, def.range);
  const stench = def.stench ? { stench: { dc: spellcastingFor(characterSheet(caster), def.id).dc, pulse: 0 } } : {};
  const cloud = world.add({ position: at, fogCloud: { owner: world.id(caster) ?? -1, radius: def.radius, ticks: def.durationTicks, ...(def.dark ? { dark: true } : {}), ...stench } });
  playVfx(def.dark ? 'darkness-burst' : 'fog-cloud-burst', at.x, at.y);
  if (def.concentration) concentrate(caster, def.id, world.id(cloud) ?? -1, def.durationTicks);
}

/** A cloud a tick on: it lifts when its time is up or its caster no longer holds it (fallen, or holding another spell). */
function updateCloud(cloud: Cloud): void {
  const caster = world.entity(cloud.fogCloud.owner);
  const id = world.id(cloud);
  const held = isPlayer(caster) && isActivePlayer(caster) && caster.concentration?.zone === id;
  if (held && --cloud.fogCloud.ticks > 0) {
    retch(cloud);
    return;
  }
  world.addComponent(cloud, 'removed', true);
  if (isPlayer(caster) && caster.concentration?.zone === id) endConcentration(caster);
}

const gassed: Entity[] = [];

/** Stinking Cloud: once a round every foe in its gas saves (Constitution) or loses the round retching. */
function retch(cloud: Cloud): void {
  const stench = cloud.fogCloud.stench;
  if (!stench || --stench.pulse > 0) return;
  stench.pulse = TURN_TICKS;
  const { x, y } = cloud.position;
  const def = SPELLS.stinking_cloud;
  for (const foe of nearby(x, y, cloud.fogCloud.radius, Sense.mob, gassed)) {
    if (!isMob(foe) || foe.health.current <= 0 || Math.hypot(foe.position.x - x, foe.position.y - y) > cloud.fogCloud.radius) continue;
    if (!takes(def, 'nauseated', foe)) continue;
    const save = rollCheck(foeSaveModifier(foe, 'constitution'), stench.dc, 'normal');
    logAbilitySave(foe, 'constitution', save.total, save.success);
    if (!save.success) holdBody(foe, 'nauseated', 'stinking_cloud', cloud.fogCloud.owner, stench.dc, TURN_TICKS);
  }
}

/** The fog clouds' tick. */
export function updateFogClouds(): void {
  for (const cloud of clouds) if (!cloud.removed) updateCloud(cloud);
}

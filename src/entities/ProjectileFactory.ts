import { world, Team } from '../world';
import type { Entity, ProjectileBurst, SpellEffect } from '../world';
import { SPELLS } from '../rules/Spells';
import type { SpellId } from '../rules/Spells';
import { characterDef, clipSheetKey } from '../characters/Characters';
import type { BoltDef, CharacterDef } from '../characters/CharacterDef';
import type { AttackProfile } from '../rules/Combat';
import { ARROW_STATS, SPELL_STATS } from './WeaponStats';
import { SPELL_VFX } from '../render/SpellVfx';
import { vfxEffect } from '../render/Vfx';

/** Height above the feet that the player aims from (also where spell bolts fly). */
export const AIM_HEIGHT = 22;

/**
 * A spell bolt leaving the caster at (x, y) along the unit direction (dx, dy); `owner` is the caster's entity
 * id. A spell with particles of its own flies as them alone (render/SpellVfx.ts); otherwise a caster with spell art of
 * their own (`character`'s bolt: the warlock's fireball, the bard's light orb) flies it, turned the way it goes, and
 * bursts in its frames; anyone else casts the plain bolt.
 */
export function createSpellBolt(
  x: number, y: number, dx: number, dy: number, attack: AttackProfile, owner?: number, character?: string, carries: SpellCarry = {},
): Entity {
  // A spell that flies as particles of its own (render/SpellVfx.ts) has no sprite and no burst art: its particles are all of it.
  const particles = flightParticles(carries.spell);
  const bolt = character && !particles ? characterDef(character).bolt : undefined;
  const def = character ? characterDef(character) : undefined;
  const flight: Partial<Entity> = particles ? {} : bolt && def ? boltArt(def, bolt, dx, dy) : { visual: { sheet: 'spell_bolt' } };
  // A faster bolt flies as far as any other: its life is shorter for its pace.
  const speed = spellBoltSpeed(carries.spell);
  return world.add({
    position: { x: x + dx * SPELL_STATS.boltSpawnOffset, y: y + dy * SPELL_STATS.boltSpawnOffset },
    velocity: { x: dx * speed, y: dy * speed },
    projectile: { life: Math.round((SPELL_STATS.boltLife * SPELL_STATS.boltSpeed) / speed), attack, owner, burst: bolt && def ? boltBurst(def, bolt) : undefined, ...carries, team: carries.team ?? Team.Player },
    ...flight,
    // Bolts travel at hand height above the ground they're tracked on.
    yOffset: AIM_HEIGHT,
    glow: { radius: SPELL_STATS.boltGlow },
  });
}

/** How fast a spell's bolt flies (px a tick): its own pace (spells.json `speed`), else every bolt's. */
export function spellBoltSpeed(spell: SpellId | undefined): number {
  return (spell ? SPELLS[spell].speed : 0) || SPELL_STATS.boltSpeed;
}

/** Whether a spell flies as particles (its flight effect loaded); otherwise its caster's bolt art, or the plain bolt, flies. */
function flightParticles(spell: SpellId | undefined): boolean {
  const look = spell ? SPELL_VFX[spell]?.flight : undefined;
  return !!look && vfxEffect(look) !== undefined;
}

/**
 * What a spell's projectile carries: the spell, whether it always hits, the effect it strikes with, how many ticks
 * it waits before it flies (a volley leaves one dart after another), and the level it was cast at (Grim Harvest).
 */
export type SpellCarry = { spell?: SpellId; autoHit?: boolean; impact?: SpellEffect; wait?: number; castLevel?: number; team?: Team };

/** A caster's own bolt: its flight frames looping, turned along (dx, dy). */
function boltArt(def: CharacterDef, bolt: BoltDef, dx: number, dy: number): Partial<Entity> {
  const sheet = clipSheetKey(def, bolt.clip);
  return {
    visual: { sheet, scale: bolt.scale, rotation: Math.atan2(dy, dx) },
    animation: { sheet, firstFrame: bolt.fly.first, frameX: 0, frameY: 0, frameCount: bolt.fly.count, frameTime: def.clips[bolt.clip].frameTime, timer: 0, loop: true },
  };
}

function boltBurst(def: CharacterDef, bolt: BoltDef): ProjectileBurst | undefined {
  if (!bolt.burst) return undefined;
  return { sheet: clipSheetKey(def, bolt.clip), first: bolt.burst.first, count: bolt.burst.count, frameTime: def.clips[bolt.clip].frameTime, scale: bolt.scale };
}

/** An arrow loosed from (x, y) along the unit direction (dx, dy), pointing the way it flies; `owner` is the archer's entity id. */
/** How far a shot flies (px): its weapon's normal range, past which it rolls with disadvantage, and its long range, where it drops. */
export type ShotReach = { normal: number; long: number };

export function createArrow(
  x: number, y: number, dx: number, dy: number, attack: AttackProfile, owner?: number, reach?: ShotReach, team: Team = Team.Player,
): Entity {
  const life = reach ? Math.ceil(reach.long / ARROW_STATS.speed) : ARROW_STATS.life;
  const projectile: NonNullable<Entity['projectile']> = { life, team, arrow: true, attack, owner };
  if (reach) projectile.closeLife = life - Math.ceil(reach.normal / ARROW_STATS.speed);
  return world.add({
    position: { x: x + dx * ARROW_STATS.spawnOffset, y: y + dy * ARROW_STATS.spawnOffset },
    velocity: { x: dx * ARROW_STATS.speed, y: dy * ARROW_STATS.speed },
    projectile,
    visual: { sheet: 'arrow_projectile', rotation: Math.atan2(dy, dx) },
    yOffset: AIM_HEIGHT,
  });
}


import { WEAPON_ACTION_IDS, isWeaponActionId } from '../rules/WeaponActions';
import {
  world, isAfflictionKind, isDepartChoice, isEquipSlot, isItemType, isLogEvent, isLogResult, isMobType, isPlayerSlot, isRestNotice, isRollTone, isSummonKind, isSurfaceKind, isTransmuterStone,
  isVoteKind, MOB_STATES, PLAYER_SLOTS,
  QUICK_SLOTS, TACTIC_ROLES,
} from '../world';
import type { Entity, PlayerSlot } from '../world';
import { cleanName } from '../game/Settings';
import { hasCharacter } from '../characters/Characters';
import { isDropTableId } from '../entities/Drops';
import { isCharacterState } from '../characters/CharacterDef';
import { destroyAttachments } from '../systems/BarSystem';
import { setVisualFrame } from '../render/AnimatedVisual';
import { ensure } from '../core/errors';
import { hasKey, isFiniteNumber, isRecord } from '../core/guards';
import { isFeatureId, MAX_FEATURES } from '../rules/ClassFeatures';
import { FEAT_IDS, isFeatId } from '../rules/Feats';
import { isBagSquare, isDiceCount, isInventoryItem, MAX_ITEM_NAME, validBinding } from './protocol';
import { isHeroClassId } from '../rules/Classes';
import { validBuild } from '../rules/Build';
import { isWeaponBase } from '../rules/WeaponTable';
import { MAX_ROLL_LINES } from '../systems/RollLogSystem';
import { MAX_LOG_ENTRIES, MAX_LOG_ITEM } from '../systems/CombatLogSystem';
import { isThrowableId, isThrownKind } from '../rules/Throwables';
import { isDamageType } from '../rules/DamageTypes';
import { isSpellId } from '../rules/Spells';
import { isDieSides } from '../rules/Dice';
import { isHoldKind } from '../rules/Conditions';
import { isCurse } from '../rules/SpellVariants';

/**
 * The live world as the co-op host sends it: every entity that is not rebuilt locally from the level
 * seed, without its display objects. Guests check it in full (the other browser is not trusted) and
 * mirror it with a WorldReplica.
 */

/** Display objects: rebuilt on each screen, never sent. */
const RUNTIME_KEYS = ['sprite', 'container', 'healthBar', 'hurtOverlay', 'sprintBar', 'fallMask', 'priceLabel'] as const satisfies readonly (keyof Entity)[];
/** Host bookkeeping a guest has no use for, or sets for itself. */
const HOST_KEYS = ['trail', 'remoteInput', 'aimWorld', 'removed', 'localOnly', 'initiative', 'lastHitBy', 'godMode', 'mobCaster'] as const satisfies readonly (keyof Entity)[];
type UnsentKey = (typeof RUNTIME_KEYS)[number] | (typeof HOST_KEYS)[number];
const UNSENT: ReadonlySet<string> = new Set([...RUNTIME_KEYS, ...HOST_KEYS]);
/** Keys an entity may never be built with, whatever a packet claims. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
/**
 * Presentation the guest drives itself once the entity exists (animation clocks, character clips):
 * taking the host's copy every update would make them stutter.
 */
const LOCAL_AFTER_CREATE: ReadonlySet<string> = new Set(['character', 'animation']);

const MAX_ENTITIES = 5000;
const MAX_DOOR_TILES = 16;
/** A fallen hero's backpack holds no more than a full bag and every equipment slot (with room to spare). */
const MAX_BACKPACK = 128;
/**
 * Longer than any line the roll log writes: its longest wording ("You've received …") round an item's name, which
 * may be MAX_ITEM_NAME long. A limit that a long name broke turned an honest host's update away and dropped the guest.
 */
const MAX_ROLL_TEXT = 2 * MAX_ITEM_NAME;

export type EntityState = Omit<Entity, UnsentKey>;
/** `seed` names the level the update belongs to, so a late update from the previous level is ignored. */
/** `paused`: the game stands still for everyone; `pausedBy`: the name of who paused it ('' when nobody has). */
export type NetState = { version: 1; seed: number; paused: boolean; pausedBy: string; entities: Array<{ id: number; data: EntityState }> };

function sendable(entity: Entity): EntityState {
  const data: EntityState = {};
  for (const [key, value] of Object.entries(entity)) {
    if (!UNSENT.has(key)) Object.assign(data, { [key]: value });
  }
  // Routes are the host's planning; the guest only shows what enemies do.
  if (data.ai) data.ai = { ...data.ai, route: [] };
  return data;
}

/** The world for the guests: everything but what each browser builds from the seed. */
export function captureWorld(paused: boolean, seed: number, pausedBy = ''): NetState {
  const entities: NetState['entities'] = [];
  for (const entity of world.entities) {
    const id = world.id(entity);
    if (entity.localOnly || entity.removed || id === undefined) continue;
    entities.push({ id, data: sendable(entity) });
  }
  return { version: 1, seed, paused, pausedBy, entities };
}

// ── Validation ────────────────────────────────────────────────────────────────

/** `object?`: an object, or null; `number?`: a number, or null. */
/** `number?`: a number or null; `number|`: a number or left out (a field older saves do not have). */
type FieldType = 'number' | 'string' | 'boolean' | 'object' | 'object?' | 'number?' | 'number|';
type Schema = Readonly<Record<string, FieldType>>;
const POINT: Schema = { x: 'number', y: 'number' };

/** Components that are objects, with the type of each field they must have. */
const SCHEMAS: Readonly<Record<string, Schema>> = {
  position: POINT, velocity: POINT, radius: POINT, aimVector: POINT, bump: POINT,
  health: { current: 'number', max: 'number' },
  dummy: { row: 'number' },
  visual: { sheet: 'string' },
  animation: { sheet: 'string', frameX: 'number', frameY: 'number', frameCount: 'number', frameTime: 'number', timer: 'number', loop: 'boolean' },
  character: { def: 'string', state: 'string', frame: 'number', timer: 'number', finished: 'boolean', flipX: 'boolean' },
  fx: { age: 'number', duration: 'number', frames: 'number' },
  playerInput: { up: 'boolean', down: 'boolean', left: 'boolean', right: 'boolean', attack: 'boolean', use: 'boolean',
    sprint: 'boolean', mouseX: 'number', mouseY: 'number', mouseAiming: 'boolean', spellSlot: 'number', intents: 'object' },
  casting: { ticks: 'number', dirX: 'number', dirY: 'number', released: 'boolean' },
  spellbook: { recovery: 'object' },
  build: { scores: 'object', locked: 'boolean', improvements: 'object' },
  projectile: { life: 'number', team: 'number', attack: 'object' },
  glow: { radius: 'number' },
  playerStats: { level: 'number', exp: 'number', gold: 'number', swordTier: 'number', hitDice: 'number',
    sprinting: 'boolean', sprint: 'number', maxSprint: 'number', sprintLocked: 'boolean', kills: 'number', goldEarned: 'number',
    lootBonus: 'number', damageDealt: 'number', critHits: 'number', critMisses: 'number' },
  swordSwing: { delay: 'number', ticks: 'number', dirX: 'number', dirY: 'number', range: 'number', hitIds: 'object', blow: 'number', blows: 'number', offHand: 'boolean', tempo: 'number' },
  maneuver: { id: 'string', ticks: 'number', bonus: 'number' },
  weaponAction: { id: 'string', ticks: 'number' },
  actionStance: { id: 'string', ticks: 'number' },
  weaponMarks: { bleeding: 'number', dazed: 'number', maimed: 'number', offBalance: 'number', weakGrip: 'number', chestTrauma: 'number',
    gapingWounds: 'number', hamstrung: 'number', by: 'number' },
  status: { prone: 'number', frightened: 'number', goaded: 'number', distracted: 'number', eldritch: 'number', charmed: 'number', by: 'number' },
  arcana: { ward: 'number', portent: 'object', portentTicks: 'number', harvestTicks: 'number', charmTicks: 'number', illusoryTicks: 'number',
    songTicks: 'number', defenceTicks: 'number', stone: 'string', songCharges: 'number', damageCharges: 'number',
    healingCharges: 'number', darkvision: 'boolean', seeInvisible: 'boolean', splitTicks: 'number' },
  sculpt: { owner: 'number', ticks: 'number', radius: 'number' },
  decoy: { owner: 'number', ac: 'number', ticks: 'number' },
  charge: { target: 'number', ticks: 'number' },
  buffs: { bladeWard: 'number', shield: 'number', mageArmor: 'number', stoneskin: 'number' },
  concentration: { spell: 'string', zone: 'number' },
  zone: { spell: 'string', owner: 'number', castLevel: 'number', ticks: 'number', pulse: 'number', follow: 'boolean' },
  surface: { kind: 'string', radius: 'number', owner: 'number', pulse: 'number' },
  burning: { ticks: 'number', pulse: 'number', by: 'number' },
  mobThrowable: { item: 'string', count: 'number' },
  thrown: { item: 'string', owner: 'number', team: 'number', fromX: 'number', fromY: 'number', toX: 'number', toY: 'number', ticks: 'number', total: 'number' },
  dancingLights: { owner: 'number', ticks: 'number', orbit: 'boolean', dc: 'number', pulse: 'number' },
  wisp: { of: 'number', index: 'number' },
  fogCloud: { owner: 'number', radius: 'number', ticks: 'number' },
  spellHolds: {},
  invisible: { ticks: 'number', by: 'number' },
  potion: { haste: 'number', elixir: 'string' },
  afflicted: { kind: 'string', ticks: 'number' },
  shove: { x: 'number', y: 'number', ticks: 'number' },
  gust: { owner: 'number', ticks: 'number', pulse: 'number', dirX: 'number', dirY: 'number', level: 'number' },
  summon: { kind: 'string', owner: 'number', attackBonus: 'number', damage: 'object', ac: 'number', cooldown: 'number' },
  loot: { value: 'number', kind: 'number', velX: 'number', velY: 'number', suckRadius: 'number', glide: 'number', age: 'number', life: 'number' },
  item: { type: 'string', name: 'string', value: 'number' },
  chest: { opened: 'boolean', disappearTicks: 'number', drops: 'string' },
  spawner: { mobType: 'string', interval: 'number', timer: 'number', spawnCount: 'number', maxSpawns: 'number' },
  torch: { radius: 'number', color: 'number', flicker: 'number' },
  ai: { state: 'string', role: 'string', route: 'object', step: 'number', routeGoal: 'number', repathIn: 'number',
    senseIn: 'number', stateTicks: 'number', calmTicks: 'number', lastSeenX: 'number', lastSeenY: 'number',
    lastSeenTick: 'number', trailTick: 'number' },
  falling: { age: 'number', duration: 'number' },
  corpse: { def: 'string', flipX: 'boolean', scale: 'number', seed: 'number', cr: 'number|' },
  ephemeral: { age: 'number', life: 'number', drop: 'number' },
  room: { id: 'number', type: 'string', bounds: 'object' },
  exitButton: { activated: 'boolean', choices: 'object' },
  shopNpc: { items: 'object' },
  door: { tiles: 'object', boundaryX: 'number', closed: 'boolean', locked: 'boolean', closingTicks: 'number?' },
  gate: { lift: 'number' },
  lever: { pulled: 'boolean', rest: 'number' },
  stash: { coins: 'number' },
  backpack: { owner: 'string', items: 'object', gold: 'number' },
  classReactions: { dodge: 'number', luck: 'boolean', ward: 'boolean', escape: 'boolean', cutting: 'number', flourish: 'number', flare: 'number',
    wrath: 'number', wrathful: 'number', guided: 'boolean' },
  inspiration: { sides: 'number', damage: 'boolean' },
  pactSlots: { charges: 'number', ticks: 'number', hitGap: 'number', hits: 'number' },
  arcaneGate: { bx: 'number', by: 'number', owner: 'number', radius: 'number' },
  spellFlash: { spell: 'string', ticks: 'number' },
  spikeTrap: { sprung: 'boolean', ticks: 'number' },
  lootRoll: { id: 'number', item: 'object', ticks: 'number', choices: 'object' },
  inventory: {},
  featuresOff: {},
  featsOn: {},
  actionsSpent: {},
  actionsOff: {},
  equipped: {},
  rollLog: {},
  combatLog: { seq: 'number', entries: 'object' },
  party: { shortRestsLeft: 'number', vote: 'object?', notice: 'object?' },
};

/** Components that are plain values (`limp` is no longer given, but saves made while it was still load). */
const VALUES: Readonly<Record<string, FieldType>> = {
  blocking: 'boolean', physicsSlide: 'boolean', team: 'number', hurtTime: 'number', attackTime: 'number', attackCooldown: 'number', freezeTime: 'number',
  bounceWallTime: 'number', deathPoints: 'number',
  facing: 'number', speed: 'number', friction: 'number', walkTime: 'number', limp: 'number',
  chasing: 'boolean', frame: 'number', yOffset: 'number', flashTime: 'number', healthBarOffset: 'number',
  mobType: 'string', castCooldown: 'number', swordCooldown: 'number', arrowCooldown: 'number', spawnedBy: 'number', stepTimer: 'number',
  dustTimer: 'number', respawnTicks: 'number', minimapColor: 'number', safeZone: 'boolean', inSafeRoom: 'boolean', playerSlot: 'string',
  playerName: 'string', heroClass: 'string', mobWeapon: 'string', protectCooldown: 'number', survivorCooldown: 'number',
  superiorityLeft: 'number', tempHealth: 'number', volley: 'number', actionSurge: 'number', athleteBoost: 'number', indomitableCooldown: 'number',
  bonusAttack: 'boolean', duelistCooldown: 'number', flat: 'boolean', lured: 'number', unseen: 'boolean',
  knockedDown: 'number', entranced: 'number', lastDamageType: 'string', seesInvisible: 'number',
};

function hasType(v: unknown, type: FieldType): boolean {
  if (type === 'number') return isFiniteNumber(v);
  if (type === 'object') return typeof v === 'object' && v !== null;
  if (type === 'object?') return typeof v === 'object';
  if (type === 'number?') return v === null || isFiniteNumber(v);
  if (type === 'number|') return v === undefined || isFiniteNumber(v);
  return typeof v === type;
}

function checkComponent(key: string, value: unknown): void {
  const plain = VALUES[key];
  if (plain) {
    ensure(hasType(value, plain), `Invalid ${key} value`, { key });
    return;
  }
  const schema = SCHEMAS[key];
  ensure(schema !== undefined, `Unknown game component: ${key}`, { key });
  ensure(isRecord(value) || Array.isArray(value), `Invalid ${key} component`, { key });
  for (const [field, type] of Object.entries(schema)) {
    ensure(isRecord(value) && hasType(value[field], type), `Invalid ${key}.${field}`, { key, field });
  }
}

const isTile = (t: unknown) => isRecord(t) && Number.isInteger(t.x) && Number.isInteger(t.y);
/** A combat log entry: a player named as names may be, or a known enemy, and whole, sane numbers. */
const isLogEntry = (e: unknown) => isRecord(e) && Number.isInteger(e.seq) && Number.isInteger(e.total) && Number.isInteger(e.damage)
  && Number(e.damage) >= 0 && isLogResult(e.result) && (e.spell === undefined || isSpellId(e.spell)) && (e.event === undefined || isLogEvent(e.event))
  && (e.item === undefined || (typeof e.item === 'string' && e.item.length <= MAX_LOG_ITEM))
  && ((e.actor === 'mob' && typeof e.name === 'string' && isMobType(e.name)) || (e.actor === 'player' && typeof e.name === 'string' && cleanName(e.name) === e.name));
const isRollLine = (l: unknown) => isRecord(l) && typeof l.text === 'string' && l.text.length <= MAX_ROLL_TEXT && isRollTone(l.tone) && isFiniteNumber(l.age);
const isIntList = (v: unknown) => Array.isArray(v) && v.every(Number.isInteger);
/** Ticks until each quick-bar square's spell recovers (one a square, at most), none negative. */
const isRecoveryList = (v: unknown) => isIntList(v) && Array.isArray(v) && v.length <= QUICK_SLOTS && v.every((t) => Number(t) >= 0);
const isBoundList = (v: unknown) => Array.isArray(v) && v.length <= QUICK_SLOTS
  && v.every((b) => b === null || (isRecord(b) && validBinding(b.spell, b.level, b.damageType, b.variant)));
/** A list of weapon actions (spent, or switched off): known ones, each once at most. */
const isActionList = (v: unknown) => Array.isArray(v) && v.length <= WEAPON_ACTION_IDS.length && v.every(isWeaponActionId);
const isSlotList = (v: unknown) => Array.isArray(v) && v.length <= PLAYER_SLOTS.length && v.every(isPlayerSlot);

/** A rare find being rolled for: a real item, and only known seats answering Need or Pass. */
function validLootRoll(roll: NonNullable<EntityState['lootRoll']>): boolean {
  const choices = Object.entries(roll.choices);
  return isInventoryItem(roll.item) && choices.length <= PLAYER_SLOTS.length
    && choices.every(([slot, choice]) => isPlayerSlot(slot) && (choice === 'need' || choice === 'pass'));
}

/** The hit dice chosen for a short rest: known seats, each a count a hero could have. */
function validDiceChoices(dice: unknown): boolean {
  return dice === undefined || (isRecord(dice) && Object.entries(dice).every(([slot, count]) => isPlayerSlot(slot) && isDiceCount(count)));
}

/** A vote under way and the notice on screen: known kinds, seats and notices, a name as names may be. */
function validParty(party: NonNullable<EntityState['party']>): boolean {
  const { vote, notice } = party;
  const voteOk = vote === null || (isRecord(vote) && isVoteKind(vote.kind) && isPlayerSlot(vote.by) && isSlotList(vote.agreed)
    && isFiniteNumber(vote.ticks) && validDiceChoices(vote.dice));
  const noticeOk = notice === null || (isRecord(notice) && isRestNotice(notice.notice) && isVoteKind(notice.kind)
    && typeof notice.name === 'string' && cleanName(notice.name) === notice.name && isFiniteNumber(notice.age));
  return voteOk && noticeOk;
}

/** The exit portal's question: only known seats choosing, and a known decision (or none yet). */
function validDeparture(exit: NonNullable<EntityState['exitButton']>): boolean {
  const choices = Object.entries(exit.choices);
  return choices.length <= PLAYER_SLOTS.length && choices.every(([slot, choice]) => isPlayerSlot(slot) && isDepartChoice(choice))
    && (exit.outcome === null || isDepartChoice(exit.outcome));
}

/** The most Portent dice a diviner foresees (Expert Divination's three). */
const MAX_PORTENT = 3;
const D20 = 20;

/** A wizard's school state: at most three Portent dice, each a face of a d20, and a known stone (or none). */
function validArcana(arcana: NonNullable<EntityState['arcana']>): boolean {
  const dice = arcana.portent;
  const diceOk = Array.isArray(dice) && dice.length <= MAX_PORTENT && dice.every((d) => Number.isInteger(d) && d >= 1 && d <= D20);
  return diceOk && (arcana.stone === '' || isTransmuterStone(arcana.stone));
}

/** An undead's damage dice: whole numbers of a real die. */
function isDice(dice: unknown): boolean {
  return isRecord(dice) && Number.isInteger(dice.count) && isDieSides(dice.sides) && Number.isInteger(dice.bonus);
}

/** The conditions spells hold a body in: known kinds, each a known spell with whole, sane numbers. */
function validHolds(holds: NonNullable<EntityState['spellHolds']>): boolean {
  return Object.entries(holds).every(([kind, hold]) => isHoldKind(kind) && isRecord(hold) && isSpellId(hold.spell)
    && isFiniteNumber(hold.ticks) && isFiniteNumber(hold.by) && isFiniteNumber(hold.dc) && isFiniteNumber(hold.pulse)
    && (hold.curse === undefined || isCurse(hold.curse)) && (hold.lost === undefined || isFiniteNumber(hold.lost))
    && (hold.free === undefined || typeof hold.free === 'boolean') && optionalNumber(hold.fails) && optionalNumber(hold.x) && optionalNumber(hold.y));
}

/** An optional number: absent, or a finite one. */
function optionalNumber(value: unknown): boolean {
  return value === undefined || isFiniteNumber(value);
}

/** Rules beyond field types: known names and kinds, clean player names, well-formed lists. */
function checkDetails(data: EntityState): void {
  ensure(data.playerSlot === undefined || isPlayerSlot(data.playerSlot), 'Invalid player slot');
  ensure(data.playerName === undefined || cleanName(data.playerName) === data.playerName, 'Invalid player name');
  ensure(data.mobType === undefined || isMobType(data.mobType), 'Invalid mob type');
  ensure(data.mobWeapon === undefined || isWeaponBase(data.mobWeapon), 'Invalid enemy weapon');
  ensure(data.heroClass === undefined || isHeroClassId(data.heroClass), 'Invalid hero class');
  ensure(!data.combatLog || (Array.isArray(data.combatLog.entries) && data.combatLog.entries.length <= MAX_LOG_ENTRIES
    && data.combatLog.entries.every(isLogEntry)), 'Invalid combat log');
  ensure(!data.rollLog || (Array.isArray(data.rollLog) && data.rollLog.length <= MAX_ROLL_LINES && data.rollLog.every(isRollLine)), 'Invalid roll log');
  ensure(!data.chest || isDropTableId(data.chest.drops), 'Invalid chest');
  ensure(!data.spawner || isMobType(data.spawner.mobType), 'Invalid spawner');
  ensure(!data.character || (hasCharacter(data.character.def) && isCharacterState(data.character.state)), 'Invalid character');
  ensure(!data.corpse || hasCharacter(data.corpse.def), 'Invalid corpse');
  ensure(!data.ai || (MOB_STATES.includes(data.ai.state) && TACTIC_ROLES.includes(data.ai.role)), 'Invalid enemy state');
  ensure(!data.item || isItemType(data.item.type), 'Invalid item');
  ensure(!data.featuresOff || (Array.isArray(data.featuresOff) && data.featuresOff.length <= MAX_FEATURES && data.featuresOff.every(isFeatureId)), 'Invalid switched-off features');
  ensure(!data.featsOn || (Array.isArray(data.featsOn) && data.featsOn.length <= FEAT_IDS.length && data.featsOn.every(isFeatId)), 'Invalid switched-on feats');
  ensure(!data.inventory || (Array.isArray(data.inventory) && data.inventory.every(isBagSquare)), 'Invalid inventory');
  ensure(!data.item || isInventoryItem(data.item), 'Invalid item');
  ensure(!data.equipped || Object.entries(data.equipped).every(([slot, item]) => isEquipSlot(slot) && isInventoryItem(item)), 'Invalid equipment');
  ensure(!data.shopNpc || (Array.isArray(data.shopNpc.items) && data.shopNpc.items.every(isInventoryItem)), 'Invalid shop');
  ensure(!data.spellFlash || isSpellId(data.spellFlash.spell), 'Invalid spell flash');
  ensure(!data.backpack || (Array.isArray(data.backpack.items) && data.backpack.items.length <= MAX_BACKPACK && data.backpack.items.every(isInventoryItem)
    && Number.isFinite(data.backpack.gold) && data.backpack.gold >= 0 && data.backpack.owner.length <= MAX_ITEM_NAME), 'Invalid backpack');
  ensure(!data.shopNpc?.resale || (Array.isArray(data.shopNpc.resale) && data.shopNpc.resale.every(isInventoryItem)), 'Invalid shop resale');
  ensure(data.shopNpc?.gold === undefined || (Number.isFinite(data.shopNpc.gold) && data.shopNpc.gold >= 0), 'Invalid shop gold');
  ensure(!data.door || (Array.isArray(data.door.tiles) && data.door.tiles.length <= MAX_DOOR_TILES && data.door.tiles.every(isTile)), 'Invalid door');
  ensure(!data.swordSwing || isIntList(data.swordSwing.hitIds), 'Invalid sword swing');
  ensure(!data.build || validBuild(data.build), 'Invalid build');
  ensure(!data.maneuver || isFeatureId(data.maneuver.id), 'Invalid maneuver');
  ensure(!data.weaponAction || isWeaponActionId(data.weaponAction.id), 'Invalid weapon action');
  ensure(!data.actionStance || isWeaponActionId(data.actionStance.id), 'Invalid weapon action stance');
  ensure(!data.actionsSpent || isActionList(data.actionsSpent), 'Invalid spent weapon actions');
  ensure(!data.actionsOff || isActionList(data.actionsOff), 'Invalid switched-off weapon actions');
  ensure(!data.arcana || validArcana(data.arcana), 'Invalid school state');
  ensure(!data.summon || (isSummonKind(data.summon.kind) && isDice(data.summon.damage)), 'Invalid undead');
  ensure(!data.concentration || isSpellId(data.concentration.spell), 'Invalid concentration');
  ensure(!data.zone || isSpellId(data.zone.spell), 'Invalid spell zone');
  ensure(!data.surface || isSurfaceKind(data.surface.kind), 'Invalid puddle');
  ensure(!data.spellHolds || validHolds(data.spellHolds), 'Invalid spell holds');
  ensure(!data.afflicted || isAfflictionKind(data.afflicted.kind), 'Invalid affliction');
  ensure(!data.thrown || isThrownKind(data.thrown.item), 'Invalid thrown flask');
  ensure(!data.mobThrowable || isThrowableId(data.mobThrowable.item), 'Invalid flask');
  ensure(data.lastDamageType === undefined || isDamageType(data.lastDamageType), 'Invalid damage type');
  ensure(!data.spellbook || (isRecoveryList(data.spellbook.recovery) && (data.spellbook.bound === undefined || isBoundList(data.spellbook.bound))), 'Invalid spellbook');
  ensure(!data.casting?.spell || isSpellId(data.casting.spell), 'Invalid spell');
  ensure(!data.projectile?.spell || isSpellId(data.projectile.spell), 'Invalid spell');
  ensure(!data.party || validParty(data.party), 'Invalid party state');
  ensure(!data.lootRoll || validLootRoll(data.lootRoll), 'Invalid loot roll');
  ensure(!data.exitButton || validDeparture(data.exitButton), 'Invalid exit portal');
  ensure((data.door?.exit ?? true) === true && (data.lever?.exit ?? true) === true, 'Invalid door');
  const slot = data.playerInput?.spellSlot;
  ensure(slot === undefined || (Number.isInteger(slot) && slot >= 0 && slot < QUICK_SLOTS), 'Invalid quick-bar square');
  const intents = data.playerInput?.intents;
  // `tap` came later: a game saved before it has none.
  const tapOk = !intents || !hasKey(intents, 'tap') || typeof intents.tap === 'boolean';
  ensure(!intents || (tapOk && ['use', 'attack', 'cast', 'inventoryOpen', 'swap'].every((k) => hasKey(intents, k) && typeof intents[k] === 'boolean')),
    'Invalid controls');
}

function checkEntry(entry: unknown, ids: Set<number>): void {
  ensure(isRecord(entry) && Number.isInteger(entry.id) && isRecord(entry.data), 'Invalid entity');
  const id = Number(entry.id);
  ensure(!ids.has(id), 'Duplicate entity', { id });
  ids.add(id);
  const data = entry.data;
  ensure(isRecord(data), 'Invalid entity');
  for (const [key, value] of Object.entries(data)) {
    ensure(!FORBIDDEN_KEYS.has(key) && !UNSENT.has(key), `Forbidden component: ${key}`, { key });
    checkComponent(key, value);
  }
}

/** Throws a ValidationError unless `value` is a complete, self-consistent world update. */
export function validateNetState(value: unknown): asserts value is NetState {
  ensure(isRecord(value) && value.version === 1 && typeof value.paused === 'boolean' && Number.isInteger(value.seed),
    'Unsupported world update');
  ensure(typeof value.pausedBy === 'string' && cleanName(value.pausedBy) === value.pausedBy, 'Invalid pause in world update');
  ensure(Array.isArray(value.entities) && value.entities.length <= MAX_ENTITIES, 'Malformed world update');
  const ids = new Set<number>();
  const slots = new Set<PlayerSlot>();
  for (const entry of value.entities) checkEntry(entry, ids);
  // A parse boundary: checkEntry has established every field of each entry that this cast claims.
  const entries = value.entities as NetState['entities'];
  for (const { data } of entries) {
    checkDetails(data);
    if (!data.playerSlot) continue;
    ensure(!slots.has(data.playerSlot) && !!data.playerInput && !!data.playerStats && !!data.health, 'Invalid player');
    slots.add(data.playerSlot);
  }
  ensure(slots.has('host'), 'World update has no host player');
}

// ── Replica ───────────────────────────────────────────────────────────────────

/** Pixels beyond which a host correction snaps instead of sliding. */
const MAX_GLIDE = 96;
/** Expected gap between updates, and the bounds it adapts within (ms). */
const DEFAULT_INTERVAL = 50;
const MIN_INTERVAL = 33;
const MAX_INTERVAL = 150;
const INTERVAL_SMOOTHING = 0.2;

type Glide = { fromX: number; fromY: number; toX: number; toY: number };

/** Mirrors the host's world on a guest, keeping display objects alive and remapping entity ids to local ones. */
export class WorldReplica {
  private entities = new Map<number, Entity>();
  /** The player this screen controls; every other character takes remote input. */
  localSlot: PlayerSlot | null = null;
  private glides = new Map<Entity, Glide>();
  private arrivedAt = 0;
  private interval = DEFAULT_INTERVAL;

  /** Moves entities smoothly from where they were drawn to where the last update put them. */
  glide(now: number): void {
    const t = Math.min(1, (now - this.arrivedAt) / this.interval);
    for (const [entity, g] of this.glides) {
      if (!entity.position || !world.has(entity)) {
        this.glides.delete(entity);
        continue;
      }
      entity.position.x = g.fromX + (g.toX - g.fromX) * t;
      entity.position.y = g.fromY + (g.toY - g.fromY) * t;
    }
  }

  apply(state: NetState, now = performance.now()): void {
    if (this.arrivedAt) {
      const gap = now - this.arrivedAt;
      this.interval = Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, this.interval * (1 - INTERVAL_SMOOTHING) + gap * INTERVAL_SMOOTHING));
    }
    this.arrivedAt = now;
    this.glides.clear();
    this.dropVanished(new Set(state.entities.map((e) => e.id)));
    for (const { id } of state.entities) this.ensureEntity(id);
    for (const { id, data } of state.entities) {
      const entity = this.entities.get(id);
      if (entity) this.update(entity, data);
    }
  }

  /** The local entity mirroring the host's `id`, made when it first appears. */
  private ensureEntity(id: number): void {
    const entity = this.entities.get(id);
    if (!entity || !world.has(entity)) this.entities.set(id, world.add({}));
  }

  /** Entities the host no longer has are removed here too, display objects and all. */
  private dropVanished(present: ReadonlySet<number>): void {
    for (const [id, entity] of this.entities) {
      if (present.has(id)) continue;
      this.entities.delete(id);
      if (!world.has(entity)) continue;
      destroyAttachments(entity);
      entity.sprite?.destroy({ children: true });
      world.remove(entity);
    }
  }

  /** The local ECS id of the entity the host calls `id`. */
  private local(id: number | undefined): number | undefined {
    const target = id === undefined ? undefined : this.entities.get(id);
    return target ? world.id(target) : undefined;
  }

  /** Host entity ids inside components are rewritten to the matching local ones. */
  private remap(next: EntityState): void {
    next.spawnedBy = this.local(next.spawnedBy);
    if (next.ai) next.ai = { ...next.ai, targetId: this.local(next.ai.targetId), allyId: this.local(next.ai.allyId) };
    if (next.swordSwing) next.swordSwing = { ...next.swordSwing, hitIds: [] };
  }

  /** Whether the guest keeps its own copy of a component once the entity exists. */
  private keepsLocal(entity: Entity, key: string): boolean {
    // A character's sheet follows its clip, which the guest picks itself.
    const owned = LOCAL_AFTER_CREATE.has(key) || (key === 'visual' && !!entity.character);
    return owned && hasKey(entity, key) && entity[key] !== undefined;
  }

  /** Brings the entity's components in line with the host's, adding and removing them through the world. */
  private syncComponents(entity: Entity, next: EntityState): void {
    for (const key of Object.keys(entity)) {
      if (hasKey(entity, key) && !UNSENT.has(key) && !(key in next)) world.removeComponent(entity, key);
    }
    for (const key of Object.keys(next)) {
      if (hasKey(next, key) && !this.keepsLocal(entity, key)) this.syncComponent(entity, key, next[key]);
    }
  }

  private syncComponent<K extends keyof EntityState>(entity: Entity, key: K, value: EntityState[K]): void {
    if (value === undefined) {
      if (key in entity) world.removeComponent(entity, key);
    } else if (entity[key] === undefined) {
      world.addComponent(entity, key, value);
    } else {
      Object.assign(entity, { [key]: value });
    }
  }

  /** Small moves slide over the next update; teleports (respawns, falls) and big corrections snap. */
  private glideFrom(entity: Entity, before: { x: number; y: number } | undefined): void {
    if (!before || !entity.position) return;
    const { x: toX, y: toY } = entity.position;
    const distance = Math.hypot(toX - before.x, toY - before.y);
    if (distance === 0 || distance >= MAX_GLIDE) return;
    this.glides.set(entity, { fromX: before.x, fromY: before.y, toX, toY });
    entity.position.x = before.x;
    entity.position.y = before.y;
  }

  private update(entity: Entity, data: EntityState): void {
    const next = structuredClone(data);
    const before = entity.position ? { x: entity.position.x, y: entity.position.y } : undefined;
    this.remap(next);
    this.syncComponents(entity, next);
    this.glideFrom(entity, before);
    // An icon fitted to size (an item on the floor) is a whole picture, not a sheet of frames: cut into one, only
    // its top-left corner would show.
    if (entity.sprite && entity.visual && !entity.visual.fit && !entity.animation && !entity.character) {
      setVisualFrame(entity.sprite, entity.visual.sheet, entity.visual.col ?? 0, entity.visual.row ?? 0);
    }
    if (!entity.playerSlot) return;
    if (entity.playerSlot !== this.localSlot) world.addComponent(entity, 'remoteInput', true);
    else world.removeComponent(entity, 'remoteInput');
  }

  /** The local entity mirroring a host entity (for tests and debugging). */
  entityFor(id: number): Entity | undefined {
    return this.entities.get(id);
  }
}

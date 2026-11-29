import { isStatName } from '../world';
import type { StatName } from '../world';
import { ensure } from '../core/errors';
import { isRecord } from '../core/guards';
import { DAMAGE_TYPES } from './DamageTypes';
import type { DamageType } from './DamageTypes';
import { parseDice } from './Dice';
import type { Dice } from './Dice';
import { feetToPx } from './Scale';
import { TICKS_PER_SECOND } from './Spells';
import { isCreatureType } from './Conditions';
import type { CreatureType } from './Conditions';
import throwables from '../data/throwables.json';

/**
 * The flasks, poisons, potions and elixirs (src/data/throwables.json): Alchemist's Fire, which splashes fire, sets whoever
 * fails their save alight and leaves the floor burning; the Grease Bottle, which leaves slick grease where feet slip (and fire
 * takes); acid, holy water (which harms only undead and fiends) and Basic Poison, which splash their damage and the poison
 * also coats a weapon; the potions and elixirs, drunk or thrown — their splash does to every creature it wets what drinking
 * them does (a potion of healing heals a foe as well as a friend). Enemies throw the flasks; heroes carry them all in the bag
 * (entities/ItemCatalog.ts makes the items), throw any of them and drink the potions (systems/Potions.ts).
 */

export const THROWABLE_IDS = [
  'alchemists_fire', 'grease_bottle', 'acid_vial', 'holy_water', 'basic_poison',
  'potion_of_healing', 'potion_of_greater_healing', 'potion_of_superior_healing', 'potion_of_supreme_healing',
  'potion_of_speed', 'potion_of_invisibility', 'elixir_of_heroism', 'elixir_of_hill_giant_strength', 'elixir_of_barkskin',
  'elixir_of_fire_resistance', 'elixir_of_cold_resistance', 'elixir_of_lightning_resistance', 'elixir_of_poison_resistance',
  'elixir_of_acid_resistance',
] as const;
export type ThrowableId = (typeof THROWABLE_IDS)[number];

export function isThrowableId(value: unknown): value is ThrowableId {
  return THROWABLE_IDS.some((id) => id === value);
}

/**
 * What flies through the air (the `thrown` component): a flask or a potion, or anything else a hero hurls out of the bag
 * (`object`: a dagger, a boot), which strikes the foe it lands on.
 */
export type ThrownKind = ThrowableId | 'object';

export function isThrownKind(value: unknown): value is ThrownKind {
  return value === 'object' || isThrowableId(value);
}

/** What a flask leaves on the floor. */
export type ThrownSurface = 'fire' | 'grease';

/**
 * What drinking a potion does (and its splash, to every creature it wets): heals, hastes (Potion of Speed), hides
 * (Potion of Invisibility), lends temporary hit points (Heroism), or works as an elixir — one at a time, until a long rest.
 */
export const POTION_EFFECTS = ['heal', 'haste', 'invisibility', 'heroism', 'elixir'] as const;
export type PotionEffect = (typeof POTION_EFFECTS)[number];
const isPotionEffect = (v: unknown): v is PotionEffect => POTION_EFFECTS.some((e) => e === v);

export type ThrowableDef = {
  id: ThrowableId;
  name: string;
  /** How far it is thrown and how wide it splashes (px). */
  range: number;
  radius: number;
  /** The save everyone in the splash makes, and its DC (no save: a potion). */
  save: StatName | null;
  dc: number;
  /** The splash's damage on a failed save (none for grease), and its kind. */
  damage: Dice | null;
  damageType: DamageType;
  /** How long a body that failed burns (ticks; 0: it does not catch fire), and what each round of burning deals. */
  burnTicks: number;
  burnDamage: Dice | null;
  /** What it leaves on the floor (nothing: a potion), how long (ticks; 0: for good) and the DC of the save it asks of whoever enters it. */
  surface: ThrownSurface | null;
  surfaceTicks: number;
  surfaceDc: number;
  /** The only creature types the splash harms (holy water: undead and fiends; null: all). */
  creatures: readonly CreatureType[] | null;
  /** What drinking it does (null: it cannot be drunk, only thrown), and for how long (ticks; haste, invisibility). */
  effect: PotionEffect | null;
  effectTicks: number;
  /** A potion's healing, drunk or splashed (null: none). */
  heal: Dice | null;
  /** Heroism's temporary hit points; an elixir's STR score, the least Armor Class it leaves, the damage type it resists (0, null: none). */
  tempHp: number;
  strength: number;
  armorClass: number;
  resist: DamageType | null;
  /** A poison put on a weapon: what every hit of it deals more (of `damageType`), and for how long (ticks). */
  coat: Dice | null;
  coatTicks: number;
  /** The item in the bag: its price (gold), weight (kg) and picture (a path under public/). */
  cost: number;
  weight: number;
  icon: string;
};

const isDamageType = (v: unknown): v is DamageType => DAMAGE_TYPES.some((t) => t === v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const diceOf = (v: unknown): Dice | null => (typeof v === 'string' ? parseDice(v) : null);
const surfaceOf = (v: unknown): ThrownSurface | null => (v === 'fire' || v === 'grease' ? v : null);

/** One flask or potion from the file, checked: a mistake there stops the game with a clear message. */
function readThrowable(id: ThrowableId, raw: unknown): ThrowableDef {
  ensure(isRecord(raw) && typeof raw.name === 'string' && typeof raw.icon === 'string', `Bad throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.save === undefined || isStatName(raw.save)), `Unknown save for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.surface === undefined || surfaceOf(raw.surface) !== null), `Unknown surface for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.damageType === undefined || isDamageType(raw.damageType)), `Unknown damage type for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.heal === undefined || diceOf(raw.heal) !== null), `Bad healing dice for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.effect === undefined || isPotionEffect(raw.effect)), `Unknown effect for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.resist === undefined || isDamageType(raw.resist)), `Unknown resistance for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.coat === undefined || diceOf(raw.coat) !== null), `Bad coating dice for throwable ${id}`, { id });
  ensure(isRecord(raw) && (raw.creatures === undefined || (Array.isArray(raw.creatures) && raw.creatures.every(isCreatureType))), `Unknown creature type for throwable ${id}`, { id });
  const r = isRecord(raw) ? raw : {};
  return {
    id,
    name: typeof r.name === 'string' ? r.name : id,
    range: feetToPx(num(r.rangeFeet)),
    radius: feetToPx(num(r.radiusFeet)),
    save: isStatName(r.save) ? r.save : null,
    dc: num(r.dc),
    damage: diceOf(r.damage),
    damageType: isDamageType(r.damageType) ? r.damageType : 'fire',
    burnTicks: Math.round(num(r.burnSeconds) * TICKS_PER_SECOND),
    burnDamage: diceOf(r.burnDamage),
    surface: surfaceOf(r.surface),
    surfaceTicks: Math.round(num(r.surfaceSeconds) * TICKS_PER_SECOND),
    surfaceDc: num(r.surfaceDc),
    creatures: Array.isArray(r.creatures) ? r.creatures.filter(isCreatureType) : null,
    effect: isPotionEffect(r.effect) ? r.effect : null,
    effectTicks: Math.round(num(r.seconds) * TICKS_PER_SECOND),
    heal: diceOf(r.heal),
    tempHp: num(r.tempHp),
    strength: num(r.strength),
    armorClass: num(r.armorClass),
    resist: isDamageType(r.resist) ? r.resist : null,
    coat: diceOf(r.coat),
    coatTicks: Math.round(num(r.coatSeconds) * TICKS_PER_SECOND),
    cost: num(r.cost),
    weight: num(r.weight),
    icon: typeof r.icon === 'string' ? r.icon : '',
  };
}

const t = throwables;
export const THROWABLES = {
  alchemists_fire: readThrowable('alchemists_fire', t.alchemists_fire),
  grease_bottle: readThrowable('grease_bottle', t.grease_bottle),
  acid_vial: readThrowable('acid_vial', t.acid_vial),
  holy_water: readThrowable('holy_water', t.holy_water),
  basic_poison: readThrowable('basic_poison', t.basic_poison),
  potion_of_healing: readThrowable('potion_of_healing', t.potion_of_healing),
  potion_of_greater_healing: readThrowable('potion_of_greater_healing', t.potion_of_greater_healing),
  potion_of_superior_healing: readThrowable('potion_of_superior_healing', t.potion_of_superior_healing),
  potion_of_supreme_healing: readThrowable('potion_of_supreme_healing', t.potion_of_supreme_healing),
  potion_of_speed: readThrowable('potion_of_speed', t.potion_of_speed),
  potion_of_invisibility: readThrowable('potion_of_invisibility', t.potion_of_invisibility),
  elixir_of_heroism: readThrowable('elixir_of_heroism', t.elixir_of_heroism),
  elixir_of_hill_giant_strength: readThrowable('elixir_of_hill_giant_strength', t.elixir_of_hill_giant_strength),
  elixir_of_barkskin: readThrowable('elixir_of_barkskin', t.elixir_of_barkskin),
  elixir_of_fire_resistance: readThrowable('elixir_of_fire_resistance', t.elixir_of_fire_resistance),
  elixir_of_cold_resistance: readThrowable('elixir_of_cold_resistance', t.elixir_of_cold_resistance),
  elixir_of_lightning_resistance: readThrowable('elixir_of_lightning_resistance', t.elixir_of_lightning_resistance),
  elixir_of_poison_resistance: readThrowable('elixir_of_poison_resistance', t.elixir_of_poison_resistance),
  elixir_of_acid_resistance: readThrowable('elixir_of_acid_resistance', t.elixir_of_acid_resistance),
} as const satisfies Record<ThrowableId, ThrowableDef>;

/** The texture key of a flask's or potion's picture. */
export const throwableIconKey = (id: ThrowableId): string => `item_${id}`;

/** Whether it can be drunk (a potion or an elixir), not only thrown (a flask, a poison). */
export const drinkable = (id: ThrowableId): boolean => THROWABLES[id].effect !== null;

/** Whether it can be put on a weapon (a poison). */
export const coats = (id: ThrowableId): boolean => THROWABLES[id].coat !== null;

/**
 * A flask or potion on the quick bar (`item:<id>`): bound anywhere, at level 0; a press there takes the first of its kind
 * out of the bag — a tap drinks a potion, a key held and let go throws it where it is aimed (a flask is always thrown).
 */
const ITEM_PREFIX = 'item:';

export function itemBinding(id: ThrowableId): string {
  return `${ITEM_PREFIX}${id}`;
}

export function bindingItemId(spell: string): ThrowableId | null {
  if (!spell.startsWith(ITEM_PREFIX)) return null;
  const id = spell.slice(ITEM_PREFIX.length);
  return isThrowableId(id) ? id : null;
}

/**
 * Anything else a hero throws (D&D's improvised weapon): 1d4 bludgeoning plus Strength, rolled to hit with Strength and
 * no proficiency, as far as 60 feet; a weapon made for throwing (a dagger, a javelin) flies as its own table says.
 */
export const IMPROVISED_DAMAGE: Dice = { count: 1, sides: 4, bonus: 0 };
export const IMPROVISED_RANGE_FEET = 60;

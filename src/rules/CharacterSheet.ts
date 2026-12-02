import type { EquipSlot, InventoryItem, MobType, Player, StatName } from '../world';
import { abilities, abilityModifier, proficiencyBonus } from './Abilities';
import type { Abilities } from './Abilities';
import { UNARMORED_AC } from './ArmorTable';
import type { ArmorBase, ArmorRule } from './ArmorTable';
import { WEAPON_BASES, weaponStats } from './WeaponTable';
import type { WeaponBase, WeaponRule } from './WeaponTable';
import { NATURAL_CRIT, plus } from './Dice';
import type { D20Mode, Dice } from './Dice';
import { armorRule, isShield, magicBonus, weaponRule } from './Equipment';
import { heroClass, weaponProficient } from './Classes';
import { NO_SCHOOL_BONUSES, bladesongImpeded, schoolBonuses, trainedClass } from './Schools';
import type { SchoolBonuses } from './Schools';
import { classHasFeature, featureOn } from './ClassFeatures';
import type { HeroClass } from './Classes';
import { PRIMARY_ABILITIES } from './DndClasses';
import { armorTrained, baseScores, featEffects } from './Build';
import type { Build } from './Build';
import { NO_FEATS, POWER_ATTACK_DAMAGE, POWER_ATTACK_HIT } from './Feats';
import type { FeatEffects, FeatId, PowerAttack } from './Feats';
import {
  ARCHERY_ATTACK_BONUS, DEFENSE_ARMOR_CLASS, DUELING_DAMAGE_BONUS, GREAT_WEAPON_REROLL_BELOW, hasStyle,
} from './FightingStyles';
import type { FightingStyleId, Styles } from './FightingStyles';
import type { Picks } from './Archetypes';
import { MONSTERS } from './Monsters';
import { nextLevelXp } from '../game/Progress';
import { MANEUVER_DC_BASE } from './Maneuvers';
import { defences } from './Resistances';
import type { DamageType } from './DamageTypes';
import { hasKey, isRecord } from '../core/guards';
import spellList from '../data/spell-list.json';
import { withSpellWeapon } from './SpellWeapons';
import { carryCapacityKg } from './Encumbrance';
import { THROWABLES } from './Throwables';
import { HASTE_ARMOR_CLASS, elixirArmorClass, elixirStrength, hasted } from './Elixirs';
import type { PotionState } from './Elixirs';

/**
 * What the rules make of a character's class, gear and abilities: Armor Class, the damage and attack bonus
 * of the weapon in hand, and hit points, worked out the way the tabletop game does.
 */

type Equipped = Partial<Record<EquipSlot, InventoryItem>>;
type Modifiers = Readonly<Record<StatName, number>>;

export type ArmorClass = {
  total: number;
  /** The body armour worn and its table entry (null with none on). */
  armor: { item: InventoryItem; base: ArmorBase; category: BodyArmor } | null;
  /** The AC before DEX: 10 with no armour, else the armour's own. */
  base: number;
  /** The part of the DEX modifier that counts (heavy armour: none; medium: at most +2). */
  dex: number;
  /** The armour's magic bonus. */
  magic: number;
  /** What the shield adds, its magic included (0 with none). */
  shield: number;
  /** The Defense fighting style's share (+1 in armour), and the style it came from. */
  feature: number;
  featureName: FightingStyleId | null;
  /** What feats add (Dual Wielder: +1 with a melee weapon in each hand). */
  feat: number;
  /** What the hero's school adds (Bladesong: the proficiency bonus). */
  school: number;
  /** What spells on the hero add: Mage Armour (13 + DEX instead of 10 + DEX, with no body armour) and Shield (+5). */
  spell: number;
  /** What potions add: a Potion of Speed's +2, and whatever lifts it to an Elixir of Barkskin's 16 (rules/Elixirs.ts). */
  potion: number;
  /** Trained in the armour and shield worn; untrained, every attack roll has disadvantage. */
  proficient: boolean;
};

/** Armour worn on the body: light, medium or heavy (not a shield, not clothes). */
type BodyArmor = Extract<ArmorRule['category'], 'light' | 'medium' | 'heavy'>;
const isBodyArmor = (category: ArmorRule['category'] | undefined): category is BodyArmor =>
  category === 'light' || category === 'medium' || category === 'heavy';

/**
 * As much of DEX as the armour lets count (its dexCap): light armour, clothes and none, all of it; medium at most +2 (+3
 * with the Medium Armour Master feat; a penalty still counts); heavy (a cap of 0) none at all, bonus or penalty.
 */
function countedDex(rule: ArmorRule | null, dex: number, feats: FeatEffects): number {
  if (!rule || rule.dexCap === null) return dex;
  if (rule.dexCap === 0) return 0;
  const cap = rule.category === 'medium' ? Math.max(rule.dexCap, feats.mediumArmorDexCap) : rule.dexCap;
  return Math.min(dex, cap);
}

/** A melee weapon in each hand (the Dual Wielder feat's Armor Class asks for it). */
function meleeInBothHands(equipped: Equipped): boolean {
  return weaponRule(equipped.primary)?.rule.range === 'melee' && weaponRule(equipped.secondary)?.rule.range === 'melee';
}

/** The shield carried in the second hand, if any. */
function shieldOf(equipped: Equipped): InventoryItem | undefined {
  return isShield(equipped.secondary) ? equipped.secondary : undefined;
}

/** What a fighting style adds to AC: Defense gives +1 in armour. */
function featureAC(styles: Styles | null, armored: boolean): { feature: number; featureName: FightingStyleId | null } {
  if (hasStyle(styles, 'defense') && armored) return { feature: DEFENSE_ARMOR_CLASS, featureName: 'defense' };
  return { feature: 0, featureName: null };
}

/**
 * Armor Class: 10 + DEX bare, or the armour's AC (+ the DEX it allows), plus magic, a shield and the class's
 * fighting style. `cls` null: a creature without a class (no features, trained in everything).
 */
export function armorClass(equipped: Equipped, modifiers: Modifiers, cls: HeroClass | null = null, styles: Styles | null = null, feats: FeatEffects = NO_FEATS): ArmorClass {
  const worn = armorRule(equipped.armor);
  // Clothes (a robe) are no armour: AC 10 + DEX, as bare.
  const category = worn?.rule.category;
  const rule = worn && isBodyArmor(category) ? worn.rule : null;
  const armor = worn && isBodyArmor(category) && equipped.armor ? { item: equipped.armor, base: worn.base, category } : null;
  const base = rule ? rule.ac : UNARMORED_AC;
  const dex = countedDex(rule, modifiers.dexterity, feats);
  const magic = magicBonus(armor?.item);
  const shieldItem = shieldOf(equipped);
  const shield = shieldItem ? (armorRule(shieldItem)?.rule.ac ?? 0) + magicBonus(shieldItem) : 0;
  const { feature, featureName } = featureAC(styles, !!armor);
  const feat = meleeInBothHands(equipped) ? feats.dualWieldArmorClass : 0;
  const proficient = !cls || ((!armor || armorTrained(cls, feats, armor.category)) && (!shieldItem || armorTrained(cls, feats, 'shield')));
  return { total: base + dex + magic + shield + feature + feat, armor, base, dex, magic, shield, feature, featureName, feat, school: 0, spell: 0, potion: 0, proficient };
}

export type WeaponAttack = {
  /** The weapon in hand (null when fighting bare-handed or for an enemy) and the table entry it fights as. */
  item: InventoryItem | null;
  base: WeaponBase;
  rule: WeaponRule;
  /** The ability that drives it (a warlock's pact blade: Charisma, when it is the better), and that ability's modifier. */
  ability: Extract<StatName, 'strength' | 'dexterity' | 'charisma'>;
  abilityModifier: number;
  /** What the ability adds to damage: the modifier; none of an off-hand blow's (unless a penalty) without Two-Weapon Fighting; twice it bare-handed with Tavern Brawler. */
  abilityDamage: number;
  /** What the ability adds to hit (the modifier; twice it bare-handed with Tavern Brawler). */
  abilityHit: number;
  magic: number;
  /** What the fighting style adds to hit (Archery) and to damage (Dueling), and the style that shapes the blow. */
  styleHit: number;
  styleDamage: number;
  styleName: FightingStyleId | null;
  /** Damage dice are rolled twice and the higher total kept (the Savage Attacker feat). */
  savage?: boolean;
  /** A power attack switched on (Great Weapon Master, Sharpshooter): what it takes off to hit and adds to damage, and its feat. */
  featHit: number;
  featDamage: number;
  featName: FeatId | null;
  /** The proficiency bonus added to hit (0 when untrained in the weapon), and whether the wielder is trained. */
  proficiency: number;
  proficient: boolean;
  /** A versatile weapon held in both hands (the other hand empty) deals its larger dice. */
  twoHanded: boolean;
  /** The damage roll, every bonus added, and extra dice of another size rolled with it (a rogue's Sneak Attack). */
  damage: Dice;
  extra?: Dice;
  /** Damage of another kind on every hit: the weapon's own (a flaming sword's fire) or a tempest cleric's Divine Strike thunder. */
  elemental?: { dice: Dice; type: DamageType };
  /** Damage dice showing this or less are rolled again (Great Weapon Fighting). */
  rerollBelow?: number;
  /** What is added to the d20 to hit, and how the d20 is rolled (disadvantage in untrained armour). */
  attackBonus: number;
  mode: D20Mode;
  /** The lowest d20 that is a critical hit (20, or less for a Champion's Improved and Superior Critical). */
  critFrom: number;
};

/** The weapon a character fights with: the main hand's, else a weapon in the second hand. */
export function weaponInHand(equipped: Equipped): InventoryItem | null {
  if (weaponRule(equipped.primary)) return equipped.primary ?? null;
  return weaponRule(equipped.secondary) ? equipped.secondary ?? null : null;
}

/** Melee weapons use STR, ranged ones DEX; finesse weapons whichever is better. */
function attackAbility(rule: WeaponRule, modifiers: Modifiers): Extract<StatName, 'strength' | 'dexterity'> {
  if (rule.properties.includes('finesse')) return modifiers.dexterity > modifiers.strength ? 'dexterity' : 'strength';
  return rule.range === 'ranged' ? 'dexterity' : 'strength';
}

/** The other hand is free (nothing in it), so a versatile weapon can be held in both. */
function otherHandFree(equipped: Equipped, item: InventoryItem | null): boolean {
  const other = equipped.primary === item ? equipped.secondary : equipped.primary;
  return !other;
}

type Wielding = { item: InventoryItem | null; base: WeaponBase; twoHanded: boolean; proficiency: number; mode: D20Mode };

/** Dice + ability modifier + magic to damage; d20 + proficiency + the same modifier + magic to hit. */
function attackWith(w: Wielding, modifiers: Modifiers): WeaponAttack {
  const rule: WeaponRule = weaponStats(w.base);
  const ability = attackAbility(rule, modifiers);
  const abilityModifier = modifiers[ability];
  const magic = magicBonus(w.item ?? undefined);
  const dice = w.twoHanded && rule.versatile ? rule.versatile : rule.damage;
  const extra = w.item?.extraDamage;
  const coat = w.item?.coating && w.item.coating.ticks > 0 ? THROWABLES[w.item.coating.kind] : null;
  return {
    ...(extra ? { elemental: { dice: { count: extra.count, sides: extra.sides, bonus: 0 }, type: extra.type } } : {}),
    ...(coat?.coat ? { coated: { dice: coat.coat, type: coat.damageType } } : {}),
    item: w.item, base: w.base, rule, ability, abilityModifier, abilityDamage: abilityModifier, abilityHit: abilityModifier, magic,
    styleHit: 0, styleDamage: 0, styleName: null, featHit: 0, featDamage: 0, featName: null,
    proficiency: w.proficiency, proficient: w.proficiency > 0, twoHanded: w.twoHanded,
    damage: plus(dice, abilityModifier + magic),
    attackBonus: w.proficiency + abilityModifier + magic,
    mode: w.mode,
    critFrom: NATURAL_CRIT,
  };
}

/** The weapons a power attack works with: a heavy melee weapon (Great Weapon Master) or a ranged one (Sharpshooter). */
function powerWeapon(kind: PowerAttack, attack: WeaponAttack): boolean {
  if (kind === 'ranged') return attack.rule.range === 'ranged';
  return attack.rule.range === 'melee' && attack.rule.properties.includes('heavy');
}

/** A power attack switched on, with a weapon it suits and the hero is proficient with: -5 to hit, +10 damage. */
function withPowerAttack(attack: WeaponAttack, feats: FeatEffects): void {
  const power = feats.powerAttacks.find((p) => powerWeapon(p.kind, attack));
  if (!power || !attack.proficient) return;
  attack.featHit = POWER_ATTACK_HIT;
  attack.featDamage = POWER_ATTACK_DAMAGE;
  attack.featName = power.feat;
  attack.attackBonus += POWER_ATTACK_HIT;
  attack.damage = plus(attack.damage, POWER_ATTACK_DAMAGE);
}

/** The feats that shape every weapon blow: a power attack, Savage Attacker's dice, and Tavern Brawler's STR counted twice bare-handed. */
function withFeats(attack: WeaponAttack, feats: FeatEffects): WeaponAttack {
  if (feats.savageDamage) attack.savage = true;
  withPowerAttack(attack, feats);
  if (!feats.unarmedStrengthTwice || attack.base !== 'unarmed') return attack;
  attack.abilityHit += attack.abilityModifier;
  attack.abilityDamage += attack.abilityModifier;
  attack.attackBonus += attack.abilityModifier;
  attack.damage = plus(attack.damage, attack.abilityModifier);
  return attack;
}

/**
 * The attack of the weapon in hand; bare-handed it is a punch (1 + STR). Untrained in the weapon, no
 * proficiency bonus; in untrained armour (`armorProficient` false), the d20 is rolled with disadvantage.
 */
export function weaponAttack(
  equipped: Equipped, modifiers: Modifiers, level: number, cls: HeroClass | null = null, armorTrained = true, styles: Picks | null = null,
  off: readonly string[] = [], feats: FeatEffects = NO_FEATS,
): WeaponAttack {
  const item = weaponInHand(equipped);
  const found = weaponRule(item ?? undefined);
  const base: WeaponBase = found?.base ?? 'unarmed';
  const rule: WeaponRule = weaponStats(base);
  const trained = !cls || weaponProficient(cls, base, feats.weapons);
  const twoHanded = !!rule.versatile && !!item && otherHandFree(equipped, item);
  const mode: D20Mode = armorTrained ? 'normal' : 'disadvantage';
  const attack = attackWith({ item, base, twoHanded, proficiency: trained ? proficiencyBonus(level) : 0, mode }, modifiers);
  const has = (id: string): boolean => !!cls && classHasFeature(cls.dndClass, level, id, styles) && !off.includes(id);
  if (has('sneak_attack') && sneaky(rule)) attack.extra = sneakAttackDice(level);
  // Divine Strike: a life or war cleric's weapon deals 1d8 more of its kind, a tempest cleric's 1d8 thunder.
  if (has('divine_strike') || has('divine_strike_war')) attack.extra = divineStrikeDice(level);
  if (has('divine_strike_tempest') && !attack.elemental) attack.elemental = { dice: divineStrikeDice(level), type: 'thunder' };
  attack.critFrom = criticalFrom(has);
  if (has('pact_boon') && attack.base !== 'unarmed') withPactWeapon(attack, modifiers);
  return withFeats(withFightingStyle(attack, equipped, styles), feats);
}

/**
 * Pact of the Blade (a warlock, as Baldur's Gate's Hexblade plays it): a melee weapon strikes with Charisma, to hit and to
 * damage, when that is better than the ability it would use.
 */
function withPactWeapon(attack: WeaponAttack, modifiers: Modifiers): void {
  const gain = modifiers.charisma - attack.abilityModifier;
  if (attack.rule.range !== 'melee' || gain <= 0) return;
  attack.ability = 'charisma';
  attack.abilityModifier = modifiers.charisma;
  attack.abilityHit += gain;
  attack.abilityDamage += gain;
  attack.attackBonus += gain;
  attack.damage = plus(attack.damage, gain);
}

/** The weapons whose butt end strikes too for a Polearm Master, and what that blow deals. */
const POLEARMS: readonly string[] = ['glaive', 'halberd', 'pike', 'quarterstaff', 'spear'];
const BUTT_DAMAGE: Dice = { count: 1, sides: 4, bonus: 0 };

/**
 * Polearm Master: with a glaive, halberd, pike, quarterstaff or spear, a second blow with the butt end: 1d4 bludgeoning
 * and nothing added, rolled to hit as the weapon's own blow. Null without the feat or such a weapon.
 */
export function polearmAttack(attack: WeaponAttack, feats: FeatEffects): WeaponAttack | null {
  if (!feats.polearm || !POLEARMS.includes(attack.base)) return null;
  return {
    ...attack, rule: { ...attack.rule, type: 'bludgeoning', damage: BUTT_DAMAGE }, damage: { ...BUTT_DAMAGE }, extra: undefined,
    abilityDamage: 0, styleDamage: 0, featDamage: 0,
  };
}

/** A Champion's weapon attacks are critical hits from a 19 (Improved Critical) or an 18 (Superior Critical). */
const IMPROVED_CRIT_FROM = 19;
const SUPERIOR_CRIT_FROM = 18;
function criticalFrom(has: (id: string) => boolean): number {
  if (has('superior_critical')) return SUPERIOR_CRIT_FROM;
  return has('improved_critical') ? IMPROVED_CRIT_FROM : NATURAL_CRIT;
}

/**
 * Extra Attack: the attacks in one swing that each of its features gives (Extra Attack at level 5, Improved Extra Attack
 * at 11 in its place, Extra Attack (3) at 20 in place of that; src/data/features.json). Switching the one the hero has
 * off in the Skills tab leaves a single attack.
 */
const EXTRA_ATTACK_TIERS = [
  { id: 'extra_attack_3', attacks: 4 }, { id: 'improved_extra_attack', attacks: 3 }, { id: 'extra_attack', attacks: 2 },
  { id: 'extra_attack_valour', attacks: 2 }, { id: 'extra_attack_swords', attacks: 2 },
] as const;

/** How many weapon attacks one swing (or one volley of arrows) makes: one, more with Extra Attack. */
export function attacksPerAction(cls: HeroClass | null, level: number, off: readonly string[] = [], picks: Picks | null = null): number {
  if (!cls) return 1;
  for (const tier of EXTRA_ATTACK_TIERS) {
    if (classHasFeature(cls.dndClass, level, tier.id, picks)) return off.includes(tier.id) ? 1 : tier.attacks;
  }
  return 1;
}

/** Action Surge doubles the attacks of every swing and volley while it lasts (systems/FeatureSystem.ts). */
export const ACTION_SURGE_ATTACKS_FACTOR = 2;

/**
 * Whether the item is a melee weapon light enough to fight with beside another (two-weapon fighting: both light), or with
 * the Dual Wielder feat any one-handed weapon that is not heavy (a two-handed weapon needs both hands either way).
 */
function handWeapon(item: InventoryItem | undefined, dualWield: boolean): boolean {
  const found = weaponRule(item);
  if (!found || found.rule.range !== 'melee' || found.rule.properties.includes('two_handed')) return false;
  return dualWield ? !found.rule.properties.includes('heavy') : found.rule.properties.includes('light');
}

/**
 * Fighting with a weapon in each hand (light ones, or any but heavy ones with the Dual Wielder feat): one click makes a
 * second attack with the one in the second hand, rolled on its own (its own d20 and its own damage). Its to-hit is a
 * full one (proficiency, ability, magic), but it adds no ability modifier to its damage (unless that is a penalty) —
 * except for a hero with the Two-Weapon Fighting style. Null when the hero does not hold two such weapons.
 */
export function offHandAttack(
  equipped: Equipped, modifiers: Modifiers, level: number, cls: HeroClass | null = null, armorTrained = true, styles: Styles | null = null,
  feats: FeatEffects = NO_FEATS,
): WeaponAttack | null {
  const item = equipped.secondary;
  const found = weaponRule(item);
  if (!item || !found || !handWeapon(equipped.primary, feats.dualWield) || !handWeapon(item, feats.dualWield)) return null;
  const trained = !cls || weaponProficient(cls, found.base, feats.weapons);
  const attack = attackWith({ item, base: found.base, twoHanded: false, proficiency: trained ? proficiencyBonus(level) : 0, mode: armorTrained ? 'normal' : 'disadvantage' }, modifiers);
  if (hasStyle(styles, 'two_weapon_fighting')) attack.styleName = 'two_weapon_fighting';
  else if (attack.abilityModifier > 0) {
    attack.damage = plus(attack.damage, -attack.abilityModifier);
    attack.abilityDamage = 0;
  }
  return withFeats(attack, feats);
}

/** The other hand holds no weapon (a shield or nothing). */
function otherHandWeaponless(equipped: Equipped, item: InventoryItem | null): boolean {
  const other = equipped.primary === item ? equipped.secondary : equipped.primary;
  return !weaponRule(other);
}

/**
 * Dueling's grip: a melee weapon in one hand and no weapon in the other. A two-handed weapon never is; a versatile one is
 * held in both hands while the other hand is empty, and in one hand beside a shield.
 */
function duelingGrip(attack: WeaponAttack, equipped: Equipped): boolean {
  const melee = attack.rule.range === 'melee' && attack.base !== 'unarmed';
  const oneHanded = !attack.rule.properties.includes('two_handed') && !attack.twoHanded;
  return melee && oneHanded && otherHandWeaponless(equipped, attack.item);
}

/**
 * What the fighting style does to this blow: Archery adds +2 to hit with a ranged weapon, Dueling +2 to the damage of a
 * melee weapon held in one hand with no weapon in the other (a versatile one only beside a shield), Great Weapon
 * Fighting rerolls low damage dice of a melee weapon in two hands.
 */
function withFightingStyle(attack: WeaponAttack, equipped: Equipped, styles: Styles | null): WeaponAttack {
  const melee = attack.rule.range === 'melee';
  if (hasStyle(styles, 'archery') && !melee) {
    attack.attackBonus += ARCHERY_ATTACK_BONUS;
    attack.styleHit = ARCHERY_ATTACK_BONUS;
    attack.styleName = 'archery';
  }
  if (hasStyle(styles, 'dueling') && duelingGrip(attack, equipped)) {
    attack.damage = plus(attack.damage, DUELING_DAMAGE_BONUS);
    attack.styleDamage = DUELING_DAMAGE_BONUS;
    attack.styleName = 'dueling';
  }
  const bothHands = melee && (attack.twoHanded || attack.rule.properties.includes('two_handed'));
  if (hasStyle(styles, 'great_weapon_fighting') && bothHands) {
    attack.rerollBelow = GREAT_WEAPON_REROLL_BELOW;
    attack.styleName = 'great_weapon_fighting';
  }
  return attack;
}

/** Sneak Attack's d6s: one at level 1 and another every two levels (a level-20 rogue rolls ten). */
const SNEAK_ATTACK_SIDES = 6;
/** A Divine Strike adds 1d8 radiant damage to a weapon blow, 2d8 from this level. */
const DIVINE_STRIKE_SIDES = 8;
const DIVINE_STRIKE_UPGRADE_LEVEL = 14;
const divineStrikeDice = (level: number): Dice => ({ count: level >= DIVINE_STRIKE_UPGRADE_LEVEL ? 2 : 1, sides: DIVINE_STRIKE_SIDES, bonus: 0 });
const sneakAttackDice = (level: number): Dice => ({ count: Math.ceil(Math.max(1, level) / 2), sides: SNEAK_ATTACK_SIDES, bonus: 0 });
/** The weapons that allow Sneak Attack: finesse or ranged. */
function sneaky(rule: WeaponRule): boolean {
  return rule.range === 'ranged' || rule.properties.includes('finesse');
}

/** An enemy's attack with the weapon it carries: its monster block's proficiency and abilities. */
export function monsterAttack(type: MobType, weapon: WeaponBase): WeaponAttack {
  const monster = MONSTERS[type];
  return attackWith({ item: null, base: weapon, twoHanded: false, proficiency: monster.proficiency, mode: 'normal' }, monster.modifiers);
}

/** Damage an enemy's weapon blow loses on a hero in heavy armour with the Heavy Armour Master feat. */
export function heavyArmorReduction(sheet: Pick<CharacterSheet, 'armorClass' | 'feats'>): number {
  return sheet.armorClass.armor?.category === 'heavy' ? sheet.feats.heavyArmorReduction : 0;
}

/** A walker's pace in the tabletop game (feet a round). Armour too heavy for its wearer cannot be put on at all. */
export const BASE_SPEED_FT = 30;
/** Passive checks and spell save DCs are a fixed base plus the bonuses: 10 for a passive check, 8 for a DC. */
const PASSIVE_BASE = 10;
const SPELL_DC_BASE = 8;

/** A saving throw: the ability modifier, plus proficiency for the class's two trained saves. */
export type SavingThrow = { bonus: number; proficient: boolean };

/** A hero's spellcasting: the ability it uses, d20 + this to hit with a spell, and the DC foes must beat. */
export type Spellcasting = { ability: StatName; attack: number; dc: number; trained: boolean };

/** Elemental Adept: a damage die of the mastered type never counts for less than this (a 1 counts as a 2). */
const ADEPT_LOWEST_FACE = 2;

/** The lowest a damage die of this type counts for, for this hero: 2 for an Elemental Adept's type, 1 otherwise. */
export function lowestFace(sheet: Pick<CharacterSheet, 'feats'>, type: DamageType): number {
  return sheet.feats.elements.includes(type) ? ADEPT_LOWEST_FACE : 1;
}

/** Whether the hero's own class list teaches the spell (src/data/spell-list.json). */
function classTeaches(sheet: Pick<CharacterSheet, 'heroClass'>, spell: string): boolean {
  const entry: unknown = hasKey(spellList.spells, spell) ? spellList.spells[spell] : undefined;
  return isRecord(entry) && Array.isArray(entry.classes) && entry.classes.includes(sheet.heroClass.dndClass);
}

/**
 * How the hero casts this spell: with their own spellcasting ability, or, for one a feat taught them that their class's
 * list does not (Magic Initiate), with the ability that feat names.
 */
export function spellcastingFor(sheet: CharacterSheet, spell: string): Spellcasting {
  const ability = sheet.feats.spells.find((taught) => taught.spell === spell)?.ability;
  if (!ability || ability === sheet.spell.ability || classTeaches(sheet, spell)) return sheet.spell;
  const modifier = sheet.modifiers[ability];
  return { ability, attack: sheet.proficiency + modifier, dc: SPELL_DC_BASE + sheet.proficiency + modifier, trained: true };
}

export type CharacterSheet = Abilities & {
  heroClass: HeroClass;
  level: number;
  /** The proficiency bonus at this level (+2 from 1 to 4). */
  proficiency: number;
  /** The ability scores before gear: the class's, plus what the levels gained so far added. */
  baseScores: Readonly<Record<StatName, number>>;
  armorClass: ArmorClass;
  attack: WeaponAttack;
  /** The off-hand attack of fighting with a weapon in each hand (null: not holding a melee weapon in both). */
  offHand: WeaponAttack | null;
  /**
   * A melee weapon in the second hand that makes no blow because the pair is not light (and the hero lacks Dual Wielder):
   * what it would deal, for the tooltip to tell why it does not.
   */
  offHandBlocked: WeaponAttack | null;
  /** Polearm Master's blow with the butt end, struck with the first blow of every swing (null: no such feat or weapon). */
  butt: WeaponAttack | null;
  /** Weapon attacks in one swing: one, more with Extra Attack, doubled under Action Surge (the off-hand blow comes on top). */
  attacks: number;
  /** What the hero's feats add up to. */
  feats: FeatEffects;
  /** Hit points, and the temporary ones over them (False Life, Armour of Agathys, Dark One's Blessing). */
  hitPoints: { current: number; max: number; temp: number };
  /** Hit dice left to spend, of one a level. */
  hitDice: { left: number; total: number };
  /** Experience points so far, and those the next level needs (null at the highest). */
  experience: { xp: number; next: number | null };
  /** The saving throw DC of a Battle Master's maneuvers: 8 + proficiency + the better of STR and DEX. */
  maneuverDc: number;
  /** Whether the hero is a Battle Master (the sheet tells their maneuver DC). */
  battleMaster: boolean;
  /** Who acts first: d20 + this (the DEX modifier, plus Jack of All Trades and the Alert feat). */
  initiative: number;
  /** Feet a round in the tabletop game. */
  speed: number;
  /** What the hero notices without looking: 10 + WIS. */
  passivePerception: number;
  saves: Record<StatName, SavingThrow>;
  spell: Spellcasting;
  /** The kinds of damage the hero resists (half) and is immune to (none), from their spells and features (src/rules/Resistances.ts). */
  defences: { resist: DamageType[]; immune: DamageType[] };
};

/**
 * Each ability's saving throw; the class's saves (and those of the Resilient feat, or a Transmuter's Stone for Constitution)
 * add the proficiency bonus, and Bladesong adds it once more to Constitution.
 */
function savingThrows(modifiers: Modifiers, cls: HeroClass, proficiency: number, feats: FeatEffects, school: SchoolBonuses): Record<StatName, SavingThrow> {
  const save = (stat: StatName): SavingThrow => {
    const stone = stat === 'constitution' && school.constitutionTrained;
    const proficient = cls.savingThrows.includes(stat) || feats.saves.includes(stat) || stone;
    const song = stat === 'constitution' ? school.constitutionSave : 0;
    return { bonus: modifiers[stat] + (proficient ? proficiency : 0) + song, proficient };
  };
  return {
    strength: save('strength'), dexterity: save('dexterity'), constitution: save('constitution'),
    intelligence: save('intelligence'), wisdom: save('wisdom'), charisma: save('charisma'),
  } satisfies Record<StatName, SavingThrow>;
}



/** Spells use the class's casting ability (anyone else: Intelligence, untrained but still proficient in the attack). */
function spellcasting(cls: HeroClass, modifiers: Modifiers, proficiency: number, knight: boolean): Spellcasting {
  const ability = cls.spellcasting ?? 'intelligence';
  return { ability, attack: proficiency + modifiers[ability], dc: SPELL_DC_BASE + proficiency + modifiers[ability], trained: cls.spellcasting !== null || knight };
}

/**
 * The abilities to mark on the sheet for this hero: their class's primary ability (of two, the one with the higher
 * score, Strength on a tie) and, for anyone who casts spells, their spellcasting ability.
 */
export function keyAbilities(sheet: Pick<CharacterSheet, 'heroClass' | 'scores' | 'spell'>): ReadonlySet<StatName> {
  const keys = new Set<StatName>();
  let best: StatName | null = null;
  for (const stat of PRIMARY_ABILITIES[sheet.heroClass.dndClass]) {
    if (best === null || sheet.scores[stat] > sheet.scores[best]) best = stat;
  }
  if (best) keys.add(best);
  if (sheet.spell.trained) keys.add(sheet.spell.ability);
  return keys;
}

/** Initiative: DEX, plus half the proficiency bonus for a Jack of All Trades (rounded down), plus what feats add. */
function initiativeBonus(cls: HeroClass, level: number, build: Build | undefined, dex: number, proficiency: number, off: readonly string[], feats: FeatEffects): number {
  const jack = classHasFeature(cls.dndClass, level, 'jack_of_all_trades', build) && !off.includes('jack_of_all_trades') ? Math.floor(proficiency / 2) : 0;
  return dex + jack + feats.initiative;
}

const NONE_OFF: readonly string[] = [];

/** What a hero's school gives them right now: a Bladesong sung unimpeded, and the Transmuter's Stone they carry. */
function schoolNow(player: Pick<Player, 'arcana'>, equipped: Equipped, proficiency: number): SchoolBonuses {
  const arcana = player.arcana;
  if (!arcana) return NO_SCHOOL_BONUSES;
  return schoolBonuses(arcana.songTicks > 0 && !bladesongImpeded(equipped), arcana.stone, proficiency);
}

/** Armor Class with the school's share added. */
function withSchoolAC(ac: ArmorClass, school: SchoolBonuses): ArmorClass {
  return school.armorClass ? { ...ac, school: school.armorClass, total: ac.total + school.armorClass } : ac;
}

/** The Shield spell's +5 to Armor Class while it lasts. */
const SHIELD_SPELL_AC = 5;
/** Mage Armour's base Armor Class (instead of 10) for a hero in no body armour. */
const MAGE_ARMOR_AC = 13;

/** Armor Class with what the hero's spells add (systems/LastingSpells.ts): Mage Armour without body armour, and Shield. */
function withSpellAC(ac: ArmorClass, buffs: Player['buffs']): ArmorClass {
  const mage = buffs && buffs.mageArmor > 0 && !ac.armor ? MAGE_ARMOR_AC - UNARMORED_AC : 0;
  const spell = mage + (buffs && buffs.shield > 0 ? SHIELD_SPELL_AC : 0);
  return spell ? { ...ac, spell, total: ac.total + spell } : ac;
}

/** A warlock's Pact of the Blade: proficient with every weapon held. */
function withPactBlade(feats: FeatEffects, player: Parameters<typeof featureOn>[0]): FeatEffects {
  return featureOn(player, 'pact_boon') ? { ...feats, weapons: WEAPON_BASES } : feats;
}

/** Armor Class with what potions add: haste's +2, then an Elixir of Barkskin's floor (rules/Elixirs.ts). */
function withPotionAC(ac: ArmorClass, potion: PotionState, buffs: Player['buffs']): ArmorClass {
  const hasteBonus = hasted(potion, buffs) ? HASTE_ARMOR_CLASS : 0;
  const lift = Math.max(0, elixirArmorClass(potion) - (ac.total + hasteBonus));
  const bonus = hasteBonus + lift;
  return bonus ? { ...ac, potion: bonus, total: ac.total + bonus } : ac;
}

/** The scores with an elixir's: Hill Giant Strength sets STR to its score when it is the higher (rules/Elixirs.ts). */
function withElixirScores(scores: Abilities, potion: PotionState): Abilities {
  const strength = elixirStrength(potion);
  if (strength <= scores.scores.strength) return scores;
  return { scores: { ...scores.scores, strength }, modifiers: { ...scores.modifiers, strength: abilityModifier(strength) } };
}

/** What a hero's STR score comes from: their class, level and build, the gear they wear and an elixir drunk. */
type StrengthBearer = Partial<Pick<Player, 'equipped' | 'heroClass' | 'build' | 'potion'>> & { playerStats: { level: number } };

/** What a hero's STR score is now, gear and elixir and all, worked out alone (it is asked every tick: how much they carry). */
export function strengthScore(player: StrengthBearer): number {
  const base = baseScores(heroClass(player.heroClass), player.playerStats.level, player.build);
  return withElixirScores(abilities(player.equipped ?? {}, base), player.potion).scores.strength;
}

/** Kilograms the hero can carry, bag and worn gear together: 15 pounds a point of STR (rules/Encumbrance.ts). */
export function carryCapacity(player: StrengthBearer): number {
  return carryCapacityKg(strengthScore(player));
}

/** Everything the inventory's character sheet shows, from the player's class and what they wear. */
export function characterSheet(player: Pick<Player, 'equipped' | 'playerStats' | 'health' | 'heroClass' | 'build' | 'featuresOff' | 'actionSurge' | 'featsOn' | 'arcana' | 'buffs' | 'potion'> & Partial<Pick<Player, 'tempHealth'>>): CharacterSheet {
  const equipped = player.equipped ?? {};
  // A Bladesinger is trained beyond the wizard's own (Training in War and Song).
  const cls = trainedClass(heroClass(player.heroClass), player.build);
  const level = player.playerStats.level;
  const base = baseScores(cls, level, player.build);
  const scores = withElixirScores(abilities(equipped, base), player.potion);
  const styles = player.build ?? null;
  const off = player.featuresOff ?? NONE_OFF;
  const feats = withPactBlade(featEffects(cls, level, player.build, player.featsOn ?? NONE_OFF), player);
  const proficiency = proficiencyBonus(level);
  const school = schoolNow(player, equipped, proficiency);
  const ac = withPotionAC(withSpellAC(withSchoolAC(armorClass(equipped, scores.modifiers, cls, styles, feats), school), player.buffs), player.potion, player.buffs);
  const surge = (player.actionSurge ?? 0) > 0 ? ACTION_SURGE_ATTACKS_FACTOR : 1;
  const offHand = offHandAttack(equipped, scores.modifiers, level, cls, ac.proficient, styles, feats);
  // Magic Weapon and Shadow Blade shape the weapon in hand (rules/SpellWeapons.ts).
  const attack = withSpellWeapon(weaponAttack(equipped, scores.modifiers, level, cls, ac.proficient, styles, off, feats), player.buffs, scores.modifiers, proficiency);
  return {
    ...scores,
    heroClass: cls,
    level,
    proficiency,
    baseScores: base,
    armorClass: ac,
    attack,
    offHand,
    butt: polearmAttack(attack, feats),
    offHandBlocked: offHand ? null : offHandAttack(equipped, scores.modifiers, level, cls, ac.proficient, styles, { ...feats, dualWield: true }),
    attacks: attacksPerAction(cls, level, off, styles) * surge,
    feats,
    hitPoints: { current: player.health.current, max: player.health.max, temp: Math.max(0, Math.round(player.tempHealth ?? 0)) },
    hitDice: { left: player.playerStats.hitDice, total: level },
    experience: { xp: player.playerStats.exp, next: nextLevelXp(level) },
    battleMaster: player.build?.archetype === 'battle_master',
    maneuverDc: MANEUVER_DC_BASE + proficiency + Math.max(scores.modifiers.strength, scores.modifiers.dexterity),
    initiative: initiativeBonus(cls, level, player.build, scores.modifiers.dexterity, proficiency, off, feats),
    // Armour too heavy for its wearer cannot be put on, so only the Mobile feat, Bladesong and a Transmuter's Stone change the pace.
    speed: BASE_SPEED_FT + feats.speedFeet + school.speedFeet,
    passivePerception: PASSIVE_BASE + scores.modifiers.wisdom + feats.passivePerception,
    saves: savingThrows(scores.modifiers, cls, proficiency, feats, school),
    spell: spellcasting(cls, scores.modifiers, proficiency, player.build?.archetype === 'eldritch_knight'),
    defences: defences(player),
  };
}

import { text } from '../core/texts';
import { statShort } from '../entities/Items';
import type { WeaponAttack } from '../rules/CharacterSheet';
import { NATURAL_CRIT, diceRange, formatDice, formatModifier } from '../rules/Dice';
import type { Dice } from '../rules/Dice';
import { damageTypeName, featName, fightingStyleName, weaponName } from '../rules/Names';
import { THROWABLES } from '../rules/Throwables';
import { coatSecondsLeft } from '../systems/Potions';
import type { TipDetail, TipRow, TipTopic } from './InfoTooltip';
import { DAMAGE_COLORS } from './TipText';

/**
 * The two figures Baldur's Gate shows under a weapon on the character sheet (ui/InventoryOverlay.ts, beside the hand that
 * holds it): what is added to the d20 to hit ("+7") and the damage one hit deals ("5-15"), each with a tooltip laying out,
 * in two columns, what it is made of — the ability, proficiency, the fighting style, the weapon's magic, a power attack's
 * feat; the weapon's dice, its damage of another kind and the poison it is coated in.
 */

/** A part of the damage: its name, the dice it rolls (a flat bonus is dice of none), and the colour of its kind. */
type DamagePart = { label: string; dice: Dice; color?: number };

/** A bonus that rolls nothing. */
const flat = (bonus: number): Dice => ({ count: 0, sides: 4, bonus });

/** What counts against the hero (no proficiency, a power attack's cost, disadvantage) is told in red. */
const WORSE_COLOR = 0xe85a4f;

/** A hit never deals less than this. */
const LEAST_DAMAGE = 1;

/** "STR modifier +3", "Proficiency bonus +2" and the rest: what the to-hit is made of, row by row, and its total. */
function hitRows(attack: WeaponAttack): TipRow[] {
  const rows: TipRow[] = [{ label: text('sheet.figure.ability', { ability: statShort(attack.ability) }), value: formatModifier(attack.abilityHit) }];
  if (attack.proficient) rows.push({ label: text('sheet.figure.proficiency'), value: formatModifier(attack.proficiency) });
  else rows.push({ label: text('sheet.figure.untrained'), value: formatModifier(0), color: WORSE_COLOR });
  if (attack.styleHit && attack.styleName) rows.push({ label: fightingStyleName(attack.styleName), value: formatModifier(attack.styleHit) });
  if (attack.magic) rows.push({ label: text('sheet.figure.magic'), value: formatModifier(attack.magic) });
  if (attack.featHit && attack.featName) rows.push({ label: featName(attack.featName), value: formatModifier(attack.featHit), color: attack.featHit < 0 ? WORSE_COLOR : undefined });
  const told = attack.abilityHit + (attack.proficient ? attack.proficiency : 0) + attack.styleHit + attack.magic + attack.featHit;
  if (attack.attackBonus !== told) rows.push({ label: text('sheet.figure.other'), value: formatModifier(attack.attackBonus - told) });
  rows.push({ label: text('sheet.figure.total'), value: formatModifier(attack.attackBonus), total: true });
  return rows;
}

/** What the damage's flat bonus holds that no named part explains (an unarmed strike's own 1). */
function unexplained(attack: WeaponAttack): number {
  return attack.damage.bonus - (attack.abilityDamage + attack.magic + attack.styleDamage + attack.featDamage);
}

/**
 * The weapon's own dice (its larger ones held in both hands), named after it; a blow that rolls none (an unarmed strike)
 * deals its flat damage, the share no other part explains.
 */
function weaponPart(attack: WeaponAttack): DamagePart {
  const name = attack.item?.name ?? weaponName(attack.base);
  if (attack.damage.count === 0) return { label: name, dice: flat(unexplained(attack)), color: DAMAGE_COLORS[attack.rule.type] };
  const dice = { count: attack.damage.count, sides: attack.damage.sides, bonus: 0 };
  const key = attack.twoHanded && attack.rule.versatile ? 'sheet.figure.two_handed' : 'sheet.figure.weapon';
  return { label: text(key, { weapon: name, dice: formatDice(dice) }), dice, color: DAMAGE_COLORS[attack.rule.type] };
}

/** The flat bonuses to damage: the ability, the weapon's magic, a fighting style, a power attack, anything else. */
function bonusParts(attack: WeaponAttack): DamagePart[] {
  const parts: DamagePart[] = [];
  if (attack.abilityDamage) parts.push({ label: text('sheet.figure.ability', { ability: statShort(attack.ability) }), dice: flat(attack.abilityDamage) });
  if (attack.magic) parts.push({ label: text('sheet.figure.magic'), dice: flat(attack.magic) });
  if (attack.styleDamage && attack.styleName) parts.push({ label: fightingStyleName(attack.styleName), dice: flat(attack.styleDamage) });
  if (attack.featDamage && attack.featName) parts.push({ label: featName(attack.featName), dice: flat(attack.featDamage) });
  const other = unexplained(attack);
  // A blow of no dice has its share in the weapon's own line.
  if (other && attack.damage.count > 0) parts.push({ label: text('sheet.figure.other'), dice: flat(other) });
  return parts;
}

/** What comes on top of the weapon's blow: Sneak Attack, the weapon's damage of another kind, the poison it is coated in. */
function extraParts(attack: WeaponAttack): DamagePart[] {
  const parts: DamagePart[] = [];
  if (attack.extra) parts.push({ label: text('sheet.figure.sneak', { dice: formatDice(attack.extra) }), dice: attack.extra });
  const element = attack.item?.extraDamage;
  if (element) {
    const dice = { count: element.count, sides: element.sides, bonus: 0 };
    parts.push({ label: text('sheet.figure.element', { type: capitalised(damageTypeName(element.type)), dice: formatDice(dice) }), dice, color: DAMAGE_COLORS[element.type] });
  }
  const coat = attack.item?.coating;
  const poison = coat && coatSecondsLeft(attack.item) > 0 ? THROWABLES[coat.kind] : null;
  if (poison?.coat) parts.push({ label: text('sheet.figure.coat', { poison: poison.name, dice: formatDice(poison.coat) }), dice: poison.coat, color: DAMAGE_COLORS[poison.damageType] });
  return parts;
}

function capitalised(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** Every part of one hit's damage, the weapon's dice first. */
function damageParts(attack: WeaponAttack): DamagePart[] {
  return [weaponPart(attack), ...bonusParts(attack), ...extraParts(attack)];
}

/** The least and the most one hit deals, every part added (never under LEAST_DAMAGE). */
export function damageSpan(attack: WeaponAttack): { min: number; max: number } {
  let min = 0;
  let max = 0;
  for (const part of damageParts(attack)) {
    const range = diceRange(part.dice);
    min += range.min;
    max += range.max;
  }
  return { min: Math.max(LEAST_DAMAGE, min), max: Math.max(LEAST_DAMAGE, max) };
}

/** The figure under the hand: "+7". */
export function hitFigure(attack: WeaponAttack): string {
  return formatModifier(attack.attackBonus);
}

/** The figure under it: "5-15". */
export function damageFigure(attack: WeaponAttack): string {
  const { min, max } = damageSpan(attack);
  return text('sheet.figure.span', { min, max });
}

/** A part's share in the table: a flat bonus as "+3", dice as the span they roll ("1-8"). */
function partValue(part: DamagePart): string {
  if (part.dice.count === 0) return formatModifier(part.dice.bonus);
  const { min, max } = diceRange(part.dice);
  return text('sheet.figure.span', { min, max });
}

/** The to-hit's tooltip: what it is, the table of what it is made of, and how the d20 is rolled. */
export function hitTopic(attack: WeaponAttack, hand: string): TipTopic {
  const weapon = attack.item?.name ?? weaponName(attack.base);
  const detail: TipDetail[] = [];
  if (attack.mode === 'disadvantage') detail.push({ text: text('sheet.dmg.disadvantage'), color: WORSE_COLOR });
  if (attack.critFrom < NATURAL_CRIT) detail.push(text('sheet.dmg.crit', { from: attack.critFrom }));
  return { title: text('sheet.figure.hit_title'), subtitle: hand, body: text('sheet.figure.hit_body', { weapon }), table: hitRows(attack), detail };
}

/** The damage's tooltip: what one hit deals, the table of its parts (each kind in its colour) and the total. */
export function damageTopic(attack: WeaponAttack, hand: string, attacks: number): TipTopic {
  const weapon = attack.item?.name ?? weaponName(attack.base);
  const table: TipRow[] = damageParts(attack).map((part) => ({ label: part.label, value: partValue(part), color: part.color }));
  table.push({ label: text('sheet.figure.total'), value: damageFigure(attack), total: true });
  const detail: TipDetail[] = [];
  if (attacks > 1) detail.push(text('sheet.dmg.attacks', { count: attacks }));
  if (attack.rerollBelow) detail.push(text('sheet.dmg.reroll', { below: attack.rerollBelow }));
  if (attack.savage) detail.push(text('sheet.dmg.savage'));
  return { title: text('sheet.figure.damage_title'), subtitle: hand, body: text('sheet.figure.damage_body', { weapon }), table, detail };
}

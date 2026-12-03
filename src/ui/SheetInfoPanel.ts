import { Container, Graphics, Rectangle } from 'pixi.js';
import { STAT_NAMES } from '../world';
import { text } from '../core/texts';
import type { CharacterSheet } from '../rules/CharacterSheet';
import { formatModifier } from '../rules/Dice';
import { statShort } from '../entities/Items';
import type { TipTopic } from './InfoTooltip';
import { hitDiceTopic, initiativeTopic, proficiencyBonusTopic, savesTopic, speedTopic, spellTopic } from './SheetTopics';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';
import { drawValueLight } from './SheetField';

/** Each line this tall: the font's 8 pixels and room round them, so the rows read apart. */
const LINE_H = 12;
/** The saving throws' values are drawn this much smaller than plain text, under their abilities' columns. */
const SAVE_SCALE = 0.75;
/** A fact's value stands this far after its caption. */
const VALUE_GAP = 4;
/** The heal dice, while there are some to spend (a click spends one), lie on this share of the light the pointer gives a value. */
const SPENDABLE_LIGHT = 0.45;

/**
 * One fact on the sheet: its caption, what its value reads for this hero, its tooltip, whether a click spends a hit die, and
 * whether it takes a whole row (a long line, the heal dice "12/12 d10", would run into the next column).
 */
type InfoDef = { caption: string; value: (s: CharacterSheet) => string; topic: (s: CharacterSheet) => TipTopic; spendsHitDie?: true; wide?: true };
/** A fact as laid out: its caption, its value and the light behind it, and the value's area (which alone answers the pointer). */
type Info = { caption: PixelLabel; value: PixelLabel; light: Graphics; def: InfoDef; hit: Rectangle; lit: boolean; spendable: boolean };

/** Two facts a row: proficiency and initiative, speed and spellcasting; the heal dice a row of their own (experience sits by the level). */
const INFO: readonly InfoDef[] = [
  { caption: text('sheet.info.proficiency'), value: (s) => formatModifier(s.proficiency), topic: proficiencyBonusTopic },
  { caption: text('sheet.info.initiative'), value: (s) => formatModifier(s.initiative), topic: initiativeTopic },
  { caption: text('sheet.info.speed'), value: (s) => text('sheet.info.speed_value', { value: s.speed }), topic: speedTopic },
  { caption: text('sheet.info.spell'), value: (s) => text('sheet.info.spell_value', { attack: formatModifier(s.spell.attack), dc: s.spell.dc }), topic: spellTopic },
  { caption: text('sheet.info.hit_dice'), value: (s) => text('sheet.info.hit_dice_value', { ...s.hitDice, die: s.heroClass.hitDie }), topic: hitDiceTopic, spendsHitDie: true, wide: true },
];

/**
 * The rest of the character sheet a player needs, under the Armor Class, hit points and damage (the level and experience
 * stand by the hero's name, ui/LevelBadge.ts): the proficiency bonus, initiative, speed, spell
 * attack and save DC, heal dice (their count gold on a faint light while there are some to spend: a click on it spends one),
 * then the six saving throws (the class's two trained ones in gold) lined up under the abilities. Each fact's value (not its
 * caption) lights up under the pointer and shows what it means.
 */
export class SheetInfoPanel {
  readonly view = new Container();
  /** How tall it is, for what comes under it. */
  readonly height: number;
  private readonly infos: Info[] = [];
  private readonly saves: PixelLabel[] = [];
  private readonly savesHit: Rectangle;

  /** `columns`: where each ability's column is centred (the saving throws line up under them). */
  constructor(x: number, y: number, w: number, columns: readonly number[]) {
    const top = y;
    const half = Math.floor(w / 2);
    // Laid two to a row, left then right; a wide one starts a row of its own and fills it.
    let column = 0;
    let row = 0;
    for (const def of INFO) {
      if (def.wide && column > 0) {
        column = 0;
        row++;
      }
      const lx = x + column * half;
      const ly = top + LINE_H * row;
      this.infos.push(this.addInfo(def, lx, ly));
      column = def.wide ? 2 : column + 1;
      if (column < 2) continue;
      column = 0;
      row++;
    }
    const savesY = top + LINE_H * (row + (column > 0 ? 1 : 0));
    const caption = new PixelLabel(text('sheet.info.saves'), { color: THEME.muted, shadow: true });
    caption.position.set(x, savesY);
    this.view.addChild(caption);
    for (const centre of columns) {
      const save = new PixelLabel('', { scale: SAVE_SCALE, align: 'center', shadow: true });
      save.position.set(centre, savesY + LINE_H);
      this.saves.push(save);
      this.view.addChild(save);
    }
    this.height = savesY + 2 * LINE_H - y;
    this.savesHit = new Rectangle(x, savesY, w, 2 * LINE_H);
  }

  /** A fact's caption, and its value after it on a light shown while the pointer is on it. */
  private addInfo(def: InfoDef, x: number, y: number): Info {
    const caption = new PixelLabel(def.caption, { color: THEME.text, shadow: true });
    caption.position.set(x, y);
    const value = new PixelLabel('', { color: THEME.text, shadow: true });
    value.position.set(Math.round(x + caption.textWidth + VALUE_GAP), y);
    const light = new Graphics();
    light.visible = false;
    this.view.addChild(light, caption, value);
    return { caption, value, light, def, hit: new Rectangle(), lit: false, spendable: false };
  }

  set(sheet: CharacterSheet): void {
    for (const info of this.infos) this.setInfo(info, sheet);
    STAT_NAMES.forEach((stat, i) => {
      const save = sheet.saves[stat];
      this.saves[i].text = text('sheet.info.save', { stat: statShort(stat), bonus: formatModifier(save.bonus) });
      this.saves[i].fill = save.proficient ? THEME.title : THEME.muted;
    });
  }

  /** A fact's value for this hero, its light sized to it; the heal dice gold on a faint light while some are left to spend. */
  private setInfo(info: Info, sheet: CharacterSheet): void {
    const value = info.def.value(sheet);
    const spendable = !!info.def.spendsHitDie && sheet.hitDice.left > 0;
    if (value === info.value.text && spendable === info.spendable) return;
    info.value.text = value;
    info.spendable = spendable;
    info.value.fill = spendable ? THEME.title : THEME.text;
    this.drawLight(info);
  }

  private drawLight(info: Info): void {
    const strength = info.lit ? 1 : SPENDABLE_LIGHT;
    info.hit.copyFrom(drawValueLight(info.light, info.value.x, info.value.y, info.value.textWidth, strength));
    info.light.visible = info.lit || info.spendable;
  }

  /** The value under the point (in the panel's parent's space) lights up; the others go back (null: none). */
  light(at: { x: number; y: number } | null): void {
    for (const info of this.infos) {
      const lit = !!at && info.hit.contains(at.x, at.y);
      if (lit === info.lit) continue;
      info.lit = lit;
      this.drawLight(info);
    }
  }

  /** Whether the point is on the heal dice's count, which a click spends. */
  hitDiceAt(x: number, y: number): boolean {
    return this.infos.some((info) => info.def.spendsHitDie && info.hit.contains(x, y));
  }

  /** The tooltip of the fact whose value is under the point, if any. */
  topicAt(x: number, y: number, sheet: CharacterSheet): TipTopic | null {
    for (const info of this.infos) if (info.hit.contains(x, y)) return info.def.topic(sheet);
    return this.savesHit.contains(x, y) ? savesTopic(sheet) : null;
  }
}

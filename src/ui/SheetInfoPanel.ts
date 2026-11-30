import { Container, Rectangle } from 'pixi.js';
import { STAT_NAMES } from '../world';
import { text } from '../core/texts';
import type { CharacterSheet } from '../rules/CharacterSheet';
import { formatModifier } from '../rules/Dice';
import { statShort } from '../entities/Items';
import { heroName } from '../rules/Names';
import type { TipTopic } from './InfoTooltip';
import { experienceTopic, hitDiceTopic, initiativeTopic, proficiencyBonusTopic, savesTopic, speedTopic, spellTopic } from './SheetTopics';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';

/** Each line this tall: the font's 8 pixels and room round them, so the rows read apart. */
const LINE_H = 12;
/** The saving throws' values are drawn this much smaller than plain text, under their abilities' columns. */
const SAVE_SCALE = 0.75;
const HIT_PAD = 1;
/**
 * The top row: the experience at its left; at its right the class and the level (in gold, the same size as the rest), this
 * far apart. The row is this tall, and the facts start this far under it.
 */
const LEVEL_GAP = 4;
const LEVEL_ROW_H = 12;
const ROW_GAP = 3;

function experienceLine(s: CharacterSheet): string {
  const { xp, next } = s.experience;
  return next === null ? text('sheet.info.xp_max', { xp }) : text('sheet.info.xp', { xp, next });
}

/**
 * One fact on the sheet: what it reads for this hero, its tooltip, whether a click spends a hit die, and whether it takes a
 * whole row (a long line, the heal dice "12/12 d10", would run into the next column).
 */
type InfoDef = { line: (s: CharacterSheet) => string; topic: (s: CharacterSheet) => TipTopic; spendsHitDie?: true; wide?: true };
type Info = { label: PixelLabel; def: InfoDef; hit: Rectangle };

/** Two facts a row: proficiency and initiative, speed and spellcasting; the heal dice a row of their own (experience sits by the level). */
const INFO: readonly InfoDef[] = [
  { line: (s) => text('sheet.info.proficiency', { value: formatModifier(s.proficiency) }), topic: proficiencyBonusTopic },
  { line: (s) => text('sheet.info.initiative', { value: formatModifier(s.initiative) }), topic: initiativeTopic },
  { line: (s) => text('sheet.info.speed', { value: s.speed }), topic: speedTopic },
  { line: (s) => text('sheet.info.spell', { attack: formatModifier(s.spell.attack), dc: s.spell.dc }), topic: spellTopic },
  { line: (s) => text('sheet.info.hit_dice', { ...s.hitDice, die: s.heroClass.hitDie }), topic: hitDiceTopic, spendsHitDie: true, wide: true },
];

/**
 * The rest of the character sheet a player needs, under the Armor Class, hit points and damage: a row with their
 * experience on the left and who the hero is and their level on the right, the proficiency bonus, initiative, speed, spell
 * attack and save DC, heal dice (gold while there are some to spend: a click spends one), then the six saving
 * throws (the class's two trained ones in gold) lined up under the abilities. Each shows what it means under
 * the pointer.
 */
export class SheetInfoPanel {
  readonly view = new Container();
  /** How tall it is, for what comes under it. */
  readonly height: number;
  private readonly header = new PixelLabel('', { color: THEME.text, align: 'right', shadow: true });
  private readonly level = new PixelLabel('', { color: THEME.title, align: 'right', shadow: true });
  private readonly xp = new PixelLabel('', { color: THEME.title, shadow: true });
  /** The level row, which tells about experience under the pointer. */
  private readonly levelHit: Rectangle;
  private readonly infos: Info[] = [];
  private readonly saves: PixelLabel[] = [];
  private readonly savesHit: Rectangle;

  /** `columns`: where each ability's column is centred (the saving throws line up under them). */
  constructor(x: number, y: number, w: number, columns: readonly number[]) {
    this.xp.position.set(x, y);
    this.level.position.set(x + w, y);
    this.header.position.set(x + w, y);
    this.levelHit = new Rectangle(x - HIT_PAD, y - HIT_PAD, w, LEVEL_ROW_H);
    this.view.addChild(this.header, this.level, this.xp);
    const top = y + LEVEL_ROW_H + ROW_GAP;
    const half = Math.floor(w / 2);
    // Laid two to a row, left then right; a wide one starts a row of its own and fills it.
    let column = 0;
    let row = 0;
    for (const def of INFO) {
      if (def.wide && column > 0) {
        column = 0;
        row++;
      }
      const label = new PixelLabel('', { color: THEME.text, shadow: true });
      const lx = x + column * half;
      const ly = top + LINE_H * row;
      label.position.set(lx, ly);
      this.view.addChild(label);
      this.infos.push({ label, def, hit: new Rectangle(lx - HIT_PAD, ly - HIT_PAD, def.wide ? w : half, LINE_H) });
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

  set(sheet: CharacterSheet): void {
    this.header.text = text('sheet.info.header', { hero: heroName(sheet.heroClass.id) });
    this.level.text = text('sheet.info.level', { level: sheet.level });
    this.xp.text = experienceLine(sheet);
    this.header.x = this.level.x - this.level.textWidth - LEVEL_GAP;
    for (const info of this.infos) {
      info.label.text = info.def.line(sheet);
      info.label.fill = info.def.spendsHitDie && sheet.hitDice.left > 0 ? THEME.title : THEME.text;
    }
    STAT_NAMES.forEach((stat, i) => {
      const save = sheet.saves[stat];
      this.saves[i].text = text('sheet.info.save', { stat: statShort(stat), bonus: formatModifier(save.bonus) });
      this.saves[i].fill = save.proficient ? THEME.title : THEME.muted;
    });
  }

  /** Whether the point is on the hit dice, which a click spends. */
  hitDiceAt(x: number, y: number): boolean {
    return this.infos.some((info) => info.def.spendsHitDie && info.hit.contains(x, y));
  }

  /** The tooltip of the fact under the point, if any. */
  topicAt(x: number, y: number, sheet: CharacterSheet): TipTopic | null {
    if (this.levelHit.contains(x, y)) return experienceTopic(sheet);
    for (const info of this.infos) if (info.hit.contains(x, y)) return info.def.topic(sheet);
    return this.savesHit.contains(x, y) ? savesTopic(sheet) : null;
  }
}

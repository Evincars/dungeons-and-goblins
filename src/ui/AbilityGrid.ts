import { Container, Graphics, Rectangle } from 'pixi.js';
import { STAT_NAMES } from '../world';
import type { StatName } from '../world';
import { statShort } from '../entities/Items';
import { keyAbilities } from '../rules/CharacterSheet';
import type { CharacterSheet } from '../rules/CharacterSheet';
import { formatModifier } from '../rules/Dice';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';
import { drawOrnateWell } from './OrnateFrame';

/**
 * Each cell: this tall, this far from the next; its name band (the name this far down it), the small score under it, the
 * modifier large below, with room above and below each so a key ability's gold rim never crowds them.
 */
export const ABILITY_CELL_H = 46;
const CELL_GAP = 3;
const NAME_H = 13;
const NAME_Y = 3;
const SCORE_SCALE = 0.75;
const SCORE_Y = 16;
const MODIFIER_SCALE = 1.5;
const MODIFIER_Y = 28;
/** The name band's dark and the hairline of dark gilt under it, inset this far from the sides. */
const BAND = 0x1a1511;
const BAND_LINE = 0x6e5530;
const BAND_LINE_INSET = 3;
/** The class's key abilities (rules/CharacterSheet.ts keyAbilities) are rimmed in gold (1 px, as every cell), their name band lit. */
const KEY_BAND = 0x4a3a18;

type Cell = { stat: StatName; hit: Rectangle; score: PixelLabel; modifier: PixelLabel; centre: number; key: Graphics };

/**
 * The six abilities side by side, as on a character sheet: in each cell the ability's short name on top, its
 * score small under it, and its modifier — what every roll adds, the number that matters — large below. The
 * abilities the hero's class leans on (its primary ability, and the one it casts spells with) are framed in gold.
 */
export class AbilityGrid {
  readonly view = new Container();
  private readonly cells: Cell[] = [];

  constructor(x: number, y: number, w: number) {
    const cellW = Math.floor((w - CELL_GAP * (STAT_NAMES.length - 1)) / STAT_NAMES.length);
    STAT_NAMES.forEach((stat, i) => this.addCell(stat, Math.round(x + i * (cellW + CELL_GAP)), y, cellW));
  }

  private addCell(stat: StatName, x: number, y: number, w: number): void {
    // A black well with one even 1 px rim, the name band over it with a hairline of gilt under it.
    const frame = drawOrnateWell(new Graphics(), x, y, w, ABILITY_CELL_H)
      .rect(x + 1, y + 1, w - 2, NAME_H - 1).fill({ color: BAND })
      .rect(x + BAND_LINE_INSET, y + NAME_H, w - 2 * BAND_LINE_INSET, 1).fill({ color: BAND_LINE });
    const key = new Graphics()
      .rect(x + 1, y + 1, w - 2, NAME_H - 1).fill({ color: KEY_BAND })
      .rect(x + BAND_LINE_INSET, y + NAME_H, w - 2 * BAND_LINE_INSET, 1).fill({ color: THEME.title })
      .rect(x, y, w, ABILITY_CELL_H).stroke({ color: THEME.title, width: 1, alignment: 1 });
    key.visible = false;
    const centre = Math.round(x + w / 2);
    const name = new PixelLabel(statShort(stat), { color: THEME.title, align: 'center', shadow: true });
    name.position.set(centre, y + NAME_Y);
    const score = new PixelLabel('', { color: THEME.muted, scale: SCORE_SCALE, align: 'center', shadow: true });
    score.position.set(centre, y + SCORE_Y);
    const modifier = new PixelLabel('', { color: THEME.text, scale: MODIFIER_SCALE, align: 'center', shadow: true });
    modifier.position.set(centre, y + MODIFIER_Y);
    this.view.addChild(frame, key, name, score, modifier);
    this.cells.push({ stat, hit: new Rectangle(x, y, w, ABILITY_CELL_H), score, modifier, centre, key });
  }

  set(sheet: CharacterSheet): void {
    const keys = keyAbilities(sheet);
    for (const cell of this.cells) {
      cell.key.visible = keys.has(cell.stat);
      cell.score.text = String(sheet.scores[cell.stat]);
      cell.modifier.text = formatModifier(sheet.modifiers[cell.stat]);
    }
  }

  /** The ability whose cell is under the point, if any. */
  statAt(x: number, y: number): StatName | null {
    for (const cell of this.cells) if (cell.hit.contains(x, y)) return cell.stat;
    return null;
  }

  /** Where each ability's column is centred, so rows under the grid (saving throws) line up with it. */
  columnCentres(): readonly number[] {
    return this.cells.map((cell) => cell.centre);
  }
}

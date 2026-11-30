import { Container, Graphics, Rectangle } from 'pixi.js';
import { text } from '../core/texts';
import type { CharacterSheet } from '../rules/CharacterSheet';
import { LEVEL_THRESHOLDS } from '../game/Progress';
import { heroName } from '../rules/Names';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';

/**
 * Beside the hero's name over the inventory: their level on a gilt diamond, and beside it their class over a bar of how far
 * they are from the next level (full and gold at the level cap). The experience itself is told in its tooltip (the
 * inventory asks `hit`).
 */

/** The diamond: this far from its middle to each point; it stands this far to the right of the name. */
const DIAMOND_R = 9;
const NAME_GAP = 10;
/** The class's name and the bar to the right of the diamond: this far from it, the bar this wide and tall, this far under the name. */
const TEXT_GAP = 5;
const BAR_W = 84;
const BAR_H = 4;
const BAR_TOP = 11;
/** The gilt and the diamond's fill (as the HUD's level button), and the bar's well and fill. */
const GILT = 0xa8864e;
const GILT_LIGHT = 0xe0c07a;
const GILT_DARK = 0x6e5530;
const DIAMOND_FILL = 0x1c1824;
const BAR_WELL = 0x0f0d0c;
const BAR_FILL = 0xd8a840;
const BAR_SHINE = 0xffe79a;

export class LevelBadge {
  readonly view = new Container();
  /** The badge's area (in the inventory's design space), which shows the experience tooltip. */
  readonly hit = new Rectangle();
  private readonly diamond = new Graphics();
  private readonly level = new PixelLabel('', { color: THEME.text, align: 'center', outline: true });
  private readonly heroClass = new PixelLabel('', { color: THEME.title, shadow: true });
  private readonly bar = new Graphics();

  constructor() {
    const r = DIAMOND_R;
    this.diamond
      .poly([0, -r - 1, r + 1, 0, 0, r + 1, -r - 1, 0]).fill({ color: GILT_DARK })
      .poly([0, -r, r, 0, 0, r, -r, 0]).fill({ color: GILT })
      .poly([0, -r, r, 0, -r, 0]).fill({ color: GILT_LIGHT, alpha: 0.35 })
      .poly([0, -r + 2, r - 2, 0, 0, r - 2, -r + 2, 0]).fill({ color: DIAMOND_FILL });
    this.level.position.set(0, -4);
    this.view.addChild(this.diamond, this.level, this.heroClass, this.bar);
  }

  /** Lays the badge beside the name, whose left edge is `x`, top `y`, `w` wide and `h` tall. */
  place(x: number, y: number, w: number, h: number): void {
    const cx = Math.round(x + w + NAME_GAP + DIAMOND_R);
    const cy = Math.round(y + h / 2);
    this.diamond.position.set(cx, cy);
    this.level.position.set(cx, cy - 4);
    const tx = cx + DIAMOND_R + TEXT_GAP;
    const top = cy - Math.round((BAR_TOP + BAR_H) / 2);
    this.heroClass.position.set(tx, top);
    this.bar.position.set(tx, top + BAR_TOP);
    this.hit.x = cx - DIAMOND_R;
    this.hit.y = top;
    this.hit.width = tx + BAR_W - this.hit.x;
    this.hit.height = BAR_TOP + BAR_H;
  }

  set(sheet: CharacterSheet): void {
    this.level.text = String(sheet.level);
    this.heroClass.text = text('sheet.badge.class', { hero: heroName(sheet.heroClass.id), level: sheet.level });
    const { xp, next } = sheet.experience;
    const from = LEVEL_THRESHOLDS[sheet.level - 1] ?? 0;
    const share = next === null ? 1 : Math.max(0, Math.min(1, (xp - from) / Math.max(1, next - from)));
    const fill = Math.round((BAR_W - 2) * share);
    const g = this.bar.clear();
    g.rect(0, 0, BAR_W, BAR_H).fill({ color: BAR_WELL }).stroke({ color: GILT_DARK, width: 1, alignment: 1 });
    if (fill <= 0) return;
    g.rect(1, 1, fill, BAR_H - 2).fill({ color: BAR_FILL }).rect(1, 1, fill, 1).fill({ color: BAR_SHINE, alpha: 0.6 });
  }
}

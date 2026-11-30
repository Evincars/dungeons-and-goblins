import { Container, Graphics, Rectangle } from 'pixi.js';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';
import { ORNATE_RIM, drawOrnateWell } from './OrnateFrame';

/** The field's caption this far down it, a hairline of its accent this far under the caption (inset this far from the sides). */
const CAPTION_Y = 4;
const ACCENT_Y = 14;
const ACCENT_INSET = 4;
const ACCENT_ALPHA = 0.7;
const GLYPH_H = 8;

/** What the character sheet shows in a field: where it answers the pointer, and its value. */
export type SheetValue = { readonly view: Container; readonly hit: Rectangle; set(value: string): void };

/**
 * A read-only field of the character sheet (hit points, damage): a black well with one even 1 px rim, its short name at the
 * top in the field's accent colour over a hairline of it, and its value underneath in the accent.
 */
export class SheetField implements SheetValue {
  readonly view = new Container();
  /** The area that shows the field's tooltip. */
  readonly hit: Rectangle;
  private readonly value: PixelLabel;

  constructor(caption: string, x: number, y: number, w: number, h: number, accent: number) {
    this.hit = new Rectangle(x, y, w, h);
    const frame = drawOrnateWell(new Graphics(), 0, 0, w, h)
      .rect(ACCENT_INSET, ACCENT_Y, w - 2 * ACCENT_INSET, 1).fill({ color: accent, alpha: ACCENT_ALPHA });
    const label = new PixelLabel(caption, { color: accent, align: 'center', shadow: true });
    label.position.set(Math.round(w / 2), CAPTION_Y);
    this.value = new PixelLabel('', { color: THEME.text, align: 'center', shadow: true });
    this.value.position.set(Math.round(w / 2), Math.round(ACCENT_Y + 1 + (h - ACCENT_Y - 1 - GLYPH_H) / 2));
    this.view.addChild(frame, label, this.value);
    this.view.position.set(x, y);
  }

  set(value: string): void {
    this.value.text = value;
  }
}

/**
 * The shield the Armor Class stands on: a heater shield drawn in pixels, flat across the top with its corners clipped, its
 * sides straight down for this share of its height and then curving in to the point; outlined in light, a hairline of the
 * accent inside it, its caption small at the top and its value large in the middle.
 */
const SHIELD_SIDES = 0.5;
const SHIELD_CLIP = 2;
const SHIELD_INSET = 3;
const SHIELD_OUTLINE = 0xe2dac8;
const SHIELD_CAPTION_Y = 5;
const SHIELD_VALUE_SCALE = 1.5;
const SHIELD_VALUE_Y = 15;

/** The shield's outline inset by `d` from its box `w` × `h`, as a path. */
function shieldPath(g: Graphics, w: number, h: number, d: number): Graphics {
  const left = d;
  const right = w - d;
  const top = d;
  const point = h - d;
  const shoulder = top + (h - 2 * d) * SHIELD_SIDES;
  const clip = SHIELD_CLIP;
  return g.moveTo(left + clip, top).lineTo(right - clip, top).lineTo(right, top + clip).lineTo(right, shoulder)
    .quadraticCurveTo(right, point - (h - shoulder) * 0.25, w / 2, point)
    .quadraticCurveTo(left, point - (h - shoulder) * 0.25, left, shoulder)
    .lineTo(left, top + clip).closePath();
}

export class ShieldField implements SheetValue {
  readonly view = new Container();
  readonly hit: Rectangle;
  private readonly value: PixelLabel;

  constructor(caption: string, x: number, y: number, w: number, h: number, accent: number) {
    this.hit = new Rectangle(x, y, w, h);
    const art = new Graphics();
    shieldPath(art, w, h, 0).fill({ color: 0x000000, alpha: 0.9 }).stroke({ color: ORNATE_RIM, width: 1, alignment: 1 });
    shieldPath(art, w, h, 1).stroke({ color: SHIELD_OUTLINE, width: 1, alignment: 1 });
    shieldPath(art, w, h, SHIELD_INSET).stroke({ color: accent, alpha: ACCENT_ALPHA, width: 1, alignment: 1 });
    const label = new PixelLabel(caption, { color: accent, align: 'center', shadow: true });
    label.position.set(Math.round(w / 2), SHIELD_CAPTION_Y);
    this.value = new PixelLabel('', { color: THEME.text, scale: SHIELD_VALUE_SCALE, align: 'center', shadow: true });
    this.value.position.set(Math.round(w / 2), SHIELD_VALUE_Y);
    this.view.addChild(art, label, this.value);
    this.view.position.set(x, y);
  }

  set(value: string): void {
    this.value.text = value;
  }
}

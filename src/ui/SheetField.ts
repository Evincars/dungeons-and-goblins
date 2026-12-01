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

/** What the character sheet shows in a field: where it answers the pointer, its value, and a faint light while pointed at. */
export type SheetValue = { readonly view: Container; readonly hit: Rectangle; set(value: string): void; light(on: boolean): void };

/** Under the pointer a field's value lies on a faint gold light, this far round it. */
const LIGHT = { color: 0xe8c66a, alpha: 0.16, edge: 0.35, padX: 4, padY: 2, radius: 2 };

/**
 * A read-only field of the character sheet (hit points, damage): a black well with no rim, its short name at the
 * top in the field's accent colour over a hairline of it, and its value underneath in the accent.
 */
export class SheetField implements SheetValue {
  readonly view = new Container();
  /** The area that shows the field's tooltip. */
  readonly hit: Rectangle;
  private readonly value: PixelLabel;
  private readonly glow = new Graphics();
  private lit = false;

  constructor(caption: string, x: number, y: number, w: number, h: number, accent: number) {
    this.hit = new Rectangle(x, y, w, h);
    this.glow.visible = false;
    const frame = drawOrnateWell(new Graphics(), 0, 0, w, h, null)
      .rect(ACCENT_INSET, ACCENT_Y, w - 2 * ACCENT_INSET, 1).fill({ color: accent, alpha: ACCENT_ALPHA });
    const label = new PixelLabel(caption, { color: accent, align: 'center', shadow: true });
    label.position.set(Math.round(w / 2), CAPTION_Y);
    this.value = new PixelLabel('', { color: THEME.text, align: 'center', shadow: true });
    this.value.position.set(Math.round(w / 2), Math.round(ACCENT_Y + 1 + (h - ACCENT_Y - 1 - GLYPH_H) / 2));
    this.view.addChild(frame, this.glow, label, this.value);
    this.view.position.set(x, y);
  }

  set(value: string): void {
    if (value === this.value.text) return;
    this.value.text = value;
    this.drawGlow();
  }

  /** The light behind the value, sized to it. */
  private drawGlow(): void {
    const { color, alpha, edge, padX, padY, radius } = LIGHT;
    const w = this.value.textWidth + 2 * padX;
    this.glow.clear().roundRect(Math.round(this.value.x - w / 2), this.value.y - padY, Math.round(w), GLYPH_H + 2 * padY, radius)
      .fill({ color, alpha }).stroke({ color, alpha: edge, width: 1, alignment: 1 });
  }

  light(on: boolean): void {
    if (on === this.lit) return;
    this.lit = on;
    this.glow.visible = on;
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
  private readonly glow = new Graphics();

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
    this.glow.visible = false;
    shieldPath(this.glow, w, h, SHIELD_INSET + 1).fill({ color: LIGHT.color, alpha: LIGHT.alpha });
    this.view.addChild(art, this.glow, label, this.value);
    this.view.position.set(x, y);
  }

  set(value: string): void {
    this.value.text = value;
  }

  light(on: boolean): void {
    this.glow.visible = on;
  }
}

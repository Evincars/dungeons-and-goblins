import { Container, Sprite } from 'pixi.js';
import type { Texture } from 'pixi.js';
import { frameTexture } from '../render/Sheets';
import { getTexture } from '../assets/Textures';
import { context2d, createCanvas, imageOf } from '../render/canvas';
import { forEachTile } from '../level/Grid';

export type PixelTextAlign = 'left' | 'center' | 'right';

const FONT = 'font_default';
const GLYPH = 8;
const SPACE_WIDTH = 4;
const GLYPH_GAP = 1;
const LINE_HEIGHT = 9;
/** The font sheet is 16 glyphs wide and covers character codes 0–255. */
const FONT_COLS = 16;
const GLYPH_COUNT = 256;

type Ink = { left: number; width: number };
let inkCache: Ink[] | null = null;

/** Columns of the 8×8 glyph at (cx, cy) in the font image that have any paint in them. */
function measureGlyph(data: Uint8ClampedArray, width: number, cx: number, cy: number): Ink {
  let min = GLYPH;
  let max = -1;
  forEachTile(0, 0, GLYPH - 1, GLYPH - 1, (x, y) => {
    if (data[((cy + y) * width + cx + x) * 4 + 3] === 0) return;
    min = Math.min(min, x);
    max = Math.max(max, x);
  });
  return max < 0 ? { left: 0, width: SPACE_WIDTH - GLYPH_GAP } : { left: min, width: max - min + 1 };
}

/** Measures the painted columns of every glyph so text can be set proportionally. */
function glyphInk(): Ink[] {
  if (inkCache) return inkCache;

  const tex = getTexture(FONT);
  const image = imageOf(tex);
  if (!image || tex.width === 0) return new Array<Ink>(GLYPH_COUNT).fill({ left: 0, width: 5 });

  const canvas = createCanvas(tex.source.pixelWidth, tex.source.pixelHeight);
  const ctx = context2d(canvas, { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

  const ink: Ink[] = [];
  for (let code = 0; code < GLYPH_COUNT; code++) {
    ink.push(measureGlyph(data, canvas.width, (code % FONT_COLS) * GLYPH, Math.floor(code / FONT_COLS) * GLYPH));
  }
  inkCache = ink;
  return ink;
}

/** Punctuation outside the font sheet, drawn as its closest plain equivalent. */
const SUBSTITUTES: Record<string, string> = { '\u2014': '-', '\u2013': '-', '\u2019': "'", '\u2018': "'", '\u2026': '.', '\u2192': '\u001a' };
/** The font's right arrow (code 26, as in the old code page), drawn for '→'. */
const ARROW_CODE = 26;

function codeOf(ch: string): number {
  const code = (SUBSTITUTES[ch] ?? ch).charCodeAt(0);
  return (code >= 32 || code === ARROW_CODE) && code < 256 ? code : 63;
}

/** How wide a line of text is drawn at this scale, without drawing it (for wrapping text to a width). */
export function measureText(line: string, scale = 1): number {
  const ink = glyphInk();
  let w = 0;
  for (const ch of line) w += ch === ' ' ? SPACE_WIDTH : ink[codeOf(ch)].width + GLYPH_GAP;
  return Math.max(0, w - GLYPH_GAP) * scale;
}

export type PixelLabelOptions = {
  color?: number;
  scale?: number;
  align?: PixelTextAlign;
  /** Dark offset copy behind each glyph, so text stays legible over busy art. */
  shadow?: boolean;
  /** Dark halo on all four sides, for text drawn over the game world. */
  outline?: boolean;
  /** How far apart the lines of a text of several lines stand (before scaling; the font's own spacing by default). */
  lineHeight?: number;
};

/** Bitmap text drawn from the original's 8x8 font sheet, always on whole pixels. */
export class PixelLabel extends Container {
  private content = '';
  private color: number;
  private readonly scaleFactor: number;
  private readonly align: PixelTextAlign;
  private readonly shadow: boolean;
  private readonly outline: boolean;
  private readonly lineHeight: number;
  private widthPx = 0;
  private heightPx = 0;
  private built = false;

  constructor(text: string, opts: PixelLabelOptions = {}) {
    super();
    this.color = opts.color ?? 0xffffff;
    this.scaleFactor = opts.scale ?? 1;
    this.align = opts.align ?? 'left';
    this.shadow = opts.shadow ?? false;
    this.outline = opts.outline ?? false;
    this.lineHeight = opts.lineHeight ?? LINE_HEIGHT;
    this.text = text;
  }

  get text(): string {
    return this.content;
  }

  set text(value: string) {
    if (this.built && value === this.content) return;
    this.content = value;
    this.rebuild();
  }

  get fill(): number {
    return this.color;
  }

  set fill(color: number) {
    if (color === this.color) return;
    this.color = color;
    this.rebuild();
  }

  /** Pixel size of the laid-out text. */
  get textWidth(): number {
    return this.widthPx;
  }

  get textHeight(): number {
    return this.heightPx;
  }


  private rebuild(): void {
    this.built = true;
    for (const child of this.removeChildren()) child.destroy();

    const ink = glyphInk();
    const s = this.scaleFactor;
    const lines = this.content.split('\n');
    const widths = lines.map((l) => measureText(l, s));
    this.widthPx = Math.max(0, ...widths);
    this.heightPx = lines.length * this.lineHeight * s;

    const passes: Array<{ dx: number; dy: number; tint: number }> = [];
    if (this.outline) {
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        passes.push({ dx: dx * s, dy: dy * s, tint: 0x000000 });
      }
    } else if (this.shadow) {
      passes.push({ dx: s, dy: s, tint: 0x000000 });
    }
    passes.push({ dx: 0, dy: 0, tint: this.color });

    lines.forEach((line, row) => {
      let x =
        this.align === 'center' ? -Math.floor(widths[row] / 2)
        : this.align === 'right' ? -widths[row]
        : 0;
      const y = row * this.lineHeight * s;

      for (const ch of line) {
        if (ch === ' ') {
          x += SPACE_WIDTH * s;
          continue;
        }
        const code = codeOf(ch);
        const g = ink[code];
        const tex: Texture = frameTexture(FONT, code % 16, Math.floor(code / 16));
        for (const pass of passes) {
          const sprite = new Sprite(tex);
          sprite.tint = pass.tint;
          sprite.scale.set(s);
          sprite.x = x - g.left * s + pass.dx;
          sprite.y = y + pass.dy;
          this.addChild(sprite);
        }
        x += (g.width + GLYPH_GAP) * s;
      }
    });
  }
}

/** Menu and HUD text. Sizes up to 11 use the native 8px font; larger sizes double it. */
export function makeText(
  content: string,
  color = 0xffffff,
  size = 10,
  align: PixelTextAlign = 'left',
): PixelLabel {
  return new PixelLabel(content, { color, scale: size >= 12 ? 2 : 1, align, shadow: true });
}

export function makeTitle(content: string): PixelLabel {
  return new PixelLabel(content, { color: 0xffcc44, scale: 2, align: 'center', shadow: true });
}

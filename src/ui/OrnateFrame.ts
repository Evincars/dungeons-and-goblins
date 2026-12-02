import { Texture } from 'pixi.js';
import type { Graphics } from 'pixi.js';
import { context2d, createCanvas } from '../render/canvas';

/**
 * The inventory's ornate look (settings.inventoryLook, ui/InventoryOverlay.ts): the bag's panel drawn as pixel art in the manner
 * of a dark fantasy RPG's menus — a dark, grainy face darkening to its edges, a frame of carved dark wood bevelled in the
 * light from the upper left, a thin inner line with notched corners, gilded corner pieces with a gem and a curl of filigree
 * running from each along the frame, studs at the middle of each side and a crest on the top's middle — and its cells as
 * black wells in a bevelled brown rim. Everything is drawn a design pixel at a time and scaled up without smoothing, so it
 * stays as crisp as the bitmap font beside it.
 */

/** The palette: from the outline's near black through the wood's browns to the gilt's highlight. */
const OUTLINE = 0x0a0807;
const WOOD_DARK = 0x241c16;
const WOOD = 0x3d3127;
const WOOD_LIGHT = 0x6b5644;
const WOOD_SHINE = 0x8a7058;
const GILT_DARK = 0x6e5530;
const GILT = 0xa8864e;
const GILT_LIGHT = 0xe0c07a;
/**
 * The gems set in the frames: the inventory's rubies; the other panels' each their own (the hero's card emeralds, a
 * victory's amber), so each reads as its own piece.
 */
export const JEWELS = {
  ruby: { dark: 0x4a0a0a, mid: 0xa01c18, light: 0xff6a50 },
  emerald: { dark: 0x0a3a1c, mid: 0x1c8a48, light: 0x8af0a8 },
  amber: { dark: 0x5a3008, mid: 0xc07a18, light: 0xffd870 },
} as const;
export type Jewel = keyof typeof JEWELS;
/** The jewel the frame being drawn is set with. */
let jewel: (typeof JEWELS)[Jewel] = JEWELS.ruby;
const INNER_LINE = 0x3a2f26;
/** The face: its colour, how much the grain varies it, and how much darker it grows at its edges. */
const FACE_RGB = [24, 21, 19] as const;
const FACE_GRAIN = 5;
const FACE_VIGNETTE = 0.35;

/** The frame's band, in design pixels: its width, and how far in from it the thin inner line runs. */
export const ORNATE_BAND = 8;
const INNER_LINE_GAP = 3;
/** A corner piece's size, the curl of filigree reaching along the band from it, and a stud's half-size. */
const CORNER = 15;
const STUD = 3;
/** The crest on the top's middle: its half-width and how far it stands above the frame's top. */
const CREST_HALF = 12;
const CREST_RISE = 4;

/** A curl of gilt filigree lying along the band to the right of a corner piece ('#' gilt, '+' its light, '.' nothing). */
const FILIGREE = [
  '..##.......##...',
  '.#..#.....#..#..',
  '.#.+#..##.#.+#.#',
  '..#...#..#.#....',
  '...###....#.....',
];

/** A cell of the ornate bag: the well and its rim, in hex numbers for Pixi's Graphics. */
const CELL_WELL = 0x0f0d0c;
const CELL_WELL_ALPHA = 0.94;
const CELL_RIM_LIGHT = 0x5f4c3c;
const CELL_RIM_DARK = 0x1c1612;
const CELL_INNER = 0x2a221c;

type Ctx = CanvasRenderingContext2D;

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

function dot(ctx: Ctx, x: number, y: number, color: number, w = 1, h = 1): void {
  ctx.fillStyle = css(color);
  ctx.fillRect(x, y, w, h);
}

/** A small number from a pixel's place, the same every time (the face's grain). */
function grain(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

/** The face: dark, grainy, a shade darker towards its edges. */
function drawFace(ctx: Ctx, w: number, h: number): void {
  const image = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    const y = Math.floor(i / w);
    const edge = Math.max(Math.abs(x / w - 0.5), Math.abs(y / h - 0.5)) * 2;
    const shade = 1 - FACE_VIGNETTE * edge * edge + (grain(x, y) - 0.5) * FACE_GRAIN / FACE_RGB[0];
    image.data[i * 4] = FACE_RGB[0] * shade;
    image.data[i * 4 + 1] = FACE_RGB[1] * shade;
    image.data[i * 4 + 2] = FACE_RGB[2] * shade;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * The band of carved wood round the edge: outlined in near black, lit along its top and left and shaded along its bottom and
 * right (and the other way round on its inner edge, as a groove), with a carved line down its middle.
 */
function drawBand(ctx: Ctx, w: number, h: number): void {
  const b = ORNATE_BAND;
  dot(ctx, 0, 0, OUTLINE, w, b);
  dot(ctx, 0, h - b, OUTLINE, w, b);
  dot(ctx, 0, 0, OUTLINE, b, h);
  dot(ctx, w - b, 0, OUTLINE, b, h);
  // The wood, a pixel inside the outline all round.
  dot(ctx, 1, 1, WOOD, w - 2, b - 2);
  dot(ctx, 1, h - b + 1, WOOD, w - 2, b - 2);
  dot(ctx, 1, 1, WOOD, b - 2, h - 2);
  dot(ctx, w - b + 1, 1, WOOD, b - 2, h - 2);
  // Light on the outer top and left, shade on the outer bottom and right.
  dot(ctx, 1, 1, WOOD_LIGHT, w - 2, 1);
  dot(ctx, 1, 1, WOOD_LIGHT, 1, h - 2);
  dot(ctx, 1, h - 2, WOOD_DARK, w - 2, 1);
  dot(ctx, w - 2, 1, WOOD_DARK, 1, h - 2);
  // The inner edge the other way round: shaded where it meets the face along the top and left, lit along the bottom and right.
  dot(ctx, b - 2, b - 2, WOOD_DARK, w - 2 * b + 4, 1);
  dot(ctx, b - 2, b - 2, WOOD_DARK, 1, h - 2 * b + 4);
  dot(ctx, b - 2, h - b + 1, WOOD_LIGHT, w - 2 * b + 4, 1);
  dot(ctx, w - b + 1, b - 2, WOOD_LIGHT, 1, h - 2 * b + 4);
  // An inlay of dark gilt down the middle of the band, a groove of shade beside it.
  const mid = Math.floor(b / 2);
  dot(ctx, mid, mid, GILT_DARK, w - 2 * mid, 1);
  dot(ctx, mid, h - mid - 1, GILT_DARK, w - 2 * mid, 1);
  dot(ctx, mid, mid, GILT_DARK, 1, h - 2 * mid);
  dot(ctx, w - mid - 1, mid, GILT_DARK, 1, h - 2 * mid);
  dot(ctx, mid + 1, mid + 1, WOOD_DARK, w - 2 * mid - 2, 1);
  dot(ctx, mid + 1, mid + 1, WOOD_DARK, 1, h - 2 * mid - 2);
}

/** The thin line inside the band, with a notch of gilt at each corner. */
function drawInnerLine(ctx: Ctx, w: number, h: number): void {
  const at = ORNATE_BAND + INNER_LINE_GAP;
  dot(ctx, at, at, INNER_LINE, w - 2 * at, 1);
  dot(ctx, at, h - at - 1, INNER_LINE, w - 2 * at, 1);
  dot(ctx, at, at, INNER_LINE, 1, h - 2 * at);
  dot(ctx, w - at - 1, at, INNER_LINE, 1, h - 2 * at);
  for (const [x, y] of [[at, at], [w - at - 3, at], [at, h - at - 3], [w - at - 3, h - at - 3]]) {
    dot(ctx, x, y, GILT_DARK, 3, 3);
    dot(ctx, x + 1, y + 1, GILT_LIGHT);
  }
}

/** A gem cut as a diamond, `r` from its middle to each point: dark at its rim, fire inside, a spark on its upper left. */
function drawGem(ctx: Ctx, cx: number, cy: number, r: number): void {
  for (let dy = -r; dy <= r; dy++) {
    const half = r - Math.abs(dy);
    dot(ctx, cx - half, cy + dy, OUTLINE, 2 * half + 1, 1);
    if (half > 0) dot(ctx, cx - half + 1, cy + dy, dy < 0 ? jewel.mid : jewel.dark, 2 * half - 1, 1);
  }
  dot(ctx, cx, cy, jewel.light);
  dot(ctx, cx - 1, cy - 1, jewel.light);
}

/** A corner piece: a gilded plate, bevelled, a dark well inside it and a gem in its middle, a rivet in each corner of the well. */
function drawCornerPiece(ctx: Ctx, x: number, y: number): void {
  const s = CORNER;
  dot(ctx, x, y, OUTLINE, s, s);
  dot(ctx, x + 1, y + 1, GILT, s - 2, s - 2);
  dot(ctx, x + 1, y + 1, GILT_LIGHT, s - 2, 1);
  dot(ctx, x + 1, y + 1, GILT_LIGHT, 1, s - 2);
  dot(ctx, x + 1, y + s - 2, GILT_DARK, s - 2, 1);
  dot(ctx, x + s - 2, y + 1, GILT_DARK, 1, s - 2);
  dot(ctx, x + 3, y + 3, OUTLINE, s - 6, s - 6);
  dot(ctx, x + 4, y + 4, WOOD_DARK, s - 8, s - 8);
  for (const [rx, ry] of [[x + 4, y + 4], [x + s - 5, y + 4], [x + 4, y + s - 5], [x + s - 5, y + s - 5]]) dot(ctx, rx, ry, GILT_LIGHT);
  drawGem(ctx, x + Math.floor(s / 2), y + Math.floor(s / 2), 3);
}

/**
 * The curl of filigree from a corner along the band: `along` says which way it runs (+1 right or down, -1 left or up), `flat`
 * whether it lies along the top or bottom (else down a side, the pattern turned).
 */
function drawFiligree(ctx: Ctx, x: number, y: number, along: number, flat: boolean): void {
  FILIGREE.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const mark = row[c];
      if (mark === '.') continue;
      const color = mark === '+' ? GILT_LIGHT : GILT;
      if (flat) dot(ctx, x + along * c, y + r, color);
      else dot(ctx, x + r, y + along * c, color);
    }
  });
}

/** The four corners: a piece on each, a curl of filigree running from it along each band it meets. */
function drawCorners(ctx: Ctx, w: number, h: number): void {
  const s = CORNER;
  const fy = 1;
  for (const [x, y] of [[0, 0], [w - s, 0], [0, h - s], [w - s, h - s]]) drawCornerPiece(ctx, x, y);
  drawFiligree(ctx, s, fy, 1, true);
  drawFiligree(ctx, w - s - 1, fy, -1, true);
  drawFiligree(ctx, s, h - ORNATE_BAND + fy, 1, true);
  drawFiligree(ctx, w - s - 1, h - ORNATE_BAND + fy, -1, true);
  drawFiligree(ctx, fy, s, 1, false);
  drawFiligree(ctx, fy, h - s - 1, -1, false);
  drawFiligree(ctx, w - ORNATE_BAND + fy, s, 1, false);
  drawFiligree(ctx, w - ORNATE_BAND + fy, h - s - 1, -1, false);
}

/** A stud on the middle of a side: a gilt diamond on the band, outlined, lit on its upper left. */
function drawStud(ctx: Ctx, cx: number, cy: number): void {
  for (let dy = -STUD; dy <= STUD; dy++) {
    const half = STUD - Math.abs(dy);
    dot(ctx, cx - half, cy + dy, OUTLINE, 2 * half + 1, 1);
    if (half > 0) dot(ctx, cx - half + 1, cy + dy, dy <= 0 ? GILT_LIGHT : GILT_DARK, 2 * half - 1, 1);
  }
  dot(ctx, cx, cy, GILT);
}

/**
 * The crest on the top's middle: a gilded plate rising a little over the frame, its ends cut on the slant, a gem in its
 * middle and a spike of wood rising from each end.
 */
function drawCrest(ctx: Ctx, w: number): void {
  const cx = Math.floor(w / 2);
  const top = 0;
  const bottom = ORNATE_BAND + CREST_RISE;
  for (let y = top; y <= bottom; y++) {
    const slant = Math.max(0, y - (bottom - 3));
    const half = CREST_HALF - slant;
    dot(ctx, cx - half, y, OUTLINE, 2 * half + 1, 1);
    if (y > top && y < bottom) dot(ctx, cx - half + 1, y, y === top + 1 ? GILT_LIGHT : y === bottom - 1 ? GILT_DARK : GILT, 2 * half - 1, 1);
  }
  dot(ctx, cx - CREST_HALF + 3, top + 2, WOOD_SHINE, 2 * CREST_HALF - 5, 1);
  drawGem(ctx, cx, Math.floor((top + bottom) / 2), 4);
}

/** The whole panel at its size, made once and kept. */
const panels = new Map<string, Texture>();

/**
 * A panel's ornate face and frame, `w` by `h` design pixels; with its `crest` (the bag's), the crest reaches CREST_RISE above
 * its top, which is why the texture is then that much taller than the panel (draw it that much higher).
 */
export function ornatePanelTexture(w: number, h: number, crest = true, set: Jewel = 'ruby'): Texture {
  const key = `${w}x${h}${crest ? '' : ':plain'}:${set}`;
  const made = panels.get(key);
  if (made) return made;
  jewel = JEWELS[set];
  const rise = crest ? CREST_RISE : 0;
  const canvas = createCanvas(w, h + rise);
  const ctx = context2d(canvas);
  ctx.translate(0, rise);
  drawFace(ctx, w, h);
  drawBand(ctx, w, h);
  drawInnerLine(ctx, w, h);
  drawCorners(ctx, w, h);
  for (const [x, y] of [[Math.floor(w / 2), h - 4], [3, Math.floor(h / 2)], [w - 4, Math.floor(h / 2)]]) drawStud(ctx, x, y);
  ctx.translate(0, -rise);
  if (crest) drawCrest(ctx, w);
  jewel = JEWELS.ruby;
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  panels.set(key, texture);
  return texture;
}

/** How far above the panel's top the crest reaches (the texture's extra height). */
export const ORNATE_CREST_RISE = CREST_RISE;

/** A cell of the ornate bag: a black well in a rim lit on its top and left, shaded on its bottom and right, with a dark inner edge. */
export function drawOrnateCell(g: Graphics, x: number, y: number, w: number, h: number): void {
  g.rect(x, y, w, h).fill({ color: CELL_WELL, alpha: CELL_WELL_ALPHA })
    .rect(x, y, w, 1).fill({ color: CELL_RIM_LIGHT })
    .rect(x, y, 1, h).fill({ color: CELL_RIM_LIGHT })
    .rect(x, y + h - 1, w, 1).fill({ color: CELL_RIM_DARK })
    .rect(x + w - 1, y, 1, h).fill({ color: CELL_RIM_DARK })
    .rect(x + 1, y + 1, w - 2, 1).fill({ color: CELL_INNER })
    .rect(x + 1, y + 1, 1, h - 2).fill({ color: CELL_INNER });
}

/**
 * A well with one even rim of 1 px all round, no light or shade to either side: the quick bar's squares, the character
 * sheet's cells and fields in the ornate manner. `rim` defaults to the cells' warm brown.
 */
export const ORNATE_RIM = 0x5a4838;

export function drawOrnateWell(g: Graphics, x: number, y: number, w: number, h: number, rim: number | null = ORNATE_RIM, alpha = CELL_WELL_ALPHA): Graphics {
  g.rect(x, y, w, h).fill({ color: CELL_WELL, alpha });
  return rim === null ? g : g.stroke({ color: rim, width: 1, alignment: 1 });
}

/**
 * The plate the gold and weight stand on in the ornate look, made as the panel is (the same grainy face, the same carved
 * wood, a gilt inlay) at its small size: a band PLATE_BAND wide — the outline, the wood lit on its top and left and shaded on
 * its bottom and right, the gilt line, a groove of shade onto the face — and a small gilded square with a gem on each corner.
 */
const PLATE_BAND = 4;
const PLATE_CORNER = 5;

function drawPlateBand(ctx: Ctx, w: number, h: number): void {
  dot(ctx, 0, 0, OUTLINE, w, 1);
  dot(ctx, 0, h - 1, OUTLINE, w, 1);
  dot(ctx, 0, 0, OUTLINE, 1, h);
  dot(ctx, w - 1, 0, OUTLINE, 1, h);
  dot(ctx, 1, 1, WOOD_LIGHT, w - 2, 1);
  dot(ctx, 1, 1, WOOD_LIGHT, 1, h - 2);
  dot(ctx, 1, h - 2, WOOD_DARK, w - 2, 1);
  dot(ctx, w - 2, 1, WOOD_DARK, 1, h - 2);
  dot(ctx, 2, 2, GILT, w - 4, 1);
  dot(ctx, 2, 2, GILT, 1, h - 4);
  dot(ctx, 2, h - 3, GILT_DARK, w - 4, 1);
  dot(ctx, w - 3, 2, GILT_DARK, 1, h - 4);
  dot(ctx, 3, 3, WOOD_DARK, w - 6, 1);
  dot(ctx, 3, 3, WOOD_DARK, 1, h - 6);
}

/** A small gilded square on a corner of the plate, a gem in its middle. */
function drawPlateCorner(ctx: Ctx, x: number, y: number): void {
  const s = PLATE_CORNER;
  dot(ctx, x, y, OUTLINE, s, s);
  dot(ctx, x + 1, y + 1, GILT, s - 2, s - 2);
  dot(ctx, x + 1, y + 1, GILT_LIGHT, s - 2, 1);
  dot(ctx, x + 1, y + 1, GILT_LIGHT, 1, s - 2);
  dot(ctx, x + 2, y + 2, jewel.mid);
}

/** The plate `w` by `h` design pixels, made once for each size it is asked in and kept. */
export function ornatePlateTexture(w: number, h: number): Texture {
  const key = `plate:${w}x${h}`;
  const made = panels.get(key);
  if (made) return made;
  const canvas = createCanvas(w, h);
  const ctx = context2d(canvas);
  drawFace(ctx, w, h);
  drawPlateBand(ctx, w, h);
  const s = PLATE_CORNER;
  for (const [x, y] of [[0, 0], [w - s, 0], [0, h - s], [w - s, h - s]]) drawPlateCorner(ctx, x, y);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  panels.set(key, texture);
  return texture;
}

/** How far in from the plate's edge its contents keep. */
export const ORNATE_PLATE_INSET = PLATE_BAND + 3;

/**
 * The quick bar's frame (ui/QuickBar.ts, settings.quickBarFrame): the plate's grainy face and slim carved band round the row
 * of squares, a larger gilded corner piece with a gem on each corner, and a clasp — a gilt plate with a gem — on the middle
 * of its top and bottom. Made for each width the bar is asked in (it follows how many squares show) and kept.
 */
const BAR_CORNER = 9;
const CLASP_HALF = 6;
const CLASP_H = 5;

function drawBarCorner(ctx: Ctx, x: number, y: number): void {
  const s = BAR_CORNER;
  dot(ctx, x, y, OUTLINE, s, s);
  dot(ctx, x + 1, y + 1, GILT, s - 2, s - 2);
  dot(ctx, x + 1, y + 1, GILT_LIGHT, s - 2, 1);
  dot(ctx, x + 1, y + 1, GILT_LIGHT, 1, s - 2);
  dot(ctx, x + 1, y + s - 2, GILT_DARK, s - 2, 1);
  dot(ctx, x + s - 2, y + 1, GILT_DARK, 1, s - 2);
  drawGem(ctx, x + Math.floor(s / 2), y + Math.floor(s / 2), 2);
}

function drawClasp(ctx: Ctx, cx: number, y: number): void {
  dot(ctx, cx - CLASP_HALF, y, OUTLINE, 2 * CLASP_HALF + 1, CLASP_H);
  dot(ctx, cx - CLASP_HALF + 1, y + 1, GILT, 2 * CLASP_HALF - 1, CLASP_H - 2);
  dot(ctx, cx - CLASP_HALF + 1, y + 1, GILT_LIGHT, 2 * CLASP_HALF - 1, 1);
  drawGem(ctx, cx, y + Math.floor(CLASP_H / 2), 1);
}

/** The quick bar's frame, `w` by `h` (the squares and ORNATE_BAR_PAD round them). */
export function ornateBarTexture(w: number, h: number): Texture {
  const key = `bar:${w}x${h}`;
  const made = panels.get(key);
  if (made) return made;
  const canvas = createCanvas(w, h);
  const ctx = context2d(canvas);
  drawFace(ctx, w, h);
  drawPlateBand(ctx, w, h);
  const s = BAR_CORNER;
  for (const [x, y] of [[0, 0], [w - s, 0], [0, h - s], [w - s, h - s]]) drawBarCorner(ctx, x, y);
  const cx = Math.floor(w / 2);
  drawClasp(ctx, cx, 0);
  drawClasp(ctx, cx, h - CLASP_H);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  panels.set(key, texture);
  return texture;
}

/** How far the quick bar's frame reaches round its squares; and the gold its inner edge glows in while the bar waits for a square. */
export const ORNATE_BAR_PAD = PLATE_BAND + 3;
export const ORNATE_GLOW = GILT_LIGHT;

/**
 * Dividers in the frame's gilt: a hairline of dark gilt with a groove of shade beside it, a small gilt diamond at each end
 * and a larger one with a gem in the middle; DIVIDER_END keeps the line clear of the ends' diamonds.
 */
const DIVIDER_END = 3;
const DIVIDER_KNOT = 4;

/** A gilt diamond reaching `r` from its middle at (cx, cy), outlined, lit on its upper half; a gem in it when `gem`. */
function gildedDiamond(g: Graphics, cx: number, cy: number, r: number, gem: boolean): void {
  g.poly([cx, cy - r - 1, cx + r + 1, cy, cx, cy + r + 1, cx - r - 1, cy]).fill({ color: OUTLINE });
  g.poly([cx, cy - r, cx + r, cy, cx - r, cy]).fill({ color: GILT_LIGHT });
  g.poly([cx - r, cy, cx + r, cy, cx, cy + r]).fill({ color: GILT_DARK });
  if (gem) g.poly([cx, cy - r + 2, cx + r - 2, cy, cx, cy + r - 2, cx - r + 2, cy]).fill({ color: JEWELS.ruby.mid });
}

/** An upright divider at x from `top` to `bottom`. */
export function drawOrnateDivider(g: Graphics, x: number, top: number, bottom: number): Graphics {
  g.rect(x, top + DIVIDER_END, 1, bottom - top - 2 * DIVIDER_END).fill({ color: GILT_DARK })
    .rect(x + 1, top + DIVIDER_END, 1, bottom - top - 2 * DIVIDER_END).fill({ color: OUTLINE, alpha: 0.6 });
  gildedDiamond(g, x, top + DIVIDER_END - 1, 2, false);
  gildedDiamond(g, x, bottom - DIVIDER_END + 1, 2, false);
  gildedDiamond(g, x, Math.round((top + bottom) / 2), DIVIDER_KNOT, true);
  return g;
}

/** A level rule across from x, `w` long, at y: the same hairline and groove, a small diamond at each end and in the middle. */
export function drawOrnateRule(g: Graphics, x: number, y: number, w: number): Graphics {
  g.rect(x + DIVIDER_END, y, w - 2 * DIVIDER_END, 1).fill({ color: GILT_DARK })
    .rect(x + DIVIDER_END, y + 1, w - 2 * DIVIDER_END, 1).fill({ color: OUTLINE, alpha: 0.6 });
  gildedDiamond(g, x + DIVIDER_END - 1, y, 1, false);
  gildedDiamond(g, x + w - DIVIDER_END, y, 1, false);
  gildedDiamond(g, Math.round(x + w / 2), y, 2, false);
  return g;
}

/** The search box in the ornate look: a black well in the frame's wood. */
export const ORNATE_INPUT = { face: 0x0f0d0c, rim: WOOD_LIGHT };

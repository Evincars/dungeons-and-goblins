import type { Graphics } from 'pixi.js';

/**
 * The mark of something switched on or waiting for the player (a passive switched on in the Skills tab, the level button
 * while a choice waits): its outline in gold that breathes softly, with a short bright comet running round it — so many
 * beads in its tail, this far apart and this big, moving this many px an update; the outline's alpha swings between
 * EDGE_ALPHA ± PULSE over one lap of the comet.
 */
export const COMET_SPEED = 0.5;
const BEADS = 6;
const BEAD_GAP = 1.5;
const BEAD_SIZE = 2;
const EDGE = 0xd9a441;
const HEAD = 0xfff0c0;
const EDGE_ALPHA = 0.75;
const PULSE = 0.2;

/** The length of the closed outline through `corners` (x, y pairs). */
function perimeter(corners: number[]): number {
  let length = 0;
  const n = corners.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    length += Math.hypot(corners[2 * j] - corners[2 * i], corners[2 * j + 1] - corners[2 * i + 1]);
  }
  return length;
}

/** One bead `t` px along the outline from its first corner, `alpha` bright. */
function drawBead(g: Graphics, corners: number[], t: number, alpha: number): void {
  const n = corners.length / 2;
  let left = t;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = corners[2 * j] - corners[2 * i];
    const dy = corners[2 * j + 1] - corners[2 * i + 1];
    const side = Math.hypot(dx, dy);
    if (left > side && i < n - 1) {
      left -= side;
      continue;
    }
    const along = side > 0 ? Math.min(1, left / side) : 0;
    const x = corners[2 * i] + dx * along;
    const y = corners[2 * i + 1] + dy * along;
    g.rect(x - BEAD_SIZE / 2, y - BEAD_SIZE / 2, BEAD_SIZE, BEAD_SIZE).fill({ color: HEAD, alpha });
    return;
  }
}

/**
 * Draws the breathing gold outline through `corners` (x, y pairs, a closed polygon) and the comet `travelled` px round it
 * (any number: it laps). Allocates nothing but the drawing itself, so it can run every update.
 */
export function drawComet(g: Graphics, corners: number[], travelled: number): void {
  const length = perimeter(corners);
  if (length <= 0) return;
  const head = travelled % length;
  const pulse = EDGE_ALPHA + PULSE * Math.sin((head / length) * Math.PI * 2);
  g.poly(corners).stroke({ color: EDGE, alpha: pulse, width: 1, alignment: 1 });
  // The comet's head is brightest, its tail fading out behind it.
  for (let i = 0; i < BEADS; i++) drawBead(g, corners, (head - i * BEAD_GAP + length) % length, 1 - i / BEADS);
}

/**
 * The point the camera centres on. Walking, it is the hero's own place, every frame, so the view never lags behind a step;
 * but when the hero is suddenly far from it (Misty Step, Dimension Door, an Arcane Gate, a shove — anything that moves them
 * further in one frame than GLIDE_FROM), the view glides there instead of jumping: each frame it closes GLIDE_SHARE of what is
 * left, and never less than MIN_STEP (faster than anyone runs, so it catches a hero still moving), until it is within one such
 * step of the hero and follows them exactly again.
 */
const GLIDE_FROM = 48;
const GLIDE_SHARE = 0.14;
const MIN_STEP = 6;

export class CameraGlide {
  x = 0;
  y = 0;
  private placed = false;
  private gliding = false;

  /** The view's next centre, following (x, y): there at once, or gliding there after a jump. */
  follow(x: number, y: number): void {
    const dx = x - this.x;
    const dy = y - this.y;
    const far = Math.hypot(dx, dy);
    if (!this.placed || (!this.gliding && far <= GLIDE_FROM) || (this.gliding && far <= MIN_STEP)) {
      this.snap(x, y);
      return;
    }
    this.gliding = true;
    const step = Math.max(far * GLIDE_SHARE, MIN_STEP) / far;
    this.x += dx * step;
    this.y += dy * step;
  }

  /** Straight to (x, y), with no glide (a level's start). */
  snap(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.placed = true;
    this.gliding = false;
  }
}

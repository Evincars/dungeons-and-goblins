import { Texture } from 'pixi.js';
import { world } from '../world';
import type { Entity, InventoryItem } from '../world';
import { setTexture } from '../assets/Textures';
import { context2d, createCanvas } from '../render/canvas';

/**
 * A fallen hero's backpack (game/Fallen.ts): it lies where they fell holding everything they carried and wore and their gold,
 * framed by the corner brackets like anything else to use; using it opens the inventory beside it
 * (systems/BackpackSystem.ts), where the others take what they want. It goes once it is empty.
 */

/** The backpack's picture, drawn a pixel at a time at load: a leather pack with its flap strapped down by a gilt buckle. */
export const BACKPACK_ART = 'backpack';
const PIXELS = [
  '.....oooo.....',
  '....o....o....',
  '..oooooooooo..',
  '.oLLLLLLLLLLo.',
  '.oLllllllllLo.',
  '.oLllllllllLo.',
  '.oossssggssso.',
  '.oDDDDDggDDDo.',
  '.oDdddddddddo.',
  '.oDdddddddddo.',
  '.oDddddddddxo.',
  '.oDdddddddxxo.',
  '..oddddddddo..',
  '...oooooooo...',
];
const COLOURS: Readonly<Record<string, string>> = {
  o: '#1a120c', L: '#a8744a', l: '#7a5030', s: '#3a2616', g: '#e0b850', D: '#8a5c36', d: '#5e3c22', x: '#45291a',
};
/** Drawn this big (px) on the floor, a little over it, as items lying there are. */
const BACKPACK_FIT = 18;
const BACKPACK_LIFT = 4;

/** Paints the backpack's picture once, at load. */
export function buildBackpackArt(): void {
  const canvas = createCanvas(PIXELS[0].length, PIXELS.length);
  const ctx = context2d(canvas);
  PIXELS.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const colour = COLOURS[row[x]];
      if (!colour) continue;
      ctx.fillStyle = colour;
      ctx.fillRect(x, y, 1, 1);
    }
  });
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  setTexture(BACKPACK_ART, texture);
}

/** The backpack of the fallen hero `owner` at (x, y), holding these items and this much gold. */
export function createBackpack(x: number, y: number, owner: string, items: InventoryItem[], gold: number): Entity {
  return world.add({
    position: { x, y },
    backpack: { owner, items: items.map((item) => structuredClone(item)), gold },
    visual: { sheet: BACKPACK_ART, fit: BACKPACK_FIT },
    yOffset: BACKPACK_LIFT,
  });
}

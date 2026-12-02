import { Container, Graphics, Rectangle, Sprite } from 'pixi.js';
import type { InventoryItem, ItemType } from '../world';
import { text } from '../core/texts';
import { itemIcon } from '../entities/Items';
import { lazyTexture, onArtLoaded } from '../assets/LazyArt';
import { bagView } from '../game/BagView';
import type { InventoryLook } from '../game/Settings';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';
import { drawOrnateCell } from './OrnateFrame';

/**
 * A grid of items as the inventory's bag shows them, for any list of items that is not the hero's own bag (a fallen
 * companion's backpack, ui/LootPage.ts): the bag's filters over it (BAG_FILTERS, shared with ui/InventoryOverlay.ts), its
 * cells drawn in the inventory's look, each item's picture fitted to its cell, scrolled a row at a time by the wheel; the
 * page that holds it asks which item lies under a point (`indexAt`).
 */

export type BagFilter = { label: string; types: readonly ItemType[] | null };

/** The bag's filters: every kind, or weapons, armour, shields, or the rest. */
export const BAG_FILTERS: readonly BagFilter[] = [
  { label: text('inventory.filter.all'), types: null },
  { label: text('inventory.filter.weapons'), types: ['weapon'] },
  { label: text('inventory.filter.armour'), types: ['helmet', 'armor', 'boots'] },
  { label: text('inventory.filter.shields'), types: ['shield'] },
  { label: text('inventory.filter.other'), types: ['ring', 'medal', 'consumable', 'scroll'] },
];

/** The filters' row: this tall, the words this far apart; the cells this far apart, a picture this far in from its cell's edge. */
const FILTER_H = 12;
const FILTER_GAP = 8;
const CELL_GAP = 1;
const ICON_PAD = 3;
/** A stack's count stands in a cell's bottom right corner, its foot this far up from the cell's. */
const STACK_LIFT = 9;
/** The classic look's cells: a lighter well than the art, faintly edged. */
const CELL_FILL = 0x564c42;
const CELL_FILL_ALPHA = 0.9;
const CELL_EDGE = 0xb4a488;
const CELL_EDGE_ALPHA = 0.3;

type Cell = { frame: Graphics; icon: Sprite; box: Rectangle; stack: PixelLabel };

export class ItemGrid {
  readonly view = new Container();
  private readonly cells: Cell[] = [];
  private readonly filterLabels: PixelLabel[] = [];
  private readonly cols: number;
  private filter = 0;
  /** The first row shown (scrolled), and which item each cell shows (an index into the list, -1: none). */
  private row = 0;
  private readonly order: number[] = [];
  private readonly shownAt: number[] = [];
  private items: readonly InventoryItem[] = [];
  private shownLength = -1;
  private look: InventoryLook | null = null;
  private dirty = true;
  private readonly stopListening: () => void;

  /** Laid out in `area` (the page's design pixels): the filters' row on top, `cols` cells across under it. */
  constructor(area: Rectangle, cols: number) {
    this.cols = cols;
    this.buildFilters(area);
    const size = Math.floor((area.width - (cols - 1) * CELL_GAP) / cols);
    const top = area.y + FILTER_H + CELL_GAP;
    const rows = Math.max(1, Math.floor((area.y + area.height - top + CELL_GAP) / (size + CELL_GAP)));
    for (let i = 0; i < rows * cols; i++) {
      const x = area.x + (i % cols) * (size + CELL_GAP);
      const y = top + Math.floor(i / cols) * (size + CELL_GAP);
      const frame = new Graphics();
      const icon = new Sprite();
      icon.anchor.set(0.5);
      icon.position.set(x + size / 2, y + size / 2);
      const stack = new PixelLabel('', { color: THEME.text, align: 'right', outline: true });
      stack.position.set(x + size - 2, y + size - STACK_LIFT);
      this.view.addChild(frame, icon, stack);
      this.cells.push({ frame, icon, box: new Rectangle(x, y, size, size), stack });
      this.shownAt.push(-1);
    }
    // A picture loaded after it was asked for: drawn again.
    this.stopListening = onArtLoaded(() => { this.dirty = true; });
  }

  private buildFilters(area: Rectangle): void {
    let x = area.x;
    BAG_FILTERS.forEach((filter, i) => {
      const label = new PixelLabel(filter.label, { color: THEME.muted, shadow: true });
      label.position.set(Math.round(x), Math.round(area.y + 1));
      label.eventMode = 'static';
      label.cursor = 'pointer';
      label.hitArea = new Rectangle(-1, -1, label.textWidth + 2, FILTER_H);
      label.on('pointertap', () => this.setFilter(i));
      this.filterLabels.push(label);
      this.view.addChild(label);
      x += label.textWidth + FILTER_GAP;
    });
    this.setFilter(0);
  }

  private setFilter(index: number): void {
    this.filter = index;
    this.row = 0;
    this.filterLabels.forEach((label, i) => { label.fill = i === index ? THEME.title : THEME.muted; });
    this.dirty = true;
  }

  /** Shows these items in this look (drawn again only when they, the look, the filter or the scroll changed). */
  set(items: readonly InventoryItem[], look: InventoryLook): void {
    if (!this.dirty && items === this.items && items.length === this.shownLength && look === this.look) return;
    this.items = items;
    this.shownLength = items.length;
    this.look = look;
    this.dirty = false;
    bagView(items, items.length, { types: BAG_FILTERS[this.filter].types, search: '', sort: 'none', trained: () => true }, this.order);
    const maxRow = Math.max(0, Math.ceil(this.order.length / this.cols) - this.cells.length / this.cols);
    this.row = Math.min(this.row, maxRow);
    this.cells.forEach((cell, i) => this.drawCell(cell, i));
  }

  private drawCell(cell: Cell, i: number): void {
    const index = this.order[this.row * this.cols + i] ?? -1;
    const item = index >= 0 ? this.items[index] : undefined;
    this.shownAt[i] = item ? index : -1;
    const { x, y, width, height } = cell.box;
    const g = cell.frame.clear();
    if (this.look === 'ornate') drawOrnateCell(g, x, y, width, height);
    else g.rect(x, y, width, height).fill({ color: CELL_FILL, alpha: CELL_FILL_ALPHA }).stroke({ color: CELL_EDGE, alpha: CELL_EDGE_ALPHA, width: 1, alignment: 1 });
    cell.icon.visible = !!item;
    cell.stack.text = item && (item.count ?? 1) > 1 ? String(item.count) : '';
    if (!item) return;
    cell.icon.texture = lazyTexture(itemIcon(item));
    const room = width - 2 * ICON_PAD;
    cell.icon.scale.set(Math.min(room / Math.max(1, cell.icon.texture.width), room / Math.max(1, cell.icon.texture.height)));
  }

  /** The index (in the list given to `set`) of the item in the cell under a point, or -1. */
  indexAt(x: number, y: number): number {
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i].box.contains(x, y)) return this.shownAt[i];
    return -1;
  }

  /** The cell under a point (for the tooltip's place), or null. */
  cellAt(x: number, y: number): Rectangle | null {
    for (const cell of this.cells) if (cell.box.contains(x, y)) return cell.box;
    return null;
  }

  /** The wheel scrolls a row at a time. */
  scroll(rows: number): void {
    this.row = Math.max(0, this.row + rows);
    this.dirty = true;
  }

  destroy(): void {
    this.stopListening();
  }
}

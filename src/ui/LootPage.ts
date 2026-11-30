import { Container, Graphics, Rectangle, Sprite } from 'pixi.js';
import type { FederatedPointerEvent } from 'pixi.js';
import type { Entity, InventoryItem } from '../world';
import { text } from '../core/texts';
import type { InventoryLook } from '../game/Settings';
import { frameTexture } from '../render/Sheets';
import { ItemGrid } from './ItemGrid';
import { PixelLabel } from './PixelText';
import { THEME } from './Theme';
import { ORNATE_RIM, drawOrnateWell } from './OrnateFrame';

/**
 * A fallen companion's backpack, open beside the hero's own bag in the inventory (in place of the character pages): whose
 * it is, its gold, a Take all button, and its items in an ItemGrid with the bag's filters. The inventory turns the
 * player's clicks on it into takes (a double click, Ctrl and a click, or the menu's Take; Space takes all).
 */

/** The heading's row: this tall; the Take all button this big; the hint under the grid this far up from the page's foot. */
const HEAD_H = 18;
const BUTTON_W = 64;
const BUTTON_H = 14;
const HINT_H = 12;
const GRID_COLS = 7;
const GAP = 4;
/** The gold beside the heading: the coin the heroes pick up, then the sum. */
const COIN = { sheet: 'pickup_coin_gold_small_8', frame: 1 };
const COIN_GAP = 3;
const BUTTON_HOVER = 0x3a2e22;

export class LootPage {
  readonly view = new Container();
  readonly grid: ItemGrid;
  /** Called when Take all is pressed. */
  onTakeAll: () => void = () => undefined;
  private readonly title = new PixelLabel('', { color: THEME.title, shadow: true });
  private readonly gold = new PixelLabel('', { color: 0xffcc00, shadow: true });
  private readonly coin = new Sprite();
  private readonly button = new Container();
  private readonly buttonFace = new Graphics();
  private readonly buttonBox: Rectangle;

  constructor(area: Rectangle) {
    this.title.position.set(area.x, area.y + 3);
    const bx = area.x + area.width - BUTTON_W;
    this.buttonBox = new Rectangle(bx, area.y, BUTTON_W, BUTTON_H);
    this.buildButton();
    const gridArea = new Rectangle(area.x, area.y + HEAD_H + GAP, area.width, area.height - HEAD_H - GAP - HINT_H - GAP);
    this.grid = new ItemGrid(gridArea, GRID_COLS);
    const hint = new PixelLabel(text('loot.hint'), { color: THEME.muted, shadow: true, scale: 0.75 });
    hint.position.set(area.x, area.y + area.height - HINT_H + 2);
    this.view.addChild(this.title, this.coin, this.gold, this.button, this.grid.view, hint);
    this.view.visible = false;
  }

  /** Take all: a small well with its word, lit under the pointer. */
  private buildButton(): void {
    const box = this.buttonBox;
    const word = new PixelLabel(text('loot.take_all'), { color: THEME.buttonText, align: 'center', shadow: true });
    word.position.set(box.x + box.width / 2, box.y + Math.round((box.height - 8) / 2));
    this.button.addChild(this.buttonFace, word);
    this.button.eventMode = 'static';
    this.button.cursor = 'pointer';
    this.button.hitArea = box;
    this.drawButton(false);
    this.button.on('pointerover', () => this.drawButton(true));
    this.button.on('pointerout', () => this.drawButton(false));
    this.button.on('pointertap', (e: FederatedPointerEvent) => {
      e.stopPropagation();
      this.onTakeAll();
    });
  }

  private drawButton(hover: boolean): void {
    const { x, y, width, height } = this.buttonBox;
    const g = this.buttonFace.clear();
    drawOrnateWell(g, x, y, width, height, hover ? THEME.title : ORNATE_RIM);
    if (hover) g.rect(x + 1, y + 1, width - 2, height - 2).fill({ color: BUTTON_HOVER, alpha: 0.6 });
  }

  /** Shows the backpack: its owner, gold and items, in the inventory's look. */
  set(bag: Entity, look: InventoryLook): void {
    const pack = bag.backpack;
    if (!pack) return;
    this.title.text = text('loot.title', { owner: pack.owner });
    this.coin.visible = this.gold.visible = pack.gold > 0;
    this.coin.texture = frameTexture(COIN.sheet, COIN.frame, 0);
    this.coin.position.set(this.title.x + this.title.textWidth + 2 * GAP, this.title.y);
    this.gold.text = String(pack.gold);
    this.gold.position.set(this.coin.x + this.coin.width + COIN_GAP, this.title.y);
    this.grid.set(pack.items, look);
  }

  /** The item of the open backpack under a point, if any, and its index there. */
  itemAt(bag: Entity, x: number, y: number): { item: InventoryItem; index: number } | null {
    const index = this.grid.indexAt(x, y);
    const item = index >= 0 ? bag.backpack?.items[index] : undefined;
    return item ? { item, index } : null;
  }

  destroy(): void {
    this.grid.destroy();
  }
}

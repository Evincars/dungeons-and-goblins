import { Container, Sprite } from 'pixi.js';
import { GAME_WIDTH, GAME_HEIGHT, LAYOUT_LEFT, LAYOUT_WIDTH } from '../render/Camera';
import type { Scene, SceneManager } from '../game/SceneManager';
import { PixelButton } from '../ui/PixelButton';
import { makeText, makeTitle } from '../ui/PixelText';
import { menuBackdrop } from '../ui/MenuBackdrop';
import { ORNATE_BAND, ornatePanelTexture } from '../ui/OrnateFrame';
import { wrapLines } from '../ui/InfoTooltip';
import { text } from '../core/texts';
import { sound } from '../audio/SoundPlayer';

/** The tips, in the order they are told (texts.json `help.<id>.title` and `help.<id>.text`). */
export const HELP_TIPS = [
  'dice', 'quick_bar', 'spells', 'potions', 'safe_gate', 'exit_gate', 'fallen', 'rests', 'concentration', 'alt',
  'trader', 'weight', 'saving', 'hud',
] as const;
type Tip = (typeof HELP_TIPS)[number];

const TITLE_Y = 22;
/** The panel the tips stand in: the 4:3 layout's width, from under the title to above the buttons. */
const PANEL = { x: LAYOUT_LEFT + 12, y: 46, w: LAYOUT_WIDTH - 24, h: 286 };
/** The text stands this far inside the panel's carved band. */
const INSET = ORNATE_BAND + 10;
const TEXT_W = PANEL.w - INSET * 2;
const LINE_H = 10;
/** A tip's title stands over its text, and tips stand this far apart. */
const TITLE_GAP = 12;
const TIP_GAP = 8;
const TITLE_COLOR = 0xffcc66;
const BODY_COLOR = 0xd8d0c0;
const PAGE_COLOR = 0x9a8a72;
const BTN_W = 90;
const BTN_H = 20;
const BTN_Y = GAME_HEIGHT - 32;

/** One tip laid out: its title and its text broken to the panel's width. */
type Laid = { tip: Tip; lines: string[]; height: number };

/** Breaks the tips into pages, each as many whole tips as the panel holds. */
export function pageTips(heightOf: (tip: Tip) => number, room: number): Tip[][] {
  const pages: Tip[][] = [[]];
  let used = 0;
  for (const tip of HELP_TIPS) {
    const h = heightOf(tip);
    const page = pages[pages.length - 1];
    if (page.length > 0 && used + h > room) {
      pages.push([tip]);
      used = h;
      continue;
    }
    page.push(tip);
    used += h;
  }
  return pages;
}

/** Tips for new heroes from the title menu: how the quick bar, the dice, the safe rooms and the rest of the dungeon work. */
export class HelpScene implements Scene {
  readonly container = new Container();
  private readonly page = new Container();
  private readonly pages: Tip[][];
  private readonly laid = new Map<Tip, Laid>();
  private readonly counter = makeText('', PAGE_COLOR, 8, 'center');
  private readonly prev = new PixelButton(text('help.prev'), BTN_W, BTN_H);
  private readonly next = new PixelButton(text('help.next'), BTN_W, BTN_H);
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private shown = 0;

  constructor(manager: SceneManager) {
    sound.playLocal('open_menu');
    this.container.addChild(menuBackdrop());
    const title = makeTitle(text('help.title'));
    title.position.set(GAME_WIDTH / 2, TITLE_Y);
    const frame = new Sprite(ornatePanelTexture(PANEL.w, PANEL.h, false, 'amber'));
    frame.position.set(PANEL.x, PANEL.y);
    this.page.position.set(PANEL.x + INSET, PANEL.y + INSET);
    this.counter.position.set(GAME_WIDTH / 2, PANEL.y + PANEL.h - INSET);
    this.container.addChild(title, frame, this.page, this.counter);

    for (const tip of HELP_TIPS) this.laid.set(tip, layTip(tip));
    this.pages = pageTips((tip) => this.laid.get(tip)?.height ?? 0, PANEL.h - INSET * 2 - LINE_H * 2);
    this.addButtons(manager);
    this.onKeyDown = (e) => {
      if (e.code === 'ArrowLeft') this.turn(-1);
      if (e.code === 'ArrowRight') this.turn(1);
    };
    window.addEventListener('keydown', this.onKeyDown);
    this.show(0);
  }

  private addButtons(manager: SceneManager): void {
    const back = new PixelButton(text('help.back'), BTN_W, BTN_H);
    back.position.set(Math.floor((GAME_WIDTH - BTN_W) / 2), BTN_Y);
    back.onPress = () => manager.back('title');
    this.prev.position.set(back.x - BTN_W - 8, BTN_Y);
    this.prev.onPress = () => this.turn(-1);
    this.next.position.set(back.x + BTN_W + 8, BTN_Y);
    this.next.onPress = () => this.turn(1);
    this.container.addChild(this.prev, back, this.next);
  }

  private turn(by: number): void {
    const to = Math.max(0, Math.min(this.pages.length - 1, this.shown + by));
    if (to !== this.shown) this.show(to);
  }

  /** Draws page `index`: each tip's title in gold over its text. */
  private show(index: number): void {
    this.shown = index;
    for (const child of this.page.removeChildren()) child.destroy({ children: true });
    let y = 0;
    for (const tip of this.pages[index] ?? []) {
      const laid = this.laid.get(tip);
      if (!laid) continue;
      this.page.addChild(placed(makeText(text(`help.${tip}.title`), TITLE_COLOR, 8, 'left'), y));
      laid.lines.forEach((line, i) => this.page.addChild(placed(makeText(line, BODY_COLOR, 8, 'left'), y + TITLE_GAP + i * LINE_H)));
      y += laid.height;
    }
    this.counter.text = text('help.page', { page: index + 1, pages: this.pages.length });
    this.prev.setEnabled(index > 0);
    this.next.setEnabled(index < this.pages.length - 1);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.container.destroy({ children: true });
  }
}

function layTip(tip: Tip): Laid {
  const lines = wrapLines(text(`help.${tip}.text`), TEXT_W);
  return { tip, lines, height: TITLE_GAP + lines.length * LINE_H + TIP_GAP };
}

function placed<T extends Container>(view: T, y: number): T {
  view.y = y;
  return view;
}

import { Container, Graphics, Rectangle, Sprite } from 'pixi.js';
import { GAME_WIDTH, GAME_HEIGHT, LAYOUT_LEFT, LAYOUT_WIDTH } from '../render/Camera';
import { ORNATE_BAND, ORNATE_INPUT, ornatePanelTexture } from './OrnateFrame';
import { PixelButton } from './PixelButton';
import { PixelLabel, makeText } from './PixelText';
import { TextBox } from './TextBox';
import { savedWhen, themeName } from './SaveLabels';
import { text } from '../core/texts';
import { report, reportRejection } from '../core/errors';
import { MAX_SAVES, deleteSave, listSaves, readSave } from '../game/SaveStore';
import type { SaveEntry } from '../game/SaveStore';
import { SAVE_NAME_MAX, cleanSaveName } from '../game/SaveGame';
import type { SaveFile } from '../game/SaveGame';
import { sound } from '../audio/SoundPlayer';

/** The dialog over the pause menu: the 4:3 layout's middle, as tall as the screen allows. */
const PANEL = { x: LAYOUT_LEFT + 56, y: 26, w: LAYOUT_WIDTH - 112, h: 332 };
const INSET = ORNATE_BAND + 10;
const INNER_W = PANEL.w - INSET * 2;
const TITLE_Y = PANEL.y + INSET;
const NAME_Y = TITLE_Y + 18;
const NAME_H = 18;
/** The list: one row for a new save and one for each save kept (MAX_SAVES at most), each this tall. */
const LIST_Y = NAME_Y + NAME_H + 8;
const ROW_H = 15;
const LIST_H = (MAX_SAVES + 1) * ROW_H;
const STATUS_Y = LIST_Y + LIST_H + 5;
const BTN_Y = STATUS_Y + 14;
const BTN_W = 68;
const BTN_H = 20;
const BTN_GAP = 6;
const DIM_ALPHA = 0.55;
const ROW_FILL = 0x16110e;
const ROW_PICKED = 0x5a4224;
const ROW_HOVER = 0x2c221a;
const NAME_COLOR = 0xffdd88;
const NEW_COLOR = 0x9be08a;
const INFO_COLOR = 0xb8a888;
const ERROR_COLOR = 0xff8888;
const OK_COLOR = 0x9be08a;
const SMALL = 0.75;
/** Two clicks on one row this close together (ms) load it. */
const DOUBLE_CLICK_MS = 350;

/** What the dialog asks of the game: to save under a name (over a save, or anew), and to take a save up. */
export type SaveDialogActions = {
  save: (name: string, replace?: string) => Promise<boolean>;
  /** Takes a save up (alone only: undefined when hosting, where the party would be left behind). */
  load?: (save: SaveFile) => void;
};

/**
 * The pause menu's Save game: a box for the save's name over the list of saves the browser keeps (newest first, with a
 * row for a new one at the top). A click picks a save — its name comes into the box, and Save writes over it —, a
 * double click (or Load) takes it up, Delete (pressed twice) forgets it.
 */
export class SaveDialog {
  readonly container = new Container();
  private readonly rows = new Container();
  private readonly status: PixelLabel;
  private readonly name: TextBox;
  private readonly saveButton = new PixelButton(text('save.dialog.save'), BTN_W, BTN_H);
  private readonly loadButton = new PixelButton(text('save.dialog.load'), BTN_W, BTN_H);
  private readonly deleteButton = new PixelButton(text('save.delete'), BTN_W, BTN_H);
  private saves: SaveEntry[] = [];
  /** The save picked (null: a new one). */
  private picked: string | null = null;
  private doomed = false;
  private busy = false;
  private lastClick = { id: '', at: 0 };

  constructor(canvas: HTMLCanvasElement, private readonly actions: SaveDialogActions) {
    this.container.visible = false;
    this.container.eventMode = 'static';
    const dim = new Graphics().rect(0, 0, GAME_WIDTH, GAME_HEIGHT).fill({ color: 0x000000, alpha: DIM_ALPHA });
    dim.eventMode = 'static';
    const frame = new Sprite(ornatePanelTexture(PANEL.w, PANEL.h, false, 'amber'));
    frame.position.set(PANEL.x, PANEL.y);
    const title = makeText(text('save.dialog.title'), NAME_COLOR, 8, 'center');
    title.position.set(GAME_WIDTH / 2, TITLE_Y);
    this.name = new TextBox(canvas, { x: PANEL.x + INSET, y: NAME_Y, w: INNER_W, h: NAME_H }, {
      ariaLabel: text('save.dialog.name'), placeholder: text('save.dialog.name'), maxLength: SAVE_NAME_MAX,
    });
    this.name.restyle(ORNATE_INPUT.face, ORNATE_INPUT.rim);
    this.name.visible = false;
    this.status = makeText('', INFO_COLOR, 8, 'center');
    this.status.position.set(GAME_WIDTH / 2, STATUS_Y);
    this.container.addChild(dim, frame, title, this.name.view, this.rows, this.status);
    this.addButtons();
  }

  get open(): boolean {
    return this.container.visible;
  }

  show(): void {
    this.container.visible = true;
    this.name.visible = true;
    this.picked = null;
    this.name.value = '';
    this.say('');
    this.reload();
    // Ready to type the save's name at once.
    this.name.element.focus();
    sound.playLocal('dialog');
  }

  hide(): void {
    this.container.visible = false;
    this.name.visible = false;
    this.name.element.blur();
  }

  private addButtons(): void {
    const close = new PixelButton(text('save.dialog.close'), BTN_W, BTN_H);
    const buttons = [this.saveButton, this.loadButton, this.deleteButton, close];
    const total = buttons.length * BTN_W + (buttons.length - 1) * BTN_GAP;
    buttons.forEach((button, i) => button.position.set(Math.round((GAME_WIDTH - total) / 2) + i * (BTN_W + BTN_GAP), BTN_Y));
    this.saveButton.onPress = () => this.save();
    this.loadButton.onPress = () => this.load();
    this.deleteButton.onPress = () => this.forget();
    close.onPress = () => this.hide();
    this.container.addChild(...buttons);
  }

  private reload(): void {
    this.saves = listSaves();
    if (this.picked && !this.saves.some((entry) => entry.id === this.picked)) this.picked = null;
    this.doomed = false;
    this.showRows();
  }

  private say(message: string, color = INFO_COLOR): void {
    this.status.text = message;
    this.status.fill = color;
  }

  private showRows(): void {
    for (const child of this.rows.removeChildren()) child.destroy({ children: true });
    this.rows.addChild(this.row(null, LIST_Y));
    this.saves.forEach((entry, i) => this.rows.addChild(this.row(entry, LIST_Y + (i + 1) * ROW_H)));
    const picked = this.picked !== null;
    this.saveButton.setText(picked ? text('save.dialog.overwrite') : text('save.dialog.save'));
    this.loadButton.setEnabled(picked && this.actions.load !== undefined);
    this.deleteButton.setEnabled(picked);
    this.deleteButton.setText(this.doomed ? text('save.delete_sure') : text('save.delete'));
  }

  /** One row: a save's name on the left, its depth, dungeon and time on the right (or "New save" for `entry` null). */
  private row(entry: SaveEntry | null, y: number): Container {
    const row = new Container();
    const id = entry?.id ?? null;
    const back = new Graphics();
    const paint = (hover: boolean): void => {
      const fill = this.picked === id ? ROW_PICKED : hover ? ROW_HOVER : ROW_FILL;
      back.clear().rect(PANEL.x + INSET, y, INNER_W, ROW_H - 1).fill({ color: fill, alpha: 0.9 });
    };
    paint(false);
    const label = makeText(entry ? entry.name : text('save.dialog.new'), entry ? NAME_COLOR : NEW_COLOR, 8, 'left');
    label.position.set(PANEL.x + INSET + 4, y + 3);
    row.addChild(back, label);
    if (entry) {
      const info = new PixelLabel(text('save.row_info', { depth: entry.depth, dungeon: themeName(entry.theme), when: savedWhen(entry.savedAt) }),
        { color: INFO_COLOR, scale: SMALL, shadow: true, align: 'right' });
      info.position.set(PANEL.x + INSET + INNER_W - 4, y + 4);
      row.addChild(info);
    }
    row.eventMode = 'static';
    row.cursor = 'pointer';
    row.hitArea = new Rectangle(PANEL.x + INSET, y, INNER_W, ROW_H - 1);
    row.on('pointerover', () => paint(true));
    row.on('pointerout', () => paint(false));
    row.on('pointertap', () => this.pick(entry));
    return row;
  }

  /** A row clicked: picked (its name into the box), or taken up on a second click. */
  private pick(entry: SaveEntry | null): void {
    const id = entry?.id ?? null;
    const now = performance.now();
    const twice = id !== null && this.lastClick.id === id && now - this.lastClick.at < DOUBLE_CLICK_MS;
    this.lastClick = { id: id ?? '', at: now };
    if (twice) {
      this.load();
      return;
    }
    sound.playLocal('click');
    this.picked = id;
    this.doomed = false;
    this.name.value = entry ? entry.name : '';
    this.say('');
    this.showRows();
  }

  private save(): void {
    if (this.busy) return;
    this.busy = true;
    const name = cleanSaveName(this.name.value);
    reportRejection(this.actions.save(name, this.picked ?? undefined).then((saved) => {
      this.busy = false;
      if (!saved) {
        this.say(text('menu.pause.save_failed'), ERROR_COLOR);
        return;
      }
      this.picked = null;
      this.name.value = '';
      this.reload();
      this.say(text('menu.pause.saved', { name: name || text('save.untitled') }), OK_COLOR);
    }), text('menu.pause.save_failed'), 'save');
  }

  private load(): void {
    const load = this.actions.load;
    const id = this.picked;
    if (!load || id === null || this.busy) return;
    this.busy = true;
    this.say(text('save.reading'));
    reportRejection(readSave(id).then((read) => {
      this.busy = false;
      if (read.ok) load(read.value);
      else this.say(report(read.error, text('save.read_failed'), 'save').message, ERROR_COLOR);
    }), text('save.read_failed'), 'save');
  }

  /** Delete asks once more before it forgets the save. */
  private forget(): void {
    if (this.picked === null) return;
    if (!this.doomed) {
      this.doomed = true;
      this.showRows();
      return;
    }
    const gone = deleteSave(this.picked);
    if (!gone.ok) this.say(report(gone.error, text('save.delete_failed'), 'save').message, ERROR_COLOR);
    this.picked = null;
    this.name.value = '';
    this.reload();
  }

  destroy(): void {
    this.name.destroy();
    this.container.destroy({ children: true });
  }
}

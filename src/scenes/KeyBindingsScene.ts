import { text } from '../core/texts';
import { Container } from 'pixi.js';
import { GAME_WIDTH, GAME_HEIGHT, LAYOUT_LEFT } from '../render/Camera';
import type { Scene, SceneManager } from '../game/SceneManager';
import { PixelButton } from '../ui/PixelButton';
import { makeText, makeTitle } from '../ui/PixelText';
import { menuBackdrop } from '../ui/MenuBackdrop';
import { ACTIONS, actionLabel, bind, codeLabel, resetBindings, settings } from '../game/Settings';
import type { ActionName } from '../game/Settings';
import { sound } from '../audio/SoundPlayer';

/** Rows this far apart: the twelve actions fit above Reset and Back, in the left column of the 4:3 layout. */
const ROW_H = 22;
const BTN_W = 96;
const BTN_H = 18;
const TOP = 72;
const LABEL_RIGHT = LAYOUT_LEFT + 150;
const BUTTON_X = LAYOUT_LEFT + 156;
const TITLE_Y = 26;
const HINT_Y = 50;
/**
 * The right column: how the quick bar's own keys work (they cannot be rebound), a key or gesture in gold over what it does,
 * these rows apart, from this x.
 */
const HELP_X = LAYOUT_LEFT + 272;
const HELP_ROW_H = 30;
const HELP_KEY = 0xffdd88;
const HELP_TEXT = 0xc8c8c8;
const QUICK_HELP = ['keys', 'shift', 'hold', 'release', 'tap', 'right', 'alt', 'wheel', 'escape'] as const;

/** Rebinding the game's actions: click one, then press the key it should use (Escape cancels). */
export class KeyBindingsScene implements Scene {
  readonly container = new Container();
  /** Set while waiting for the next key press to assign. */
  private capturing: ActionName | null = null;
  private buttons = new Map<ActionName, PixelButton>();
  private readonly onKeyDown: (e: KeyboardEvent) => void;

  constructor(manager: SceneManager) {
    sound.playLocal('open_menu');
    this.container.addChild(menuBackdrop());
    this.container.eventMode = 'static';
    const title = makeTitle(text('keys.title'));
    title.x = GAME_WIDTH / 2;
    title.y = TITLE_Y;
    const hint = makeText(text('keys.hint'), 0xaaaaaa, 9, 'center');
    hint.x = GAME_WIDTH / 2;
    hint.y = HINT_Y;
    this.container.addChild(title, hint);

    ACTIONS.forEach((action, i) => this.addRow(action, TOP + i * ROW_H));
    QUICK_HELP.forEach((entry, i) => this.addHelp(entry, TOP + i * HELP_ROW_H));

    const reset = new PixelButton(text('keys.reset'), 100, BTN_H);
    reset.x = GAME_WIDTH / 2 - 110;
    reset.y = GAME_HEIGHT - 34;
    reset.onPress = () => {
      resetBindings();
      this.capturing = null;
      this.refresh();
    };
    const back = new PixelButton(text('keys.back'), 100, BTN_H);
    back.x = GAME_WIDTH / 2 + 10;
    back.y = GAME_HEIGHT - 34;
    back.onPress = () => manager.back('settings');
    this.container.addChild(reset, back);

    this.onKeyDown = (e: KeyboardEvent) => {
      if (!this.capturing) return;
      e.preventDefault();
      // The quick bar's keys are its own: keep waiting for another.
      if (e.code !== 'Escape' && !bind(this.capturing, e.code)) return;
      this.capturing = null;
      this.refresh();
    };
    window.addEventListener('keydown', this.onKeyDown);
    this.refresh();
  }

  /** Escape while waiting for a key cancels that, rather than closing the screen. */
  handleEscape(): boolean {
    return this.capturing !== null;
  }

  /** One line of the right column: a quick-bar key or gesture, and what it does. */
  private addHelp(entry: (typeof QUICK_HELP)[number], y: number): void {
    const key = makeText(text(`keys.help.${entry}.key`), HELP_KEY, 8, 'left');
    key.x = HELP_X;
    key.y = y;
    const what = makeText(text(`keys.help.${entry}.text`), HELP_TEXT, 8, 'left');
    what.x = HELP_X;
    what.y = y + 11;
    this.container.addChild(key, what);
  }

  private addRow(action: ActionName, y: number): void {
    const label = makeText(text('keys.action_label', { action: actionLabel(action) }), 0xffffff, 8, 'right');
    label.x = LABEL_RIGHT;
    label.y = y + 6;
    const button = new PixelButton('', BTN_W, BTN_H);
    button.x = BUTTON_X;
    button.y = y;
    button.onPress = () => {
      this.capturing = action;
      this.refresh();
    };
    this.container.addChild(label, button);
    this.buttons.set(action, button);
  }

  private refresh(): void {
    for (const [action, button] of this.buttons) {
      button.setText(this.capturing === action ? '...' : codeLabel(settings.bindings[action]));
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.container.destroy({ children: true });
  }
}

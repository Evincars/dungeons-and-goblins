import { text } from '../core/texts';
import { Container } from 'pixi.js';
import { GAME_WIDTH, GAME_HEIGHT, LAYOUT_LEFT } from '../render/Camera';
import type { Scene, SceneManager } from '../game/SceneManager';
import { PixelButton } from '../ui/PixelButton';
import { PixelCheckbox } from '../ui/PixelCheckbox';
import { PixelSlider } from '../ui/PixelSlider';
import { makeText, makeTitle } from '../ui/PixelText';
import { NameField } from '../ui/NameField';
import { menuBackdrop } from '../ui/MenuBackdrop';
import { settings, saveSettings } from '../game/Settings';
import { sound } from '../audio/SoundPlayer';
import { music } from '../audio/MusicPlayer';
import { reportRejection } from '../core/errors';
import { ambience } from '../audio/AmbiencePlayer';

const COL_X = LAYOUT_LEFT + 136;
const COL_W = 240;
const ROW_H = 38;
/** The checkboxes stand closer together than the other rows, so the page keeps clear of the Back button. */
const CHECK_ROW_H = 28;
const CHECK_TO_SLIDER = 4;
const FIRST_ROW = 86;
const TITLE_Y = 40;

/** Settings, opened from the title or stacked over the pause menu: controls, screen, sound, music and your name. */
export class SettingsScene implements Scene {
  readonly container = new Container();
  private nameField: NameField;

  constructor(manager: SceneManager) {
    sound.playLocal('open_menu');
    this.container.addChild(menuBackdrop());
    // Over the pause menu the game must not take clicks meant for these controls.
    this.container.eventMode = 'static';

    const title = makeTitle(text('settings.title'));
    title.x = GAME_WIDTH / 2;
    title.y = TITLE_Y;
    this.container.addChild(title);

    let y = FIRST_ROW;
    const bindings = new PixelButton(text('settings.key_bindings'), COL_W, 26);
    bindings.x = COL_X;
    bindings.y = y;
    bindings.onPress = () => manager.open('key_bindings');
    this.container.addChild(bindings);
    y += ROW_H;

    const fullscreen = new PixelCheckbox(text('settings.fullscreen'), !!document.fullscreenElement);
    fullscreen.x = COL_X;
    fullscreen.y = y;
    fullscreen.onToggle = (on) => {
      settings.fullscreen = on;
      saveSettings();
      // Fullscreen requests are only honoured from a user gesture, which this is; the browser may still refuse.
      const change = on ? document.documentElement.requestFullscreen?.() : document.exitFullscreen?.();
      if (change) reportRejection(change, 'Fullscreen change refused', 'settings');
    };
    this.container.addChild(fullscreen);
    y += CHECK_ROW_H;

    // The inventory's ornate pixel-art frame, or its classic leather and cloth.
    const ornate = new PixelCheckbox(text('settings.ornate_inventory'), settings.inventoryLook === 'ornate');
    ornate.x = COL_X;
    ornate.y = y;
    ornate.onToggle = (on) => {
      settings.inventoryLook = on ? 'ornate' : 'classic';
      saveSettings();
    };
    this.container.addChild(ornate);
    y += CHECK_ROW_H;

    // The quick bar in the same ornate frame, or its squares bare.
    const barFrame = new PixelCheckbox(text('settings.quick_bar_frame'), settings.quickBarFrame);
    barFrame.x = COL_X;
    barFrame.y = y;
    barFrame.onToggle = (on) => {
      settings.quickBarFrame = on;
      saveSettings();
    };
    this.container.addChild(barFrame);
    y += CHECK_ROW_H + CHECK_TO_SLIDER;

    const volume = new PixelSlider(text('settings.sound'), settings.sfxVolume, COL_W);
    volume.x = COL_X;
    volume.y = y;
    volume.onChange = (v) => {
      settings.sfxVolume = v;
      sound.setSfxVolume(v);
      ambience.setVolume(v);
      saveSettings();
    };
    this.container.addChild(volume);
    y += ROW_H;

    const musicVolume = new PixelSlider(text('settings.music'), settings.musicVolume, COL_W);
    musicVolume.x = COL_X;
    musicVolume.y = y;
    musicVolume.onChange = (v) => {
      settings.musicVolume = v;
      music.setVolume(v);
      saveSettings();
    };
    this.container.addChild(musicVolume);
    y += ROW_H;

    // The name the other players see above this character in a co-op game.
    const nameLabel = makeText(text('settings.player_name'), 0xffdd88, 8, 'center');
    nameLabel.x = GAME_WIDTH / 2;
    nameLabel.y = y;
    this.container.addChild(nameLabel);
    this.nameField = new NameField(manager.canvas, COL_X, y + 12, COL_W, 22);
    this.container.addChild(this.nameField.view);

    const back = new PixelButton(text('settings.back'), COL_W, 26);
    back.x = COL_X;
    back.y = GAME_HEIGHT - 60;
    back.onPress = () => manager.back('title');
    this.container.addChild(back);
  }

  destroy(): void {
    this.nameField.destroy();
    this.container.destroy({ children: true });
  }
}

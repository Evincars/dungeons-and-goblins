import { ORNATE_CREST_RISE, ornatePanelTexture } from '../ui/OrnateFrame';
import { Container, Graphics, Rectangle, Sprite } from 'pixi.js';
import { CLASS_FEATURE_LIST } from '../rules/ClassFeatures';
import type { FeatureDef } from '../rules/ClassFeatures';
import type { DndClass } from '../rules/DndClasses';
import { LEVEL_CAP } from '../game/Progress';
import { lazyTexture, requestArt } from '../assets/LazyArt';
import { reportRejection } from '../core/errors';
import { InfoTooltip } from '../ui/InfoTooltip';
import { featureTopic } from '../ui/SpellTopics';
import { drawOrnateWell } from '../ui/OrnateFrame';
import { STAT_NAMES } from '../world';
import type { StatName } from '../world';
import { newBuild } from '../rules/Build';
import { HUMAN_BONUS, POINT_BUY_BUDGET, canLower, canRaise, pointsLeft, validPointBuy } from '../rules/PointBuy';
import { startingHitPoints } from '../rules/HitPoints';
import type { Scene, SceneManager, SceneName } from '../game/SceneManager';
import { settings, saveSettings } from '../game/Settings';
import { text } from '../core/texts';
import { CLASSES, PLAYABLE_HEROES } from '../rules/Classes';
import type { HeroClass, HeroClassId } from '../rules/Classes';
import { abilityModifier } from '../rules/Abilities';
import { formatModifier } from '../rules/Dice';
import { featureDescription, featureName, heroBlurb, heroName, trainingName, weaponName } from '../rules/Names';
import { statName, statShort } from '../entities/Items';
import { characterDef } from '../characters/Characters';
import { GAME_HEIGHT, GAME_WIDTH, LAYOUT_LEFT, LAYOUT_WIDTH } from '../render/Camera';
import { menuBackdrop } from '../ui/MenuBackdrop';
import { PixelButton } from '../ui/PixelButton';
import { PixelLabel, makeTitle } from '../ui/PixelText';
import { wrapLines } from '../ui/InfoTooltip';
import { NameField } from '../ui/NameField';
import { HeroPicker, animatePreview, makePreview } from '../ui/HeroPicker';
import type { Preview } from '../ui/HeroPicker';
import { THEME } from '../ui/Theme';
import { playIntroThen } from './IntroScene';
import { music } from '../audio/MusicPlayer';
import { sound } from '../audio/SoundPlayer';

/** Top down: the title, the hero's name, the card of the hero picked (arrows either side), the row of portraits, the buttons. */
const TITLE_Y = 12;
const NAME = { y: 34, w: 160, h: 18, labelGap: 8 };
/** The card: where it stands, its size, and how far its contents keep in from its edge (clear of the ornate frame's band). */
const CARD = { x: 40, y: 58, w: 432, h: 226, pad: 15 };
/** The hero stands in the card's left part, this wide, drawn this tall (head to feet) with its feet this far down. */
const PORTRAIT_W = 140;
const PREVIEW_H = 110;
const PREVIEW_FEET = 190;
const LINE_H = 10;
const ARROW = 22;
/** The portraits' row, under the card. */
const THUMB_Y = 292;
const BUTTON_W = 120;
const BUTTON_H = 24;
const BUTTON_GAP = 12;
const BUTTONS_Y = 340;
const CARD_ALPHA = 0.9;
/** The class features under the rules: their icons this big, this far apart, this far under the last line; one not in the game yet faint. */
const FEATURE_ICON = 16;
const FEATURE_GAP = 3;
const FEATURES_GAP = 4;
const UNWORKED_ALPHA = 0.45;

/** A line of the card; `abilities` marks where the point buy stands (it takes `ABILITY_LINES` lines). */
type Line = { text: string; color: number; abilities?: true };
/** The point buy: a header, then each ability's cell (its name between − and +, its score and modifier under it), this wide. */
const ABILITY_LINES = 3;
const ABILITY_CELL = 46;
/** Cells keep this much apart. */
const CELL_GAP = 4;
const STEP_COLOR = 0xffdd88;
const STEP_OFF = 0x5a5048;
const STEP_HOVER = 0xffffff;
/** A − or + takes clicks this far round its glyph. */
const STEP_HIT = { w: 9, h: 10 };

type Scores = Record<StatName, number>;

/** The scores bought for this class: as last bought on this screen, else the class's own (the standard array placed for it). */
export function chosenScores(cls: HeroClass): Scores {
  const kept = settings.heroScores[cls.id];
  return kept ? { ...kept } : { ...newBuild(cls).scores };
}

/** What the card says about a hero: class, hit die and hit points, abilities, training, saves, spells and features. */
function cardLines(cls: HeroClass, width: number, scores: Scores): Line[] {
  const weapons = [...cls.weapons.map(trainingName), ...cls.weaponBases.map(weaponName)];
  const hp = startingHitPoints(cls.hitDie, scores.constitution + HUMAN_BONUS);
  const lines: Line[] = [
    ...wrapLines(heroBlurb(cls.id), width).map((line) => ({ text: line, color: THEME.muted })),
    { text: text('select.hit_points', { die: cls.hitDie, hp }), color: THEME.hitPoints },
    { text: '', color: THEME.text, abilities: true },
    { text: text('select.armor', { list: cls.armor.map(trainingName).join(', ') || '-' }), color: THEME.armorClass },
    ...wrapLines(text('select.weapons', { list: weapons.join(', ') }), width).map((line) => ({ text: line, color: THEME.damage })),
    { text: text('select.saves', { list: cls.savingThrows.map(statShort).join(', ') }), color: THEME.text },
  ];
  if (cls.spellcasting) lines.push({ text: text('select.spellcasting', { stat: statName(cls.spellcasting) }), color: THEME.text });
  for (const feature of cls.features) {
    lines.push({ text: featureName(feature), color: THEME.title });
    lines.push(...wrapLines(featureDescription(feature), width).map((line) => ({ text: line, color: THEME.text })));
  }
  return lines;
}

/** Where the hero goes once picked (after the intro): a lone game, or the co-op lobby to host or join. */
let destination: SceneName = 'in_game';

/** Opens the character select; Continue plays the intro, then goes on to `next`. */
export function chooseHeroThen(manager: SceneManager, next: SceneName): void {
  destination = next;
  manager.goto('character_select');
}

/**
 * Before a game: type the hero's name and pick who they are by class. One hero's card shows at a time, the hero idling beside what their
 * class brings under the tabletop rules; the arrows (or ← →) and the portraits under it change the pick. The
 * choice is remembered for next time.
 */
export class CharacterSelectScene implements Scene {
  readonly container = new Container();
  private readonly card = new Container();
  private readonly thumbs: HeroPicker;
  private picked: HeroClassId = PLAYABLE_HEROES.includes(settings.heroClass) ? settings.heroClass : PLAYABLE_HEROES[0];
  private preview: Preview | null = null;
  /** The abilities bought for the hero picked (before the human's +1). */
  private scores: Scores = chosenScores(CLASSES[this.picked]);
  private tick = 0;
  private readonly nameField: NameField;
  private readonly onKeyDown = (e: KeyboardEvent) => this.handleKey(e);
  /** A class feature's tooltip, over everything. */
  private readonly tip = new InfoTooltip();

  constructor(private readonly manager: SceneManager) {
    music.play('menu');
    sound.playLocal('open_menu');
    this.container.addChild(menuBackdrop());
    const title = makeTitle(text('select.title'));
    title.position.set(LAYOUT_LEFT + LAYOUT_WIDTH / 2, TITLE_Y);
    this.card.position.set(LAYOUT_LEFT + CARD.x, CARD.y);
    this.container.addChild(title, this.card);
    this.nameField = this.addNameField();
    this.addArrows();
    this.thumbs = new HeroPicker(LAYOUT_LEFT + Math.round((LAYOUT_WIDTH - HeroPicker.width) / 2), THUMB_Y, this.picked);
    this.thumbs.onPick = (id) => this.pick(id);
    this.container.addChild(this.thumbs.view);
    this.addButtons();
    this.showCard();
    this.container.addChild(this.tip.view);
    window.addEventListener('keydown', this.onKeyDown);
  }

  /** "Your name" and a box to type it: the name the combat log (and, in co-op, the others) call the hero. */
  private addNameField(): NameField {
    const centre = LAYOUT_LEFT + LAYOUT_WIDTH / 2;
    const label = new PixelLabel(text('select.name'), { color: THEME.text, align: 'right', shadow: true });
    label.position.set(Math.round(centre - NAME.w / 2 - NAME.labelGap), NAME.y + Math.round((NAME.h - 8) / 2));
    const field = new NameField(this.manager.canvas, Math.round(centre - NAME.w / 2), NAME.y, NAME.w, NAME.h);
    this.container.addChild(label, field.view);
    return field;
  }

  /**
   * The card of the hero picked: the inventory's ornate frame of carved wood and gilt (ui/OrnateFrame.ts), set with
   * emeralds, the hero on the left, the rules on the right.
   */
  private showCard(): void {
    this.tip.hide();
    for (const child of this.card.removeChildren()) child.destroy({ children: true });
    const cls = CLASSES[this.picked];
    const frame = new Sprite(ornatePanelTexture(CARD.w, CARD.h, true, 'emerald'));
    frame.y = -ORNATE_CREST_RISE;
    frame.alpha = CARD_ALPHA;
    this.preview = makePreview(characterDef(cls.character), PORTRAIT_W / 2, PREVIEW_FEET, PREVIEW_H);
    animatePreview(this.preview, this.tick);
    const name = new PixelLabel(heroName(cls.id), { color: THEME.title, scale: 2, shadow: true });
    name.position.set(PORTRAIT_W, CARD.pad);
    this.card.addChild(frame, this.preview.sprite, name);
    const width = CARD.w - PORTRAIT_W - CARD.pad;
    let y = CARD.pad + 22;
    for (const line of cardLines(cls, width, this.scores)) {
      if (line.abilities) {
        this.addPointBuy(y);
        y += ABILITY_LINES * LINE_H + 2;
        continue;
      }
      const label = new PixelLabel(line.text, { color: line.color, shadow: true });
      label.position.set(PORTRAIT_W, y);
      this.card.addChild(label);
      y += LINE_H;
    }
    this.addFeatureIcons(cls.dndClass, y + FEATURES_GAP, width);
    this.thumbs.picked = this.picked;
  }

  /**
   * The point buy (SRD): "Abilities: 3 of 27 points left", then the six abilities, each bought between 8 and 15 with its − and +
   * and shown with the human's +1 and its modifier. What is bought is kept for the class (settings) and given to the hero
   * as the game starts (scenes/InGameScene.ts); the level panel can still change it until the first safe room is left.
   */
  private addPointBuy(top: number): void {
    const header = new PixelLabel(text('select.point_buy', { left: pointsLeft(this.scores), budget: POINT_BUY_BUDGET }), { color: THEME.title, shadow: true });
    header.position.set(PORTRAIT_W, top);
    const reset = this.stepGlyph(text('select.point_buy_reset'), true, () => this.setScores({ ...newBuild(CLASSES[this.picked]).scores }));
    reset.position.set(PORTRAIT_W + header.textWidth + 8, top);
    this.card.addChild(header, reset);
    STAT_NAMES.forEach((stat, i) => this.addAbilityCell(stat, PORTRAIT_W + i * ABILITY_CELL, top + LINE_H + 1));
  }

  /** One ability: "STR +3" over "- 16 +" (the score with the human's +1, bought down and up with its − and +). */
  private addAbilityCell(stat: StatName, x: number, y: number): void {
    const score = this.scores[stat] + HUMAN_BONUS;
    const middle = x + Math.floor((ABILITY_CELL - CELL_GAP) / 2);
    const name = new PixelLabel(text('select.ability_name', { stat: statShort(stat), modifier: formatModifier(abilityModifier(score)) }), { color: THEME.muted, align: 'center', shadow: true });
    name.position.set(middle, y);
    const value = new PixelLabel(String(score), { color: THEME.text, align: 'center', shadow: true });
    value.position.set(middle, y + LINE_H);
    const lower = this.stepGlyph('-', canLower(this.scores, stat), () => this.setScores({ ...this.scores, [stat]: this.scores[stat] - 1 }));
    lower.position.set(middle - 15, y + LINE_H);
    const raise = this.stepGlyph('+', canRaise(this.scores, stat), () => this.setScores({ ...this.scores, [stat]: this.scores[stat] + 1 }));
    raise.position.set(middle + 10, y + LINE_H);
    this.card.addChild(name, value, lower, raise);
  }

  /** A clickable glyph: gold, white under the pointer, dark when it cannot be used. */
  private stepGlyph(glyph: string, usable: boolean, act: () => void): PixelLabel {
    const label = new PixelLabel(glyph, { color: usable ? STEP_COLOR : STEP_OFF, shadow: true });
    if (!usable) return label;
    label.eventMode = 'static';
    label.cursor = 'pointer';
    label.hitArea = new Rectangle(-2, -1, Math.max(STEP_HIT.w, label.textWidth + 4), STEP_HIT.h);
    label.on('pointerover', () => { label.fill = STEP_HOVER; });
    label.on('pointerout', () => { label.fill = STEP_COLOR; });
    label.on('pointertap', () => {
      sound.playLocal('click');
      act();
    });
    return label;
  }

  /** New scores bought: kept for the class, the card drawn again. */
  private setScores(scores: Scores): void {
    if (!validPointBuy(scores)) return;
    this.scores = scores;
    settings.heroScores[this.picked] = { ...scores };
    saveSettings();
    this.showCard();
  }

  /**
   * The class's features up to the level cap (not those of an archetype or patron, which come with the choice) as a row of
   * their icons under the rules, each telling under the pointer what it does in the game.
   */
  private addFeatureIcons(cls: DndClass, top: number, width: number): void {
    const caption = new PixelLabel(text('select.features'), { color: THEME.title, shadow: true });
    caption.position.set(PORTRAIT_W, top);
    this.card.addChild(caption);
    const perRow = Math.max(1, Math.floor((width + FEATURE_GAP) / (FEATURE_ICON + FEATURE_GAP)));
    const features = CLASS_FEATURE_LIST[cls].filter((f) => f.needs === null && !f.logOnly && f.level <= LEVEL_CAP);
    features.forEach((feature, i) => {
      const x = PORTRAIT_W + (i % perRow) * (FEATURE_ICON + FEATURE_GAP);
      const y = top + LINE_H + 2 + Math.floor(i / perRow) * (FEATURE_ICON + FEATURE_GAP);
      this.card.addChild(this.featureIcon(feature, x, y));
    });
  }

  /** One feature's icon (its initials when it has none), framed, its tooltip under the pointer. */
  private featureIcon(feature: FeatureDef, x: number, y: number): Container {
    const box = new Container();
    box.position.set(x, y);
    box.addChild(drawOrnateWell(new Graphics(), 0, 0, FEATURE_ICON, FEATURE_ICON));
    if (feature.icon) {
      const key = feature.icon;
      const icon = new Sprite(lazyTexture(key));
      icon.position.set(1, 1);
      // The art loads on demand: the picture is set (and sized) once it is in.
      const fit = (): void => {
        if (icon.destroyed) return;
        icon.texture = lazyTexture(key);
        icon.width = icon.height = FEATURE_ICON - 2;
      };
      fit();
      reportRejection(requestArt(key).then(fit), `Feature icon ${key} did not load`, 'render');
      box.addChild(icon);
    } else {
      const initials = new PixelLabel(feature.name.slice(0, 2), { color: THEME.text, scale: 0.75, align: 'center', shadow: true });
      initials.position.set(FEATURE_ICON / 2, 4);
      box.addChild(initials);
    }
    if (!feature.worked) box.alpha = UNWORKED_ALPHA;
    box.eventMode = 'static';
    box.hitArea = new Rectangle(0, 0, FEATURE_ICON, FEATURE_ICON);
    box.on('pointerover', () => {
      const at = this.container.toLocal(box.getGlobalPosition());
      const anchor = { x: at.x, y: at.y, w: FEATURE_ICON, h: FEATURE_ICON };
      this.tip.showAt(featureTopic(feature, false, feature.level), anchor, { w: GAME_WIDTH, h: GAME_HEIGHT }, 'beside');
    });
    box.on('pointerout', () => this.tip.hide());
    return box;
  }

  private addArrows(): void {
    const y = CARD.y + Math.round((CARD.h - ARROW) / 2);
    const back = new PixelButton(text('select.prev'), ARROW, ARROW);
    back.position.set(LAYOUT_LEFT + CARD.x - ARROW - 8, y);
    back.onPress = () => this.step(-1);
    const next = new PixelButton(text('select.next'), ARROW, ARROW);
    next.position.set(LAYOUT_LEFT + CARD.x + CARD.w + 8, y);
    next.onPress = () => this.step(1);
    this.container.addChild(back, next);
  }

  private addButtons(): void {
    const centre = LAYOUT_LEFT + LAYOUT_WIDTH / 2;
    const back = new PixelButton(text('select.back'), BUTTON_W, BUTTON_H);
    back.position.set(Math.round(centre - BUTTON_W - BUTTON_GAP / 2), BUTTONS_Y);
    back.onPress = () => this.manager.goto('title');
    const go = new PixelButton(text('select.continue'), BUTTON_W, BUTTON_H);
    go.position.set(Math.round(centre + BUTTON_GAP / 2), BUTTONS_Y);
    go.onPress = () => this.confirm();
    this.container.addChild(back, go);
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'ArrowLeft') this.step(-1);
    else if (e.code === 'ArrowRight') this.step(1);
    else if (e.code === 'Enter') this.confirm();
  }

  /** The previous or next hero (wrapping round). */
  private step(by: number): void {
    const i = Math.max(0, PLAYABLE_HEROES.indexOf(this.picked));
    this.pick(PLAYABLE_HEROES[(i + by + PLAYABLE_HEROES.length) % PLAYABLE_HEROES.length]);
  }

  private pick(id: HeroClassId): void {
    if (id === this.picked) return;
    this.picked = id;
    this.scores = chosenScores(CLASSES[id]);
    this.showCard();
  }

  private confirm(): void {
    this.nameField.commit();
    settings.heroClass = this.picked;
    saveSettings();
    playIntroThen(this.manager, destination);
  }

  /** The heroes idle, on the card and in their portraits. */
  update(): void {
    this.tick++;
    if (this.preview) animatePreview(this.preview, this.tick);
    this.thumbs.update(this.tick);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.nameField.destroy();
    this.container.destroy({ children: true });
  }
}

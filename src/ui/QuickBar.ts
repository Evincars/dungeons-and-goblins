import { isPactSpell, pactRecharge } from '../systems/PactMagic';
import { PACT_RECHARGE_TICKS } from '../rules/PactMagic';
import { Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import { actionIconKey, bindingActionId, weaponAction } from '../rules/WeaponActions';
import { actionAvailable, actionOff, actionSpent } from '../systems/WeaponActions';
import { actionTopic } from './ActionTopic';
import { QUICK_ROW } from '../world';
import type { Player } from '../world';
import { GAME_HEIGHT, GAME_WIDTH } from '../render/Camera';
import { frameTexture } from '../render/Sheets';
import { lazyTexture, requestArt } from '../assets/LazyArt';
import { EFFECT_COLOURS, EFFECT_SHAPES, effectSheetKey } from '../assets/Effects';
import { chooseQuickSlot, chosenQuickSlot, claimPointer, pointer, quickRow, setQuickSquaresShown } from '../systems/InputSystem';
import { shownSquares } from '../game/profile/QuickBarProfile';
import { codeLabel, QUICK_KEYS } from '../game/Settings';
import { isInventoryOpen } from '../systems/InventorySystem';
import { heroClass, spellLevelFor } from '../rules/Classes';
import { SPELLS, TICKS_PER_SECOND, isSpellId } from '../rules/Spells';
import type { SpellDef } from '../rules/Spells';
import { CATALOG, castDef, quickBinding, spellIconKey } from '../rules/Spellbook';
import type { CatalogSpell, QuickBinding } from '../rules/Spellbook';
import { abandonBinding, bindRefusal, cancelBinding, finishBinding, pendingBinding, releaseQuickSquares, setOverQuickSquare, useQuickSquares } from '../game/SpellBinding';
import type { QuickSquares } from '../game/SpellBinding';
import { bindingFeatureId, featureCooldown, featureOfClass } from '../rules/ClassFeatures';
import { countOfKind, requestUnbind } from '../game/PlayerActions';
import { THROWABLES, bindingItemId, drinkable, throwableIconKey } from '../rules/Throwables';
import { SCROLLS, bindingScrollId, scrollIconKey } from '../rules/Scrolls';
import { itemSummary } from './ItemSummary';
import { featureCharges } from '../systems/SchoolSystem';
import type { FeatureDef } from '../rules/ClassFeatures';
import { reportRejection } from '../core/errors';
import { text } from '../core/texts';
import { InfoTooltip } from './InfoTooltip';
import type { TipTopic } from './InfoTooltip';
import { PixelLabel } from './PixelText';
import { featTopic, featureTopic, spellTopic, withChosenDamage } from './SpellTopics';
import { bindingFeatId } from '../rules/Feats';
import { damageTypeName, featName } from '../rules/Names';
import { THEME } from './Theme';
import { DAMAGE_COLORS } from './TipText';
import { VARIANT_COLOURS } from '../rules/SpellVariants';
import { settings } from '../game/Settings';
import { ORNATE_BAR_PAD, ORNATE_GLOW, drawOrnateWell, ornateBarTexture } from './OrnateFrame';

/** The squares: this big, this far apart, this far up from the bottom edge (the bar shrinks when the screen is too narrow). */
const SLOT = 22;
const SLOT_GAP = 3;
const MARGIN = 8;
/** The strip of the screen's foot the bar takes at its largest: what panels laid over the game keep clear, so it stays in sight. */
export const QUICK_BAR_HEIGHT = SLOT + 2 * MARGIN;
const SLOT_FILL_ALPHA = 0.55;
const SLOT_EDGE = 0xb4a488;
const SLOT_EDGE_ALPHA = 0.6;
/**
 * In the ornate frame the inner edge round the squares glows in gold while the bar waits for a
 * square — breathing with the squares while a spell from the inventory waits, steady while an item dragged from it is over
 * a square — this bright at most, this far in from the frame's edge.
 */
const GLOW_ALPHA = 0.7;
const GLOW_INSET = 4;
/** Effect frames are 64 px with room round the flash: drawn this much bigger than the square, clipped to it. */
const EFFECT_FRAME = 64;
const ICON_ZOOM = 1.7;
/** A spell icon's size before it is fitted to the square (it is scaled to the loaded picture's own width). */
const ICON_SIZE = 64;
/** A spell recovering is shaded from the top by the share of its recovery left; one not learnt yet is dimmed. */
const SHADE_ALPHA = 0.65;
/** Under this many seconds left, the time is shown in tenths. */
const TENTHS_BELOW = 10;
const LOCKED_ALPHA = 0.3;
/** A spell with no picture yet shows the first letters of its name. */
const INITIALS = 2;
/** While a spell waits for a square, the squares swell and shrink (updates for one breath, and how much they grow). */
const BREATH_PERIOD = 60;
const BREATH_SWELL = 0.25;
/** The prompt while a spell waits for a square sits this far above the squares. */
const PROMPT_GAP = 14;
/** A square's charges count sits this far down from its top (in its top right corner). */
const CHARGES_TAG_Y = 2;
/** The corner that shows the kind of damage chosen for a spell (Chromatic Orb), this long on each side. */
const TYPE_MARK = 7;
/**
 * The second row (Shift held) is told apart by colour alone, not by a mark on its keys (the squares' corners hold their counts
 * and their middles the time left): its key tags this cold blue, and the bar's frame tinted towards it.
 */
const SHIFT_KEY_COLOR = 0x7fc8ff;
const SHIFT_FRAME_TINT = 0xa8c8ff;
/**
 * A potion or scroll used from a square: its picture flares and fades, swelling, over this many updates (the last of its kind
 * gone, the square empties under it), this much bigger at the end.
 */
const VANISH_UPDATES = 28;
const VANISH_SWELL = 0.8;

type SlotView = {
  square: Container;
  frame: Graphics;
  icon: Sprite;
  shade: Graphics;
  /** The initials of a spell that has no effect to show, and the level it is cast at (when above its own). */
  initials: PixelLabel;
  levelTag: PixelLabel;
  /** The key that casts it ("Q"; blue in the second row), bottom right. */
  keyTag: PixelLabel;
  /** A feature used by charges (Bladesong): how many are left, top right. */
  chargesTag: PixelLabel;
  /** The kind of damage chosen for the spell (Chromatic Orb): a corner of its colour, bottom left. */
  typeMark: Graphics;
  charges: number | null;
  /** While it recovers, the time left, in its middle over the shade; and what that was last written for (`timeShown`). */
  timeTag: PixelLabel;
  timeShown: number;
  /** What it was last drawn as, so it is drawn again only when that changes. */
  bound: string | null;
  /** A potion's or scroll's count in the bag (null: not one), and the flare of one used, over the square (updates left). */
  count: number | null;
  vanish: Sprite;
  vanishLeft: number;
  active: boolean;
  locked: boolean;
  shadeH: number;
};

/** A spell's own icon (src/data/spell-list.json), fitted to the square once it has loaded. */
function showSpellIcon(view: SlotView, spell: string, key: string): void {
  view.icon.texture = Texture.EMPTY;
  view.icon.scale.set(SLOT / ICON_SIZE);
  const show = (): void => {
    if (!view.bound?.startsWith(spell)) return;
    view.icon.texture = lazyTexture(key);
    view.icon.scale.set(SLOT / Math.max(1, view.icon.texture.width));
  };
  reportRejection(requestArt(key).then(show), `Spell icon ${spell} did not load`, 'render');
}

/** A spell with no icon of its own: the effect it strikes with, at the middle of its animation (its brightest). */
function showEffect(view: SlotView, def: SpellDef): void {
  const { shape, colour } = def.effect;
  const key = effectSheetKey(shape);
  const frame = Math.floor(EFFECT_SHAPES[shape][2] / 2);
  view.icon.texture = Texture.EMPTY;
  view.icon.scale.set((SLOT / EFFECT_FRAME) * ICON_ZOOM);
  const show = (): void => {
    if (view.bound?.startsWith(def.id)) view.icon.texture = frameTexture(key, frame, EFFECT_COLOURS.indexOf(colour));
  };
  reportRejection(requestArt(key).then(show), `Spell icon ${def.id} did not load`, 'render');
}

const bindingKey = (b: QuickBinding | null): string | null => (b ? `${b.spell}/${b.level}/${b.damageType ?? ''}/${b.variant ?? ''}` : null);

/** The class feature a binding names, for a hero of this class. */
function featureOfBinding(binding: QuickBinding | null, castWith: Player['heroClass']): FeatureDef | null {
  const id = binding ? bindingFeatureId(binding.spell) : null;
  return (id && featureOfClass(heroClass(castWith).dndClass, id)) || null;
}

/** The icon a binding shows (a spell's own, its class feature's, a potion's or a scroll's), if it has one. */
export function bindingIconKey(binding: QuickBinding, castWith: Player['heroClass']): string | null {
  const action = bindingActionId(binding.spell);
  if (action) return actionIconKey(action);
  const item = bindingItemId(binding.spell);
  if (item) return throwableIconKey(item);
  const scroll = bindingScrollId(binding.spell);
  if (scroll) return scrollIconKey(scroll);
  return spellIconKey(binding.spell) ?? featureOfBinding(binding, castWith)?.icon ?? null;
}

/** What a binding is called (a spell's or a feature's name). */
export function bindingName(binding: QuickBinding, castWith: Player['heroClass']): string {
  const feat = bindingFeatId(binding.spell);
  if (feat) return featName(feat);
  const action = bindingActionId(binding.spell);
  if (action) return weaponAction(action).name;
  const item = bindingItemId(binding.spell);
  if (item) return THROWABLES[item].name;
  const scroll = bindingScrollId(binding.spell);
  if (scroll) return SCROLLS.get(scroll)?.name ?? scroll;
  return featureOfBinding(binding, castWith)?.name ?? CATALOG[binding.spell]?.name ?? binding.spell;
}

/** The bag's items a binding uses (a potion's or flask's, a scroll's): their type and kind, or null for a spell or feature. */
function usesItem(binding: QuickBinding | null): { type: 'consumable' | 'scroll'; kind: string } | null {
  const item = binding ? bindingItemId(binding.spell) : null;
  if (item) return { type: 'consumable', kind: item };
  const scroll = binding ? bindingScrollId(binding.spell) : null;
  return scroll ? { type: 'scroll', kind: scroll } : null;
}

/** What a potion, flask or scroll on the quick bar does, how many the bag holds, and how its key works. */
function itemTopic(binding: QuickBinding, player: Player): TipTopic | null {
  const uses = usesItem(binding);
  if (!uses) return null;
  const count = countOfKind(player.inventory, uses.type, uses.kind);
  const scroll = bindingScrollId(binding.spell);
  if (scroll) {
    const spell = spellTopic(CATALOG[scroll], SPELLS[scroll].level, player.playerStats.level);
    return { ...spell, title: bindingName(binding, player.heroClass), subtitle: text('hud.slot.carried', { count }) };
  }
  const item = bindingItemId(binding.spell);
  if (!item) return null;
  const def = THROWABLES[item];
  const summary = itemSummary({ type: 'consumable', kind: item, name: def.name, value: 0 });
  const hint = text(drinkable(item) ? 'item.tip.bar_potion' : 'item.tip.bar_flask');
  return { title: def.name, subtitle: text('hud.slot.carried', { count }), body: summary, detail: [{ text: hint, color: THEME.muted }] };
}

/**
 * Whether a weapon action's square can't be used now: its weapon is not in the main hand, the hero is not proficient with it,
 * or it works by itself and is switched off (Tenacity). One used until a rest is shaded instead.
 */
function actionBlocked(player: Player, binding: QuickBinding): boolean {
  const action = bindingActionId(binding.spell);
  if (!action) return false;
  const can = actionAvailable(player, action);
  return (can !== 'ok' && can !== 'spent') || actionOff(player, action);
}

/** What a square's spell does, for its tooltip, with a line telling that a right click empties the square. */
function slotTopic(binding: QuickBinding | null, player: Player): TipTopic {
  if (!binding) return { title: text('hud.slot.empty'), body: text('hud.slot.empty_body') };
  const action = bindingActionId(binding.spell);
  const topic = action ? actionTopic(weaponAction(action), player)
    : itemTopic(binding, player) ?? boundTopic(binding, player.playerStats.level, player.heroClass, player.featsOn ?? []);
  return { ...topic, detail: [...(topic.detail ?? []), { text: text('hud.slot.unbind_hint'), color: THEME.muted }] };
}

/** What a bound square's spell, feature or feat does. */
function boundTopic(binding: QuickBinding, heroLevel: number, castWith: Player['heroClass'], featsOn: readonly string[]): TipTopic {
  const feat = bindingFeatId(binding.spell);
  if (feat) return featTopic(feat, featsOn.includes(feat));
  const feature = featureOfBinding(binding, castWith);
  if (feature) return featureTopic(feature, false, heroLevel);
  const spell: CatalogSpell = CATALOG[binding.spell];
  const cls = heroClass(castWith);
  const learntAt = isSpellId(binding.spell) ? spellLevelFor(cls, binding.spell) : undefined;
  const topic = withVariant(withChosenType(spellTopic(spell, binding.level, heroLevel, learntAt), binding), binding);
  return isSpellId(binding.spell) ? topic : { ...topic, detail: [...(topic.detail ?? []), text('hud.slot.not_worked')] };
}

/** A spell bound to do one of its choices (Blindness or Deafness) says which, in its condition's colour. */
function withVariant(topic: TipTopic, binding: QuickBinding): TipTopic {
  const variant = binding.variant;
  if (!variant) return topic;
  const line = { text: text('hud.slot.variant', { condition: text(`condition.${variant}.name`) }), color: VARIANT_COLOURS[variant] };
  return { ...topic, detail: [line, ...(topic.detail ?? [])] };
}

/** A spell bound with a kind of damage chosen for it (Chromatic Orb) says which, in that kind's colour. */
function withChosenType(topic: TipTopic, binding: QuickBinding): TipTopic {
  const type = binding.damageType;
  if (!type) return topic;
  const line = { text: text('hud.slot.damage_type', { type: damageTypeName(type) }), color: DAMAGE_COLORS[type] };
  const chosen = withChosenDamage(topic, type);
  return { ...chosen, detail: [line, ...(chosen.detail ?? [])] };
}

/**
 * The quick bar, bottom middle: a row of squares on the keys Q R T 1–5 X C holding the spells the hero bound there
 * (until they bind some, their class's own in order); a key casts its square at once, a click only picks it for right
 * click. While Shift is held the bar shows its second row, which the same keys with Shift cast (its squares default
 * to the hero's active class features). Each square shows its spell's effect; a spell recovering is shaded by the time
 * it has left, one not learnt yet is dimmed. The picked square is edged in gold; under the pointer a square says what
 * its spell does. While a spell from the inventory waits for a square, they all swell and shrink, and a click on one
 * binds it there (hold Shift to bind into the second row).
 */
export class QuickBar {
  readonly view = new Container();
  /** The squares, laid out at full size and scaled down as one when the space between the HUD's corners is too narrow. */
  private readonly row = new Container();
  private readonly slots: SlotView[] = [];
  /** The row shown (0, or 1 while Shift is held), so the key tags are rewritten only when it changes. */
  private shownRow = -1;
  /** Where the squares shown start, and the stretch of the bottom edge they may use. */
  private left = 0;
  private readonly freeLeft: number;
  private readonly freeRight: number;
  private readonly scale: number;
  /** How many squares are shown (the player's choice for their class, game/profile/QuickBarProfile.ts). */
  private shownCount = QUICK_ROW;
  private readonly tip = new InfoTooltip();
  private readonly prompt = new PixelLabel('', { color: THEME.title, align: 'center', outline: true });
  private hovered = -1;
  /** The tooltip as last worked out, and for which square, spell and level (it changes with none of them otherwise). */
  private topic: { slot: number; bound: string | null; level: number; tip: TipTopic } | null = null;
  private player: Player | undefined;
  /** Updates spent waiting for a square, which the breathing goes by. */
  private breath = 0;
  /** The slot an item dragged from the inventory would be bound to, edged in gold (-1: none). */
  private dropSlot = -1;
  /** The ornate frame round the squares shown and the glow of its inner edge; whether it is drawn (the settings' choice). */
  private readonly frame = new Sprite();
  private readonly glow = new Graphics();
  private framed = false;
  /** The squares as the inventory asks for them, to drop a flask, potion or scroll on (game/SpellBinding.ts). */
  private readonly drops: QuickSquares = { slotAt: (x, y) => this.slotUnder(x, y), hint: (slot) => this.hintDrop(slot) };

  /**
   * `freeLeft`, `freeRight`: the stretch of the bottom edge the bar may use (between the bars and buttons on the left
   * and the combat log on the right). It sits in the middle of the screen when it fits there.
   */
  constructor(freeLeft = 0, freeRight = GAME_WIDTH) {
    this.view.eventMode = 'passive';
    this.row.eventMode = 'passive';
    this.freeLeft = freeLeft;
    this.freeRight = freeRight;
    // Scaled for the whole row, so the squares keep one size however many are shown.
    this.scale = Math.min(1, (freeRight - freeLeft) / this.rowWidth(QUICK_ROW));
    this.row.scale.set(this.scale);
    this.glow.visible = false;
    this.row.addChild(this.frame, this.glow);
    this.framed = true;
    for (let i = 0; i < QUICK_ROW; i++) this.addSlot(i);
    this.prompt.visible = false;
    this.placeRow(QUICK_ROW);
    this.view.addChild(this.row, this.prompt, this.tip.view);
    useQuickSquares(this.drops);
  }

  /** The slot of the square shown under a point of the screen, or -1. */
  private slotUnder(x: number, y: number): number {
    for (let i = 0; i < this.shownCount; i++) {
      const square = this.slots[i].square;
      if (square.visible && this.view.visible && square.getBounds().containsPoint(x, y)) return this.slotAt(i);
    }
    return -1;
  }

  /** Edges the square an item dragged from the inventory would land in (and no other). */
  private hintDrop(slot: number): void {
    if (slot === this.dropSlot) return;
    this.dropSlot = slot;
    for (const view of this.slots) this.drawFrame(view);
  }

  /** The squares' top edge on screen. */
  private get top(): number {
    return Math.round(GAME_HEIGHT - MARGIN - SLOT * this.scale);
  }

  /** The width of `count` squares, before scaling. */
  private rowWidth(count: number): number {
    return count * SLOT + (count - 1) * SLOT_GAP;
  }

  /** Shows the first `count` squares, in the middle of the screen when they fit there; the keys past them do nothing. */
  private placeRow(count: number): void {
    this.shownCount = count;
    const width = this.rowWidth(count) * this.scale;
    this.left = Math.round(Math.min(Math.max(this.freeLeft, (GAME_WIDTH - width) / 2), this.freeRight - width));
    this.row.position.set(this.left, this.top);
    this.prompt.position.set(Math.round(this.left + width / 2), this.top - PROMPT_GAP);
    this.slots.forEach((view, i) => { view.square.visible = i < count; });
    if (this.hovered >= count) this.hovered = -1;
    setQuickSquaresShown(count);
    this.drawBarFrame();
  }

  /** The ornate frame sized to the squares shown (none while the settings leave it off), and the glow along its inner edge. */
  private drawBarFrame(): void {
    this.frame.visible = this.framed;
    this.glow.clear();
    if (!this.framed) return;
    const pad = ORNATE_BAR_PAD;
    const w = this.rowWidth(this.shownCount) + 2 * pad;
    const h = SLOT + 2 * pad;
    this.frame.texture = ornateBarTexture(w, h);
    this.frame.position.set(-pad, -pad);
    const inset = GLOW_INSET;
    this.glow.rect(-pad + inset, -pad + inset, w - 2 * inset, h - 2 * inset).stroke({ color: ORNATE_GLOW, width: 1, alignment: 1 });
  }

  /** The frame's inner edge glows while the bar waits for a square: breathing (`phase`) for a spell, steady under a dragged item. */
  private glowFrame(phase: number): void {
    const waiting = this.framed && (phase > 0 || this.dropSlot >= 0);
    this.glow.visible = waiting;
    if (waiting) this.glow.alpha = GLOW_ALPHA * (this.dropSlot >= 0 ? 1 : phase);
  }

  /** A square's left edge within the row. */
  private slotX(i: number): number {
    return i * (SLOT + SLOT_GAP);
  }

  /** The quick-bar square (counting both rows) that the `i`th square on screen stands for now. */
  private slotAt(i: number): number {
    return Math.max(0, this.shownRow) * QUICK_ROW + i;
  }

  private addSlot(i: number): void {
    const square = new Container();
    // Scaled about its middle when the squares breathe.
    square.pivot.set(SLOT / 2, SLOT / 2);
    square.position.set(this.slotX(i) + SLOT / 2, SLOT / 2);
    const frame = new Graphics();
    const icon = new Sprite();
    icon.anchor.set(0.5);
    icon.position.set(SLOT / 2, SLOT / 2);
    icon.scale.set((SLOT / EFFECT_FRAME) * ICON_ZOOM);
    const mask = new Graphics().rect(1, 1, SLOT - 2, SLOT - 2).fill({ color: 0xffffff });
    icon.mask = mask;
    const shade = new Graphics();
    const initials = new PixelLabel('', { color: THEME.buttonText, align: 'center', shadow: true });
    initials.position.set(SLOT / 2, SLOT / 2 - 4);
    const levelTag = new PixelLabel('', { color: THEME.title, outline: true });
    levelTag.position.set(2, 2);
    const keyTag = new PixelLabel(codeLabel(QUICK_KEYS[i]), { color: THEME.buttonText, align: 'right', outline: true });
    keyTag.position.set(SLOT - 1, SLOT - 9);
    const chargesTag = new PixelLabel('', { color: THEME.title, align: 'right', outline: true });
    chargesTag.position.set(SLOT - 1, CHARGES_TAG_Y);
    const timeTag = new PixelLabel('', { color: THEME.title, align: 'center', outline: true });
    timeTag.position.set(SLOT / 2, SLOT / 2 - 4);
    const typeMark = new Graphics();
    const vanish = new Sprite();
    vanish.anchor.set(0.5);
    vanish.position.set(SLOT / 2, SLOT / 2);
    vanish.blendMode = 'add';
    vanish.visible = false;
    square.addChild(frame, mask, icon, initials, shade, typeMark, levelTag, keyTag, chargesTag, timeTag, vanish);
    square.eventMode = 'static';
    square.cursor = 'pointer';
    square.hitArea = new Rectangle(0, 0, SLOT, SLOT);
    square.on('pointerover', () => { this.hovered = i; claimPointer(square, true); setOverQuickSquare(true); });
    square.on('pointerout', () => { if (this.hovered === i) this.hovered = -1; claimPointer(square, false); setOverQuickSquare(false); });
    square.on('pointertap', () => this.pick(i));
    square.on('rightclick', () => this.unbind(i));
    this.slots.push({
      square, frame, icon, shade, initials, levelTag, keyTag, chargesTag, typeMark, charges: null, timeTag, timeShown: 0, bound: null, active: false,
      locked: false, shadeH: -1, count: null, vanish, vanishLeft: 0,
    });
    this.row.addChild(square);
    this.drawFrame(this.slots[i]);
  }

  /** A click on a square: it binds the spell waiting for one, or else picks the square (in the row shown). */
  private pick(i: number): void {
    const slot = this.slotAt(i);
    if (pendingBinding() && this.player) finishBinding(this.player, slot);
    else chooseQuickSlot(slot);
  }

  /** A right click on a square empties it (not while a spell waits for a square). */
  private unbind(i: number): void {
    if (pendingBinding() || !this.player) return;
    requestUnbind(this.player, this.slotAt(i));
  }

  /**
   * A dark well (in the ornate frame, a black well with one even 1 px rim of warm brown); the picked one, and the one a
   * dragged item would land in, edged in gold.
   */
  private drawFrame(view: SlotView): void {
    const lit = view.active || (this.dropSlot >= 0 && this.slotAt(this.slots.indexOf(view)) === this.dropSlot);
    const g = view.frame.clear();
    if (this.framed) drawOrnateWell(g, 0, 0, SLOT, SLOT);
    else g.rect(0, 0, SLOT, SLOT).fill({ color: 0x000000, alpha: SLOT_FILL_ALPHA });
    if (lit) g.rect(0, 0, SLOT, SLOT).stroke({ color: THEME.title, width: 2, alignment: 1 });
    else if (!this.framed) g.rect(0, 0, SLOT, SLOT).stroke({ color: SLOT_EDGE, alpha: SLOT_EDGE_ALPHA, width: 1, alignment: 1 });
  }

  /** A square shows a new spell: its picture (or initials, for a spell with none) and the level it is cast at. */
  private showBinding(view: SlotView, binding: QuickBinding | null, castWith: Player['heroClass']): void {
    view.bound = bindingKey(binding);
    const spell = binding ? CATALOG[binding.spell] : null;
    // Its icon if it has one (a spell's, castable yet or not, or a class feature's), else the effect of a castable spell,
    // else its initials.
    const iconKey = binding ? bindingIconKey(binding, castWith) : null;
    const pictured = !!iconKey || (!!binding && isSpellId(binding.spell));
    view.icon.visible = pictured;
    if (binding && iconKey) showSpellIcon(view, binding.spell, iconKey);
    else if (binding && isSpellId(binding.spell)) showEffect(view, SPELLS[binding.spell]);
    view.initials.text = binding && !pictured ? bindingName(binding, castWith).slice(0, INITIALS).toUpperCase() : '';
    view.levelTag.text = binding && spell && binding.level > spell.level ? text('skills.cast_level', { level: binding.level }) : '';
    view.typeMark.clear();
    const type = binding?.damageType;
    if (type) view.typeMark.poly([1, SLOT - 1 - TYPE_MARK, 1 + TYPE_MARK, SLOT - 1, 1, SLOT - 1]).fill({ color: DAMAGE_COLORS[type] });
    // What the spell was bound to do (Blindness or Deafness), a corner in its condition's colour.
    const variant = binding?.variant;
    if (variant) view.typeMark.poly([1, SLOT - 1 - TYPE_MARK, 1 + TYPE_MARK, SLOT - 1, 1, SLOT - 1]).fill({ color: VARIANT_COLOURS[variant] });
  }

  /**
   * A potion or scroll was used from the square (its count fell, or the last went and the square emptied): its picture flares
   * up and fades away over the square.
   */
  private startVanish(view: SlotView): void {
    if (view.icon.texture === Texture.EMPTY) return;
    view.vanish.texture = view.icon.texture;
    view.vanishLeft = VANISH_UPDATES;
    view.vanish.visible = true;
  }

  /** The flare of a used potion or scroll, an update on: swelling, fading. */
  private updateVanish(view: SlotView): void {
    if (view.vanishLeft <= 0) return;
    view.vanishLeft--;
    const done = 1 - view.vanishLeft / VANISH_UPDATES;
    view.vanish.scale.set((SLOT / Math.max(1, view.vanish.texture.width)) * (1 + VANISH_SWELL * done));
    view.vanish.alpha = 1 - done;
    view.vanish.visible = view.vanishLeft > 0;
  }

  /** How many of a square's potion or scroll the bag holds; one fewer than last time (or the square emptied) flares it away. */
  private updateCount(view: SlotView, binding: QuickBinding | null, player: Player, emptied: boolean): void {
    const uses = usesItem(binding);
    const count = uses ? countOfKind(player.inventory, uses.type, uses.kind) : null;
    const used = view.count !== null && (emptied || (count !== null && count < view.count));
    if (used) this.startVanish(view);
    if (view.count !== count || used) view.chargesTag.text = count === null ? '' : String(count);
    view.count = count;
  }

  /** One square for the player's spell in it: its picture, whether it is picked, learnt and recovering. */
  private updateSlot(view: SlotView, slot: number, player: Player): void {
    const binding = quickBinding(player, slot);
    const key = bindingKey(binding);
    // A potion or scroll square emptied because the last was used: it flares away (before the picture goes).
    if (view.bound !== key && usesItem(binding) === null && view.count !== null) this.updateCount(view, binding, player, true);
    if (view.bound !== key) this.showBinding(view, binding, player.heroClass);
    const active = chosenQuickSlot() === slot;
    if (view.active !== active) {
      view.active = active;
      this.drawFrame(view);
    }
    this.updateCount(view, binding, player, false);
    this.updateVanish(view);
    const locked = !!binding && (isSpellId(binding.spell)
      ? player.playerStats.level < spellLevelFor(heroClass(player.heroClass), binding.spell)
      : actionBlocked(player, binding) || view.count === 0);
    if (view.locked !== locked) {
      view.locked = locked;
      view.icon.alpha = locked ? LOCKED_ALPHA : 1;
    }
    this.updateShade(view, binding, player.spellbook?.recovery[slot] ?? 0, player);
    this.updateCharges(view, binding, player);
  }

  /** A feature used by charges shows how many are left in the top right corner (a potion's or scroll's count is its own). */
  private updateCharges(view: SlotView, binding: QuickBinding | null, player: Player): void {
    if (view.count !== null) return;
    const feature = featureOfBinding(binding, player.heroClass);
    // A warlock's pact spell shows the pact slots ready (systems/PactMagic.ts).
    const pact = binding && isPactSpell(player, binding.spell) ? player.pactSlots?.charges ?? null : null;
    const charges = feature?.charges ? featureCharges(player, feature.id) : pact;
    if (view.charges === charges) return;
    view.charges = charges;
    view.chargesTag.text = charges === null ? '' : String(charges);
  }

  /**
   * The time left until it is ready, over its shade: whole seconds from TENTHS_BELOW up, tenths under it (where a moment
   * matters), written again only when what it shows changes.
   */
  private updateTime(view: SlotView, left: number): void {
    const seconds = left / TICKS_PER_SECOND;
    const shown = left <= 0 ? 0 : seconds >= TENTHS_BELOW ? Math.ceil(seconds) : -Math.ceil(seconds * 10);
    if (view.timeShown === shown) return;
    view.timeShown = shown;
    view.timeTag.text = shown === 0 ? '' : shown > 0 ? String(shown) : (-shown / 10).toFixed(1);
    view.initials.visible = shown === 0;
  }

  /** The shade over a spell recovering, by the share of its recovery left. */
  private updateShade(view: SlotView, binding: QuickBinding | null, recovering: number, player: Player): void {
    const spell = binding && isSpellId(binding.spell) ? castDef(SPELLS[binding.spell], binding.level, player.playerStats.level) : null;
    const feature = featureOfBinding(binding, player.heroClass);
    // A warlock's pact spell waits on the pact slots: shaded only while none is ready, until the next comes back.
    const pact = !!binding && isPactSpell(player, binding.spell);
    let left = pact ? ((player.pactSlots?.charges ?? 1) > 0 ? 0 : pactRecharge(player)) : recovering;
    const recovery = pact ? PACT_RECHARGE_TICKS : spell?.recoveryTicks ?? 0;
    const total = spell ? recovery : feature ? featureCooldown(feature, player.playerStats.level) * TICKS_PER_SECOND : 0;
    // A weapon action used is shaded whole until a short rest gives it back.
    const action = binding ? bindingActionId(binding.spell) : null;
    const used = !!action && actionSpent(player, action);
    const shadeH = used ? SLOT : total > 0 && left > 0 ? Math.ceil(SLOT * Math.min(1, left / total)) : 0;
    if (used) left = 0;
    this.updateTime(view, shadeH > 0 ? left : 0);
    if (view.shadeH === shadeH) return;
    view.shadeH = shadeH;
    view.shade.clear();
    if (shadeH > 0) view.shade.rect(0, 0, SLOT, shadeH).fill({ color: 0x000000, alpha: SHADE_ALPHA });
  }

  update(player: Player | undefined): void {
    this.player = player;
    if (!player) return;
    const count = shownSquares(player.heroClass);
    if (count !== this.shownCount) this.placeRow(count);
    this.updateRow();
    for (let i = 0; i < count; i++) this.updateSlot(this.slots[i], this.slotAt(i), player);
    this.updateBinding();
    this.dropStaleHover();
    this.updateTip(player);
    // Alt held or let go: the tooltip shows its whole story or its short one.
    this.tip.refresh();
  }

  /**
   * A square the pointer has left without its pointerout (the bar moves between layers as a binding starts and ends, and the
   * pointer's leaving is not heard then): its hover, tooltip and claim on the pointer are let go, so clicks fight again.
   */
  private dropStaleHover(): void {
    if (this.hovered < 0) return;
    const p = pointer();
    const size = SLOT * this.scale;
    const x = this.left + this.slotX(this.hovered) * this.scale;
    if (p.x >= x && p.x <= x + size && p.y >= this.top && p.y <= this.top + size) return;
    claimPointer(this.slots[this.hovered].square, false);
    setOverQuickSquare(false);
    this.hovered = -1;
  }

  /** Shift held or let go: the squares show the other row, their key tags and the frame coloured so (blue for Shift's). */
  private updateRow(): void {
    const row = quickRow();
    if (row === this.shownRow) return;
    this.shownRow = row;
    const shifted = row > 0;
    this.frame.tint = shifted ? SHIFT_FRAME_TINT : 0xffffff;
    this.slots.forEach((view, i) => {
      view.keyTag.text = codeLabel(QUICK_KEYS[i]);
      view.keyTag.fill = shifted ? SHIFT_KEY_COLOR : THEME.buttonText;
    });
  }

  /** While a spell waits for a square the squares breathe and a line says what to do; the inventory shutting ends the wait. */
  private updateBinding(): void {
    if (pendingBinding() && !isInventoryOpen()) cancelBinding();
    const waiting = pendingBinding();
    this.prompt.visible = !!waiting;
    if (!waiting) {
      this.breath = 0;
      for (const view of this.slots) view.square.scale.set(1);
      this.glowFrame(0);
      return;
    }
    const spell = CATALOG[waiting.spell] ?? { name: this.player ? bindingName(waiting, this.player.heroClass) : waiting.spell, level: 0 };
    const level = waiting.level > spell.level ? ` (${text('skills.cast_level', { level: waiting.level })})` : '';
    const full = bindRefusal();
    this.prompt.text = full ? text('skills.bind_replace', { what: full }) : text('skills.bind_prompt', { spell: spell.name, level });
    const phase = (Math.sin((this.breath++ / BREATH_PERIOD) * 2 * Math.PI) + 1) / 2;
    for (const view of this.slots) view.square.scale.set(1 + BREATH_SWELL * phase);
    this.glowFrame(Math.max(phase, Number.EPSILON));
  }

  /** The tooltip of the square under the pointer, just over it (asked for every update, so holding Alt shows its whole story). */
  private updateTip(player: Player): void {
    const view = this.slots[this.hovered];
    // Nor while an item dragged from the inventory is over a square: the gold edge says enough.
    if (!view || pendingBinding() || this.dropSlot >= 0) {
      this.tip.hide();
      return;
    }
    const level = player.playerStats.level;
    const slot = this.slotAt(this.hovered);
    const shown = this.topic;
    if (!shown || shown.slot !== slot || shown.bound !== view.bound || shown.level !== level) {
      const tip = slotTopic(quickBinding(player, slot), player);
      this.topic = { slot, bound: view.bound, level, tip };
    }
    // Asked for at the bar itself, it is kept inside the area above it: just over the squares.
    const top = this.top;
    const size = SLOT * this.scale;
    const square = { x: this.left + this.slotX(this.hovered) * this.scale, y: top, w: size, h: size };
    if (this.topic) this.tip.showAt(this.topic.tip, square, { w: GAME_WIDTH, h: top }, 'above');
  }


  destroy(): void {
    for (const view of this.slots) view.icon.mask = null;
    this.tip.hide();
    abandonBinding();
    releaseQuickSquares(this.drops);
  }
}

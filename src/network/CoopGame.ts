import { updateBackpacks } from '../systems/BackpackSystem';
import type { LevelMap } from '../level/LevelMap';
import { world, localPlayer, noIntents, releaseControls } from '../world';
import type { Entity, PlayerSlot } from '../world';
import type { Level } from '../level/Level';
import { createPlayer } from '../entities/PlayerFactory';
import { handleGuestCommand, playerInSlot } from '../game/PlayerActions';
import { restorePlayer } from '../game/Run';
import { pausingSeat, resetPause, setSeatPaused } from '../game/Pause';
import { cleanName } from '../game/Settings';
import { sound } from '../audio/SoundPlayer';
import { vfxEvents } from '../render/VfxPlayer';
import { flameEvents } from '../systems/Snuff';
import { updateThrowAim } from '../systems/ThrowAimSystem';
import type { VfxShot } from '../render/VfxPlayer';
import type { SfxName } from '../audio/SoundPlayer';
import { screenToWorld } from '../render/Camera';
import { beginPerception } from '../ai/perception/spatial';
import { updateInput } from '../systems/InputSystem';
import { updateTargeting } from '../systems/TargetSystem';
import { updateInventoryToggle } from '../systems/InventorySystem';
import { updateShop } from '../systems/ShopSystem';
import { mirrorSealedDoors } from '../systems/DoorSystem';
import { flushRemoved } from '../systems/DeathSystem';
import { coop } from './CoopSession';
import { captureWorld, WorldReplica } from './WorldSync';

/** Guests start beside the host, by join order, so nobody stands inside anyone else. */
const GUEST_OFFSETS = [[28, 0], [0, 28], [28, 28]] as const;
/** A guest's controls older than this are treated as let go. */
const STALE_INPUT_MS = 500;
/** The host sends the world every this many ticks: 20 updates a second. */
const SEND_EVERY_TICKS = 3;
const GUEST_MINIMAP_COLOR = 0x40c0ff;

/** The name of whoever has the game paused, as the others see it ('' when nobody has). */
export function pauserName(): string {
  const seat = pausingSeat();
  if (!seat) return '';
  // Sent as names are: the guests check it like any other.
  return cleanName(playerInSlot(seat)?.playerName ?? coop.nameOf(seat) ?? '');
}

/** Names a player's character for the others to see. */
function setName(entity: Entity, name: string): void {
  if (entity.playerName === undefined) world.addComponent(entity, 'playerName', name);
  else entity.playerName = name;
}

/**
 * The host's side of a co-op level: it runs the game for everyone. Each guest gets a character steered
 * by the controls its browser sends; the world goes back out twenty times a second.
 */
export class HostGame {
  private departed: PlayerSlot[] = [];
  private networkTick = 0;
  private readonly seed: number;
  private wasConnected = coop.connected;
  // The hooks this level installed; the next level's are put in before this one is torn down.
  private readonly onLeave = (slot: PlayerSlot) => {
    this.departed.push(slot);
    // A guest who leaves with the pause menu open lets go of the game.
    setSeatPaused(slot, false);
  };
  private readonly onEffect = (name: SfxName, x?: number, y?: number) => coop.sendSound(name, x, y);
  private readonly onVfx = (shot: VfxShot) => coop.sendVfx(shot);
  private readonly onKindle = (x: number, y: number, radius: number) => coop.sendKindle(x, y, radius);

  /** `map`: the dungeon just built, sent to every guest so they build the very same one. */
  constructor(host: Entity, spawn: { x: number; y: number }, seed: number, depth: number, map: LevelMap) {
    setName(host, coop.nameOf('host') ?? coop.hostName);
    resetPause();
    // A saved game taken up has already put back the heroes of the guests who take them up (game/SaveRestore.ts).
    coop.guestSlots().forEach((slot, i) => {
      const saved = playerInSlot(slot);
      if (saved) this.adoptGuest(saved, slot);
      else this.addGuest(slot, spawn, i);
    });
    coop.onLeave = this.onLeave;
    coop.onCommand = handleGuestCommand;
    sound.onEffect = this.onEffect;
    vfxEvents.onPlay = this.onVfx;
    flameEvents.onKindle = this.onKindle;
    this.seed = seed;
    coop.startLevel(seed, depth, map);
  }

  private addGuest(slot: PlayerSlot, spawn: { x: number; y: number }, index: number): void {
    const [dx, dy] = GUEST_OFFSETS[index] ?? [0, 0];
    const guest = createPlayer(spawn.x + dx, spawn.y + dy, coop.classOf(slot));
    world.addComponent(guest, 'playerSlot', slot);
    restorePlayer(guest);
    this.adoptGuest(guest, slot);
  }

  /** A guest's hero answers to the controls their browser sends, under the name they go by. */
  private adoptGuest(guest: Entity, slot: PlayerSlot): void {
    const at = guest.position ?? { x: 0, y: 0 };
    world.addComponent(guest, 'remoteInput', true);
    world.addComponent(guest, 'aimWorld', { x: at.x, y: at.y + 1 });
    setName(guest, coop.nameOf(slot) ?? slot);
    guest.minimapColor = GUEST_MINIMAP_COLOR;
  }

  /** Before the simulation runs: guests who left take their character with them, the rest steer theirs. Returns true when every guest just dropped out. */
  beforeTick(paused: boolean): boolean {
    this.removeDeparted();
    const lost = this.wasConnected && !coop.connected;
    this.wasConnected = coop.connected;
    if (paused) coop.clearInputs();
    else this.applyGuestInput();
    return lost;
  }

  /** After the simulation: the world goes out to the guests, with whether the game is paused and by whom. */
  afterTick(paused: boolean): void {
    if (++this.networkTick % SEND_EVERY_TICKS !== 0 || !coop.connected) return;
    coop.sendState(captureWorld(paused, this.seed, paused ? pauserName() : ''));
  }

  private applyGuestInput(): void {
    const now = performance.now();
    for (const slot of coop.guestSlots()) {
      const guest = playerInSlot(slot);
      if (!guest) continue;
      const { frame, at } = coop.inputOf(slot);
      // Controls that stopped arriving are let go of, rather than held down for ever.
      if (!frame || now - at > STALE_INPUT_MS) {
        releaseControls(guest.playerInput);
        continue;
      }
      guest.playerInput = structuredClone(frame.input);
      guest.aimWorld ??= { x: 0, y: 0 };
      guest.aimWorld.x = frame.aim.x;
      guest.aimWorld.y = frame.aim.y;
      // Button presses count once; the next stale tick must not repeat them.
      frame.input.intents = noIntents();
    }
  }

  private removeDeparted(): void {
    for (const slot of this.departed.splice(0)) {
      const leaver = playerInSlot(slot);
      if (leaver) world.addComponent(leaver, 'removed', true);
    }
    flushRemoved();
  }

  dispose(): void {
    if (coop.onLeave === this.onLeave) coop.onLeave = null;
    if (sound.onEffect === this.onEffect) sound.onEffect = null;
    if (vfxEvents.onPlay === this.onVfx) vfxEvents.onPlay = null;
    if (flameEvents.onKindle === this.onKindle) flameEvents.onKindle = null;
  }
}

/**
 * A guest's side of a co-op level: it builds the dungeon from the host's seed, draws the world the host
 * sends, and sends back what this player presses. Panels (shop, inventory) open here; what they change
 * is asked of the host.
 */
export class GuestGame {
  readonly replica = new WorldReplica();
  /** The game stands still for everyone (someone has the pause menu open), and who paused it. */
  hostPaused = false;
  pausedBy = '';
  private readonly aim = { x: 0, y: 0 };

  private readonly onState = () => this.applyHostState();

  /** `onStart`: the host began the next level. */
  constructor(private readonly onStart: () => void) {
    this.replica.localSlot = coop.slot;
    coop.onState = this.onState;
    coop.onStart = onStart;
  }

  private applyHostState(): void {
    // An update still in flight from the previous level must not be drawn into this one.
    if (!coop.latest || coop.latest.state.seed !== coop.level?.seed) return;
    this.replica.apply(coop.latest.state);
    this.hostPaused = coop.latest.paused;
    this.pausedBy = coop.latest.state.pausedBy;
  }

  /** One tick of the guest's own work; `idle` (paused, disconnected) sends no keys at all. */
  tick(level: Level, idle: boolean): void {
    beginPerception();
    updateInput();
    if (!idle) {
      updateThrowAim();
      updateTargeting();
      updateInventoryToggle();
      updateShop();
      updateBackpacks();
    }
    this.sendInput(idle);
    this.replica.glide(performance.now());
    mirrorSealedDoors(level);
  }

  private sendInput(idle: boolean): void {
    const me = localPlayer();
    if (!me) return;
    const input = structuredClone(me.playerInput);
    if (idle || me.respawnTicks !== undefined) releaseControls(input);
    const aim = screenToWorld(input.mouseX, input.mouseY, this.aim);
    coop.sendInput(input, { x: aim.x, y: aim.y });
  }

  dispose(): void {
    if (coop.onState === this.onState) coop.onState = null;
    if (coop.onStart === this.onStart) coop.onStart = null;
  }
}

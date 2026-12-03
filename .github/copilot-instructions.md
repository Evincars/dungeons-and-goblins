<!-- Generated from AGENTS.md by `npm run rules:sync`. Edit AGENTS.md instead. -->

# Dungeons & Goblins — rules for AI coding assistants

These rules apply to every AI assistant (Claude, Copilot, Codex, Cursor, Gemini, …) and to human
contributors. This file is the single source of truth: `CLAUDE.md` imports it and
`.github/copilot-instructions.md` is generated from it with `npm run rules:sync` — edit only this file.
The rules are shared with Catacomb Snatch Redux, the game this one was adapted from.

You act as a **senior game engine architect** specialising in TypeScript, Pixi.js v8 and ECS
(Miniplex v2). Whenever you write or refactor game code, follow the rules below. When a rule and
existing code disagree, the rule wins: fix the code you touch.

## Before you finish any change

```bash
npm run check   # tsc --noEmit + style gate (nesting, casts) + gameplay tests
npm run build   # production build
```

All three must pass. `npm run lint:style` (`scripts/check-style.mjs`) enforces rules 1 and 5 mechanically.

## 1. No deep nesting (max 2 levels)

- Control flow (`if`, `for`, `while`, `switch`, `try`) nests **at most two levels** inside a function.
  An `else if` chain counts as one level.
- Use **guard clauses** (`if (!condition) continue;` / `return;`) to keep code flat.
- Extract complex boolean conditions into domain-named helpers or locals
  (`canSpot(mob, player)`, `isInReach(player, target)`, `const sealed = …`).
- Two-dimensional tile scans use `forEachTile` / `someTile` from `src/level/Grid.ts` instead of two
  nested loops with logic inside.

## 2. High-performance game loop (O(1) over O(N²))

- **No unnecessary allocations in code that runs every tick**: no `.find()`, `.filter()`, `.map()`,
  spread copies (`[...query]`) or fresh object/array literals inside per-frame loops.
- **Never call `world.with(...)` inside a function that runs per tick.** Miniplex resolves it by
  normalising the config and scanning every registered query. Declare queries once at module level
  (`const chests = world.with('position', 'chest');`) or use the shared ones in `q` (`src/world.ts`).
- Pre-compute lookups (`Map<Key, Entity>`, `firstPlayer()`) before iterating instead of
  scanning inside the loop.
- Reuse scratch objects: `BoxPool` / `boxAround(…, out)` (`src/core/geometry.ts`) for collision boxes,
  module-level scratch results for hot queries, pooled Yuka `Vector3`s for steering.
- Spatial questions ("what is within r of here") go through the rbush index
  (`src/ai/perception/spatial.ts`), not a scan of every entity.

## 3. Use the project's libraries — do not reinvent them

| Task | Use | Where |
|---|---|---|
| Entities, components, queries | **Miniplex v2** | `src/world.ts` |
| Graph search: A*, Dijkstra, BFS, priority queue | **Yuka** `AStar`, `Dijkstra`, `BFS`, `PriorityQueue` over `TileGraph` | `src/level/TileGraph.ts`, `src/level/TileSearch.ts` |
| Steering, path following, separation | **Yuka** `Vehicle`, `FollowPathBehavior`, `SeparationBehavior` | `src/ai/execution/driving.ts` |
| Goal arbitration / Utility AI | **Yuka** `Think`, `GoalEvaluator` | `src/ai/decision/utility.ts`, `src/ai/decision/tactics.ts` |
| State machines (new AI or UI states) | **Yuka** `StateMachine`, `State` | `src/ai/decision/states.ts` |
| Math helpers (clamp, random ranges) | **Yuka** `MathUtils` | — |
| 2-D vectors, rectangles, hit boxes | **Pixi.js** `Point`, `Rectangle` (`intersects`, `pad`) | `src/core/geometry.ts` |
| Static terrain batches | **Pixi.js v8** `ParticleContainer` + `Particle` | `src/render/StaticTileLayer.ts` |
| Sprites, animation, rendering | **Pixi.js v8** `Sprite`, `AnimatedSprite`, `Container` | `src/render/` |
| 2-D spatial queries (R-tree) | **rbush** | `src/ai/perception/spatial.ts` |
| Peer-to-peer networking | **PeerJS** (WebRTC) | `src/network/CoopSession.ts` |
| Sound effects, music and ambience (loading, sprites, pitch, pan, fades, streaming) | **Howler** | `src/audio/` |
| Particle effects (sparks, embers, spells) | **NixieFX** (`nixie-fx`): the editor project `vfx/`, every effect built by `scripts/vfx-effects.mjs` (`npm run vfx:effects`; tune the numbers there, a run writes over edits made in the editor), exported by `npm run vfx:export` to `public/vfx` (restart a running dev server after), played by one `PixiVfxRenderer` | `src/render/Vfx.ts` |

- Never write your own A*, Dijkstra, heap, spatial hash, vector or bounding-box class.
- **Yuka first for graphs and pathfinding.** Add another graph library only for an algorithm Yuka
  genuinely lacks, and say why.
- `@pixi/tilemap` was removed: Pixi v8's `ParticleContainer` does the job natively.
- Passability and step costs go into the `StepCost` passed to a search, never into the graph topology,
  so one `TileGraph` per level serves every walker without rebuilding.
- New dependencies need a reason a listed library cannot meet.

## 4. Single responsibility

- One system or method does one job. A method that validates, resets and clones is three helpers.
- Systems stay plain functions over queries; a long system becomes a short loop over named
  per-entity helpers (`updateHealthBar`, `resolveSwing`, `openChest`).
- Scenes orchestrate; game rules, persistence and networking live in their own modules.

## 5. TypeScript

- **`satisfies` instead of `as`.** Check a literal against a type with `satisfies` and keep its precise
  type: `export const MOB_CONFIGS = {…} as const satisfies Record<MobType, MobConfig>;`
- Narrow with **type guards** (`isMobType`, `isEquipSlot`, `isPlayer`, `isMob` in `src/world.ts`;
  `isRecord`, `hasKey` in `src/core/guards.ts`) rather than casting. Model the domain with literal unions
  (`MobType`, `TacticRole`, `ActionName`) derived from `as const` tuples.
- The only allowed `as` (besides `as const`) is at a **parse boundary** — untrusted input that is fully
  validated right after — with a comment containing "parse boundary" on the line above.
- `strict` is on: no `any`, no non-null assertions on data that may really be missing; use
  `import type` for types.

## 6. Error handling and logging

- Raise **typed errors** from `src/core/errors`: `ValidationError` (bad data: saves, packets, maps),
  `LoadError` (fetch/decode), `NetworkError`, `StateError` (impossible state). Each carries a `code`
  and structured `context`. Use `ensure(condition, message, context)` for validation.
- **Expected failures are values**: return `Result<T>` (`attempt`, `attemptAsync`, `ok`, `err`) from
  operations the caller must handle (loading saves, settings, network actions). Exceptions are for
  bugs and for unwinding out of deep validation.
- **Never swallow an error.** No empty `catch {}` / `.catch(() => {})`. Handle it, or `report(error,
  message, scope)` it, or `reportRejection(promise, …)` a fire-and-forget promise.
- **Never call `console.*`.** Get a scoped logger with `createLog('ai')` and use `debug/info/warn/error`.
  Log sinks extend the abstract `Log` class (`src/core/log/Log.ts`); `ConsoleLog` is installed by
  default. To ship logs elsewhere, write e.g. `class ServerLog extends Log { protected write(entry) {…} }`
  and call `useLog(new ServerLog())` — no other code changes.
- `installGlobalErrorHandlers()` (called in `main.ts`) logs anything that still escapes.
- Show players `error.message`; keep stack traces and context for the log.

## 7. Constants and tuning

- No magic numbers in logic: name them (`const PIT_LOOKAHEAD = 16;`) with a doc comment saying what
  they mean in game terms.
- Tuning tables live together: sword and spell in `src/entities/WeaponStats.ts`; mobs in
  `src/entities/MobFactory.ts` (`MOB_CONFIGS`); gold from kills and from searching openable props (`KILL_GOLD`,
  `STASH_FINDS`) in `src/entities/LootFactory.ts`, a chest's gear and how often it is magical (+1 to +3; Dungeon Delver's
  `magicFind` adds to the chance, its `goldFind` to the coins of chests and stashes, `foundCoins`, and its `trapResistance` halves
  the spikes) in `src/entities/Drops.ts` (with the chest tiers, `CHEST_TIERS`, in every theme: one row of
  `public/castle-izometric/chest_keys_treasure.png` each, the rarer holding dearer gear, more often magical, and more coins),
  the catacombs' spike traps (how many, where) in `src/level/generators/DungeonBuilder.ts` and their dice by depth
  (`SPIKE_DICE`) in `src/systems/TrapSystem.ts`, and which props open in `src/entities/DungeonFactory.ts`; dungeon generation in
  `src/level/generators/DungeonConfig.ts` (corridors and corners on the slant there too, and what each theme builds bigger,
  `THEME_CONFIG`; the isometric castle's room dressing in `src/level/generators/IsoDresser.ts`, the mines' in
  `src/level/generators/MineDresser.ts`; the mines' props in `src/level/MineProps.ts`, their terrain pieces in `src/level/MineTiles.ts`,
  made by `scripts/mine-sheets.py` into `public/caves2/mines-terrain.png` (keep the two in step)); the slanted wall pieces of the catacombs' and the castle's tilesets in `src/level/SlantTiles.ts`,
  made by `scripts/iso-sheets.py` into each tileset's `mainlevbuild-isometric.png` copy (keep the two in step); the Wizard's bind table, Bladesong's blades
  and the undead's stats in `src/rules/Schools.ts`, the school features' timings in `src/systems/SchoolSystem.ts`; enemy AI knobs (sight, squad sizes, flanking, trail
  following, how many press in hand to hand at once and where the rest wait, the distance skirmishers keep) in `src/ai/constants.ts`;
  the flasks, poisons, potions and elixirs (Alchemist's Fire, the Grease Bottle, Acid Vial, Holy Water — `creatures` it alone
  harms —, Basic Poison and its weapon coat, `coat`; the potions of healing, Speed, Invisibility, the elixirs of Heroism, Hill
  Giant Strength, Barkskin and the resistances, `effect`: range, splash, save, damage, burning, healing, what drinking does and
  how long, what they leave on the floor, and the item's price, weight and picture from `public/potions`, downloaded by
  `scripts/download-potion-icons.py` and pixelated by `scripts/potion-icons.sh`; their particles `POTION_VFX`,
  `render/SpellVfx.ts`) in `src/data/throwables.json` (`rules/Throwables.ts`; what an elixir does to the sheet, `rules/Elixirs.ts`); the spell
  scrolls in `src/data/scrolls.json` (each a spell of `spell-list.json` matched by name, its name and icon in `public/scrolls`,
  made by `scripts/download-scroll-icons.py` and pixelated by `scripts/scroll-icons.sh`; only spells the game casts are made into
  scrolls, priced by level, `rules/Scrolls.ts`); how much a hero carries (15 pounds a point of STR, in kilograms) in
  `src/rules/Encumbrance.ts`; the D&D weapons in `src/data/weapons.json`
  (every weapon of both D&D tables: damage, sort, properties, range in feet (every distance the game tells or reads is in feet, `rules/Scale.ts`), versatile dice, price, weight, and its pictures in
  `public/weapons`, one found weapon each, no two kinds sharing a picture) and the armour and robe in `src/data/armors.json` (AC, DEX
  cap, the STR needed to put it on at all, stealth, price, weight; a suit's picture a column of `public/armors.png`, whose first four
  rows are colours picked at random for each suit made), the shields in `src/data/shields.json` (the same fields, their pictures in
  `public/weapons`; a new kind may reuse another's). These files are the single source: `src/rules/WeaponTable.ts` and
  `ArmorTable.ts` read and check them, `ItemCatalog.ts` makes the items from them, and every rule in
  play follows them (finesse, light for two-weapon fighting, two-handed, reach, loading, range and its disadvantage, versatile,
  heavy armour's STR); the weapon actions each weapon unlocks with proficiency in the main hand in `src/data/weapon-actions.json` (`rules/WeaponActions.ts`: Baldur's Gate 3's, from bg3.wiki — cost, once a short rest or at will, damage, save and its DC bonus, the condition and its turns, how real time plays it; played by `systems/WeaponActions.ts`, the conditions they leave on foes in `systems/WeaponMarks.ts`; their icons in `public/weapon-actions`, from `scripts/download-weapon-action-icons.py`); no ability stats on gear yet; hero classes (abilities, hit points, proficiencies, features) in
  `src/data/classes.json`; feats (the Baldur's Gate 3 list: requirement, the ability each raises, `worked`, effects) in
  `src/data/feats.json`, read by `src/rules/Feats.ts` and summed per hero as `FeatEffects` (`featEffects` in `rules/Build.ts`;
  Passive Feats have their own section in the Skills tab: a toggle one is bound to the quick bar as `feat:<id>` and its key
  switches it, `player.featsOn`; an `active` one (Charger) is used with its key and recovers, `systems/FeatActions.ts`; what a
  feat asks the player to pick — Magic Initiate's cantrips and spell, Spell Sniper's cantrip, Weapon Master's weapons, an
  Elemental Adept's damage type — is offered in the level panel (`ui/FeatPicks.ts`), checked by `rules/FeatPicks.ts` and kept
  as the Improvement's `picks`; a feat's spells sit in the Skills tab's Feat spells row, are bound at their own level, count
  against no bind limit and are cast with the feat's ability, `spellcastingFor`; the Skills tab runs: class features, the
  school, Passive Feats and feat spells, then cantrips and each spell level; only `worked` feats are offered, `OFFERED_FEATS`); enemies' SRD monster blocks (creature type, AC, abilities, weapons, hit points, XP) in `src/data/stats.json`
  (with which kinds carry a bow or crossbow and how often, `ranged`, and which cast spells as what class and with which
  ability, `spellcaster`: their spells are the heroes' own from `spells.json`, cast at the party's level, so a change to a
  spell changes it for both; which carry a flask to throw and how often, `throwables`; and their SRD resistances,
  immunities and vulnerabilities, `defences` (with the conditions it is immune to, `defences.conditions`, which are applied), read by `rules/Resistances.ts` `monsterResponse` — prepared, not applied in
  play yet: `hitMob` keeps the kind of the last blow, `lastDamageType`); how hard a level is (more and tougher enemies the deeper it lies and in direct proportion
  to the heroes playing, which kinds turn up at which depth) in `src/game/Difficulty.ts`;
  castable spells (dice, recovery, save, area and its shape — sphere, cube, cone or line (Lightning Bolt), `rules/SpellArea.ts`, shared by the heroes, the enemies and the aim guide — effect; a buff, zone or puddle's duration and concentration) in
  `src/data/spells.json`; every spell of Baldur's Gate 3 the game knows (name, level, school, the classes that learn it,
  the Eldritch Knight's, its BG3 text and icon) in `src/data/spell-list.json`, made by `scripts/bg3-spells.mjs` from the BG3
  wiki (it matches spells to the icons `scripts/spell-icons.sh` pixelates in `public/spells-icons` into
  `<name>_pixelart.png`, lightly and at twice the size, for tooltips; the class features' icons lie flat in
  `public/class-features-icons` as `<class>-[<subclass>-]<feature>.png` beside a `_pixelart` copy made the same way, by
  `scripts/class-feature-icons.sh` from what `scripts/download-class-features-icons.py` downloads from bg3.wiki, and which
  feature shows which icon in `src/data/feature-icons.json`, made by `scripts/feature-icons.py` (by name, the rest by its `ALIASES`); only spells with numbers in `spells.json` are cast, the rest show greyed out, not in the game yet);
  the D&D rules behind them (range in feet and px, dice, damage types, text, At Higher Levels) in `src/data/spellbook.json`,
  made by `scripts/scrape-spells.mjs`; the SRD class features by level (passive, active or info; `worked` says whether the game plays
  them) in `src/data/features.json`; every damage type, weapon and spell, in `src/rules/DamageTypes.ts`; sound effects (clips layered, re-pitched
  and delayed into recipes; each enemy's cries, each spell's cast and impact), the music tracks and the ambient
  beds in `src/audio/SoundBank.ts` (recordings are `.webm`, the long music `.ogg`).
- Type such tables with `satisfies Record<Key, Shape>` so a missing or misspelt key is a compile error.

## 8. Design patterns for 2-D games in TypeScript (as used here)

- **Entity Component System** — entities are plain objects of optional components (`Entity` in
  `src/world.ts`); systems are functions over Miniplex queries, run in a fixed order
  (`src/systems/Simulation.ts`). Add a feature by adding a component, a factory change and a system.
- **Factory** — every entity is created by a factory in `src/entities/` (`createPlayer`, `createMob`).
- **Flyweight / data-driven config** — shared immutable stats (`SWORD_STATS`, `MOB_CONFIGS`, `PROPS`,
  `CharacterDef`s) referenced by many entities.
- **Object pool** — reuse hot-path objects (`BoxPool`, the darkness and light sprite pools, scratch vectors).
- **Spatial partitioning** — rbush R-trees for senses and proximity checks: what moves is indexed afresh every
  tick; what stays put (floor items, things to use, nests, torches) has its own tree, rebuilt only when one comes or goes.
- **Fixed-timestep game loop** — simulation advances in whole ticks; presentation runs once per frame;
  animation is driven by ticks, never by Pixi's shared ticker, so pause and co-op stay in sync.
- **Command** — input becomes data (`playerInput`, one-shot `intents`) that systems consume; the same
  path serves co-op guests, whose input frames and shop/equipment commands the host checks and applies.
- **Strategy / Utility AI** — interchangeable tactics (`direct`, `flank`, `support`) scored by Yuka
  `GoalEvaluator`s; the arbiter picks the best one for each enemy in a squad.
- **State** — scenes (`SceneManager`, with overlays such as settings over the pause menu) and enemy behaviour
  (`ai.state`: idle → alert → engage → search, run by Yuka's `StateMachine`) are explicit states.
- **Observer** — narrow callback hooks (`coop.onState`, `coop.onStart`, `sound.onEffect`) instead of globals; whoever
  installs a hook clears it only while it is still theirs (the next scene is built before the old one goes).
- **Dirty flag** — `level.tilesDirty` triggers terrain rebuilds only when tiles change.

## 9. Project map

- `src/world.ts` — Miniplex world, `Entity` component types, shared queries `q`.
- `src/systems/` — gameplay and presentation systems; `Simulation.ts` orders them. Using things goes through
  `playerUsing` (`TargetSystem.ts`): each press of "use" goes to one thing, the one the corner brackets frame
  (`MarkerSystem.ts`; `resolveUses` decides it each tick), items on the floor included. Spells and arrows stop on the
  boxes bodies bump into (`Level.blocksPoint`), not on whole wall tiles; a spell with `overObstacles` (Chromatic Orb, which also
  flies at its own `speed`, as far as any bolt) stops only on walls (`Level.blocksWallPoint`). The heroes come into a level by the stairs
  of a portal in the safe room's north wall (`portal_stairs`, they start before it) and leave by the dark portal in the exit
  room's (`portal_dark`; the castle tileset's great arches, a candelabra either side, mist breathing out of the doorway, the fog's drifting
  cloud in two thin rising sheets fading out on every side (rising out of the steps from nowhere), `systems/MistSystem.ts`; the campfires smoke, `entities/Smoke.ts`). Leaving a level goes through the exit room
  (`ExitSystem.ts`): using its portal (the `exitButton` entity, no picture of its own, its body the arch) asks only the heroes standing in that room (and whoever walks in before it is settled)
  whether to go deeper or end the run; deeper needs all of them, and whoever is outside then is left behind, dead. Its
  lever (`LeverSystem.ts`, `lever.exit`) drops the room's portcullis 5 s after one pull, for good (`DoorSystem.ts`, `door.exit`).
- `src/ai/` — enemy AI: `perception/` (rbush index, sight, player trails) → `decision/` (Yuka
  `StateMachine` states, squad tactics by Yuka `Think`, who in a squad presses in, waits or skirmishes, `engagement.ts`: only
  `MELEE_SLOTS` (3) of a squad fight a hero hand to hand, the rest hold off at `WAIT_RADIUS` and step in as a place frees,
  or turn to another hero they see with room round them; each one pressing in has its place in a ring round its target,
  `surround.ts`) → `execution/` (Yuka steering; `skirmish.ts`: a bow, a crossbow or a caster keeps its target between
  `SKIRMISH_MIN` and `SKIRMISH_MAX`, backing off from a hero who comes close, and stands to shoot between them; one waiting
  holds off facing the fight).
- `src/level/` — `Level` tiles, `TileGraph`/`TileSearch` (Yuka graph search), procedural generation
  (`generators/`: BSP rooms, some with a corner or two cut back into the wall, squared off or on the slant, each dressed by
  theme — crypt, storeroom or plain hall with a colonnade and floor grates — with brick or cobblestone walls,
  `level.cobbleWalls`; now and then a corridor runs down the slant between two rooms lying diagonally apart,
  `generators/Slants.ts`), shaped pits (`PitShapes.ts`: square, lobed or quatrefoil on 2×2
  Hole tiles; `level.overPit` tests the drawn shape, for falling in, keeping enemies out and hiding a faller), terrain
  autotiling and rendering (`TerrainAutotile.ts`, from `public/catacombs/mainlevbuild-isometric.png`: the original tileset
  with slanted faces, rims and arched pieces added under it, `SlantTiles.ts`). Slanted walls (`level.slopes`, `Slopes.ts`, in
  every theme: two tiles across for every tile down) push bodies back over the slant (`Level.pushOutOfSlopes`) rather than
  blocking whole tiles; a north one shows its face on the slant, a south one a rim that feet reach WALL_SINK behind (into the
  wall tile under it, `Level.slopeRow`) and that is drawn over them, as a straight south wall is. The castles' south walls
  (straight or slanted) are drawn a little higher over the floor (`SOUTH_WALL_RAISE`, `Theme.ts`; drawing only, not where
  bodies stop), and faces and slanted faces are drawn among the entities (`faceDepth`), in front of the dark of whatever lies
  north of them; a slanted face that ends with no face running on gets a straight face's end column. Walls, columns and
  rock spires (`PropDef.seeThrough`; only their base stops bodies, so one walks on behind them) clear in a soft ellipse
  over the heroes and foes standing behind them near the hero followed (`render/SeeThrough.ts`, `render/RevealFilter.ts`,
  `systems/SeeThroughSystem.ts`; every wall piece the ellipse spans clears, so a slant's pieces at their several depths clear
  as one), easing in and out; the floor runs on under south walls so it shows there, and the dark
  beyond the walls and off the map is the theme's void colour (`THEME_VOID`). Feet over a chasm's north rim stand on it. A level is built as the
  catacombs or a castle (`Theme.ts`, `level.theme`, `run.theme`; the ~ console's `/dungeon catacomb | castle | castle2 | mines` rebuilds the
  level as either): a castle uses only `public/castle` (its tileset's `-isometric` copy) — its tileset's pieces are mapped in `CastleTiles.ts` (stone faces
  with pilasters (also framing each decorated stretch), windows and arrow slits, arched alcoves (candles stand lit in them),
  ornate panels and gothic windows (candelabras beside them) as `wallDecor`, the great arch over passages, its legs on the
  walls beside them, stairs across north–south passages, its floors, pools `level.pools` (nobody wades in; spells and arrows
  fly over them) and 4×2 spike pits), its decor
  are the `castle_*` props (flags hang on square columns, mount `front`), and wall candles and candelabras (lightB,
  lightA) light it in place of torches and candles; its safe and exit rooms keep their own design. The third theme
  (`castle2`, `/dungeon castle2`), is the isometric castle of `public/castle-izometric` alone: its art is mapped in `IsoTiles.ts` and laid
  by `IsoTerrain.ts` (a wall with floor below shows its face two tiles tall; north slants show their face on the slant, south
  ones a rim; every other edge of the dark is rimmed, chasms more darkly; the rims along a room's south side and a chasm's
  north rim are drawn over the feet of whoever steps up to them; columns sink into the deep dark, under a rim now and then
  but never at its corner, and out in the dark on their own, never behind a face), its rooms dressed by
  `generators/IsoDresser.ts` (long slanted corners, chasms and pits of `Hole` tiles that belong to no pit — nobody steps in,
  sight and shots cross — floor tones `level.floorZones`, decor set into the faces as `wallDecor`, kept off a face's ends,
  crystal braziers and candles for light, its own foes `shade` and `grick`, `characters/IsoFoes.ts`; more
  corridors run down the slant than in the other themes; where a straight corridor two tiles wide comes out through a room's
  north wall a gateway stands over it, `layGateways`: an arch, the arch with its doors open, or the arch barred by a grate
  (its tiles `Obstacle` with a strip at their foot, seen and shot through, kept only where there is another way round) —
  the `iso_gate_*` props, made of the sheet's straight pieces by `scripts/iso-gateways.py` into `gateways.png`). Its stairs (`level.stairs`: the U-shaped block of `mainlevbuild1.png` is stairs, never
  face decor) lie only across straight north–south corridors two tiles wide (its middle, the steps; for now never in an
  east–west one). The fourth theme, the forgotten mines (`mines`, `/dungeon mines`), is built from the cave set of `public/caves2`
  alone, on a bigger map of smaller caverns joined by many corridors down the slant (`THEME_CONFIG`): no cavern is a rectangle
  (`generators/MineDresser.ts`): its corners are cut on the slant, spurs of rock jut from its north and south walls
  (`cutSlantSpur`, `generators/Slants.ts`), the rock steps forward along them and bulges from its sides, outcrops stand in the
  bigger ones, and nothing (rock, drop, fence) may cut a part of it off from the rest (`keepWhole`, Yuka BFS); their faces
  (`MineTerrain.ts`) stand four tiles tall over the dark rock tops, cut short where whatever lies close behind leaves less rock
  (the lip of the face kept, the rim of the rock behind it over the cut; no end drawn where a face runs on into a slanted one);
  the rock tops are the set's faint dark cobbles, cut by world position so every piece of them runs on (`MINE_FILL`), rimmed
  with rings of stone on every side floor touches (the west and east rims the north one turned), knotted where rims meet;
  patches of other earth lie about (a `FloorZone` with `patch`, a ragged ellipse), and where tones of earth meet the edge wanders
  across the tiles (`MineGround.ts`: a dual grid of cells between tile middles, each tone's share fading from its corners and
  moved by world-position noise; the cuts baked into one atlas by `render/MineGroundAtlas.ts`); an abyss with ragged edges and a
  rock bridge, or a great ragged pit grown up to a ledge a tile wide along the rock, is a drop anyone falls into (`OPEN_CHASMS`,
  `Theme.ts`: no box stops them), drawn as the set's pit is (pebbles round its brinks, dark thorns over the floor along the north
  one, a cliff of grey-blue cobbles under it fading into the dark, and out at a side where no cliff runs on), fenced only along
  stretches of its straight brinks (a fence blocks the strip at its foot), old pit props sinking into its dark; holes a body's size and bigger open in the floor (pits of shape `hole`, `PitShapes.ts`, their art
  and open dark in `MINE_HOLES`, `MineTiles.ts`; feet over the dark fall in); the old timbering (whole frames only, never the
  sheet's loose beam heads and lengths) stands against faces of full height, lanterns of cold light that flicker (no torches) on
  posts and hung on the rock with cobwebs and bracket fungi, and rocks, stones and rubble (their bases measured from the art, as
  deep as their bulk stands, so nobody stands inside one), stalagmites, mushroom tables and roots strew the floor, reeds, flowers
  and mushrooms grow in clumps by the brinks of drops and holes, the rock's feet and the edges of other earth, pebbles and small
  stalagmites gather at the rock's feet (wall props hang as high as `PropDef.hang` says). Where two slants meet back to back (a spur's point) each corner of a body is pushed
  back by the slant it lies over (`Level.pushOutOfSlopes`). Soft edges between kinds of ground (`GroundBlend.ts`: the softer, mossy patches included, runs over the harder along a
  ragged line that wanders by world position and runs on from tile to tile; baked into one atlas by `render/BlendAtlas.ts`), fog of war (`FogRenderer.ts`: per-corner fading buffer, blurred, with
  drifting mist), lighting (`LightRenderer.ts`: a dim ambient multiplied over the scene; every flame, the torch each hero carries
  included, breathes in reach and brightness on three out-of-step waves; crystals shine steadily), and `LevelMap.ts` (a generated
  level as validated JSON, gzipped to send or save).
- Now and then (`CAVE_ZONE_CHANCE`, `DungeonBuilder.ts`) a catacomb level (its maps are bigger, 112×52, `THEME_CONFIG`) runs
  through caverns in its middle (`generators/CaveZone.ts`: the rooms in the middle band of the map become caves, `room.cave`,
  furnished as cave halls, `level.caveZone`): a ragged chasm runs down through them from the top of the map to the bottom
  (`Hole` tiles of no pit, a drop, `OPEN_CHASMS`: whoever steps out over its dark falls, a little reserve at a brink but
  none off a bridge's edge; tiles of ground it leaves jutting into it fall in too), wide through the biggest cavern, crossed by wooden
  bridges (`level.bridges`, floor nothing is set on) only where they are needed to reach everything; floor it cuts off is
  lost to it. The caverns are drawn from the cave set `public/caves/MainLev2.0.png` (`level/CaveTerrain.ts`): rock walls of
  heaped stones (their rims and cliffs read quarter by quarter from the dark rock block, the side rims' stones spilling a
  few pixels over the ground so the edges wander — drawn from the block with its black cleared, `cave_rock_cut`, and
  stopping bodies only where its stones are, below a wall's top edge, `level/CaveShape.ts` — as do the stones at a cliff's
  foot; a corridor down the slant leans: its rim (with the dark under it) or cliff is the rock sheared down the slant at
  load, `cave_slant_*`, `buildCaveSlants`, with the rim or cliff's end where it meets open ground; where the caverns meet the catacombs the bricks end in their edge), cave ground with patches of
  purplish heath, the chasm drawn from the set's chasm block (its ragged brinks cut from the block's ring with the ground cleared,
  `cave_brinks`, `buildCaveBrinks`, over the ground beside it; the cliff falling into the dark under ground to its north; the
  even dark of the block's middle), and the bridge's planks (their
  ends resting on the ground beyond the brinks, under the rock where they run into a wall) and legs (only where all below is
  dark); the rock spires block a broad base (`spireBase`, `Props.ts`); the catacombs' torches, hangings and
  spike traps stay out of them.
- Animated decor stored one frame per file (`public/catacombs` torches and candles) is padded to one height with the base
  at the bottom, so only the flame moves; the catacombs' spikes (`spike_0…4.png`) are laid two by two into a tile's frame
  by `scripts/spike-sheet.py` (`public/catacombs/spikes.png`). The catacombs' rooms have their wooden pillars (`POSTS`: solid,
  never cleared over) and stone columns standing about them, their faces hung only with their own iron
  (`CATACOMB_FIXTURES`, no trophies or armour; every other tile at most, beside torches and over anything low at the
  wall's foot) and now and then a barred gate (`barred_gate`, from the tileset, with the wall top's black behind its bars,
  `PropDef.backing`, and blue fire burning beyond them, `PropDef.fire`, `entities/WindowFire.ts`, its foot hidden by the
  sill); drain grates keep a tile clear of any wall; their faces also show stretches with vents and dark cracked stretches (`TerrainAutotile.ts` face
  styles), and where a wall juts out past another's face it ends in its edge strip all the way up its face
  (`shallowerFace`) and on up to the wall's north edge (`seamW`/`seamE`). Wall torches and campfires throw sparks from their flames, now and then an ember dropping to the
  floor (`sparks`, `systems/VfxSystem.ts`: the NixieFX effects `vfx/torch-sparks.json` and `campfire-embers.json`, one unit 16 px
  with y up, played at the root's origin, moved on a tick at a time). The wizard's spells, cantrips to the 6th level,
  play particles their whole course (`render/SpellVfx.ts`, `SPELL_VFX`): a flare in the hands as a flying spell leaves them,
  the projectile itself as particles (no sprite, no caster's bolt art: every screen follows the projectiles it has, guests'
  from the host's state), its impact where it ends, an area spell's burst over the whole of its area (a cone's or a line's
  from the hands — Burning Hands, Cone of Cold, Lightning Bolt —, one thrown at a point after a flare in the hands; Chain
  Lightning's bolt from above on each body it catches, `strike`), a buff's flash round the caster as it is cast (no library halo with it) — Blade Ward, Shield and Stoneskin keep an aura round the hero
  while they last (`BUFF_AURAS`), Mage Armour shows only as it is cast —, a zone's particles over it while it lasts (Cloud of
  Daggers, Cloudkill), a healing spell's column of blue light round each hero mended (every healing spell, `heal-pillar`, cast to
  `healing_miracle_cast_01`, `cast_heal`); each spell its own look, after its description
  and Baldur's Gate.
  One-shots are asked for with `playVfx` (`render/VfxPlayer.ts`): the co-op host sends each guest only a short `vfx` signal
  (which effect, where, which way) and every screen renders it itself. A spell without particles plays its library effect.
  The library's circle of spawn lies flat to a 2-D view: turn it into the screen's plane (`SCREEN_PLANE`, the script). Campfires stand on a ring of cobbles
  (`campfire_floor`, built at load in `assets/AssetLoader.ts`). Coffins and sarcophagi are searched like
  other stashes and may hold gear (`TOMB_GEAR_CHANCE`, `entities/LootFactory.ts`). A spike trap in a
  corridor (`spikeTrap`, `systems/TrapSystem.ts`) bites the first hero to step on it, told over their head and in the
  combat log, and stays up, harmless, after.
- `src/characters/` — side-view `CharacterDef`s (`Heroes.ts`: the main characters from `public/main-characters`; clips may
  be grids read row by row, or a frame range of a sheet; casters carry a `bolt`) and their animation-state triggers.
- `src/rules/` — the tabletop rules: dice (`Dice.ts`: d4–d20 rolls, attacks, checks; tests load the dice with
  `useDieRoller`), ability modifiers and proficiency (`Abilities.ts`), the SRD weapon and armour tables, classes
  (`Classes.ts`) and monsters (`Monsters.ts`) read from `src/data/`, `CharacterSheet.ts` (Armor Class, weapon
  damage and to-hit, the critical range, the attacks a swing makes and the off-hand blow of two-weapon fighting,
  proficiency, for heroes and enemies) and `Combat.ts` (one blow: d20 vs AC, then damage).
  Items name their rules entry with `base` and their magic with `bonus` (+0…+3) in `src/data/*.json`. Every blow
  in play goes through `systems/Strike.ts`, which logs the roll over the attacker's head (`RollLogSystem.ts`,
  drawn by `RollTextSystem.ts`) and into the level's combat log (`CombatLogSystem.ts`, one synced entity, shown by
  `ui/CombatLogPanel.ts`; `recordEvent` also writes rests, healing, kills, levels and level-panel choices, `LOG_EVENTS` in `world.ts`), and spends a won initiative's first strike as advantage (`systems/InitiativeSystem.ts`).
  Spells (`Spells.ts`, from `src/data/spells.json`: bolt, missiles, burst with a save, heal; buff, zone and water last, in
  `systems/LastingSpells.ts`: buffs on the caster (`buffs`: Blade Ward, Shield, Mage Armour, Stoneskin; False Life's temporary
  hit points), zones that strike every 6 s (`zone`, `q.zones`), puddles a thunder or lightning spell charges (a lightning bolt flying over them too) and that conduct the burst that
  charged them to everyone standing in them (`electrifyArea`, `conducted`) (`surface`, `q.surfaces`),
  and one spell held by `concentration` — one at a time: casting another ends it and all it keeps going (a zone, the lights,
  a fog, a buff on the hero it holds, `HELD_BUFFS`); it runs out with its `ticks` or once its buff is spent — that a failed
  Constitution save on every hurt ends (DC 10 or half the damage, whichever is higher, `keepConcentration`); what lasts until a long rest also
  ends on a fall, `endUntilRest`) have no slots but a
  recovery each (`spellbook.recovery`), sit on the quick bar (two rows of ten at most — the player picks how many squares show, for each hero class, and Shift's row shows as many; the keys past them do nothing —: Q R T 1–5 X C cast the first row's squares — held, the key shows the spell's aim guide, let go, it casts —
  Shift with them the second, whose squares hold the active class features until bound — told apart only by colour, its key
  tags blue and the frame tinted, no mark on the keys —; `playerInput.spellSlot`) and are cast by
  `systems/SpellSystem.ts` with effects from the library (`assets/Effects.ts`). `Spellbook.ts` reads the whole list: a class opens
  spell levels as the tabletop does, a cantrip's dice grow at hero levels 5/11/17, and a spell cast above its own level
  (the Skills tab of the inventory offers a box per level, `ui/SpellsPanel.ts`) rolls more and recovers more slowly. A click (the inventory stays open, shaded, the quick bar brought in front of it, `HudPanel.front`) binds it
  to a quick-bar square (`game/SpellBinding.ts`, `spellbook.bound`, the `bind_spell` command), a double click puts it straight on
  the first empty square shown (`appendBinding`, `freeQuickSlot`: the first row, then Shift's; at the lowest level with room, its
  kind of damage or effect still asked); a spell that can go on no square now (none empty, or every level it could be bound at
  full) is veiled in the Skills tab, its tooltip kept, as is a full level's box (`Box.disabled`); a right click on a square empties
  it (`UNBOUND`, the `unbind_spell` command; nothing comes back in its place); only a spell with its numbers in `spells.json`
  is bound and goes off (`castable`; a heal with a `radius` mends every hero within it). Damage reaching a hero carries its
  type (`hurtPlayer`): resistances halve it and immunities take it all (`rules/Resistances.ts`, listed in the Armor Class
  tooltip, `sheet.defences`). Tooltips with
  more to tell show it while Alt is held (`ui/InfoTooltip.ts`; a long text with no `more` of its own is cut short by itself),
  laid out as Baldur's Gate's: the title, a quiet `subtitle` (what kind of thing), a large `headline` ("3-18 Damage" over
  "3d6 Acid", each damage type in its colour), the text with its dice, saves and distances lit (`ui/TipText.ts`), and
  short facts in framed `chips` ("60 ft", "DEX save"; never pixels). The inventory stands at the top of the screen, clear
  of the quick bar's strip (`QUICK_BAR_HEIGHT`); the HUD's buttons tell only their name and key under the pointer (what they do is
  the title's Tips, `help.hud`); the level button wears the class features' breathing gold and comet (`ui/Comet.ts`) while a
  choice waits. Class features (`rules/ClassFeatures.ts`) fill the Skills tab above the cantrips: a worked passive is on from its
  level and a click switches it off and on (`featuresOff`, the `toggle_feature` command; `featureOn` is what effects ask, and the
  HUD's top left shows the ones on, `ui/PassiveHud.ts`: icons only, stacked down a column, what is the hero's for good
  (passives, Passive Feats, the ward, a Battle Master's dice) at the top and what comes and goes (boosts, buffs, a companion's
  Longstrider or ward) under them; a clock over an icon empties while it recovers or lasts, a count sits in its corner, and its tooltip under the
  pointer says how it stands now; beside the columns the spell held by concentration, `ui/ConcentrationBadge.ts`: its icon in a
  breathing violet frame, "Concentration", a clock, and the spell's tooltip with its time left); an active (Second Wind, Action Surge…) is bound to a quick-bar square as
  `feature:<id>` and used with the cast key (`systems/FeatureSystem.ts`; an active with several uses recovers in its share, `featureCooldown`).
  Every blow of a chain plays at the hero's own swing pace, one after another (`blowTiming`; the attack clip follows
  `swordSwing.tempo`), and the next click waits for the attack period. Action Surge doubles the attacks of every swing and
  volley for 6 s (`actionSurge`), each blow at twice its pace (`attackTempo`); Remarkable Athlete doubles the speed for 6 s (`athleteBoost`); Indomitable rerolls a failed save
  (`heroSavingThrow`) then recovers 30 s (`indomitableCooldown`); a rest makes all of them ready.
  A swing is a chain of blows (`swordSwing.blow`/`blows`: Extra Attack, Improved Extra Attack at 11; the first blow also strikes with the off-hand weapon, `systems/SwordSystem.ts`); a bow looses a
  volley (`volley`, `ArrowSystem.ts`). Every attack, the heroes' (`swordCooldown`, `arrowCooldown`) and the enemies' (`attackCooldown`),
  comes once an `ATTACK_PERIOD` (60 ticks, `entities/WeaponStats.ts`), with the blows of a chain or volley spread inside it. The Fighter's Martial Archetype (`rules/Archetypes.ts`; only the Champion is on offer
  for now, `playableArchetypes`, given at level 3 by `grantArchetype`; with more than one it is chosen in `ui/LevelChoices.ts`) gates features by `needs` in `features.json`: the Champion's critical range and Survivor, the Battle Master's
  superiority dice and maneuvers (`rules/Maneuvers.ts`, `systems/ManeuverSystem.ts`: a maneuver is readied from the quick bar and
  spends a die on the blow or the enemy blow it waits for, `Reactions.ts` for Parry and Riposte; marks on foes are the `status` component),
  and the Eldritch Knight's wizard spells (`rules/KnightSpells.ts`, a spell list of its own in `Spellbook.ts`, War Magic after a cast).
  The Rogue picks its Roguish Archetype at level 3 (Thief: Fast Hands — drinking and throwing hold back no blow —, Supreme
  Sneak — foes see the thief from two thirds as far, `ai/perception/sight.ts`; Assassin: Assassinate — advantage and a
  critical hit on a foe not yet in the fight) and has Uncanny Dodge (the first blow a round halved), Evasion (a DEX save for
  half: none on a success, half on a failure) and Reliable Talent (breaking free of webs never under 10); the Warlock its
  Otherworldly Patron at level 1 (the Fiend: Dark One's Blessing, Dark One's Own Luck, Fiendish Resilience; the Great Old
  One: Mortal Reminder, Entropic Ward, Thought Shield; the Archfey: Fey Presence, Misty Escape, Beguiling Defences), each
  adding its spells to the warlock's list (`PATRON_SPELLS`, `rules/Spellbook.ts`: the patron is the warlock's `SpellList`),
  with Repelling Blast, Pact of the Blade (proficient with every weapon) and Devil's Sight (the fog lifts twice as far)
  (`systems/ClassReactions.ts`; what is spent once between rests in `classReactions`; their icons downloaded by
  `scripts/download-class-features-icons.py Warlock`). Arcane Recovery plays its own effect (`arcane-recovery`).
  The Bard picks its College at level 3 (Lore: Cutting Words; Valour: Combat Inspiration, Extra Attack; Swords: Blade Flourish,
  Extra Attack) and has Bardic Inspiration (`inspiration` on the companion picked: its die on their next attack roll or failed
  save), Song of Rest and Countercharm; the Cleric its Divine Domain at level 1 (Life; Light: Warding Flare, Radiance of the
  Dawn, Potent Spellcasting; War: War Priest, Guided Strike, Divine Strike; Tempest: Wrath of the Storm, Destructive Wrath,
  Thunderbolt Strike, Divine Strike of thunder), each domain with its spells (`SUBCLASS_SPELLS`), and Turn Undead, Destroy
  Undead and Divine Intervention (`systems/Divinity.ts`). The hero card of the character select shows the class's features as
  icons with their tooltips.
  The Wizard follows Baldur's Gate 3 to level 12: it sees the whole wizard list (greyed above its level) but keeps only as many
  cantrips and spells of each level bound as its level allows (`rules/Schools.ts`, `roomToBind`; counted at the Skills tab's top
  right); Arcane Recovery readies the spells of 5th level and below, 60 s less 6 s a charge (`cuts` in `features.json`; `logOnly`
  entries are told only in the level panel). Its school, chosen at level 2 like an archetype (`WIZARD_SCHOOLS`), has a Skills tab
  section of its own (Transmutation is not offered for now, the Savants are left out); a wizard starts with an empty quick bar;
  the schools play out in
  `systems/SchoolSystem.ts` (`arcana`: Arcane Ward, fed by Abjuration spells, Portent, charms through the `status.charmed` hold,
  Illusory Self, Split Enchantment, Sculpt Spells' bubble (`sculpt`: heroes in it succeed on every save), Create Water's
  puddle, the Third Eye's darkvision (the fog lifts twice as far) and the sight of the invisible,
  Bladesong (a feature used by `charges`, shown on its square) with its Bladesong Charges and Climax, Song of Defence, the
  Transmuter's Stone, Grim Harvest, Empowered Evocation, Potent Cantrip; Focused Conjuration and Inured to Undeath work through
  concentration and resistance; a turn is 6 s and a rest's charge a cooldown), Improved Minor Illusion's dummy in
  `systems/DecoySystem.ts` (`decoy`; the foes it `lured` go for it and strike nothing else until it is gone) and Animate Dead's
  undead in `systems/SummonSystem.ts` (`entities/SummonFactory.ts`, `q.summons`: one for every three wizard levels, the oldest
  crumbling for a new one; they follow their master and fight, each on a steady green ring (`ConditionRingSystem.ts`), no aura over
  them, keeping apart from one another and their master (`keepApart`); foes touching one strike it). A feature with no
  counterpart in the game yet is an info entry, `worked: false`.
  Experience follows the SRD
  (`game/Progress.ts`, monster `xp`; heroes stop at `LEVEL_CAP`, 12 for now, while the tables keep all 20 levels); hit points (SRD, unscaled: hit die + CON at level 1) and hit dice are in `rules/HitPoints.ts`.
  Spells go on the quick bar only in a safe room (`player.inSafeRoom`, `systems/SafeRoomSystem.ts`); class features anywhere.
- `src/audio/` — Howler: `SoundBank.ts` (the effect recipes, music tracks and ambient beds), `SoundPlayer.ts` (effects,
  faded and panned by distance; `playSound` is relayed to co-op guests, `playLocal` is not), `Deck.ts` (one looping
  piece, faded in and out, paused when silent), `MusicPlayer.ts` (one track at a time, crossfaded; menus play `menu`,
  the intro crossfades the film's sound in and out, levels play `explore`, `systems/MusicSystem.ts` switches to
  `combat` or `boss` while enemies nearby are engaged and holds `rest` / `lament` on the level's summary (the exit
  button's question) and the end of a run) and `AmbiencePlayer.ts` (beds by area and nearness, driven by `systems/AmbienceSystem.ts`). Nothing sounds before the
  player's first click or key: `AudioUnlock.ts` holds music back until Howler has unlocked the audio on it. Only the art
  and the menus' sounds load behind the loading screen in `index.html` (`ui/LoadingScreen.ts`); audio is otherwise
  lazy: the other effects load in the background once the title is up, a bed when first heard, music streams.
- `src/entities/` — factories and stat tables. The safe rooms' trader (`entities/Trader.ts`, `public/trader`; animated by
  `systems/TraderSystem.ts`: it idles, throws its coat open when its panel opens and holds it open, closes it when the panel
  closes, nodding if they traded) sells everything there is for now (`SHOP_ITEMS`) and has a purse of its own
  (`shopNpc.gold`, `TRADER_GOLD`). Its trade screen (`ui/ShopPanel.ts`, as in Baldur's Gate 3: its wares left, the hero's bag
  right, the trader and both sides' gold between; each column with the inventory's filters and search; a row's icon, a line of
  what it does (`ui/ItemSummary.ts`) and price, the inventory's tooltip under the pointer) asks before each trade; it buys for
  half the price, `SELL_SHARE`, and offers what it bought back once, `shopNpc.resale`. Heroes set out with 10 gold
  (`STARTING_GOLD`), two flasks of Alchemist's Fire (`STARTING_FLASKS`), a vial of Basic Poison (`STARTING_POISONS`), three
  scrolls (`STARTING_SCROLLS`), the three lesser healing potions (`STARTING_POTIONS`; potions, flasks and scrolls of a kind stack on one square, `count`,
  `PlayerActions.stacks`/`addToBag`, one taken off for each used, thrown or sold, `takeOne`; a double click drinks a potion) and one of each weapon, shield and armour they are trained in, as long as it does not slow them
  (`giveStartingKit`); a hero carries 15 pounds a point of STR (`carryCapacity`, `rules/CharacterSheet.ts`; an Elixir of Hill
  Giant Strength lifts it), past 80 % of it they slow, to a walk with no sprint at all of it, and past 115 % they take nothing more (`rules/Encumbrance.ts`).
  Blood splashes from a hero or a foe a blow
  hurts (`entities/Blood.ts`, `public/blood`, small). A dead enemy, its death clip played, lies where it fell as a corpse
  (`entities/Corpse.ts`, `corpse`, synced; the newest `MAX_CORPSES` kept) on its last death frame over a pool of blood that
  spreads under it, a few of the splashes' frames darkened, flattened and scattered by the corpse's seed (`systems/CorpseSystem.ts`). `src/render/` — sheets, camera, terrain layers.
- The picture is 16:9 (`render/Camera.ts`), wider (up to 21:9) only on an ultrawide monitor, by the monitor's shape, not the
  window's; the window shows it as large as fits, with bars. In a level the mouse wheel zooms the world (not the HUD) in and
  out between the picture as made and twice as close (`camera.zoom`, `zoomBy`; `screenToWorld` follows it); the game layer
  and the light overlay are scaled, the camera follows the hero over the smaller stretch of world in view — exactly while they
  walk, gliding after a jump (a teleport, an Arcane Gate) rather than snapping there (`render/CameraGlide.ts`).
- While the hero aims, a faint guide (`systems/AimGuideSystem.ts`, drawn over the light and fog, `overLayer`) shows where
  it goes, for the spell being cast or whose quick-bar key is held, else the bow or crossbow in hand: a shot that flies
  straight (a bolt, darts, an arrow) is a dotted straight line from the hands (AIM_HEIGHT, where shots leave) through the crosshair, as far as it flies (where
  it goes off if it strikes nothing), grey, amber past a bow's normal range (disadvantage); a spell with an area shows only
  that area — a circle, a square (cube) or a cone from the hands — where it will go off (aimed past its reach, as far that
  way as it reaches), a mark under each enemy it would catch, and how far off it is, in feet. A quick-bar square recovering shows its time left over its shade (tenths under 10 s). A class feature bg3.wiki
  has no icon for shows another feature's of a like name, each borrowed icon shown by that feature alone
  (`scripts/feature-icons.py` `BORROWED`). The exit room has one campfire, in its middle, and a candelabra either side of
  its gate inside it (its lever beside the upper one).
- A ranged attack (a bow, a crossbow, a ranged spell attack, the heroes' or the enemies') made with a hostile creature
  within 5 feet is at disadvantage (`rules/CloseQuarters.ts`; `systems/CloseQuarters.ts` marks the projectile `pressed` as it
  leaves the hands); a melee spell attack is not. A spell whose caster picks its kind of damage (Chromatic Orb) is bound with
  the kind chosen in the Skills tab (a row of coloured boxes before the level boxes, `rules/DamageChoice.ts`), kept in the
  binding (`damageType`, a coloured corner on its quick-bar square) and cast with it.
- Enemies carry a flask now and then (`mobThrowable`) and throw it (`systems/ThrowSystem.ts`, an arc, `thrown`) at a hero
  they see, from beyond arm's reach, where most heroes stand: Alchemist's Fire splashes fire (a DEX save, or the body takes
  it and burns, `burning`, a round at a time until it burns out or stands in water) and leaves the floor burning; the Grease
  Bottle leaves grease. Grease (the Grease spell too) is difficult terrain (half pace) and slick: a DEX save on appearing,
  on stepping in and every round (6 s) a body stands in it, or the body slips prone (`knockedDown` for a hero, the foe's `status.prone`: it neither moves nor its
  AI acts; blows at it within 5 feet have advantage, its own at disadvantage); fire takes grease (`igniteGrease`: fire spells,
  fiery bolts, alchemist's fire) (`systems/Surfaces.ts`; flames in particles). A specter or a shadow never slips (SRD
  condition immunities, `defences.conditions` in `stats.json`, `immuneTo`). Every save against the floor or a flask shows
  over the roller's head, heroes' and foes' alike ("DEX save 14: safe", `systems/BodySaves.ts`). Puddles, grease and burning
  floor are circles as wide as the aim guide showed them (the puddle art's square frames, `PUDDLE_ART_RADIUS`), water
  with ripples, charged water with bolts, grease with oily swirls, scorched floor with glowing cracks; grease and water wink
  with glints (`grease-sheen`, `water-glint`).
- Dancing Lights (`kind: lights`, `systems/DancingLights.ts`), for lighting the dark or drawing foes away, are four glowing
  `wisp`s round an anchor held by concentration, circling the caster when cast at them, else hovering where sent, where foes
  failing a WIS save are drawn to them (`entranced`) until hurt, a hero comes close or they join the fight (a foe alert or
  engaged is never drawn). True Strike is a buff held by
  concentration (`buffs.trueStrike`) spent on the next attack roll for advantage (`systems/Strike.ts`). Friends, Light, Mage
  Hand, Minor Illusion, Bursting Sinew, Disguise Self, Enhance Leap (`jump`), Expeditious Retreat, Feather Fall, Find
  Familiar, Arcane Lock, Darkvision, Detect Thoughts, Enlarge/Reduce, Knock and Phantasmal Force are kept in `spell-list.json`
  (`hidden`) but left out of the Skills tab. A spell the game plays otherwise than the
  tabletop has its description as played in `spellbook.json` (`PLAYED_AS`, `scripts/scrape-spells.mjs`).
- Sleep (`kind: sleep`, `systems/SleepSpell.ts`) flies as a bolt and lulls the first foe it touches whose hit points are no
  more than its 5d8 (2d8 more a level up): `status.asleep`, unconscious — it neither moves nor acts, attacks at it have
  advantage and a hit within 5 feet is a critical (`critOnHit`) — until the time runs out or it is hurt (`wake`, `Hits.ts`);
  undead (`creature` in `stats.json`, `rules/Conditions.ts`) never sleep. Longstrider and Protection from Evil and Good
  (`kind: ally`, `systems/AllySpells.ts`) go to the hero under the crosshair (the aim guide's corner brackets frame them;
  `bracketPath` in `MarkerSystem.ts`), else the caster, within a touch's reach: +10 feet of speed for an hour
  (`buffs.longstrider`), or a ward held by the caster's concentration (`buffs.protection`) — undead attack the warded at
  disadvantage; each keeps an aura and shows on the companion's HUD. Fog Cloud (`kind: fog`, `systems/FogCloud.ts`,
  `fogCloud`) heavily obscures (`ai/perception/obscured.ts`): attacks into it, out of it or within it are at disadvantage,
  enemies neither see nor shoot a hero in it or behind it unless within 5 feet; its body is two layers of rolling noise
  cloud, thick at the rim and thin in the middle so the fight inside shows (`systems/CloudSystem.ts`), with wisps of particles
  over them. Darkness is the same cloud (`fogCloud.dark`), black, and no light inside it is drawn (`inDarkness`,
  `InGameScene.gatherLights`); Gust of Wind scatters fog (not Darkness).
- Spells that hold a body in a condition (`systems/SpellHolds.ts`, `spellHolds`: heroes and foes alike, each hold its spell,
  caster, DC, time and the ticks to its next save): `kind: hex` goes to the foe under the crosshair within range (the aim
  guide frames it in brackets; cast higher, Charm Person, Hold Person and Blindness take one more foe a level near it,
  `targetsPerLevel`) and its creature types (`creatures`, every hero a humanoid) and Intelligence (`minIntelligence`), not to
  one immune to the condition. Charm Person charms (`status.charmed`, with advantage on the save against a foe fighting the
  heroes); Tasha's Hideous Laughter lays `laughing` (prone, incapacitated; a save with advantage each time it is hurt,
  `shakeOff`); Hold Person `paralyzed` (frozen, its clip too, `frozenStill`; STR and DEX saves fail; blows at it advantage,
  critical from 5 feet); Blindness `blinded` or `deafened` as bound (`rules/SpellVariants.ts`: the Skills tab offers the
  choice before the levels, kept in the binding's `variant`; blinded: sees nothing beyond 5 feet, `unseenBy`, attacks
  disadvantage, attacked at advantage; deafened: hears no shout); Crown of Madness `maddened` (`systems/Madness.ts`: it goes
  for and strikes the nearest other creature, never its charmer); Ray of Enfeeblement (a bolt with `condition`) `enfeebled`
  (half damage with Strength weapon blows, `enfeebledDamage`); Web's webs `restrained` (a Strength check a round, out of the
  webs it is free). A hold saves again at the end of each of its turns (`TURN_TICKS`) and lets go when its caster's
  concentration ends (`endHoldsOf`); a concentration whose hex holds nobody ends. A hero paralysed or laughing (or slipped)
  can neither swing, shoot nor cast (`heroHeld`). Enemy casters cast Hold Person at heroes (`hexHero`).
- Web (`kind: surface`, `surface: web`, a cube) is a square of webs (`systems/Surfaces.ts`): difficult terrain, a DEX save on
  appearing and on stepping in or `restrained`; fire burns it away in a round (2d4 fire to all in it). Flaming Sphere (a
  zone that `rolls`) rolls 30 feet a round towards its caster's aim, sheds light, sets grease and webs alight and stops at the
  first foe it meets for the rest of the round (`zone.stopped`); its fire fills its whole radius (its particles) and every round
  (6 s) every foe in it saves or takes its damage. Fire on the floor asks a DEX save of whoever steps in and, every round, of
  everyone standing in it: failed, 1d4 fire and they catch fire. Gust of Wind (`kind: gust`,
  `systems/GustOfWind.ts`, a `gust` entity held by concentration) blows a line from the caster that turns where they aim: a
  STR save at once and each round, or `shove`d 15 feet along it (`MovementSystem`: a shove may carry a body over a brink,
  `dropAlong`); walking back into it is at half pace. An enemy caster casts it only when it would blow a hero over a drop.
  Misty Step (`kind: teleport`, `systems/MistyStep.ts`) steps to the nearest free place in sight towards the aim within its
  range (`stepTarget`; none: refused before the cast, the aim guide shows where).
- Third-level spells: Haste (`ally`, `buffs.haste`: twice the pace and +2 AC as a Potion of Speed, `hasted`, held by the
  caster's concentration); Protection from Energy (`ally`, `buffs.energyWard`/`energy`: half the damage of the energy picked
  when it is bound, the Chromatic Orb's row of boxes, `rules/DamageChoice.ts` `WARD_CHOICES`); Slow (`hex` with `count` 6 in a
  cube, `slowed`, heroes and foes alike: `slowedPace` half pace, `slowedPeriod` attacks, volleys and casts twice as slow and one
  blow a swing, -2 AC in `armorClassOf` and -2 DEX saves, `foeSaveModifier`/`heroSaveRoll`; a WIS save each round ends it; the
  enemy wizard casts it on the heroes); Bestow Curse (`hex`, `cursed`, its curse picked when it is bound, `rules/SpellVariants.ts`
  `CURSES`: attacks at disadvantage, the curser's hits 1d8 more, or a WIS save each round or the turn is lost, `lost`; no save
  ends it); Counterspell (`kind: counter`, `systems/Counterspell.ts`: never cast by hand; recovered on a hero's quick bar it
  stops a spell of its level or lower an enemy casts within reach, a higher one on a check, then recovers its long while; its
  icon rises over the hero's head, `spellFlash`); Animate Dead (`kind: raise`: the corpse under the crosshair rises as the
  caster's zombie in its own look, `raiseCorpse`). Blink, Feign Death, Fly, Gaseous Form, Glyph of Warding, Remove Curse, Enthral
  and Speak with Dead are kept but hidden; Shadow Blade is hidden from the warlock alone (`hiddenFor` in `spell-list.json`). Fear (a cone, `feared`: it flees, `AISystem` `fleeFear`), Hypnotic Pattern (a cube, `hypnotized`:
  incapacitated until hurt) and Slow are area hexes (`isAreaHex`: cast at a point, their area in the aim guide); Sleet Storm
  is a slick, fireproof `sleet` surface that puts fire out; Stinking Cloud is a fog of gas (`fogCloud.stench`: each round a
  CON save or the round lost, `nauseated`). Every castable spell's tooltip says what it does in the game (`spells.json` `text`), the tabletop rules under
  Alt; a hex held by concentration ends the caster's old concentration before it lays its holds. The Warlock's Hold Monster
  (any creature but the undead), Hex (`hexed`, no save: the hexer's hits 1d6 more), Armour of Agathys (temporary hit points; a
  foe striking in hand-to-hand takes their cold while they last, `agathysRetort`), Hellish Rebuke (`kind: rebuke`, ready on the
  quick bar it burns a foe that hurts the hero), Dimension Door (a far Misty Step) and Evard's Black Tentacles (a zone that
  `grips`: half pace, a failed save restrains). Temporary hit points show in a thin bar over the health bar, always there (empty
  with none; filled pale blue by the share left of the most had; "Additional HP 5/8" under the pointer) and in the sheet's HP field.
- The warlock's Pact Magic (`rules/PactMagic.ts`, `systems/PactMagic.ts`, `pactSlots`): its spells of the 1st to the 5th level
  have no recovery of their own but spend a pact slot (the SRD's 1, 2, 3, 4) and always go off at the highest slot level
  (`castLevels`, `pactCastLevel`); a slot comes back every `PACT_RECHARGE_SECONDS`, at once on a kill, and on a weapon hit from
  within 5 feet (at most once every `PACT_HIT_GAP_SECONDS`); a rest fills them. Cantrips keep their recovery, a Mystic Arcanum
  (6th level) its own. Its quick bar is narrow (`pactBindLimit`: 2 cantrips (3 from 10th level), 2 pact spells (3 from 7th), one
  arcanum from 11th — no wizard's full bar —, counted apart, the Skills
  tab's counters; `bindGroups`/`bindGroupOf` in `rules/Schools.ts`). The slots show on the HUD's Pact Magic icon and on each
  pact spell's square (its count; shaded until the next comes back while none is left). Hex's harvest: a hexed foe the warlock
  brings down gives a slot back and heals them their level + CHA (`pactKill`). Pact of the Blade: a melee weapon strikes with
  Charisma when it is better (`withPactWeapon`), and every third weapon hit drinks half its damage (`LIFE_DRINK_EVERY`).
- The 4th to 6th levels: Banishment (a hex, `banished`: the body waits off the map, out of every fight, and comes back where it
  stood when the hold ends; enemies never cast it), Arcane Gate (`kind: gate`, `systems/ArcaneGate.ts`, `arcaneGate`: a portal at
  the caster's feet and one at a free place in sight where they aim, held by concentration; a hero or their undead walking into
  one comes out of the other, once until they step out), Create Undead (`raise` with `raises: mummy`: a corpse whose foe's
  challenge rating, `corpse.cr`, is below the caster's level rises as a mummy, one at a time), Eyebite (a hex bound as asleep,
  panicked or sickened, `EYEBITE_HOLDS` in `rules/SpellVariants.ts`; `sickened`: its attacks at disadvantage) and Flesh to Stone
  (`petrifying`: restrained, a CON save a round frees it, the third failure turns it `petrified` — incapacitated, frozen, struck
  at advantage, half damage, `petrifiedDamage`, drawn in stone's grey). Each has its particles (`SPELL_VFX`, the portals'
  `GATE_VFX`, the hardening's and sickness's `HOLD_AURAS`).
- Gust of Wind blows out the wall torches, campfires and open-flamed candles (`FLAME_PROPS`, their art without the flame
  `prop_<kind>_out` made at load) along its line (`systems/Snuff.ts`, `torch_out` / `campfire_out`; their light, sparks and flicker
  kept in `snuffed`; a guest snuffs its own on the wind's `vfx` signal); fire lights them again — wherever fire sets grease alight
  (`igniteGrease`: fire spells and bolts, Alchemist's Fire, the Flaming Sphere), `kindleAround`, the host telling guests by a
  `kindle` message.
- Heroes throw anything in the bag (its right-click menu's Throw; held ready in `game/ThrowAim.ts`, a left click on the world
  throws it, a right click or Escape puts it away; `systems/ThrowAimSystem.ts`, the `throw` command): a flask or potion bursts
  where it lands (`systems/ThrowSystem.ts` `throwItem`), a potion doing to every hero its splash wets what drinking it does,
  healing foes too (`applyPotion`, `systems/Potions.ts`); anything else strikes the foe it lands on (`objectAttack`: a throwing weapon as its
  table says, else 1d4 + STR improvised, disadvantage past its normal range) and lies where it fell. The aim guide shows the
  throw's flight, its splash and a mark under each body it would reach, green under heroes, red under foes.
- The bag's right-click menu: Use (a potion or elixir drunk, `drink`; a flask held ready to throw; a scroll read — aimed first,
  held ready as `readyThrow(place, 'read')`, when its spell is aimed —, the `read` command, cast on the host's next tick,
  `queueScroll`), Coat weapon for a poison (a submenu of the hero's weapons, the `coat` command: `coating` on the item, its
  damage on every hit, `AttackProfile.coated`, drying for its minute in the hand or in the bag; the poison's picture in the
  weapon's cell and its seconds left under it, counting down there and in the tooltip; a poison dragged onto a weapon coats it
  the same way), Put on quick bar,
  Throw, Drop, Compare and Send (a submenu of the other players, greyed out alone). A potion of healing's healing shows over the
  head in blue (`potion` tone) with blue crosses rising (`fx_heal_plus`, built at load); a Potion of Speed hastes (`potion.haste`:
  twice the speed, +2 AC, a golden aura), an elixir works until a long rest, one at a time (`potion.elixir`, `rules/Elixirs.ts`).
- Flasks, potions and scrolls go on the quick bar anywhere, not only in a safe room (`item:<id>`, `scroll:<spell>`; its square
  shows the item's picture and how many the bag holds, dimmed at none; a flask, potion or scroll dragged from the bag onto a
  square is bound there, the square edged in gold under it, `useQuickSquares` in `game/SpellBinding.ts`): a potion's key tapped (`intents.tap`, under `TAP_TICKS`)
  drinks it, held it shows the throw's guide and let go throws it; a flask's always throws; a scroll's casts its spell as the
  spell is (aim guide and all) at its own level with the reader's own spellcasting, anyone may read one, and it is gone
  (`readScroll`, `systems/SpellSystem.ts`). The last of a kind used empties its squares, its picture flaring away there.
- Weapon actions (`systems/WeaponActions.ts`): bound as `action:<id>`, used with the main-hand weapon that unlocks them and
  proficiency in it, each once until a short or long rest (`actionsSpent`, hit or miss; Tenacity at will, its square switches
  it). A strike or shot is readied (`weaponAction`) and goes with the next blow, at once if none is under way; Cleave's swing
  sweeps a wide arc, up to 3 foes at half damage; Rush Attack charges 30 feet; Brace and Prepare are a stance for a turn
  (`actionStance`). On a hit the foe saves against the weapon action DC (8 + proficiency + the better of STR and DEX + the
  action's bonus; a hybrid DC or the spell DC) or suffers its condition (`weaponMarks`: Bleeding, Dazed, Maimed, Off Balance,
  Weak Grip, Chest Trauma, Gaping Wounds, Hamstrung; Prone and Disarmed are the foe's own marks), shown by its ring, the
  condition card and its icon.
- Condition icons are Baldur's Gate's (`scripts/download-condition-icons.py`, every page of bg3.wiki's Condition Icons,
  pixelated lightly by `scripts/condition-icons.sh` into `public/conditions`; which condition shows which in
  `assets/ConditionIcons.ts`). The hero's own conditions (blinded in fog or Darkness, prone, a spell's hold…) stand in the HUD's
  top left with their icons (`ui/PassiveHud.ts`); every body in a condition shows its icons in a row over its head, above its
  health bar (`systems/ConditionRingSystem.ts`); the pointer over a body shows a small see-through card of its conditions,
  their icons and names only (`ui/ConditionTip.ts`).
- Damage shows over whoever takes it, in red, as it is dealt (`logHurt` in `systems/RollLogSystem.ts`, from `hitMob` and
  `hurtPlayer`): "7" for a weapon's kinds, "3 fire" for any other; the attacker shows only its roll to hit, a miss or "CRIT!".
- The terrain's walls and rock lie in their own container (`LevelView.walls`, WALLS_Z) over what lies flat on the floor
  (puddles, grease, burning floor, webs, rugs, condition rings) and under all that stands.
- A particle effect following a body (burning, a mark, a hold's aura) that is no longer asked for fades on the body
  (`systems/VfxSystem.ts` `letGoUnasked`), never left emitting in the air.
- In the caverns an inner corner where a north cliff meets the rock below it is opened to cave ground (`CaveZone.openCorners`),
  and a cliff ending beside open floor has cave ground under its end (`caveCliffEnd`, `TerrainAutotile.ts`).
- Invisibility (an `ally` spell, `systems/Invisibility.ts`, `invisible`) hides a hero until they attack or cast
  (`revealOnAct`; the companion's concentration ends with it): every screen draws them as a shimmer (`systems/ImageSystem.ts`),
  foes do not see them beyond 5 feet, attacks at them at disadvantage and theirs at advantage. An enemy caster that knows it
  turns invisible as it notices the heroes and stalks them (`STALK_TICKS`): its heroes' screens show nothing of it (no
  sprite, bar, ring, roll, bracket; `hiddenHere`). See Invisibility (`seesInvisible`; the Third Eye too) shows the invisible near
  the seer as a shimmer, and once a round each makes a DEX save or is revealed for everyone; enemies cast it against an
  invisible hero. Blur (`buffs.blur`: attacks at disadvantage, two trembling copies), Mirror Image (`buffs.images`, three faint
  copies drifting round the hero; `systems/Illusions.ts`: a d20 of 6/8/11+ sends a blow to a duplicate, AC 10 + DEX, a hit
  destroys it), Shadow Blade and Magic Weapon (`rules/SpellWeapons.ts`, `withSpellWeapon` in the sheet: a 2d8 psychic finesse
  blade with advantage on a target in dim light, `inDimLight`; +1 (+2 at the 4th, +3 at the 6th) on a weapon with no magic of
  its own) — a plain sword floats over the hero's head while either holds (`systems/WeaponSignSystem.ts`).
- A blow of fire, poison, acid, cold or lightning leaves its mark on a hero or a foe for a round (`systems/Afflictions.ts`,
  `afflicted`): its particles (`AFFLICTION_VFX`: flames, green drips and fumes, frost, crackling sparks) and its body washed in
  the colour (`systems/ImageSystem.ts`; lightning flickers).
- A body in a condition (`systems/Conditions.ts`: unconscious, paralysed, Tasha's laughter, prone, restrained, charmed —
  Dancing Lights' pull too —, maddened, frightened, blinded in fog or by the spell, deafened, enfeebled, burning) has a ring
  of runes under its feet in the condition's colour (`RING_COLOURS`), one ring for each, turning and breathing
  (`systems/ConditionRingSystem.ts`, pooled sprites); a hold keeps its particles on the body (`HOLD_AURAS`). The pointer
  over such a body shows a tooltip of its conditions — each in its colour, what it does, its time left and the spell
  (`ui/ConditionTip.ts`). The HUD's clocks (`drawIconClock`, `ui/IconClock.ts`) are Shield's everywhere, the concentration
  badge's too: the time gone darkened, the time left a shrinking ring; the hero's own holds show there in red.
- Enemies with a bow or crossbow and enemy spellcasters (`systems/EnemyRangedSystem.ts`) shoot and cast only at a hero
  in sight whose screen shows them (never from off-screen), stand to do it, lead a moving target and pick the spell that
  harms most (a burst by how many heroes it catches); their shots are the heroes' bolts and arrows on the enemies' side
  (`Team.Mob`), striking heroes; they draw no aim guide. The level's summary (the exit's question) is a victory panel
  (`ui/ResultPanel.ts` `victory`) with one button, Go to next dungeon, and a table of each hero's kills, experience,
  damage dealt, natural 20s and 1s on this level (`playerStats.damageDealt`, `critHits`, `critMisses`). The training dummy
  stands still until struck, then plays one of its three hit rows (a heavy blow spins it, `systems/DummySystem.ts`);
  Burning Hands is a cone of flame particles from the caster's hands towards the aim (`vfx/burning-hands.json`, played by
  `playBurstArt` in `systems/SpellSystem.ts`). The combat log lies under the HUD, so tooltips and dialogs open over it; its header's − and + step it through `LOG_SIZES` (kept as `settings.combatLogSize`; it grows only upwards, always `LOG_W` wide, so the quick bar keeps the middle), and an entry too long for it wraps under itself, set in.
- Enemies walk on steadily (no limp: `MOB_CONFIGS` speeds are their steady pace), and one whose place in the ring round its
  target lies further round walks round to it on a wider ring (`RING_WALK_ROUND`, `ai/execution/pursuit.ts`) rather than
  pressing into the target's body. An enemy knocked back hard by a blow may be driven over a pit's or chasm's edge, and falls (`MovementSystem.ts`
  `KNOCKED_OVER_SPEED`); walking, enemies keep out of holes. A spike trap springs under feet two pixels inside its tile.
- `src/core/` — cross-cutting: `errors/`, `log/`, `geometry.ts`, `guards.ts`, `debugHooks.ts`, `compression.ts` (gzip with a size limit).
- `src/game/` — game loop, `SceneManager`, persisted settings, the player's own preferences kept between games
  (`game/profile/ProfileStore.ts`: the abstract `ProfileStore` of JSON documents, `LocalProfileStore` in localStorage beside
  the saves by default — to keep them elsewhere (Firebase), extend it and call `useProfileStore` at start-up —;
  `QuickBarProfile.ts`: for each hero class how many quick-bar squares show and three presets of the whole bar, loaded with
  `loadBindings` (the `load_bindings` command) in a safe room only, a square it cannot bind any more left empty), player actions (item gifts too), the party's votes
  (`Party.ts`: one synced `party` entity; rests and the lever ask through it, and act once everyone agrees), death
  (`Fallen.ts`: a hero who dies or falls into a pit stays down until the party goes deeper, no healing reaching them, leaving
  their gear and gold in a backpack where they fell (`entities/Backpack.ts`, `backpack`, framed and used as anything else;
  `systems/BackpackSystem.ts` opens the inventory with it in place of the character pages, `ui/LootPage.ts` over the
  generic `ui/ItemGrid.ts` with the bag's filters: a double click, Ctrl and a click or the menu's Take takes an item, Take all
  or Space everything and the gold, through the host, `PlayerActions.takeFromBackpack`, the `take` command; empty, it goes); the fallen get no share of experience or gold and no say in votes or loot rolls; the run is over when
  the whole party is down, and `Run.ts` `descend` brings the fallen back with their experience but nothing else (every hero
  keeps their quick-bar bindings and switched features and feats); in co-op
  the fallen watch their companions, `Spectate.ts`), resting (`Rest.ts`: short and long rests; in a short rest each hero
  spends the hit dice they chose as they asked or agreed, and one refusal means nobody rests), pausing (`Pause.ts`: in
  co-op the game stops for everyone while anyone has the pause menu open), payments (`Purse.ts`: kills, chests and stashes pay straight into the
  purse), Need / Pass rolls for rare finds (`LootRoll.ts`) and the ~ console's commands (`Console.ts`; `/freeze` and `/killall` for testing, the switches in `Cheats.ts`).
  Saved games (`SaveGame.ts`: the level's map as it stands, what has been seen of it, every entity of the world as
  `captureWorld` sends it, the run's depth and theme, and the heroes listed for show; `validateSave` checks it all;
  `SaveStore.ts`: kept gzipped in localStorage, the newest `MAX_SAVES`, downloaded and imported as JSON files;
  `SaveRestore.ts`: the world made again from it, every entity id inside components remapped and the host's own
  bookkeeping, `trail` and `mobCaster`, given back). The host or a player alone saves from the pause menu's save dialog
  (`ui/SaveDialog.ts`: a box for the save's name, `cleanSaveName`, over the list of saves with a New save row at its top; a
  click picks a save and Save writes over it in its own place, `storeSave(save, replace)`, a double click or Load takes it up
  alone, Delete asks twice) or with the quick-save key (F5 by default, `quick_save` in Key bindings: always over the one
  `QUICK_SAVE_ID`, said over the hero's head); the title's Load
  game lists the saves (`scenes/LoadGameScene.ts`): Play takes one up alone, Host opens the lobby, where each player is
  shown the saved hero they will take up (`seatsFor`: the host's own, a guest's by name, else by seat; the roster's
  `saved` line) and the level starts from the save. After the first level each level is a dungeon of any theme at random
  (`Run.ts` `nextTheme`). `src/scenes/` — title, settings (`settings.skipIntro`, for testing: the intro is not played),
  key bindings (the actions left; right, how the quick bar's own keys work: Shift's row, held for the aim guide, let go to cast,
  tapped to drink), tips (`HelpScene.ts`: the title's Tips, `HELP_TIPS` with their texts `help.<id>` in `texts.json`, a page
  of whole tips at a time), character select (`PLAYABLE_HEROES`: the second fighter is kept for old saves but not offered; the
  abilities bought on the card by point buy, `rules/PointBuy.ts`, kept for each class as `settings.heroScores` and given to a
  new run's hero on its first level, `requestScores`, while the level panel may still change them; the hero's card in
  the ornate frame set with emeralds, `ornatePanelTexture`'s `JEWELS`; the result panel's with rubies, a victory's with amber in a
  gold glow), co-op lobby, the load screen and the level itself. `src/ui/` — buttons, HUD (health bar, round
  buttons — the sword opens and shuts the inventory as Tab does; while the inventory is open they and the combat log step aside, so the eye goes to the quick bar —, `HudDialog`, `MinimapView`, `QuickBar`, `RestMenu`, `PartyBanner`, `LootRollPanel`), `PopupMenu`, `HeroPicker`,
  `ConsoleView`, combat log, the inventory (`InventoryOverlay`: three tabs over the gear panel — Character, Skills and Quick bar
  (`ui/QuickBarPage.ts`: the squares shown, the presets with Load, Save and Clear, a second press confirming one that would
  lose something) —, drawn as gothic forged iron round a dark opening (a pinnacle on each cut corner, a crown of spikes over a blood-red gem, an
  engraved groove ending in curls, fangs in the opening's corners, a faint pointed arch with a quatrefoil inside;
  `tabFrameTexture`, made once), not cut from the art; a tab opened rises, its lantern fading up and its gem flaring, the
  one closed sinks (`placeTab`: only sprite positions and alphas each update); the bag filtered, searched as typed — the letters of a name in order,
  `core/fuzzy.ts`, matched ones lit in the tooltip — and sorted by price, weight or training, `game/BagView.ts`, without moving a
  thing; a right-click menu to equip — a weapon in the primary hand or the off-hand — take off, drop, compare or send; a click
  marks an item, Ctrl+click marks a second and the two are compared side by side, the second's AC, damage and weight marked
  better or worse, `game/ItemCompare.ts`; an item in the bag under the pointer that would take the place of something worn (a
  weapon the main hand's, body armour, headwear; not the off hand yet, `wornCounterpart`) is shown beside the worn one the
  same way; the square under the pointer is edged, and while an item is dragged the square it would land in, in gold; gear
  the hero is not trained in, `itemTrained` in `rules/Classes.ts`, has a red aura behind it). An item's tooltip
  (`ui/ItemTooltip.ts`, the shop's and loot rolls' too) is laid out as Baldur's Gate's: its name in its rarity's colour
  (`rules/Rarity.ts`: by its magic, a step rarer for damage of another kind), "Uncommon Magic Weapon", its picture top right,
  the damage range in large figures with the hero's ability and magic added (armour: its Armor Class), its dice and damage
  type marks, a weapon's damage of another kind (`extraDamage`, "+1d4 Fire"), its enchantment, a weapon's "Proficiency
  unlocks" (the weapon actions of `src/data/weapon-actions.json`, `rules/WeaponActions.ts`, with Baldur's Gate's icons, greyed
  for a hero untrained in it; while Alt is held the tooltip stays put, the pointer over an action shows its tooltip,
  `ui/ActionTopic.ts`, and a click binds it to the quick bar as `action:<id>`), warnings, who wears it and the spells on it (Magic Weapon, Shadow Blade), and at its foot its sort, properties
  (two-handed in yellow), range, weight and price. A weapon's damage of another kind is dealt on every hit of its blows and
  arrows (`systems/WeaponHits.ts`, `AttackProfile.elemental`), and fire sets the one struck, hero or foe, alight for two
  rounds (`WEAPON_BURN_TICKS`). Its character sheet (`AbilityGrid` — the modifiers only, the scores in their tooltips —,
  `SheetField` — black wells with no rim; the damage left (one hit's span, "5-15"), the Armor Class on a shield in the middle
  (`ShieldField`), the hit points right, no rule between them and the abilities; no Perception, the heal dice a row of their
  own; gilt rules and the gilt divider beside the gear, `drawOrnateRule`/`drawOrnateDivider` —, `SheetInfoPanel`,
  `ProficiencyPanel`, tooltips in `SheetTopics`; the column scrolls when it is too tall; the damage field's tooltip is
  Baldur's Gate's table of two columns, `TipTopic.table` with a `heading` for each hand, of what each hand's to-hit and one
  hit's damage are made of, `ui/WeaponFigures.ts` `handTable`); the hero's level, class and a bar of the experience to the
  next level stand beside their name over the bag (`ui/LevelBadge.ts`, the experience in its tooltip); an ability's tooltip shows its score → modifier; tooltips at the pointer
  turn away from it rather than cover it (`InfoTooltip.show`); the text boxes (`ui/TextBox.ts`) draw their caret where the
  input's is and place a click between the bitmap letters; the sheet's fields and facts (DMG, HP, proficiency, initiative, speed,
  spells, heal dice) light and show their tooltip only with the pointer on their value, not their caption or well (the heal dice'
  count gold on a faint light while some are left to spend); items compared
  (Compare, Ctrl+click) open their weapon actions without Alt; the gold and the
  weight over the bag follow a coin and a weight, on a plate of the bag panel's look; both panels' tops in line; the bag's panel drawn in the ornate
  look (`ui/OrnateFrame.ts`: a pixel-art frame of carved dark wood and gilt,
  black wells for cells, laid over the classic art); the gear panel in the same frame (no crest; its slots wells with an even 1 px rim, as the quick bar's squares); the quick bar
  in a frame of the same wood sized to the
  squares shown, its inner edge glowing gold while it waits for a square; while the
  inventory is open the quick bar stands over it (`HudPanel.front`), its tooltips too, but under an item dragged out of it
  (`setItemDragged`); the lists' scrollbars (`ScrollBar`), panels, pause menu. The game
  draws its own pointer over every scene (`ui/Pointer.ts`, from `public/ui/pointer.png`, made from `public/dng-pointer.png` by
  `scripts/pointer-sheet.py`, lifted and outlined to stand out on the dark; keep the hot spots in step): the hand over menus, the HUD and panels (pressing over anything
  clickable), the battle cross in the world, red over an enemy; the level tells it which (`setPointerAim`). On-screen controls
  call `claimPointer` (systems/InputSystem.ts) while under the pointer, so their clicks are not attacks.
- `src/network/` — co-op: `protocol.ts` (messages and their validators), `CoopSession.ts` (PeerJS room),
  `WorldSync.ts` (the host's world snapshot, its validation and the guest's replica), `CoopGame.ts` (host and
  guest per-tick work). The host is the authority: it sends each guest the level it built (`level/LevelMap.ts`,
  gzipped), guests build it, say `loaded`, and send input; the safe room's lever waits for every guest.
- `tests/gameplay.test.mjs` — Node test runner over the real modules via Vite SSR.

## 10. Working conventions

- Match the surrounding code: comment density, naming, doc comments that explain game intent ("why").
- Keep behaviour identical when refactoring; add or update a test in `tests/gameplay.test.mjs` for any
  behaviour change.
- Do not commit, push or publish unless asked.

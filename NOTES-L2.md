# Ashfall — Level II notes

## Design summary

Level II picks up below the fallen foundry. It is a second 13,000px descent through three new zones, chapters IV–VI, ending in a closing arena.

| Zone | Sub | Identity | Pits |
| --- | --- | --- | --- |
| IV · THE DROWNED RAILYARD | 沉 没 车 场 | Cold moonlit teal. Flooded city skyline, boxcars, catenary masts, signal gantries, green/red signal lamps, rail-girder platforms. | Black floodwater with moonlit ripples |
| V · THE GLASS WASTES | 琉 璃 荒 原 | Violet dusk. Dunes of fused glass, shard spires, glowing crystal clusters (violet light), glass-slab platforms. | Fused glass glowing violet from below, shedding motes |
| VI · THE ASH CATHEDRAL | 灰 烬 圣 殿 | Bone and gold. Gothic arches with half-shattered stained glass, colonnades, statues, pews, candelabra, light shafts from the rose windows, blue-fire braziers in the arena. | A bottomless nave with cold ghost-fire far below |

**Layout.** The layout is built from the same parts as Level I: 26 solids with ground, steps, boxcar / crystal / pillar blocks and girder / shard / ledge one-way platforms. It also has 7 pits, 31 placed enemies, 8 medkits, 5 checkpoints, 24 world lights and 23 props. Three gate-locked ambushes field 4, 4 and 5 foes, and every wave includes something that flies. The two widest chasms (320px and 350px) each have one ledge halfway across.

**Difficulty ramp.**
- 44 foes in total versus 36 in Level I, in denser mixes: brutes inside ambushes, drones paired with hounds.
- Enemy HP is ×1.15.
- The boss has 460 armour / 560 core, against 400 / 480 in Level I.
- Flat pits stay within Level I's 160px jump budget. The ramp comes from the fights, not from pixel-perfect jumps.

**Finale: THE WARDEN REFORGED (重 铸 守 卫).** This is a reworked Warden. Bone-pale plate and gold rivets over a cold blue core, eye and lighting. It keeps the Level I moveset and adds two patterns that don't exist in Level I:

1. **Pillars.** The floor is split into ~115px slots. Wave A erupts on the even slots, then wave B on the odd ones. In phase 2 it goes A → B → A, with shorter warnings. Every slot's glyph is on the floor from the start: the wave about to fire glows cyan with rising chevrons, later waves wait as dashed outlines. The safe lane is always readable. Jumping doesn't help; you have to change lanes (or time a roll).
2. **Chain hook.** A harpoon at shin height, telegraphed by a dashed chain line with "go up" chevrons. Hop over it or roll under it. If it connects (8 damage), you're reeled in to hammer range and the Warden follows up with a slam. The slam keeps its normal windup, so you can still roll out.

Phase 2 is **THE WARDEN · ASCENDANT (余 烬 升 腾)**.

**Flow.**
- Clearing Level I shows the usual results card, now prompting "PRESS ENTER / TAP TO DESCEND DEEPER · LEVEL II". Confirming loads Level II and carries the run's score, kills and falls.
- Clearing Level II ends on **THE ASH SETTLES (灰 烬 落 定)**. The results add a FULL DESCENT time when the run started in Level I. Confirming starts over at Level I.
- Score is reported and the local best is saved at both victories. `reportComplete` is called with 0.5 after Level I and 1 after Level II; it is a no-op in the shell today.

## How to start Level II

- **URL param:** `/play/ashfall?ashfall-level=2`. This follows the existing `?ashfall-debug` pattern. Without it, Level I starts exactly as before.
- **Title screen:** press **2**. This is available once Level I has been cleared on this device (storage key `ashfall-level2`), and always with `?ashfall-debug`.
- **Debug console:** `__ashfall.level(2)` with `?ashfall-debug`.
- **Playtest bot:** `CHROMIUM_PATH=… node scripts/ashfall-playtest.mjs --level=2 [--shots]`. Use `--level=all` to play Level I, take the real victory-screen transition, then play Level II.
- **Screenshots:** `node scripts/ashfall-shots.mjs railyard,wastes,cathedral,l2title,l2boss,l2phase2,pillars,hook,l2victory`

## Engineering

- `level.js` keeps its exports and now also exports `LEVEL1`, a single object holding everything the engine needs. `level2.js` exports `LEVEL2` in the same shape.
- Zone visuals that used to be hard-coded per index are now zone data: pit kind, ground-fog colour, colour grade, ambient darkness, hot ash. The Level I values are the exact constants they replaced.
- `game.js` holds the active level in local bindings (`useLevel(i)`), so the rest of the engine reads `ZONES`, `ARENA`, `CHECKPOINTS`, etc. unchanged. The boss stats, names, cards, title tagline and victory text come from the level object.
- Level II art (`buildLevel2Art` in `art.js`) is painted lazily the first time Level II loads, so Level I mounts with the same cost as before.
- New light kinds (signal, crystal, glass, candles, window, bluefire) take an optional `tint` (cool / violet). Non-fire kinds are in `NO_EMBER`.
- Audio has scores for `railyard`, `wastes` and `cathedral`.
- **Level I is unchanged.** Its layout, enemy stats (`enemyHp: 1`), boss numbers, attack weights and RNG call order are identical. The bot still clears it, verified before and after: victory, 36 kills, 0–1 falls, ~135–160s.
- `tests/ashfall-levels.test.ts` checks both levels' data:
  - zones tile the world;
  - pits are real gaps;
  - checkpoints stand on ground;
  - Level II ambush floors are open, so nobody can get stranded behind a block;
  - Level II out-scales Level I.
- `level.d.ts` / `level2.d.ts` follow the existing `game.d.ts` pattern.

## Verification

- `npm run build` and `npm test` pass: 16 files, 71 tests.
- Bot playtests reached victory each time:
  - Level I: 36 kills, 0–1 falls.
  - Level I → Level II via Enter: the transition and score carry-over work.
  - Level II alone: victory with 44–51 kills, 4–5 falls, ~250–300s. That is roughly twice Level I's time and falls, which is the intended ramp.

## Problems found while playtesting, before the improvement round

- **Ambush couldn't clear.** The bot was soft-locked in the second ambush: a hound was stranded behind a glass block inside the sealed zone, because walkers can't climb blocks. The first ambush had the same flaw with a boxcar. Both blocks were moved outside the ambushes, and the new test enforces open ambush floors.
- **Pits too wide.** The bot died 100+ times at a 180px flat abyss pit. 180px on flat ground is at the very edge of the jump arc. All flat pits were trimmed to ≤160px (Level I's maximum). Only drops off raised steps run wider.

## Self-iteration round (one improvement pass)

I reviewed the Level II playthrough and screenshots critically and fixed three problems:

1. **Pillar telegraphs were unreadable** on the tan cathedral floor: pale pads, and the second wave nearly invisible. That broke the core promise of the attack, that the safe lane is always readable. Now the wave about to fire gets a saturated cyan pad, a cool glow and a bright outline. Later waves show as dashed outlines.
2. **Pillar columns ended in a hard flat cut** near the top of the screen. They now burn out with a vertical gradient.
3. **The Glass Wastes foreground was too heavy.** Tall black shards hid the floor line and the fighters. The foreground shards are now fewer, lower and narrower.

After the pass I re-ran build, tests, screenshots and the Level II bot playtest; all passed (victory, 44 kills, 5 falls).

## Known issues / limits

- The brief mentions "upgrade cards", but this Ashfall build has no upgrade-card system. Its cards are the zone and boss title cards, and those work in Level II.
- Touch players have no on-screen level select. On mobile, Level II is reached by clearing Level I or with `?ashfall-level=2`. The "press 2" title hint is keyboard-only and hidden on touch.
- The bot dodges the new attacks with simple heuristics, so its boss clears say the fight is beatable, not how a human will find the difficulty. The hook → slam combo can feel punishing until players learn to hop the chain.
- Painting the Level II art takes a moment on slow devices. It happens when you confirm the transition on the Level I results card, so there is a brief hitch there.
- The playtest logs two console errors from an external comments SDK (CORS on `discuss.integ.life`). They have nothing to do with Ashfall and are ignored, as before.

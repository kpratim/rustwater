# Rustwater

A first-person shooter in the browser. The drilling rig Calder Nine is sinking in a storm, the Wardens have orders to leave no witnesses, and the last aircraft lands on the helipad five decks up. Climb faster than the water.

Everything is generated in code: geometry, textures, lighting, music and sound. There are no downloaded assets.

## Run it

Needs Node 22.18 or newer (the scripts run TypeScript directly).

```bash
npm install
npm run dev
```

Open the address it prints. Use a current browser with hardware acceleration on. It has been tested in Chrome on an Apple M1; other browsers and machines have not been tried yet. WebGPU is used when the browser has it; otherwise the game falls back to WebGL 2.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server. Bakes the lighting first if the level changed. |
| `npm run build` | Type-check and build to `dist/`. |
| `npm run preview` | Serve the build. |
| `npm test` | Unit tests, including bots that finish the whole game. |
| `npm run bake` | Recompute the lighting. Skips itself when nothing changed. |

## Play

Five areas, bottom to top: pump room, crew quarters, pipe maze, crane deck, helipad. The water rises on a timer, trips the lights and seals doors behind you.

| | Keyboard and mouse | Gamepad |
| --- | --- | --- |
| Move, look | W A S D, mouse | Sticks |
| Sprint | Shift | Press left stick |
| Jump | Space | A |
| Crouch, slide at a sprint | C | B |
| Lean | Q, E | Bumpers |
| Fire, aim | Left, right button | Triggers |
| Reload, use | R, F (hold) | X |
| Wrench | V | Press right stick |
| Weapons | 1 to 4, wheel | Y, D-pad |
| Pause | P or Esc | Start |

On a touch screen a stick appears on the left, and the right side aims. Dragging from the fire button keeps aiming.

Weapons:

- **Tack rivet pistol**: quick and precise. You start with it.
- **Bilge Sweeper**: scatter gun, on the pump room catwalk.
- **Longshore arc rifle**: charges, then jumps between targets. In the crew office. Fire it into water and everyone standing in it is shocked, including you.
- **Candle flare**: lights dark rooms and burns what it hits.

Three detours avoid a main door: the pump room drain, the mess hall and outside stairs, and the steam passage in the maze. The drain floods first. Red barrels explode, glass breaks, and swinging loads drop when shot.

Every enemy warns before it fires. A ring closes around a marker as the shot nears, a rising whine peaks at the same moment, and guards show a red beam. A Warden calling for help can be interrupted.

The score adds speed, accuracy and style, minus 750 per death. The best score and fastest time are kept per difficulty in `localStorage`. "Rogue wave" gives you three lives; the others return you to the start of the area.

## How it is put together

```
src/sim      Game rules. Pure TypeScript, fixed 60 ticks a second, no DOM and no three.js.
src/bake     Offline lighting: lightmap and light volume, traced by scripts/bake.ts.
src/render   three.js WebGPU renderer, TSL shaders, effects, models built in code.
src/audio    Web Audio synthesis, 3D placement, music.
src/input    Keyboard, mouse, gamepad, touch, rumble.
src/ui       HUD, menus, touch controls.
src/app      Start-up, main loop, saves.
```

`Game.step(input)` advances one tick and appends to `game.events`. Rendering, sound, HUD and rumble only read the state and those events, so the rules run in Node at many times real speed.

- **Level**: `src/sim/level.ts` builds collision boxes, props, lights and spawns from one description. The renderer and the light baker read the same data, and the navigation grid is derived from the collision.
- **Lighting**: direct and bounced light is baked per circuit, so a flooded circuit can flicker and die at run time. Flares, muzzle flashes, explosions and lamps add up to a fixed number of moving lights. There are no real-time shadow maps, so moving things do not cast shadows.
- **Water**: one plane that rises through the rig, with a mirror pass for reflections.
- **Holding 60 FPS**: `src/render/scaler.ts` lowers the render resolution (to 50% at least) when frames run long and raises it again when there is room.
- **Bot**: `src/sim/bot.ts` plays through the same `Input` as a person, with a reaction time, a turning speed and aim error. It has three skill profiles.

## URL options

| Option | Effect |
| --- | --- |
| `?webgl` | Force the WebGL 2 fallback. |
| `?bot` | Watch the bot play. |
| `?start=crew` | Start in `crew`, `maze`, `crane` or `helipad`. Add `&d=easy`, `normal` or `hard`. |
| `?q=low` | Force `low`, `medium` or `high` quality. |
| `?fps` | Show the frame rate. |
| `?touch` | Show touch controls on a desktop. |

## Checking tools

- `node scripts/inputs.ts` plays with real key, mouse, touch and simulated gamepad events.

These and the ones below drive an installed Google Chrome on macOS; the path is at the top of each script.

- `node scripts/shot.ts "?start=crane" name "" 500` saves `shots/name.png` from the dev server.
- `sh scripts/perf.sh "" 1920x1080` measures sustained frame time in a busy moment of each area.
- `npm run build && npm run preview -- --port 4173`, then `node scripts/soak.ts`: the bot plays a full game in real time and frame times, sound levels and errors are printed per area.

/** Wires the simulation to renderer, sound, input and interface, and runs the screen flow. */
import '../ui/style.css'
import { Game, makeStage } from '../sim/game.ts'
import { AVERAGE, Bot } from '../sim/bot.ts'
import type { Difficulty } from '../sim/types.ts'
import type { AreaId } from '../sim/level.ts'
import { View } from '../render/view.ts'
import { InputManager } from '../input/input.ts'
import { friction, rumbleFor } from '../input/feel.ts'
import { AudioSystem } from '../audio/audio.ts'
import { Hud } from '../ui/hud.ts'
import { Menus } from '../ui/menus.ts'
import { TouchControls } from '../ui/touch.ts'
import { el, show } from '../ui/dom.ts'
import { Loop } from './loop.ts'
import { loadBests, loadSettings, recordBest, saveSettings } from './save.ts'

const params = new URLSearchParams(location.search)
const canvas = document.getElementById('view') as HTMLCanvasElement, ui = document.getElementById('ui')!
const store = ((): Storage | null => { try { return window.localStorage } catch { return null } })()
const settings = loadSettings(store)
const forced = params.get('q')
if (forced === 'low' || forced === 'medium' || forced === 'high') settings.quality = forced

const stage = makeStage()
const view = new View(canvas, { fov: settings.fov, quality: settings.quality, shake: settings.shake, flash: settings.flash, bob: settings.bob })
const audio = new AudioSystem(settings)
const input = new InputManager(canvas, settings)
const hud = new Hud(ui)
let state: 'title' | 'play' | 'paused' | 'over' = 'title'
let game!: Game
let difficulty: Difficulty = 'normal', endT = 0, touchUi: TouchControls | null = null

const lock = (): void => {
  if (input.device === 'touch' || document.pointerLockElement === canvas) return
  // Browsers refuse to lock again for about a second after Escape; the next click retries.
  try { (canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {}) } catch { /* Not available. */ }
}
const enter = (s: typeof state): void => {
  state = s
  input.enabled = s === 'play'; if (s !== 'play') input.clear()
  loop.paused = s === 'paused' || s === 'title'
  view.cinema = s === 'title' ? { pos: { x: 31, y: 18, z: 30 }, yaw: 2.5, pitch: 0 } : null
  show(hud.root, s === 'play' || s === 'over'); if (touchUi) show(touchUi.root, s === 'play')
  audio.pause(s === 'paused')
  if (s !== 'play' && document.pointerLockElement) document.exitPointerLock()
}
const begin = (d: Difficulty, area?: AreaId): void => {
  difficulty = d
  game = new Game({ difficulty: d, seed: (Math.random() * 2 ** 31) | 0, stage, startArea: area })
  if (params.has('bot')) dbg.bot = new Bot(AVERAGE, 1)
  view.setGame(game); loop.reset(game); hud.reset(); audio.start(); audio.reset(game)
  menus.close(); endT = 0; enter('play'); lock()
  if (!area) hud.tell('Control', 'Pump room is flooding. Two valves, then the bulkhead. Move.')
}
const title = (): void => {
  // The storm deck, live, behind the menu.
  game = new Game({ difficulty: 'normal', seed: 7, stage, startArea: 'crane' }); game.enemies = []; game.boss.state = 'sleep'
  view.setGame(game); loop.reset(game); audio.reset(game); enter('title'); menus.title()
}
const pause = (): void => { if (state !== 'play') return; enter('paused'); menus.pause() }

const menus = new Menus(ui, {
  play: (d) => begin(d), restart: () => begin(difficulty), quit: title,
  resume: () => { menus.close(); enter('play'); lock() },
  sound: (k) => { audio.start(); audio.ui(k) },
  change: () => { saveSettings(store, settings); apply() },
  bests: () => loadBests(store), settings, backend: () => view.backend,
})
const apply = (): void => {
  Object.assign(view.settings, { fov: settings.fov, shake: settings.shake, flash: settings.flash, bob: settings.bob })
  input.rumbleOn = settings.rumble
  if (view.autoScale !== settings.autoRes) { view.autoScale = settings.autoRes; if (view.stage) view.resize() }
  audio.apply(settings)
}
input.friction = () => settings.aimAssist && game ? friction(game) : 1
input.onPause = pause

/** Test hooks: forced input, or a bot at the controls (`?bot`). */
const dbg: { override: object; bot: Bot | null } = { override: {}, bot: null }
const loop: Loop = new Loop(new Game({ difficulty: 'normal', seed: 1, stage }), {
  look: (dt) => input.look(dt, 1 - game.arms.aimT * 0.35),
  sample: () => dbg.bot ? dbg.bot.think(game) : Object.assign(input.sample(), dbg.override),
  events: (ev) => {
    view.handle(ev); audio.handle(ev, game); hud.handle(ev, game)
    const r = rumbleFor(ev, game); if (r) input.rumble(r.strong, r.weak, r.ms)
    if (ev.some((e) => e.t === 'finish')) endT = game.finished!.won ? 2.2 : 2.8
  },
  draw: (a, dt, raw, p, dx, dy, e) => {
    view.frame(a, state === 'title' ? raw || 1 / 60 : dt, raw, p, dx, dy, e)
    const c = view.camera, m = c.matrixWorld.elements
    audio.update(game, raw || 1 / 60, { pos: c.position, fwd: { x: -m[8], y: -m[9], z: -m[10] }, up: { x: m[4], y: m[5], z: m[6] } }, view.scenery.exposure)
    if (state === 'play' || state === 'over') hud.update(game, raw || 1 / 60, c, input.device)
  },
})

async function boot(): Promise<void> {
  show(hud.root, false); menus.loading(0.02, 'Raising the rig')
  await view.init(stage, { forceWebGL: params.has('webgl'), progress: (f, t) => menus.loading(f, t) })
  game = loop.game
  await view.captureEnvironments(game)
  menus.loading(0.9, 'Warming up shaders'); await new Promise((r) => setTimeout(r, 30))
  view.warmUp(game)
  view.lightning.onStrike = (d, dir) => audio.thunder(d, dir)
  apply()
  if (matchMedia('(pointer: coarse)').matches || params.has('touch')) {
    input.device = 'touch'; ui.classList.add('touch')
    touchUi = new TouchControls(ui, input, pause); el('div', 'rot', ui, 'Turn your phone sideways to play')
  }
  hud.settings.fps = params.has('fps')
  title()
  const at = (params.get('start') ?? (params.has('bot') ? 'pump' : null)) as AreaId | null
  if (at) begin((params.get('d') as Difficulty) ?? 'normal', at === 'pump' ? undefined : at)

  let last = performance.now()
  view.renderer.setAnimationLoop((t: number) => {
    const ms = Math.max(0, t - last); last = t
    menus.poll(ms / 1000)
    loop.frame(ms / 1000); view.tune(ms)
    if (endT > 0 && (endT -= ms / 1000) <= 0) { const r = game.finished!; const beat = recordBest(store, r); enter('over'); show(hud.root, false); menus.results(r, beat) }
  })
  addEventListener('resize', () => view.resize())
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && state === 'play' && input.device === 'keyboard') pause() })
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })
  // Sound may start suspended, or be interrupted by the system; any touch or key brings it back.
  for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { if (audio.ctx && audio.ctx.state !== 'running') audio.start() })
  canvas.addEventListener('mousedown', () => { if (state === 'play') lock() })
  Object.assign(window, { __rw: { get game() { return game }, get state() { return state }, view, loop, input, audio, hud, menus, dbg, begin, ready: true } })
}

boot().catch((e: unknown) => {
  console.error(e)
  menus.failed('Rustwater could not start', `${e instanceof Error ? e.message : String(e)} It needs a browser with WebGPU or WebGL 2 and hardware acceleration turned on.`)
})

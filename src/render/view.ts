/** Owns the renderer. Reads the simulation, never writes to it. */
import { ResolutionScaler } from './scaler.ts'
import * as THREE from 'three/webgpu'
import type { Game, Stage } from '../sim/game.ts'
import type { GameEvent, WeaponId } from '../sim/types.ts'
import type { V3 } from '../sim/math.ts'
import { TUNE, eyePos } from '../sim/player.ts'
import { WEAPONS } from '../sim/weapons.ts'
import { LM_H, LM_W, levelHash } from '../bake/charts.ts'
import { World } from '../sim/world.ts'
import { N_DYN, S, U, dummyEnv, initLibrary, lib } from './shading.ts'
import { StageView } from './stage.ts'
import { Lightning, type Water, makeSky, makeWater } from './sea.ts'
import { Fx } from './fx.ts'
import { ViewModel } from './viewmodel.ts'
import { Actors } from './actors.ts'
import { Post } from './post.ts'
import { Scenery } from './scenery.ts'

export type Quality = 'low' | 'medium' | 'high'
export interface ViewSettings { fov: number; quality: Quality; shake: number; flash: number; bob: number }

const QUALITY: Record<Quality, { samples: number; fogScale: number; fogSteps: number; bloom: boolean; mirror: boolean; mirrorScale: number; dpr: number; density: number; rain: number }> = {
  low: { samples: 0, fogScale: 0.25, fogSteps: 7, bloom: true, mirror: false, mirrorScale: 0.25, dpr: 1, density: 0.5, rain: 900 },
  medium: { samples: 4, fogScale: 0.33, fogSteps: 10, bloom: true, mirror: true, mirrorScale: 0.3, dpr: 1.25, density: 0.8, rain: 1800 },
  high: { samples: 4, fogScale: 0.5, fogSteps: 14, bloom: true, mirror: true, mirrorScale: 0.5, dpr: 2, density: 1, rain: 2800 },
}

export class View {
  renderer!: THREE.WebGPURenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(80, 1, 0.04, 700)
  readonly scaler = new ResolutionScaler()
  backend = ''
  stage!: StageView; water!: Water; fx!: Fx; vm!: ViewModel; actors!: Actors; post!: Post; lightning!: Lightning; scenery!: Scenery
  settings: ViewSettings
  private game!: Game
  private envs: THREE.CubeRenderTarget[] = []
  private trauma = 0; private shakeT = 0; private hurt = 0; private hurtDir = new THREE.Vector2(); private fovKick = 0
  private visor = 0; private dynT = 0
  private envIndex = -1
  private sky!: THREE.Mesh
  private flareLights = new Map<number, THREE.Vector3>()
  private readonly canvas: HTMLCanvasElement
  /** Projectile glow quads are refreshed every frame. */
  autoScale = true
  /** Fixed camera for the title screen; hides the weapon. */
  cinema: { pos: V3; yaw: number; pitch: number } | null = null
  fixedScale = 0

  constructor(canvas: HTMLCanvasElement, settings: ViewSettings) { this.canvas = canvas; this.settings = settings }

  async init(stage: Stage, o: { forceWebGL?: boolean; progress?: (f: number, text: string) => void } = {}): Promise<void> {
    const say = async (f: number, t: string): Promise<void> => { o.progress?.(f, t); await new Promise((r) => setTimeout(r, 0)) }
    await say(0.05, 'Starting the renderer')
    this.renderer = new THREE.WebGPURenderer({ canvas: this.canvas, antialias: false, forceWebGL: o.forceWebGL ?? false, powerPreference: 'high-performance' })
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.55
    await this.renderer.init()
    this.backend = (this.renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2'
    await say(0.15, 'Loading baked light')
    const bake = await loadBake(stage)
    await say(0.3, 'Weathering the steel')
    initLibrary(bake.lightmap)
    const q = QUALITY[this.settings.quality]
    this.fx = new Fx(); this.fx.density = q.density
    this.stage = new StageView(stage, bake.volume)
    await say(0.5, 'Flooding the lower decks')
    this.sky = makeSky()
    this.water = makeWater({ mirror: q.mirror, scale: q.mirrorScale })
    this.lightning = new Lightning()
    this.scenery = new Scenery(stage.level, q.rain)
    this.vm = new ViewModel(); this.actors = new Actors(this.fx); this.actors.buildBoss()
    this.scene.add(this.sky, this.stage.group, this.scenery.group, this.actors.group, this.water.mesh, this.lightning.mesh, this.fx.group)
    this.camera.add(this.vm.group); this.scene.add(this.camera)
    this.post = new Post(this.renderer, this.scene, this.camera, q)
    const w = stage.world
    const floor = (x: number, y: number, z: number): number => { const h = w.ray({ x, y, z }, { x: 0, y: -1, z: 0 }, 12, 1); return h ? y - h.t : -100 }
    this.fx.floor = floor; this.actors.floor = floor
    this.resize()
    await say(0.7, 'Mapping reflections')
  }

  /** Capture one reflection cube per area with the lights on. */
  async captureEnvironments(g: Game): Promise<void> {
    this.setGame(g)
    lib.env.value = dummyEnv
    this.water.mesh.visible = false; this.vm.group.visible = false; this.actors.group.visible = false; this.fx.group.visible = false
    const wasFlash = U.flash.value; U.flash.value = 0
    const pts = g.level.areas.map((a) => a.probe)
    this.stage.update(g, new THREE.Vector3(pts[0].x, pts[0].y, pts[0].z), 1)
    for (const p of pts) {
      const rt = new THREE.CubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
      const cam = new THREE.CubeCamera(0.1, 500, rt)
      cam.position.set(p.x, p.y, p.z)
      for (let k = 0; k < 12; k++) this.stage.update(g, cam.position, 0.2)
      this.scene.add(cam); cam.updateMatrixWorld()
      cam.update(this.renderer as never, this.scene)
      this.scene.remove(cam)
      this.envs.push(rt)
    }
    U.flash.value = wasFlash
    this.water.mesh.visible = true; this.actors.group.visible = true; this.fx.group.visible = true
    this.setEnv(0)
  }

  /** Draw everything once, seen or not, so no shader is first built in the middle of a fight. */
  warmUp(g: Game): void {
    const cast = [...g.enemies]
    // One of each kind near the camera is enough: all enemies share materials.
    for (const k of ['drone', 'guard', 'breacher']) { const e = cast.find((q) => q.kind === k); if (e) this.actors.preview(e) }
    this.scenery.update(g, 1, 1 / 60, 0, this.camera.position, this.fx)
    const was: [THREE.Object3D, boolean, boolean][] = []
    this.scene.traverse((o) => { was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false })
    this.post.render()
    for (const [o, v, f] of was) { o.visible = v; o.frustumCulled = f }
    this.actors.clear()
  }

  private setEnv(i: number): void { if (this.envs[i] && i !== this.envIndex) { this.envIndex = i; lib.env.value = this.envs[i].texture } }

  setGame(g: Game): void { this.game = g; this.actors.clear(); this.fx.lights.length = 0; this.flareLights.clear(); this.trauma = 0; this.hurt = 0 }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight, q = QUALITY[this.settings.quality]
    const base = Math.min(window.devicePixelRatio || 1, q.dpr)
    const s = this.fixedScale || (this.autoScale ? this.scaler.scale : 1)
    this.renderer.setPixelRatio(base * s); this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix()
  }

  shake(v: number): void { this.trauma = Math.min(1, this.trauma + v * this.settings.shake) }

  /** Turn simulation events into light, particles and motion. */
  handle(ev: GameEvent[]): void {
    const { fx, vm } = this
    for (const e of ev) switch (e.t) {
      case 'shot': {
        vm.fire(e.weapon)
        const d = WEAPONS[e.weapon]
        this.shake(d.shake); this.fovKick = Math.min(5, this.fovKick + d.kick * 0.5)
        const m = vm.muzzleWorld, arc = e.weapon === 'arc', p = { x: m.x, y: m.y, z: m.z }
        const col: [number, number, number] = arc ? [0.7, 1.9, 3.4] : e.weapon === 'flare' ? [3, 0.8, 0.25] : [2.6, 1.25, 0.36]
        const big = e.weapon === 'scatter' ? 0.46 : arc ? 0.4 : 0.22
        fx.flashes.spawn(p.x + e.dir.x * 0.05, p.y + e.dir.y * 0.05, p.z + e.dir.z * 0.05, 0, 0, 0, big * (0.8 + Math.random() * 0.4), 0.04, col[0], col[1], col[2], 1)
        fx.light(p, arc ? 0x6fc4ff : 0xffb060, arc ? 13 : 11, e.weapon === 'scatter' ? 15 : arc ? 15 : 7, 0.06)
        fx.smoke(p, e.dir, e.weapon === 'scatter' ? 5 : 2, e.weapon === 'scatter' ? 0.2 : 0.11, 1.5, 0.75, 0.75, 0.26)
        if (e.weapon !== 'arc') fx.spark(p, e.dir, e.weapon === 'scatter' ? 14 : 4, 9, [4, 2, 0.6], 0.35, 0.1)
        const r = { x: Math.cos(this.game.player.yaw), z: -Math.sin(this.game.player.yaw) }
        if (e.weapon === 'rivet') fx.chunk({ x: p.x - e.dir.x * 0.25, y: p.y + 0.03, z: p.z - e.dir.z * 0.25 }, { x: r.x * 2.4 + Math.random() * 0.6, y: 2.2 + Math.random(), z: r.z * 2.4 + Math.random() * 0.6 }, 0.007, 0.007, 0.02, 2.5)
        break
      }
      case 'tracer': {
        const m = vm.muzzleWorld, a = { x: m.x, y: m.y, z: m.z }
        if (e.weapon === 'arc') { fx.beam(a, e.to, 0.075, 0.16, [3, 8, 14]); fx.beam(a, e.to, 0.25, 0.11, [0.35, 1.1, 2.2]); fx.arc(a, e.to, 0.035, 0.2) } else if (e.weapon !== 'flare') {
          const L = Math.hypot(e.to.x - a.x, e.to.y - a.y, e.to.z - a.z)
          if (L > 2) fx.beam({ x: a.x + (e.to.x - a.x) * 0.12, y: a.y + (e.to.y - a.y) * 0.12, z: a.z + (e.to.z - a.z) * 0.12 }, e.to, e.weapon === 'scatter' ? 0.011 : 0.018, 0.055, [5, 2.9, 1.1], e.weapon === 'scatter' ? 0.55 : 1)
        }
        break
      }
      case 'impact': this.impact(e); break
      case 'hit': if (e.id >= 0) { this.actors.hit(e.id); const drone = this.game.enemies.find((k) => k.id === e.id)?.kind === 'drone'; fx.spark(e.pos, { x: -e.dir.x, y: -e.dir.y + 0.2, z: -e.dir.z }, e.crit ? 14 : 7, e.crit ? 8 : 6, drone ? [1.6, 3, 4.4] : [4.5, 2, 0.6], 0.9, 0.38); fx.smoke(e.pos, { x: -e.dir.x, y: 0.3, z: -e.dir.z }, 2, 0.16, 0.8, 0.5, 0.5, 0.35) } else fx.spark(e.pos, { x: -e.dir.x, y: -e.dir.y, z: -e.dir.z }, 16, 7)
        break
      case 'enemyDeath': {
        this.actors.death(e.id, new THREE.Vector3(e.dir.x, e.dir.y, e.dir.z))
        if (e.kind === 'drone') {
          this.boom(e.pos, 0.32)
          for (let i = 0; i < 9; i++) fx.chunk(e.pos, { x: e.dir.x * 3 + (Math.random() - 0.5) * 6, y: Math.random() * 5, z: e.dir.z * 3 + (Math.random() - 0.5) * 6 }, 0.05 + Math.random() * 0.1, 0.02 + Math.random() * 0.05, 0.05 + Math.random() * 0.12, 5)
        } else { fx.smoke({ x: e.pos.x, y: e.pos.y + 1.1, z: e.pos.z }, e.dir, 5, 0.35, 1, 0.9, 0.4, 0.35); fx.spark({ x: e.pos.x, y: e.pos.y + 1.2, z: e.pos.z }, e.dir, 18, 5) }
        break
      }
      case 'enemyShot': {
        this.actors.shot(e.id)
        const c: [number, number, number] = e.kind === 'drone' ? [10, 1.9, 0.7] : [10, 4.2, 1.2]
        fx.flashes.spawn(e.pos.x, e.pos.y, e.pos.z, 0, 0, 0, e.kind === 'boss' ? 1.3 : e.kind === 'breacher' ? 0.9 : 0.5, 0.06, c[0], c[1], c[2], 1)
        fx.light(e.pos, 0xff7038, 8, 9, 0.07)
        break
      }
      case 'explosion': this.boom(e.pos, e.size); break
      case 'arc': for (let i = 0; i < e.pts.length - 1; i++) { fx.arc(e.pts[i], e.pts[i + 1], 0.06, 0.24); fx.light(e.pts[i + 1], 0x6fc4ff, 7, 9, 0.16) } break
      case 'break': { const b = this.game.world.boxes[e.box]; if (e.glass) fx.glass(b.min, b.max, e.dir); else { fx.spark(e.pos, { x: -e.dir.x, y: 0.3, z: -e.dir.z }, 18, 5); for (let i = 0; i < 10; i++) fx.chunk({ x: b.min.x + (b.max.x - b.min.x) * Math.random(), y: b.min.y + (b.max.y - b.min.y) * Math.random(), z: b.min.z + (b.max.z - b.min.z) * Math.random() }, { x: e.dir.x * 4 * Math.random(), y: 1 + Math.random() * 2, z: e.dir.z * 4 * Math.random() }, 0.02, 0.3, 0.02, 4) } break }
      case 'splash': fx.smoke(e.pos, { x: 0, y: 1.2, z: 0 }, 3 + e.size * 7, 0.14 + e.size * 0.3, 1.6 + e.size, 0.5, 1.6, 0.4); for (let i = 0; i < 5 + e.size * 14; i++) fx.sparks.spawn(e.pos.x, e.pos.y + 0.03, e.pos.z, (Math.random() - 0.5) * 2.4 * (0.5 + e.size), 1.3 + Math.random() * 3 * (0.6 + e.size * 0.6), (Math.random() - 0.5) * 2.4 * (0.5 + e.size), 0.014, 0.5, 0.35, 0.45, 0.5, 0.8, { grav: 11 }); break
      case 'hurt': {
        this.hurt = Math.min(1, this.hurt + 0.25 + e.dmg * 0.022); this.shake(0.12 + e.dmg * 0.012)
        if (e.from) { const p = this.game.player, dx = e.from.x - p.pos.x, dz = e.from.z - p.pos.z, s = Math.sin(p.yaw), c = Math.cos(p.yaw); this.hurtDir.set(dx * c - dz * s, dx * s + dz * c).normalize() } else this.hurtDir.set(0, 0)
        break
      }
      case 'melee': if (e.hit) this.shake(0.28); break
      case 'land': vm.land(e.speed); if (e.speed > 8) this.shake(0.12); break
      case 'step': if (e.wet) fx.smoke({ x: this.game.player.pos.x, y: this.game.water + 0.04, z: this.game.player.pos.z }, { x: 0, y: 0.7, z: 0 }, 1, 0.3, 0.9, 0.4, 1.4, 0.2); break
      case 'flare': if (e.on) this.flareLights.set(e.id, new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z)); else this.flareLights.delete(e.id); break
      case 'gate': { const b = this.game.world.boxes[e.box]; const c = { x: (b.min.x + b.max.x) / 2, y: b.min.y + 0.1, z: (b.min.z + b.max.z) / 2 }; if (e.sealed) { this.shake(0.25); fx.spark(c, { x: 0, y: 1, z: 0 }, 24, 4) } fx.smoke(c, { x: 0, y: 1, z: 0 }, 8, 0.6, 1.2, 1.4, 0.7, 0.3); break }
      case 'boss': if (e.what === 'dead') this.shake(1); else if (e.what === 'drop') { this.shake(0.6); fx.smoke(e.pos, { x: 0, y: 0.6, z: 0 }, 16, 1.2, 4, 1.6, 0.6, 0.5) } else if (e.what === 'phase') this.shake(0.4); break
      case 'power': fx.light({ x: this.camera.position.x, y: this.camera.position.y + 2, z: this.camera.position.z }, 0xffd9a0, 10, 6, 0.1); break
      case 'respawn': this.hurt = 0; break
    }
  }

  private impact(e: Extract<GameEvent, { t: 'impact' }>): void {
    const { fx } = this, w = e.weapon as WeaponId | 'bolt' | 'melee'
    if (e.mat === 'flesh') return
    const solid = e.mat !== 'armour'
    if (w === 'arc') {
      if (solid) { fx.decal(e.pos, e.n, 0.55, 2); fx.decal(e.pos, e.n, 0.7, 1) }
      fx.spark(e.pos, e.n, 26, 8, [3, 8, 13], 1, 0.6); fx.light(e.pos, 0x6fc4ff, 9, 20, 0.16); fx.smoke(e.pos, e.n, 5, 0.3, 1.4, 1, 0.5, 0.4)
      for (let i = 0; i < 4; i++) fx.arc(e.pos, { x: e.pos.x + (Math.random() - 0.5 + e.n.x) * 1.3, y: e.pos.y + (Math.random() - 0.5 + e.n.y) * 1.3, z: e.pos.z + (Math.random() - 0.5 + e.n.z) * 1.3 }, 0.02, 0.2)
      return
    }
    if (w === 'bolt') { if (solid) fx.decal(e.pos, e.n, 0.16, 0); fx.spark(e.pos, e.n, 7, 4.5, [10, 3, 0.8], 0.8, 0.35); fx.light(e.pos, 0xff6a30, 4.5, 4, 0.08); return }
    if (w === 'melee') { fx.spark(e.pos, e.n, 12, 5); return }
    if (solid) fx.decal(e.pos, e.n, w === 'scatter' ? 0.12 : 0.15, 0)
    fx.spark(e.pos, e.n, w === 'scatter' ? 5 : 13, w === 'scatter' ? 5 : 7.5, [5, 2.3, 0.7], 0.9, 0.42)
    fx.smoke(e.pos, e.n, w === 'scatter' ? 1 : 3, 0.16, 1.3, 0.8, 0.7, 0.4)
    if (w === 'rivet') fx.light({ x: e.pos.x + e.n.x * 0.4, y: e.pos.y + e.n.y * 0.4, z: e.pos.z + e.n.z * 0.4 }, 0xffa050, 4, 1.5, 0.06)
    if (solid && w === 'rivet') for (let i = 0; i < 2; i++) fx.chunk(e.pos, { x: e.n.x * 2 + (Math.random() - 0.5) * 2, y: e.n.y * 2 + Math.random() * 2, z: e.n.z * 2 + (Math.random() - 0.5) * 2 }, 0.015, 0.008, 0.02, 2)
  }

  private boom(p: V3, size: number): void {
    const { fx } = this, up = { x: 0, y: 1, z: 0 }
    const d = Math.hypot(p.x - this.camera.position.x, p.y - this.camera.position.y, p.z - this.camera.position.z)
    this.shake(Math.max(0, 1.1 - d / (16 * Math.max(0.5, size))) * Math.min(1, 0.35 + size * 0.6))
    fx.light(p, 0xff9038, 9 + size * 9, 32 * size, 0.38 + size * 0.1)
    for (let i = 0; i < 3 + size * 4; i++) fx.flashes.spawn(p.x + (Math.random() - 0.5) * size, p.y + (Math.random() - 0.3) * size, p.z + (Math.random() - 0.5) * size, 0, 1, 0, (1.4 + Math.random() * 1.6) * Math.sqrt(size), 0.1 + Math.random() * 0.13, 5, 1.9, 0.45, 1, { grow: 4 * size })
    // Fireball puffs carry their own heat, smoke follows.
    for (let i = 0; i < 12 * size * fx.density; i++) fx.puffs.spawn(p.x, p.y, p.z, (Math.random() - 0.5) * 9 * size, Math.random() * 6 * size, (Math.random() - 0.5) * 9 * size, 0.7 * Math.sqrt(size), 0.3 + Math.random() * 0.25, 26, 8, 1.8, 0.7, { drag: 5, grow: 3.4 })
    fx.smoke(p, up, 14 * size, 1.1 * Math.sqrt(size), 2.6, 2.2, 0.14, 0.62)
    fx.spark(p, up, 60 * size, 13 * Math.sqrt(size), [10, 4.4, 1.2], 1.5, 0.9)
    if (size > 0.5) {
      const f = this.fx.floor(p.x, p.y + 0.2, p.z)
      if (p.y - f < 2) fx.decal({ x: p.x, y: f, z: p.z }, up, 3.6 * size, 1)
      for (let i = 0; i < 16; i++) fx.chunk(p, { x: (Math.random() - 0.5) * 14, y: 2 + Math.random() * 8, z: (Math.random() - 0.5) * 14 }, 0.05 + Math.random() * 0.12, 0.02, 0.05 + Math.random() * 0.16, 5)
    }
  }

  /** Draw a frame. `alpha` blends between the last two ticks; look deltas are applied early for low latency. */
  frame(alpha: number, dt: number, raw: number, look: { yaw: number; pitch: number }, lookDx: number, lookDy: number, prevEye: V3): void {
    const g = this.game, p = g.player, cam = this.camera
    const time = U.time.value = (U.time.value + dt) % 3600
    const e = eyePos(p)
    cam.position.set(prevEye.x + (e.x - prevEye.x) * alpha, prevEye.y + (e.y - prevEye.y) * alpha, prevEye.z + (e.z - prevEye.z) * alpha)
    this.trauma = Math.max(0, this.trauma - dt * 1.7); this.shakeT += dt * 27
    const s = this.trauma * this.trauma, n = (k: number): number => Math.sin(this.shakeT * (1 + k * 0.37) + k * 12.9) * 0.6 + Math.sin(this.shakeT * (2.3 + k * 0.21) + k * 4.1) * 0.4
    // The whole rig lists and heaves a little more as it goes under.
    const list = Math.sin(time * 0.23) * 0.006 + Math.sin(time * 0.41) * 0.004 + g.water * 0.0008
    const deadK = g.dead > 0 ? Math.min(1, (2.2 - g.dead) * 2.2) : 0
    cam.rotation.set(p.pitch + look.pitch + g.arms.kickP + n(1) * s * 0.05 - deadK * 0.3, p.yaw + look.yaw + g.arms.kickY + n(2) * s * 0.05, -p.lean * TUNE.leanRoll * 0.8 + n(3) * s * 0.055 + list + deadK * 0.9 + (p.sliding ? 0.045 : 0), 'YXZ')
    if (this.cinema) {
      const c = this.cinema
      cam.position.set(c.pos.x, c.pos.y, c.pos.z); cam.rotation.set(c.pitch + Math.sin(time * 0.31) * 0.008, c.yaw + Math.sin(time * 0.09) * 0.09, Math.sin(time * 0.23) * 0.02, 'YXZ')
    }
    cam.position.x += n(4) * s * 0.05; cam.position.y += n(5) * s * 0.05 - deadK * 0.9
    this.fovKick = Math.max(0, this.fovKick - this.fovKick * dt * 11)
    const run = p.sprinting || p.sliding ? Math.min(1, Math.hypot(p.vel.x, p.vel.z) / 8) : 0
    const zoom = 1 + (WEAPONS[g.arms.cur].zoom - 1) * g.arms.aimT
    // Settings hold horizontal FOV at 16:9; convert to the vertical value.
    const vf = 2 * Math.atan(Math.tan(this.settings.fov * Math.PI / 360) / (16 / 9)) * 180 / Math.PI
    const want = (vf + run * 5 + this.fovKick) * zoom
    cam.fov += (want - cam.fov) * Math.min(1, dt * 14); cam.updateProjectionMatrix(); cam.updateMatrixWorld()

    U.water.value = g.water; U.rain.value = 1
    this.stage.update(g, cam.position, dt)
    this.setEnv(g.area)
    this.sky.position.copy(cam.position)
    this.water.mesh.position.set(Math.round(cam.position.x), g.water, Math.round(cam.position.z)); this.water.mesh.updateMatrixWorld()
    this.water.floorY.value = Math.min(g.water, this.fx.floor(cam.position.x, cam.position.y, cam.position.z))
    this.lightning.intensity = this.settings.flash
    this.lightning.update(dt, cam.position)

    const h = g.world.ray(cam.position, g.aimDir, 1.2, 1)
    this.vm.bob = this.settings.bob
    this.vm.update(g, cam, dt, lookDx, lookDy, h ? h.t : 9)
    this.vm.group.visible = !this.cinema && g.dead <= 0
    this.actors.update(g, alpha, dt, time)
    this.scenery.update(g, alpha, dt, time, cam.position, this.fx)
    this.drawBolts(g, alpha, dt)
    this.fx.update(dt, raw)
    this.collectLights(g)

    const u = this.post.u, k = Math.min(1, dt * 5)
    const wetHead = cam.position.y < g.water
    const sky = this.scenery.exposure
    this.visor += ((wetHead ? 0 : sky) - this.visor) * (sky > this.visor ? k * 0.5 : dt * 0.35)
    if (u.under.value > 0.5 && !wetHead) this.visor = 1
    u.visor.value = this.visor; u.under.value += ((wetHead ? 1 : 0) - u.under.value) * Math.min(1, dt * 14)
    this.hurt = Math.max(0, this.hurt - dt * 1.6); u.hurt.value = this.hurt
    u.hurtDir.value.copy(this.hurtDir)
    u.low.value += ((p.hp < 35 && p.hp > 0 ? 1 - p.hp / 45 : g.dead > 0 ? 1 : 0) - u.low.value) * k
    u.aberr.value = this.trauma * 0.012 + this.hurt * 0.012
    this.post.render()
  }

  private drawBolts(g: Game, alpha: number, dt: number): void {
    for (const b of g.bolts) {
      const x = b.prev.x + (b.pos.x - b.prev.x) * alpha, y = b.prev.y + (b.pos.y - b.prev.y) * alpha, z = b.prev.z + (b.pos.z - b.prev.z) * alpha
      const l = Math.hypot(b.vel.x, b.vel.y, b.vel.z), k = Math.min(1.3, 2.4 - b.life + 0.2) / l
      this.fx.beam({ x, y, z }, { x: x - b.vel.x * k, y: y - b.vel.y * k, z: z - b.vel.z * k }, b.boss ? 0.12 : 0.075, 0.02, [11, 2.6, 0.7], 1)
      this.fx.beam({ x, y, z }, { x: x - b.vel.x * k * 0.5, y: y - b.vel.y * k * 0.5, z: z - b.vel.z * k * 0.5 }, b.boss ? 0.05 : 0.03, 0.02, [12, 9, 6], 1)
    }
    for (const f of g.flares) {
      const v = this.flareLights.get(f.id)
      if (!v) continue
      v.set(f.prev.x + (f.pos.x - f.prev.x) * alpha, f.prev.y + (f.pos.y - f.prev.y) * alpha, f.prev.z + (f.pos.z - f.prev.z) * alpha)
      if (Math.random() < dt * 55) this.fx.spark(v, { x: 0, y: 1, z: 0 }, 2, 2.6, [11, 3, 1.1], 0.8, 0.45)
      if (Math.random() < dt * 14) this.fx.smoke(v, { x: 0, y: 1, z: 0 }, 1, 0.26, 0.9, 1.8, 0.8, 0.3, [1.3, 0.6, 0.5])
      this.fx.flashes.spawn(v.x, v.y, v.z, 0, 0, 0, 0.5 + Math.random() * 0.25, 0.03, 9, 2.6, 1.2, 1)
    }
  }

  private collectLights(g: Game): void {
    const cam = this.camera.position
    const list: { x: number; y: number; z: number; r: number; c: [number, number, number]; s: number; fog?: number }[] = []
    for (const f of g.flares) {
      const v = this.flareLights.get(f.id)
      if (!v) continue
      const k = Math.min(1, f.life / 2) * (0.82 + Math.sin(this.dynT * 31 + f.id) * 0.1 + Math.random() * 0.12) * 17
      list.push({ x: v.x, y: v.y + 0.12, z: v.z, r: 17, c: [k, k * 0.27, k * 0.12], s: 100 })
    }
    this.dynT += 1 / 60
    for (const l of this.fx.lights) {
      const k = l.power * Math.max(0, l.life / l.max), d = l.pos.distanceTo(cam)
      list.push({ x: l.pos.x, y: l.pos.y, z: l.pos.z, r: l.radius, c: [l.color.r * k, l.color.g * k, l.color.b * k], s: k * l.radius / (d + 3), fog: 0.005 * Math.min(1, Math.max(0.03, (d - 1.2) / 6)) })
    }
    for (const b of g.bolts.slice(0, 8)) list.push({ x: b.pos.x, y: b.pos.y, z: b.pos.z, r: 5, c: [3.2, 0.9, 0.25], s: 6 / (3 + Math.hypot(b.pos.x - cam.x, b.pos.z - cam.z)) })
    for (const l of this.scenery.lights) list.push({ ...l, s: 40 / (4 + Math.hypot(l.x - cam.x, l.z - cam.z)) })
    if (!this.cinema && g.dead <= 0) {
      // Helmet lamp: just enough that a corner is never pure black.
      const k = 1.15 * (1 - this.scenery.exposure), m = this.camera.matrixWorld.elements
      list.push({ x: cam.x + m[4] * 0.7 + m[8] * 1.3, y: cam.y + m[5] * 0.7 + 0.2, z: cam.z + m[6] * 0.7 + m[10] * 1.3, r: 10, c: [k, k * 0.94, k * 0.82], s: 4, fog: 0 })
    }
    list.sort((a, b) => b.s - a.s)
    for (let i = 0; i < N_DYN; i++) {
      const l = list[i]
      if (l) { S.dynPos[i].set(l.x, l.y, l.z, l.r); S.dynCol[i].set(l.c[0], l.c[1], l.c[2], l.fog ?? 0.006) } else { S.dynPos[i].set(0, -999, 0, 0.01); S.dynCol[i].set(0, 0, 0, 0) }
    }
  }

  /** Report real frame time so the scaler can react. */
  tune(ms: number): void {
    if (!this.autoScale || this.fixedScale) return
    if (this.scaler.push(ms)) this.resize()
  }
}

async function loadBake(stage: Stage): Promise<{ lightmap: Uint8Array<ArrayBuffer>; volume: Uint8Array<ArrayBuffer> }> {
  const r = await fetch(`${import.meta.env.BASE_URL}bake.bin`)
  if (!r.ok || !r.body) throw new Error('Lighting data is missing. Run "npm run bake".')
  const buf = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  if (new Uint32Array(buf, 0, 1)[0] !== levelHash(new World(stage.level.boxes), stage.level.lights)) console.warn('Lighting data is out of date. Run "npm run bake".')
  const n = LM_W * LM_H * 4
  return { lightmap: new Uint8Array(buf, 4, n), volume: new Uint8Array(buf, 4 + n) }
}

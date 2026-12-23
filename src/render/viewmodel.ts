/** First-person weapons and hands: models plus all procedural motion (sway, bob, recoil, reloads, swings). */
import * as THREE from 'three/webgpu'
import type { Game } from '../sim/game.ts'
import type { WeaponId } from '../sim/types.ts'
import { MELEE, SWITCH_TIME, WEAPONS } from '../sim/weapons.ts'
import { glowMaterial, propMaterial } from './shading.ts'
import { BRASS, GUNMETAL, type Paint, RUBBER, STEEL, Sculpt } from './sculpt.ts'
import type { N } from './tsl.ts'

const ORANGE: Paint = { c: 0x9c4316, r: 0.5, m: 0.2, rust: 0.18 }
const TEAL: Paint = { c: 0x2c4442, r: 0.46, m: 0.45, rust: 0.2 }
const GLOVE: Paint = { c: 0x3a3428, r: 0.9, m: 0, rust: 0 }, PALM: Paint = { c: 0x26241f, r: 0.95, m: 0, rust: 0 }, SLEEVE: Paint = { c: 0x9a7a1c, r: 0.62, m: 0, rust: 0.05 }
const COPPER: Paint = { c: 0xa85a32, r: 0.3, m: 0.95, rust: 0.05 }

interface Model {
  root: THREE.Group; parts: Record<string, THREE.Object3D>; muzzle: THREE.Object3D
  /** Hip and aimed positions, and where the support hand rests. */
  hip: THREE.Vector3; ads: THREE.Vector3; left: THREE.Vector3; leftRot: THREE.Euler; right: THREE.Vector3; rightRot: THREE.Euler
  glow?: N
}

/** Piecewise-smooth keyframes: [time, value]. */
const kf = (t: number, k: [number, number][]): number => {
  if (t <= k[0][0]) return k[0][1]
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const u = (t - k[i - 1][0]) / (k[i][0] - k[i - 1][0]), s = u * u * (3 - 2 * u); return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * s }
  return k[k.length - 1][1]
}

class Spring {
  x = 0; v = 0
  private readonly k: number; private readonly c: number
  constructor(k: number, c: number) { this.k = k; this.c = c }
  step(dt: number, target = 0): number {
    // Semi-implicit with sub-steps, stable at low frame rates.
    const n = Math.max(1, Math.ceil(dt / 0.006)), h = dt / n
    for (let i = 0; i < n; i++) { this.v += ((target - this.x) * this.k - this.v * this.c) * h; this.x += this.v * h }
    return this.x
  }
}

export class ViewModel {
  readonly group = new THREE.Group()
  private readonly mat = propMaterial({ moving: true, view: true })
  private readonly models: Record<WeaponId, Model>
  private readonly rightHand: THREE.Group; private readonly leftHand: THREE.Group; private readonly wrench: THREE.Group
  private sx = new Spring(130, 15); private sy = new Spring(130, 15)
  private kz = new Spring(260, 19); private kr = new Spring(230, 15); private kroll = new Spring(190, 14); private kx = new Spring(200, 17)
  private dip = new Spring(120, 13); private tilt = new Spring(60, 13); private moveX = new Spring(70, 14)
  private bobT = 0; private slide = 0; private pumpT = 1; private spin = 0; private wall = 0; private run = 0
  private arcGlow: N
  bob = 1
  readonly muzzleWorld = new THREE.Vector3()

  constructor() {
    this.arcGlow = glowMaterial(0x49b8ff, 1)
    this.models = { rivet: this.rivet(), scatter: this.scatter(), arc: this.arc(), flare: this.flare() }
    for (const m of Object.values(this.models)) { m.root.visible = false; this.group.add(m.root) }
    this.rightHand = this.hand(1); this.leftHand = this.hand(-1)
    this.wrench = new THREE.Group()
    const w = new Sculpt()
    w.box(STEEL, 0.035, 0.34, 0.02, 0, 0.1, 0, 0.008); w.box(STEEL, 0.085, 0.05, 0.03, 0.012, 0.28, 0, 0.012); w.box(STEEL, 0.025, 0.06, 0.03, -0.024, 0.32, 0, 0.008); w.box(STEEL, 0.025, 0.06, 0.03, 0.045, 0.32, 0, 0.008); w.box(ORANGE, 0.042, 0.13, 0.028, 0, -0.02, 0, 0.01)
    this.wrench.add(this.mesh(w)); this.wrench.visible = false
    this.group.add(this.rightHand, this.leftHand, this.wrench)
  }

  private mesh(s: Sculpt): THREE.Mesh { const m = new THREE.Mesh(s.build(), this.mat); m.frustumCulled = false; return m }

  private hand(side: number): THREE.Group {
    // Closed fist with the fingers wrapped toward -X; forearm runs back and down.
    const s = new Sculpt(), g = new THREE.Group()
    s.box(GLOVE, 0.042, 0.088, 0.07, 0.026 * side, 0, 0.012, 0.018)
    for (let i = 0; i < 4; i++) { const y = 0.034 - i * 0.0225; s.capsule(GLOVE, 0.0115, 0.034, 0.012 * side, y, -0.034, 0, 0, Math.PI / 2 - 0.15 * side); s.capsule(PALM, 0.0108, 0.022, -0.02 * side, y, -0.016, Math.PI / 2, 0, 0) }
    s.capsule(GLOVE, 0.013, 0.04, -0.008 * side, 0.052, -0.004, Math.PI / 2 - 0.3, 0, 0.3 * side)
    s.box(PALM, 0.012, 0.05, 0.05, 0.05 * side, 0.004, 0.01, 0.005)
    s.cyl(PALM, 0.034, 0.036, 0.04, 0.03 * side, -0.024, 0.062, Math.PI / 2 - 0.35)
    s.cyl(SLEEVE, 0.05, 0.039, 0.34, 0.045 * side, -0.082, 0.225, -Math.PI / 2 + 0.36, 0, 0, 14)
    s.cyl({ c: 0xb8b8ae, r: 0.3, m: 0, rust: 0 }, 0.0445, 0.0435, 0.028, 0.038 * side, -0.052, 0.14, -Math.PI / 2 + 0.36, 0, 0, 14)
    g.add(this.mesh(s))
    return g
  }

  private rivet(): Model {
    const root = new THREE.Group(), b = new Sculpt()
    b.box(TEAL, 0.05, 0.062, 0.235, 0, 0, -0.1, 0.01); b.box(GUNMETAL, 0.052, 0.022, 0.2, 0, -0.036, -0.105, 0.006)
    b.cyl(GUNMETAL, 0.0215, 0.0215, 0.12, 0, 0.012, -0.262, Math.PI / 2); b.cyl(STEEL, 0.0265, 0.023, 0.03, 0, 0.012, -0.328, Math.PI / 2); b.cyl({ c: 0x050505, r: 0.9 }, 0.013, 0.013, 0.008, 0, 0.012, -0.3435, Math.PI / 2)
    for (let i = 0; i < 4; i++) b.torus(STEEL, 0.0225, 0.0025, 0, 0.012, -0.226 - i * 0.02)
    b.cyl(BRASS, 0.0135, 0.0135, 0.15, 0, -0.034, -0.235, Math.PI / 2); b.sphere(BRASS, 0.0135, 0, -0.034, -0.31)
    b.box(ORANGE, 0.0525, 0.014, 0.09, 0, 0.012, -0.06, 0.003); b.bolt(STEEL, 0.007, 0.027, 0.018, -0.16, 0, 0, Math.PI / 2); b.bolt(STEEL, 0.007, -0.027, 0.018, -0.16, 0, 0, Math.PI / 2); b.bolt(STEEL, 0.006, -0.027, -0.016, -0.02, 0, 0, Math.PI / 2)
    b.box(RUBBER, 0.036, 0.118, 0.052, 0, -0.082, 0.014, 0.012, 0.26); for (let i = 0; i < 5; i++) b.box(GUNMETAL, 0.039, 0.005, 0.045, 0, -0.05 - i * 0.017, 0.006 + i * 0.0045, 0.002, 0.26)
    b.torus(GUNMETAL, 0.024, 0.0045, 0, -0.056, -0.045, 0, Math.PI / 2); b.box(STEEL, 0.007, 0.026, 0.008, 0, -0.05, -0.04, 0.002, -0.3)
    b.cyl(BRASS, 0.017, 0.017, 0.014, -0.031, 0.012, -0.01, 0, 0, Math.PI / 2, 16); b.cyl({ c: 0xffb45a, glow: 0.012, r: 0.3, rust: 0 }, 0.0135, 0.0135, 0.016, -0.0315, 0.012, -0.01, 0, 0, Math.PI / 2, 16)
    root.add(this.mesh(b))
    const sl = new Sculpt()
    sl.box(GUNMETAL, 0.044, 0.03, 0.2, 0, 0.044, -0.1, 0.008); for (let i = 0; i < 6; i++) sl.box(STEEL, 0.046, 0.02, 0.005, 0, 0.046, -0.024 - i * 0.01, 0.001)
    sl.box(GUNMETAL, 0.006, 0.013, 0.012, -0.011, 0.065, -0.014, 0.001); sl.box(GUNMETAL, 0.006, 0.013, 0.012, 0.011, 0.065, -0.014, 0.001); sl.box({ c: 0xff8a20, glow: 0.22, rust: 0 }, 0.0035, 0.01, 0.005, 0, 0.0645, -0.19, 0)
    const slide = this.mesh(sl); root.add(slide)
    const dr = new Sculpt()
    dr.cyl(GUNMETAL, 0.041, 0.041, 0.05, 0, -0.062, -0.12, 0, 0, Math.PI / 2, 20); dr.cyl(ORANGE, 0.03, 0.03, 0.054, 0, -0.062, -0.12, 0, 0, Math.PI / 2, 20)
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283; dr.cyl(BRASS, 0.006, 0.006, 0.056, 0, -0.062 + Math.cos(a) * 0.034, -0.12 + Math.sin(a) * 0.034, 0, 0, Math.PI / 2, 8) }
    const mag = this.mesh(dr); root.add(mag)
    return this.model(root, { slide, mag }, [0, 0.012, -0.36], [0.155, -0.15, -0.33], [0, -0.0685, -0.29], [-0.012, -0.088, 0.02], [0.02, -0.086, 0.018])
  }

  private scatter(): Model {
    const root = new THREE.Group(), b = new Sculpt(), WOOD: Paint = { c: 0x5a3518, r: 0.55, m: 0, rust: 0 }
    b.box(GUNMETAL, 0.056, 0.085, 0.26, 0, 0, -0.08, 0.012); b.box(ORANGE, 0.058, 0.018, 0.16, 0, 0.018, -0.08, 0.004)
    b.cyl(STEEL, 0.023, 0.023, 0.52, 0, 0.028, -0.46, Math.PI / 2, 0, 0, 16); b.cyl(GUNMETAL, 0.03, 0.028, 0.06, 0, 0.028, -0.7, Math.PI / 2, 0, 0, 16); b.cyl({ c: 0x040404, r: 1 }, 0.02, 0.02, 0.01, 0, 0.028, -0.728, Math.PI / 2, 0, 0, 16)
    b.cyl(GUNMETAL, 0.02, 0.02, 0.44, 0, -0.022, -0.42, Math.PI / 2, 0, 0, 14); b.cyl(BRASS, 0.022, 0.022, 0.03, 0, -0.022, -0.645, Math.PI / 2, 0, 0, 14)
    for (const z of [-0.36, -0.62]) b.box(GUNMETAL, 0.05, 0.1, 0.022, 0, 0.003, z, 0.008)
    b.box(WOOD, 0.045, 0.085, 0.24, 0, -0.045, 0.16, 0.018, -0.16); b.box(RUBBER, 0.047, 0.11, 0.024, 0, -0.068, 0.285, 0.01, -0.1); b.box(WOOD, 0.038, 0.1, 0.05, 0, -0.082, 0.03, 0.014, 0.4)
    b.torus(GUNMETAL, 0.026, 0.0045, 0, -0.056, -0.03, 0, Math.PI / 2); b.box({ c: 0xffa030, glow: 0.4, rust: 0 }, 0.005, 0.008, 0.008, 0, 0.062, -0.7, 0); b.box(GUNMETAL, 0.026, 0.012, 0.01, 0, 0.05, -0.0, 0.002)
    for (let i = 0; i < 4; i++) b.cyl({ c: 0xa8341a, r: 0.5, rust: 0 }, 0.0105, 0.0105, 0.05, 0.037, 0.0, -0.005 - i * 0.026, 0, 0, 0, 10)
    root.add(this.mesh(b))
    const p = new Sculpt()
    p.cyl(WOOD, 0.034, 0.034, 0.16, 0, -0.018, -0.4, Math.PI / 2, 0, 0, 12); for (let i = 0; i < 6; i++) p.torus(RUBBER, 0.034, 0.003, 0, -0.018, -0.34 - i * 0.024, 0, 0, 0, 12)
    const pump = this.mesh(p); root.add(pump)
    return this.model(root, { pump }, [0, 0.028, -0.76], [0.16, -0.165, -0.25], [0, -0.076, -0.2], [0, -0.05, -0.4], [0.02, -0.09, 0.03])
  }

  private arc(): Model {
    const root = new THREE.Group(), b = new Sculpt()
    b.box(TEAL, 0.06, 0.09, 0.3, 0, 0, -0.08, 0.014); b.box(GUNMETAL, 0.064, 0.03, 0.24, 0, 0.034, -0.08, 0.008)
    for (const x of [-0.021, 0.021]) { b.box(GUNMETAL, 0.012, 0.03, 0.5, x, 0.016, -0.46, 0.004); b.box(COPPER, 0.006, 0.012, 0.5, x * 0.62, 0.016, -0.46, 0.002) }
    for (let i = 0; i < 7; i++) b.torus(i % 2 ? COPPER : GUNMETAL, 0.031, 0.0065, 0, 0.016, -0.27 - i * 0.055, 0, 0, 0, 18)
    b.box(GUNMETAL, 0.07, 0.05, 0.03, 0, 0.016, -0.7, 0.008); b.rod(RUBBER, 0.007, [0.034, -0.02, 0.02], [0.034, -0.02, -0.26], 6); b.rod(COPPER, 0.005, [0.036, 0.0, -0.02], [0.034, 0.012, -0.3], 6)
    b.box(RUBBER, 0.044, 0.08, 0.16, 0, -0.03, 0.14, 0.016); b.box(RUBBER, 0.046, 0.12, 0.03, 0, -0.04, 0.23, 0.012); b.box(RUBBER, 0.036, 0.11, 0.05, 0, -0.085, 0.03, 0.012, 0.3); b.torus(GUNMETAL, 0.026, 0.0045, 0, -0.058, -0.035, 0, Math.PI / 2)
    b.cyl(GUNMETAL, 0.024, 0.024, 0.13, 0, 0.082, -0.06, Math.PI / 2, 0, 0, 16); b.cyl(GUNMETAL, 0.031, 0.031, 0.025, 0, 0.082, -0.125, Math.PI / 2, 0, 0, 16); b.box(GUNMETAL, 0.018, 0.035, 0.06, 0, 0.056, -0.06, 0.004)
    b.cyl({ c: 0x66ffd0, glow: 0.16, rust: 0 }, 0.004, 0.004, 0.004, 0, 0.082, 0.0055, Math.PI / 2)
    root.add(this.mesh(b))
    const c = new Sculpt(); c.cyl(BRASS, 0.026, 0.026, 0.014, 0, -0.105, -0.13); c.cyl(BRASS, 0.026, 0.026, 0.014, 0, -0.045, -0.13)
    const cell = this.mesh(c); const g = new THREE.CylinderGeometry(0.02, 0.02, 0.05, 14); g.translate(0, -0.075, -0.13)
    const gm = new THREE.Mesh(g, this.arcGlow.mat); gm.frustumCulled = false; cell.add(gm)
    root.add(cell)
    const strip = new THREE.BoxGeometry(0.008, 0.004, 0.46); strip.translate(0, 0.016, -0.46); const sm = new THREE.Mesh(strip, this.arcGlow.mat); sm.frustumCulled = false; root.add(sm)
    return this.model(root, { cell }, [0, 0.016, -0.74], [0.17, -0.175, -0.26], [0, -0.0825, -0.17], [0, -0.06, -0.27], [0.02, -0.09, 0.03])
  }

  private flare(): Model {
    const root = new THREE.Group(), b = new Sculpt()
    b.box(ORANGE, 0.044, 0.05, 0.1, 0, 0, -0.03, 0.012); b.box(RUBBER, 0.036, 0.11, 0.05, 0, -0.075, 0.012, 0.012, 0.3); b.torus(GUNMETAL, 0.024, 0.0045, 0, -0.045, -0.04, 0, Math.PI / 2); b.box(GUNMETAL, 0.012, 0.03, 0.02, 0, 0.026, 0.02, 0.004, -0.4)
    root.add(this.mesh(b))
    const t = new Sculpt()
    t.cyl(ORANGE, 0.033, 0.033, 0.19, 0, 0.012, -0.15, Math.PI / 2, 0, 0, 18); t.cyl(GUNMETAL, 0.037, 0.037, 0.022, 0, 0.012, -0.235, Math.PI / 2, 0, 0, 18); t.cyl(GUNMETAL, 0.036, 0.036, 0.02, 0, 0.012, -0.075, Math.PI / 2, 0, 0, 18); t.cyl({ c: 0x080808, r: 1 }, 0.027, 0.027, 0.01, 0, 0.012, -0.243, Math.PI / 2, 0, 0, 16); t.box({ c: 0xff5a30, glow: 0.4, rust: 0 }, 0.005, 0.01, 0.006, 0, 0.052, -0.23, 0)
    const pivot = new THREE.Group(); pivot.position.set(0, -0.015, -0.07); const tm = this.mesh(t); tm.position.set(0, 0.015, 0.07); pivot.add(tm); root.add(pivot)
    return this.model(root, { barrel: pivot }, [0, 0.012, -0.26], [0.15, -0.145, -0.34], [0, -0.062, -0.3], [-0.012, -0.08, 0.02], [0.02, -0.08, 0.015])
  }

  private model(root: THREE.Group, parts: Record<string, THREE.Object3D>, mz: [number, number, number], hip: [number, number, number], ads: [number, number, number], left: [number, number, number], right: [number, number, number]): Model {
    const muzzle = new THREE.Object3D(); muzzle.position.set(...mz); root.add(muzzle)
    return { root, parts, muzzle, hip: new THREE.Vector3(...hip), ads: new THREE.Vector3(...ads), left: new THREE.Vector3(...left), leftRot: new THREE.Euler(0.1, 0.25, 0.1), right: new THREE.Vector3(...right), rightRot: new THREE.Euler(0.12, 0, 0) }
  }

  /** Kick the model when a shot leaves the barrel. */
  fire(w: WeaponId): void {
    const d = WEAPONS[w], k = d.kick / 1.5
    this.kz.v += 0.75 * Math.min(2.6, 0.75 + k * 0.5); this.kr.v += 2.1 * Math.min(2.8, 0.6 + k * 0.55)
    this.kroll.v += (Math.random() - 0.5) * 2.4 * Math.min(2, k); this.kx.v += (Math.random() - 0.5) * 0.16 * Math.min(2, k)
    this.slide = 1; this.pumpT = 0
  }
  land(speed: number): void { this.dip.v -= Math.min(1.1, speed * 0.075) }

  update(g: Game, cam: THREE.PerspectiveCamera, dt: number, lookX: number, lookY: number, sensorDist: number): void {
    const a = g.arms, p = g.player, m = this.models[a.cur], def = WEAPONS[a.cur]
    for (const k of Object.values(this.models)) k.root.visible = k === m
    const speed = Math.hypot(p.vel.x, p.vel.z), aim = a.aimT, hip = 1 - aim

    // Sway trails the camera, bob follows the feet, everything calms down when aiming.
    const ix = Math.max(-0.06, Math.min(0.06, lookX / Math.max(dt, 0.004) * 0.0048)), iy = Math.max(-0.06, Math.min(0.06, lookY / Math.max(dt, 0.004) * 0.0048))
    const swx = this.sx.step(dt, ix), swy = this.sy.step(dt, -iy)
    this.bobT += (p.grounded && !p.sliding ? speed : 0) * dt * 1.55
    const walk = Math.min(1, speed / 7.6) * (p.grounded && !p.sliding ? 1 : 0) * (0.18 + hip * 0.82) * this.bob
    const bx = Math.sin(this.bobT) * 0.0125 * walk, by = -Math.abs(Math.cos(this.bobT)) * 0.0135 * walk
    const breathe = Math.sin(g.time * 1.7) * 0.0016 * (0.3 + hip)
    const side = p.vel.x * Math.cos(p.yaw) - p.vel.z * Math.sin(p.yaw)
    const mv = this.moveX.step(dt, -side * 0.0028)
    this.run += ((p.sprinting && speed > 5.6 && a.reloadT <= 0 && a.cool <= 0 && !a.charging && a.meleeT <= 0 ? 1 : 0) - this.run) * Math.min(1, dt * 10)
    const dip = this.dip.step(dt), kz = this.kz.step(dt), kr = this.kr.step(dt), kroll = this.kroll.step(dt), kx = this.kx.step(dt)
    const tilt = this.tilt.step(dt, p.sliding ? 0.3 : -side * 0.012 * hip)
    this.wall += ((sensorDist < 0.85 ? (0.85 - sensorDist) : 0) - this.wall) * Math.min(1, dt * 14)

    const sw = a.switchT > 0 ? Math.sin(Math.PI * Math.min(1, a.switchT / SWITCH_TIME)) : 0
    const r = m.root
    const kickSoft = 1 - aim * 0.45
    r.position.set(
      m.hip.x * hip + m.ads.x * aim + swx * (0.35 + hip * 0.65) + bx + mv * hip + kx * kickSoft,
      m.hip.y * hip + m.ads.y * aim + swy * (0.35 + hip * 0.65) + by + breathe + dip * 0.12 - sw * 0.24 - p.vel.y * 0.0028 * hip + kr * 0.012 * kickSoft,
      m.hip.z * hip + m.ads.z * aim + kz * 0.1 + this.wall * 0.3 * (0.5 + hip * 0.5),
    )
    r.rotation.set(kr * 0.16 * kickSoft - swy * 1.2 - sw * 0.9 + this.wall * 0.7 - this.run * 0.32 + dip * 0.25, swx * 1.4 + this.run * 0.62 + this.wall * 0.12, kroll * 0.12 * kickSoft - swx * 1.3 + tilt + this.run * 0.12, 'YXZ')
    r.position.y -= this.run * 0.045; r.position.x -= this.run * 0.03

    const L = this.leftHand, R = this.rightHand
    const lp = m.left.clone(), lr = m.leftRot.clone()
    const rl = a.reloadT > 0 ? 1 - a.reloadT / a.reloadLen : -1
    this.slide = Math.max(0, this.slide - dt * 13); this.pumpT = Math.min(1, this.pumpT + dt / 0.55)

    if (a.cur === 'rivet') {
      const empty = a.ammo.rivet.mag === 0 && rl < 0.72
      m.parts.slide.position.z = Math.max(this.slide * 0.045, empty ? 0.036 : 0, rl > 0 ? kf(rl, [[0.76, 0], [0.84, 0.048], [0.9, 0]]) : 0)
      const mg = m.parts.mag
      if (rl >= 0) {
        r.rotation.x += kf(rl, [[0, 0], [0.18, 0.42], [0.7, 0.36], [0.86, 0.1], [1, 0]]); r.rotation.z += kf(rl, [[0, 0], [0.18, -0.5], [0.66, -0.42], [0.9, 0.14], [1, 0]]); r.position.y += kf(rl, [[0, 0], [0.2, 0.045], [0.75, 0.04], [1, 0]]); r.position.x -= kf(rl, [[0, 0], [0.2, 0.05], [0.75, 0.045], [1, 0]])
        const drop = kf(rl, [[0.14, 0], [0.34, 1], [0.36, 1], [0.6, 0]])
        mg.position.set(-drop * 0.05, -drop * 0.26, drop * 0.07); mg.rotation.x = (this.spin + rl * 3) * drop
        lp.lerp(new THREE.Vector3(-0.02, -0.075 - drop * 0.26, -0.1), kf(rl, [[0.05, 0], [0.16, 1], [0.64, 1], [0.76, 0]])); lp.y += kf(rl, [[0.7, 0], [0.78, 0.12], [0.88, 0.1], [0.97, 0]]); lp.z += kf(rl, [[0.76, 0], [0.84, 0.05], [0.9, 0]])
      } else { mg.position.set(0, 0, 0); this.spin += this.slide * dt * 4; mg.rotation.set(0, 0, 0) }
    } else if (a.cur === 'scatter') {
      const pt = this.pumpT, pull = rl >= 0 ? 0 : kf(pt, [[0.28, 0], [0.52, 1], [0.86, 0]])
      m.parts.pump.position.z = pull * 0.1; lp.z += pull * 0.1
      r.rotation.x += pull * 0.05; r.rotation.z -= pull * 0.07
      if (rl >= 0) {
        const hold = 1
        r.rotation.z += 0.55 * hold; r.rotation.x += 0.2 * hold; r.position.y += 0.03; r.position.x -= 0.03
        const f = kf(rl, [[0, 0], [0.35, 1], [0.62, 1.12], [1, 0]])
        lp.lerp(new THREE.Vector3(0.0, -0.085, -0.09), Math.min(1, f)); lp.y -= (1 - Math.min(1, f)) * 0.12
        r.position.z += kf(rl, [[0.5, 0], [0.62, -0.012], [0.8, 0]])
      }
    } else if (a.cur === 'arc') {
      const jitter = a.charge * 0.0028
      r.position.x += (Math.random() - 0.5) * jitter; r.position.y += (Math.random() - 0.5) * jitter; r.position.z += a.charge * 0.018
      this.arcGlow.power.value = 0.5 + (a.ammo.arc.mag / def.mag) * 1.6 + a.charge * a.charge * 16 + this.slide * 12
      const c = m.parts.cell
      if (rl >= 0) {
        r.rotation.z += kf(rl, [[0, 0], [0.16, 0.5], [0.72, 0.42], [1, 0]]); r.rotation.x += kf(rl, [[0, 0], [0.16, 0.24], [0.8, 0.2], [1, 0]]); r.position.y += kf(rl, [[0, 0], [0.2, 0.05], [0.8, 0.05], [1, 0]])
        const drop = kf(rl, [[0.16, 0], [0.36, 1], [0.44, 1], [0.7, 0]])
        c.position.set(-drop * 0.06, -drop * 0.3, drop * 0.04); lp.lerp(new THREE.Vector3(-0.02, -0.12 - drop * 0.3, -0.11), kf(rl, [[0.04, 0], [0.16, 1], [0.72, 1], [0.86, 0]]))
      } else c.position.set(0, 0, 0)
    } else {
      const b = m.parts.barrel
      if (rl >= 0) {
        b.rotation.x = -kf(rl, [[0.06, 0], [0.24, 0.95], [0.7, 0.95], [0.84, 0]])
        r.rotation.z += kf(rl, [[0, 0], [0.2, -0.3], [0.75, -0.3], [1, 0]]); r.rotation.x += kf(rl, [[0, 0], [0.2, 0.25], [0.78, 0.3], [0.86, -0.1], [1, 0]])
        const f = kf(rl, [[0.18, 0], [0.34, 1], [0.44, 1], [0.58, 0.45], [0.66, 0.45], [0.8, 0]])
        lp.lerp(new THREE.Vector3(-0.02, 0.0, -0.05), f); lp.y -= kf(rl, [[0.2, 0], [0.4, 0.2], [0.5, 0.05], [0.7, 0]])
      } else b.rotation.x = 0
    }

    R.position.copy(m.right); R.rotation.copy(m.rightRot); L.position.copy(lp); L.rotation.copy(lr)
    if (R.parent !== r) { r.add(R); r.add(L) }

    // Wrench swing with the left hand, weapon pulled aside.
    this.wrench.visible = a.meleeT > 0
    if (a.meleeT > 0) {
      const t = 1 - a.meleeT / MELEE.time
      if (L.parent !== this.wrench) this.wrench.add(L)
      L.position.set(0, -0.02, 0); L.rotation.set(-1.2, 0, 0.3)
      this.wrench.position.set(kf(t, [[0, -0.42], [0.16, -0.4], [0.34, 0.12], [0.55, 0.3], [1, 0.1]]), kf(t, [[0, -0.3], [0.16, 0.04], [0.34, -0.05], [0.6, -0.24], [1, -0.6]]), kf(t, [[0, -0.3], [0.2, -0.36], [0.36, -0.52], [1, -0.3]]))
      this.wrench.rotation.set(kf(t, [[0, 0.3], [0.16, 0.5], [0.36, -1.2], [1, -1]]), 0, kf(t, [[0, 0.5], [0.16, 0.8], [0.36, -1.0], [0.6, -1.5], [1, -1.2]]))
      r.position.x += Math.sin(Math.PI * t) * 0.16; r.position.y -= Math.sin(Math.PI * t) * 0.12; r.rotation.z -= Math.sin(Math.PI * t) * 0.5
    }
    // Keep the weapon the same apparent size at any field of view.
    const k = Math.tan(cam.fov * Math.PI / 360) / Math.tan(33 * Math.PI / 180)
    this.group.scale.set(k, k, 1)
    this.group.visible = g.dead <= 0 && !p.swimming || a.switchT > 0
    if (p.swimming) this.group.visible = g.dead <= 0
    m.muzzle.getWorldPosition(this.muzzleWorld)
  }
}

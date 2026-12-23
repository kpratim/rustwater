/** Enemy models and their procedural animation. */
import * as THREE from 'three/webgpu'
import type { Game } from '../sim/game.ts'
import { type Enemy, enemyEye } from '../sim/enemies.ts'
import { PIVOT, couplingOpen } from '../sim/boss.ts'
import { DIFFICULTY } from '../sim/types.ts'
import { ENEMY } from '../sim/enemies.ts'
import type { Fx } from './fx.ts'
import { glowMaterial, propMaterial } from './shading.ts'
import { GUNMETAL, type Paint, RUBBER, STEEL, Sculpt } from './sculpt.ts'
import { tsl, type N } from './tsl.ts'

const ARMOUR: Paint = { c: 0x9aa09c, r: 0.42, m: 0.35, rust: 0.12 }, SUIT: Paint = { c: 0x1b2024, r: 0.85, m: 0, rust: 0 }, MARK: Paint = { c: 0xc23a16, r: 0.5, m: 0.1, rust: 0.1 }
const HEAVY: Paint = { c: 0x54503f, r: 0.5, m: 0.4, rust: 0.24 }, YEL: Paint = { c: 0xc08a14, r: 0.5, m: 0.2, rust: 0.3 }

interface Glow { mat: THREE.MeshBasicNodeMaterial; color: N; power: N }
interface Actor { root: THREE.Group; j: Record<string, THREE.Object3D>; glow: { color: { value: THREE.Color }; power: { value: number } }; flash: { value: number }; kind: Enemy['kind']; walk: number; recoil: number; dead: number; vel: THREE.Vector3; spin: number; tell: number }

const lerpAngle = (a: number, b: number, t: number): number => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t }

export class Actors {
  readonly group = new THREE.Group()
  private live = new Map<number, Actor>()
  private corpses: Actor[] = []
  private readonly fx: Fx
  private readonly geo: Record<string, THREE.BufferGeometry> = {}
  boss: { root: THREE.Group; boom: THREE.Group; trolley: THREE.Group; cab: THREE.Group; guns: THREE.Object3D; eye: Glow; coup: { m: THREE.Mesh; g: Glow }[]; load: THREE.Group; mark: THREE.Mesh; markP: N; recoil: number } | null = null
  /** Terrain height lookup for falling bodies. */
  floor: (x: number, y: number, z: number) => number = () => 0

  // One material for every enemy, with its own hit flash and lamp colour looked up per mesh: new arrivals never compile a shader.
  private readonly skin = propMaterial({ moving: true, hurt: tsl.vec3(0.7, 0.34, 0.16).mul(tsl.uniform(0).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.flash?.value ?? 0)) })
  private readonly lit = ((): THREE.MeshBasicNodeMaterial => {
    const m = new THREE.MeshBasicNodeMaterial(), off = new THREE.Color(0)
    m.lights = false
    m.colorNode = tsl.vec4(tsl.vec3(tsl.uniform(new THREE.Color()).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.glow?.color.value ?? off)).mul(tsl.uniform(1).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.glow?.power.value ?? 1)), 1)
    return m
  })()

  constructor(fx: Fx) { this.fx = fx; this.buildGeometry() }

  private buildGeometry(): void {
    const g = this.geo
    // Gannet drone: armoured ellipsoid, two ducted fans, one lens, underslung barrel.
    let s = new Sculpt()
    s.sphere(ARMOUR, 0.25, 0, 0.02, 0.02, 1, 0.68, 1.22, 18); s.box(GUNMETAL, 0.34, 0.05, 0.46, 0, 0.0, 0.02, 0.02); s.box(MARK, 0.09, 0.03, 0.3, 0, 0.185, 0.06, 0.01)
    s.cyl(GUNMETAL, 0.115, 0.13, 0.12, 0, 0.0, -0.28, Math.PI / 2, 0, 0, 18); s.torus(STEEL, 0.115, 0.014, 0, 0, -0.34, 0, 0, 0, 20)
    for (const x of [-1, 1]) {
      s.box(GUNMETAL, 0.16, 0.035, 0.08, x * 0.28, 0.06, 0.05, 0.01)
      s.torus(ARMOUR, 0.19, 0.03, x * 0.5, 0.06, 0.05, Math.PI / 2, 0, 0, 22); s.torus(GUNMETAL, 0.19, 0.022, x * 0.5, 0.11, 0.05, Math.PI / 2, 0, 0, 22); s.cyl(GUNMETAL, 0.04, 0.04, 0.09, x * 0.5, 0.06, 0.05)
      s.box(GUNMETAL, 0.38, 0.014, 0.02, x * 0.5, 0.03, 0.05, 0.003); s.box(ARMOUR, 0.02, 0.13, 0.17, x * 0.14, 0.12, 0.3, 0.006, -0.4, 0, x * 0.35)
    }
    s.cyl(GUNMETAL, 0.028, 0.024, 0.34, 0, -0.17, -0.24, Math.PI / 2); s.box(GUNMETAL, 0.09, 0.09, 0.22, 0, -0.16, -0.02, 0.02); s.cyl(STEEL, 0.034, 0.034, 0.04, 0, -0.17, -0.42, Math.PI / 2); s.rod(RUBBER, 0.012, [0.03, -0.12, 0.08], [0.09, 0, 0.2], 6); s.rod(STEEL, 0.005, [0.08, 0.14, 0.2], [0.1, 0.42, 0.26], 4)
    g.droneBody = s.build()
    s = new Sculpt(); for (let i = 0; i < 4; i++) s.box({ c: 0x101214, r: 0.5 }, 0.17, 0.006, 0.035, Math.cos(i * Math.PI / 2) * 0.09, 0, Math.sin(i * Math.PI / 2) * 0.09, 0.002, 0.3, -i * Math.PI / 2)
    g.fan = s.build()
    g.lens = new THREE.SphereGeometry(0.095, 16, 12)

    // Warden: layered plates over a dark pressure suit. Every part is modelled around its joint.
    for (const [name, A] of [['', ARMOUR], ['H', HEAVY]] as const) {
      const big = name === 'H' ? 1.14 : 1
      s = new Sculpt(); s.box(SUIT, 0.3 * big, 0.2, 0.2 * big, 0, 0, 0, 0.05); s.box(A, 0.13, 0.17, 0.05, 0, -0.06, -0.12 * big, 0.02); for (const x of [-1, 1]) s.box(A, 0.05, 0.16, 0.17, x * 0.17 * big, -0.04, 0, 0.02); s.box(GUNMETAL, 0.34 * big, 0.055, 0.24 * big, 0, 0.08, 0, 0.015); for (const x of [-0.11, 0.02, 0.12]) s.box(GUNMETAL, 0.07, 0.08, 0.05, x, 0.06, 0.14, 0.012)
      g['pelvis' + name] = s.build()
      s = new Sculpt(); s.box(SUIT, 0.34 * big, 0.46, 0.22 * big, 0, 0.23, 0, 0.07); s.box(A, 0.36 * big, 0.27, 0.1, 0, 0.32, -0.1 * big, 0.035, 0.08); s.box(A, 0.26 * big, 0.13, 0.08, 0, 0.11, -0.105 * big, 0.025, -0.08); s.box(MARK, 0.07, 0.035, 0.012, -0.1, 0.39, -0.162 * big, 0.004, 0.08)
      s.box(A, 0.34 * big, 0.3, 0.07, 0, 0.32, 0.12 * big, 0.03); s.box(GUNMETAL, 0.24, 0.3, 0.12, 0, 0.29, 0.2 * big, 0.03); s.cyl(YEL, 0.045, 0.045, 0.28, -0.06, 0.29, 0.27 * big, 0, 0, 0, 12); s.cyl(YEL, 0.045, 0.045, 0.28, 0.06, 0.29, 0.27 * big, 0, 0, 0, 12); s.rod(STEEL, 0.006, [0.13, 0.4, 0.2], [0.15, 0.86, 0.24], 5); s.cyl(SUIT, 0.07, 0.065, 0.1, 0, 0.5, 0, 0, 0, 0, 12); s.torus(A, 0.105, 0.03, 0, 0.475, 0, Math.PI / 2, 0, 0, 16)
      g['torso' + name] = s.build()
      s = new Sculpt(); s.sphere(A, 0.135, 0, 0.12, 0.005, 0.94, 1.08, 1.1, 18); s.box(A, 0.2, 0.09, 0.12, 0, 0.035, -0.07, 0.035); s.box(GUNMETAL, 0.21, 0.075, 0.07, 0, 0.125, -0.105, 0.025); s.box(A, 0.05, 0.05, 0.22, 0, 0.25, 0.0, 0.02); for (const x of [-1, 1]) { s.cyl(GUNMETAL, 0.045, 0.045, 0.04, x * 0.125, 0.1, 0.01, 0, 0, Math.PI / 2, 14); s.cyl(GUNMETAL, 0.028, 0.028, 0.05, x * 0.055, 0.0, -0.125, Math.PI / 2 - 0.3, 0, 0, 12) }
      if (name) { s.box(A, 0.26, 0.05, 0.05, 0, 0.19, -0.13, 0.015); s.box(A, 0.05, 0.2, 0.18, -0.15, 0.07, -0.01, 0.02); s.box(A, 0.05, 0.2, 0.18, 0.15, 0.07, -0.01, 0.02) }
      g['head' + name] = s.build()
      s = new Sculpt(); s.capsule(SUIT, 0.062 * big, 0.2, 0, -0.14, 0); s.sphere(A, 0.105 * big, 0, -0.01, 0, 1, 0.9, 1.1, 14); s.box(A, 0.11 * big, 0.1, 0.13, 0, -0.1, 0, 0.03)
      g['upArm' + name] = s.build()
      s = new Sculpt(); s.capsule(SUIT, 0.052 * big, 0.18, 0, -0.12, 0); s.box(A, 0.1 * big, 0.16, 0.11, 0, -0.12, 0.01, 0.03); s.box(RUBBER, 0.075, 0.1, 0.08, 0, -0.27, 0, 0.025)
      g['loArm' + name] = s.build()
      s = new Sculpt(); s.capsule(SUIT, 0.084 * big, 0.26, 0, -0.2, 0); s.box(A, 0.13 * big, 0.24, 0.07, 0, -0.2, -0.065, 0.03); s.box(GUNMETAL, 0.03, 0.12, 0.09, 0.09, -0.16, 0, 0.01)
      g['thigh' + name] = s.build()
      s = new Sculpt(); s.capsule(SUIT, 0.066 * big, 0.26, 0, -0.18, 0); s.box(A, 0.12 * big, 0.27, 0.07, 0, -0.2, -0.05, 0.03); s.box(A, 0.13 * big, 0.1, 0.09, 0, -0.01, -0.055, 0.035); s.box(RUBBER, 0.12, 0.1, 0.28, 0, -0.41, -0.04, 0.03); s.box(GUNMETAL, 0.13, 0.05, 0.1, 0, -0.385, -0.15, 0.02)
      g['shin' + name] = s.build()
    }
    s = new Sculpt(); s.box(GUNMETAL, 0.06, 0.1, 0.36, 0, 0, -0.08, 0.015); s.cyl(GUNMETAL, 0.026, 0.026, 0.3, 0, 0.015, -0.4, Math.PI / 2); s.cyl(STEEL, 0.034, 0.03, 0.06, 0, 0.015, -0.56, Math.PI / 2); s.box(RUBBER, 0.045, 0.1, 0.18, 0, -0.02, 0.18, 0.015); s.box(GUNMETAL, 0.045, 0.16, 0.07, 0, -0.12, -0.1, 0.012, -0.15); s.box(RUBBER, 0.04, 0.11, 0.05, 0, -0.09, 0.05, 0.01, 0.3); s.box(MARK, 0.062, 0.02, 0.12, 0, 0.03, -0.05, 0.004); s.box(GUNMETAL, 0.035, 0.045, 0.1, 0, 0.075, -0.06, 0.01)
    g.gun = s.build()
    s = new Sculpt(); s.box(GUNMETAL, 0.09, 0.12, 0.3, 0, 0, -0.05, 0.02); for (const x of [-0.03, 0.03]) s.cyl(STEEL, 0.032, 0.032, 0.36, x, 0.01, -0.36, Math.PI / 2); s.box(HEAVY, 0.12, 0.12, 0.05, 0, 0.01, -0.5, 0.02); s.box(RUBBER, 0.05, 0.1, 0.16, 0, -0.02, 0.16, 0.015); s.cyl(YEL, 0.07, 0.07, 0.09, 0, -0.1, -0.08, 0, 0, Math.PI / 2, 14)
    g.gunH = s.build()
    const v = new THREE.CylinderGeometry(0.142, 0.142, 0.042, 18, 1, true, Math.PI * 0.68, Math.PI * 0.64); g.visor = v
    g.lamp = new THREE.SphereGeometry(0.022, 8, 6)
  }

  private make(e: Enemy): Actor {
    const root = new THREE.Group(), j: Record<string, THREE.Object3D> = {}
    const flash = { value: 0 }, glow = { color: { value: new THREE.Color(0x35d6ff) }, power: { value: 5 } }, mat = this.skin
    const add = (name: string, geo: string, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Object3D => {
      const o = new THREE.Group(); o.position.set(x, y, z); o.add(new THREE.Mesh(this.geo[geo], mat)); parent.add(o); j[name] = o
      return o
    }
    if (e.kind === 'drone') {
      add('body', 'droneBody', root); add('fanL', 'fan', j.body, -0.5, 0.085, 0.05); add('fanR', 'fan', j.body, 0.5, 0.085, 0.05)
      const l = new THREE.Mesh(this.geo.lens, this.lit); l.position.set(0, 0, -0.29); j.body.add(l); j.lens = l
    } else {
      const H = e.kind === 'breacher' ? 'H' : '', w = H ? 1.12 : 1
      add('pelvis', 'pelvis' + H, root, 0, 0.93, 0); add('torso', 'torso' + H, j.pelvis, 0, 0.09, 0); add('head', 'head' + H, j.torso, 0, 0.53, 0)
      for (const [k, x] of [['L', -1], ['R', 1]] as const) {
        add('up' + k, 'upArm' + H, j.torso, x * 0.235 * w, 0.4, 0); add('lo' + k, 'loArm' + H, j['up' + k], 0, -0.28, 0)
        add('th' + k, 'thigh' + H, j.pelvis, x * 0.1 * w, -0.05, 0); add('sh' + k, 'shin' + H, j['th' + k], 0, -0.43, 0)
      }
      add('gun', H ? 'gunH' : 'gun', j.torso, 0.13, 0.27, -0.3)
      const v = new THREE.Mesh(this.geo.visor, this.lit); v.position.set(0, 0.127, -0.005); v.scale.z = 1.04; j.head.add(v)
      const lamp = new THREE.Mesh(this.geo.lamp, this.lit); lamp.position.set(0.15, 0.87, 0.24); j.torso.add(lamp); j.lamp = lamp
    }
    root.traverse((o) => { o.userData.flash = flash; o.userData.glow = glow })
    this.group.add(root)
    return { root, j, glow, flash, kind: e.kind, walk: 0, recoil: 0, dead: -1, vel: new THREE.Vector3(), spin: 0, tell: 0 }
  }

  /** Adds a model to the scene for shader warm-up; `clear` removes it. */
  preview(e: Enemy): void { this.live.set(e.id, this.make(e)) }

  shot(id: number): void { const a = this.live.get(id); if (a) a.recoil = 1; if (id === -1 && this.boss) this.boss.recoil = 1 }
  hit(id: number): void { const a = this.live.get(id); if (a) a.flash.value = 0.34 }

  death(id: number, dir: THREE.Vector3): void {
    const a = this.live.get(id)
    if (!a) return
    this.live.delete(id)
    a.dead = 0; a.vel.set(dir.x * 2.6, 1.2, dir.z * 2.6); a.spin = Math.random() < 0.5 ? -1 : 1
    if (a.kind === 'drone') a.vel.set(dir.x * 4 + Math.random() - 0.5, 1.8, dir.z * 4)
    a.glow.power.value = 0.15
    this.corpses.push(a)
    if (this.corpses.length > 14) this.group.remove(this.corpses.shift()!.root)
  }

  clear(): void {
    for (const a of [...this.live.values(), ...this.corpses]) this.group.remove(a.root)
    this.live.clear(); this.corpses = []
  }

  update(g: Game, alpha: number, dt: number, time: number): void {
    const seen = new Set<number>()
    const D = DIFFICULTY[g.difficulty]
    for (const e of g.enemies) {
      if (Math.abs(g.areaIndex(e.area) - g.area) > 1) { const a = this.live.get(e.id); if (a) a.root.visible = false; seen.add(e.id); continue }
      let a = this.live.get(e.id)
      if (!a) this.live.set(e.id, a = this.make(e))
      seen.add(e.id)
      a.root.visible = true
      const x = e.prev.x + (e.pos.x - e.prev.x) * alpha, y = e.prev.y + (e.pos.y - e.prev.y) * alpha, z = e.prev.z + (e.pos.z - e.prev.z) * alpha
      a.root.position.set(x, y, z)
      a.root.rotation.y = lerpAngle(a.root.rotation.y, e.yaw, 1 - Math.exp(-22 * dt))
      a.flash.value = Math.max(0, a.flash.value - dt * 9); a.recoil = Math.max(0, a.recoil - dt * 9)

      // Threat language: cyan unaware, amber hunting, white-hot flare while winding up.
      const tellLen = ENEMY[e.kind].tell * D.tell
      const wind = e.fire === 'tell' ? 1 - Math.max(0, e.fireT) / tellLen : e.fire === 'burst' ? 1 : 0
      a.tell += (wind - a.tell) * Math.min(1, dt * 20)
      const c = a.glow.color.value as THREE.Color
      if (e.state === 'idle') { c.setRGB(0.12, 0.75, 1); a.glow.power.value = 2.6 } else if (e.state === 'investigate') { c.setRGB(1, 0.72, 0.1); a.glow.power.value = 4 + Math.sin(time * 9) } else if (e.state === 'call') { c.setRGB(1, 0.72, 0.1); a.glow.power.value = Math.sin(time * 26) > 0 ? 14 : 1.5 } else {
        c.setRGB(1, 0.16 + a.tell * 0.5, 0.05 + a.tell * 0.35); a.glow.power.value = 5 + a.tell * a.tell * 26
      }
      if (e.fire === 'tell') {
        const from = e.kind === 'drone' ? enemyEye(e) : { x: x - Math.sin(e.yaw) * 0.6 + Math.cos(e.yaw) * 0.16, y: y + 1.36 - e.crouchA * 0.5, z: z - Math.cos(e.yaw) * 0.6 - Math.sin(e.yaw) * 0.16 }
        const h = g.world.ray(from, e.aim, 40, 2), l = h ? h.t : 40
        const w = 0.011 * (1 - wind * 0.5), k = 0.6 + wind * 3
        this.fx.beam(from, { x: from.x + e.aim.x * l, y: from.y + e.aim.y * l, z: from.z + e.aim.z * l }, w, 0.03, [1.5 * k, 0.24 * k, 0.1 * k], 0.8)
      }
      if (e.burn > 0 && Math.random() < dt * 40) this.fx.spark({ x, y: y + (e.kind === 'drone' ? 0 : 0.6 + Math.random()), z }, { x: 0, y: 1, z: 0 }, 2, 1.6, [9, 2.6, 0.8], 0.6, 0.4)
      if (e.kind === 'drone') this.poseDrone(a, e, dt, time, g)
      else this.poseGuard(a, e, dt, time)
    }
    for (const [id, a] of this.live) if (!seen.has(id)) { this.group.remove(a.root); this.live.delete(id) }
    this.updateCorpses(g, dt)
    if (this.boss) this.updateBoss(g, alpha, dt, time)
  }

  private poseDrone(a: Actor, e: Enemy, dt: number, time: number, g: Game): void {
    const b = a.j.body, s = Math.sin(e.yaw), c = Math.cos(e.yaw)
    const fwd = -(e.vel.x * s + e.vel.z * c), side = e.vel.x * c - e.vel.z * s, k = Math.min(1, dt * 7)
    b.rotation.x += (e.pitch * 0.8 - fwd * 0.055 + a.recoil * 0.2 - b.rotation.x) * k * (1 + a.recoil); b.rotation.z += (-side * 0.075 - b.rotation.z) * k
    b.position.y = Math.sin(time * 2.6 + e.id) * 0.045; b.position.z = a.recoil * 0.07
    const shake = a.tell * 0.012
    b.position.x = (Math.random() - 0.5) * shake
    a.j.fanL.rotation.y += dt * 46; a.j.fanR.rotation.y -= dt * 46
    a.j.lens.scale.setScalar(1 + a.tell * 0.35)
    if (e.hp < e.maxHp * 0.55 && Math.random() < dt * 16) this.fx.smoke(e.pos, { x: 0, y: 1, z: 0 }, 1, 0.22, 0.5, 0.9, 0.16, 0.45)
    // Rotor wash on the flood.
    if (e.pos.y - g.water < 2.2 && Math.random() < dt * 5) this.fx.smoke({ x: e.pos.x, y: g.water + 0.05, z: e.pos.z }, { x: 0, y: 0.1, z: 0 }, 1, 0.4, 1, 0.6, 0.8, 0.12)
  }

  private poseGuard(a: Actor, e: Enemy, dt: number, time: number): void {
    const { j } = a, sp = Math.hypot(e.vel.x, e.vel.z), k = 1 - Math.exp(-14 * dt), cr = e.crouchA
    const s = Math.sin(e.yaw), c = Math.cos(e.yaw), fwd = -(e.vel.x * s + e.vel.z * c)
    a.walk += sp * dt * 2.15 * (fwd < -0.2 ? -1 : 1)
    const st = Math.min(1, sp / 3.6), w = Math.sin(a.walk), w2 = Math.cos(a.walk)
    const to = (o: THREE.Object3D, x: number, y = 0, z = 0): void => { o.rotation.x += (x - o.rotation.x) * k; o.rotation.y += (y - o.rotation.y) * k; o.rotation.z += (z - o.rotation.z) * k }
    j.pelvis.position.y += (0.93 - cr * 0.42 - st * 0.03 + Math.abs(w2) * 0.05 * st - j.pelvis.position.y) * k
    to(j.pelvis, 0, w * 0.1 * st)
    // Legs: swing plus knee bend, folded when crouched.
    to(j.thL, w * 0.75 * st + cr * 1.35); to(j.thR, -w * 0.75 * st + cr * 0.75)
    to(j.shL, -Math.max(0, w2) * 0.95 * st - cr * 1.75 - 0.05); to(j.shR, -Math.max(0, -w2) * 0.95 * st - cr * 1.95 - 0.05)
    const fight = e.state === 'combat', call = e.state === 'call', hurt = e.state === 'stagger'
    to(j.torso, (hurt ? 0.5 : -0.1 - st * 0.12 - cr * 0.2) + (fight ? e.pitch * 0.5 : 0) + a.recoil * 0.05, -w * 0.1 * st + (fight ? -0.32 : 0), hurt ? Math.sin(time * 30) * 0.08 : 0)
    to(j.head, (fight ? e.pitch * 0.4 : 0) + (hurt ? 0.4 : 0.08), fight ? 0.3 : Math.sin(time * 0.6 + e.id) * 0.3, 0)
    const raise = fight ? 1 : 0.15
    j.gun.position.set(0.13, 0.24 + raise * 0.06, -0.3 + a.recoil * 0.06); to(j.gun, fight ? e.pitch * 0.15 + a.recoil * 0.08 : -0.55, fight ? 0.34 : 0.55, 0)
    to(j.upR, 0.7 + raise * 0.35, 0.2, 0.1); to(j.loR, 1.25 - raise * 0.1, 0.1, -0.1)
    if (call) { to(j.upL, 2.4, 0, -0.35); to(j.loL, 1.7, 0, 0.35) } else { to(j.upL, 0.95 + raise * 0.4, 0, 0.55); to(j.loL, 0.75, 0, 0.25) }
    j.gun.position.x += (Math.random() - 0.5) * a.tell * 0.008
  }

  private updateCorpses(g: Game, dt: number): void {
    this.corpses = this.corpses.filter((a) => {
      a.dead += dt; a.flash.value = Math.max(0, a.flash.value - dt * 9)
      const r = a.root
      a.vel.y -= 14 * dt; r.position.addScaledVector(a.vel, dt)
      const f = Math.max(this.floor(r.position.x, r.position.y + 0.6, r.position.z), a.kind === 'drone' ? -99 : g.water - 0.35)
      const lift = a.kind === 'drone' ? 0.2 : 0
      if (r.position.y < f + lift) {
        if (a.kind === 'drone' && a.vel.y < -3) { this.fx.spark(r.position, { x: 0, y: 1, z: 0 }, 14, 4); this.fx.smoke(r.position, { x: 0, y: 1, z: 0 }, 3, 0.5, 0.8, 1.2, 0.14, 0.5) }
        r.position.y = f + lift; a.vel.y *= -0.25; a.vel.x *= 0.7; a.vel.z *= 0.7
      }
      if (a.kind === 'drone') { r.rotation.x += a.spin * dt * 7 * (a.vel.lengthSq() > 0.3 ? 1 : 0); r.rotation.z += dt * 5 * (a.vel.lengthSq() > 0.3 ? 1 : 0); if (Math.random() < dt * 9 && a.dead < 4) this.fx.smoke(r.position, { x: 0, y: 1, z: 0 }, 1, 0.3, 0.6, 1.4, 0.1, 0.4) } else {
        // Topple: fold at the knees, then fall along the push direction.
        const t = Math.min(1, a.dead / 0.62), e = t * t * (3 - 2 * t), k = Math.min(1, dt * 8)
        const back = (a.vel.x * -Math.sin(r.rotation.y) + a.vel.z * -Math.cos(r.rotation.y)) < 0 ? 1 : -1
        if (a.dead < 0.05) a.spin = back
        a.j.pelvis.rotation.x = a.spin * e * 1.5; a.j.pelvis.position.y = 0.93 - e * 0.78 + Math.sin(Math.min(1, a.dead / 0.8) * Math.PI) * 0.04
        for (const [n, x, z] of [['upL', 0.3, -1.1], ['upR', -0.4, 1.2], ['loL', 0.5, 0], ['loR', 0.3, 0], ['thL', 0.35, -0.2], ['thR', -0.1, 0.25], ['shL', -0.7, 0], ['shR', -0.25, 0], ['head', 0.35 * a.spin, 0.4], ['torso', -0.1, 0]] as const) { const o = a.j[n]; o.rotation.x += (x - o.rotation.x) * k; o.rotation.z += (z - o.rotation.z) * k }
        a.j.gun.position.y -= dt * 0.5 * (1 - t); a.j.gun.rotation.z += dt * 2 * (1 - t)
      }
      a.glow.power.value = a.dead < 0.5 ? Math.random() * 5 : 0.05
      if (a.dead > 14) r.position.y -= dt * 0.3
      if (a.dead > 18) { this.group.remove(r); return false }
      return true
    })
  }

  buildBoss(): void {
    const mat = propMaterial({ moving: true }), root = new THREE.Group(), boom = new THREE.Group(), trolley = new THREE.Group(), cab = new THREE.Group(), load = new THREE.Group()
    root.position.set(PIVOT.x, 0, PIVOT.z)
    let s = new Sculpt()
    // Boom: triangular truss reaching out over the deck, with counterweight.
    const y = 22.6, L = 31
    for (const x of [-0.8, 0.8]) s.rod(YEL, 0.13, [x, y, 6], [x, y, -L], 8)
    s.rod(YEL, 0.12, [0, y + 1.5, 6], [0, y + 1.5, -L + 2], 8)
    for (let i = 0; i < 23; i++) { const a = 6 - i * 1.6, b = a - 1.6; for (const x of [-0.8, 0.8]) { s.rod(YEL, 0.05, [x, y, a], [0, y + 1.5, (a + b) / 2], 6); s.rod(YEL, 0.05, [0, y + 1.5, (a + b) / 2], [x, y, b], 6) } s.rod(YEL, 0.045, [-0.8, y, a], [0.8, y, b], 6) }
    s.box({ c: 0x4a4f50, r: 0.7, m: 0.3, rust: 0.4 }, 3, 2.4, 2.6, 0, y - 0.4, 7, 0.1); s.box(YEL, 2.6, 1.4, 2.6, 0, y - 0.6, 1, 0.08); s.rod(YEL, 0.1, [0, y, 0], [0, y + 6, 0.5]); s.rod(STEEL, 0.035, [0, y + 6, 0.5], [0, y + 1.5, -L * 0.6], 6); s.rod(STEEL, 0.035, [0, y + 6, 0.5], [0, y + 0.8, 7], 6)
    boom.add(new THREE.Mesh(s.build(), mat)); root.add(boom)
    s = new Sculpt(); s.box(GUNMETAL, 2.4, 0.3, 1.8, 0, 22.4, 0, 0.05); for (const x of [-0.8, 0.8]) for (const z of [-0.6, 0.6]) s.cyl(STEEL, 0.2, 0.2, 0.2, x, 22.65, z, 0, 0, Math.PI / 2, 14)
    trolley.add(new THREE.Mesh(s.build(), mat)); boom.add(trolley)
    const hang = new Sculpt(); hang.cyl(STEEL, 0.17, 0.17, 1.6, 0, 1.3, 0); hang.cyl(GUNMETAL, 0.3, 0.3, 0.2, 0, 1.05, 0); cab.add(new THREE.Mesh(hang.build(), mat))
    // Gun cab.
    s = new Sculpt()
    const P: Paint = { c: 0x7c2716, r: 0.48, m: 0.3, rust: 0.34 }
    s.box(P, 2.0, 1.55, 2.1, 0, 0.1, 0.1, 0.16); s.box(GUNMETAL, 2.1, 0.22, 2.2, 0, 0.8, 0.1, 0.05); s.box(GUNMETAL, 2.1, 0.2, 2.2, 0, -0.6, 0.1, 0.05); s.box({ c: 0x0a0d0f, r: 0.12, m: 0.1, rust: 0 }, 1.5, 0.5, 0.1, 0, 0.36, -0.98, 0.04, -0.12)
    for (const x of [-0.5, 0, 0.5]) s.box(GUNMETAL, 0.05, 0.56, 0.08, x, 0.36, -1.03, 0.01, -0.12); for (const x of [-1, 1]) { s.box(YEL, 0.12, 1.2, 1.4, x * 1.05, 0.1, 0.5, 0.04); s.cyl(GUNMETAL, 0.09, 0.09, 1.1, x * 0.85, 0.15, 1.2) }
    s.box(GUNMETAL, 1.3, 0.9, 0.5, 0, 0.1, 1.3, 0.08); for (let i = 0; i < 6; i++) s.box(STEEL, 1.1, 0.03, 0.06, 0, -0.2 + i * 0.12, 1.56, 0)
    cab.add(new THREE.Mesh(s.build(), mat))
    s = new Sculpt(); s.box(GUNMETAL, 0.7, 0.35, 0.6, 0, -0.45, -0.9, 0.06); for (const x of [-0.2, 0.2]) { s.cyl(GUNMETAL, 0.085, 0.085, 1.1, x, -0.45, -1.55, Math.PI / 2); s.cyl(STEEL, 0.11, 0.1, 0.16, x, -0.45, -2.1, Math.PI / 2) }
    const guns = new THREE.Mesh(s.build(), mat); cab.add(guns)
    const eye = glowMaterial(0xff3010, 6), em = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), eye.mat); em.position.set(0, -0.1, -1.02); cab.add(em)
    const coup = [[-1.55, 0.1, 0.1], [1.55, 0.1, 0.1], [0, -1.15, 0.2]].map(([x, cy, z]) => {
      const q = new Sculpt(); if (x) { q.cyl(GUNMETAL, 0.5, 0.5, 0.22, x * 0.78, cy, z, 0, 0, Math.PI / 2, 18); q.torus(STEEL, 0.46, 0.07, x * 0.97, cy, z, 0, Math.PI / 2, 0, 20) } else { q.cyl(GUNMETAL, 0.5, 0.5, 0.22, 0, -0.82, z, 0, 0, 0, 18); q.torus(STEEL, 0.46, 0.07, 0, -1.08, z, Math.PI / 2, 0, 0, 20) }
      cab.add(new THREE.Mesh(q.build(), mat))
      const g = glowMaterial(0xffa020, 4), m = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 14), g.mat); m.position.set(x * 0.98, x ? cy : -1.08, z); m.scale.set(x ? 0.6 : 1, x ? 1 : 0.6, 1); cab.add(m)
      return { m, g }
    })
    root.add(cab)
    // Slam load on its own cable.
    s = new Sculpt(); s.box({ c: 0x3f4a4c, r: 0.6, m: 0.4, rust: 0.4 }, 2.4, 1.5, 2.4, 0, 0.75, 0, 0.08); s.box(YEL, 2.5, 0.2, 2.5, 0, 0.3, 0, 0.03); s.rod(STEEL, 0.05, [0, 1.5, 0], [0, 14, 0], 6)
    load.add(new THREE.Mesh(s.build(), mat)); load.visible = false
    const markP = tsl.uniform(0), mm = new THREE.MeshBasicNodeMaterial(); mm.lights = false; mm.transparent = true; mm.depthWrite = false; mm.blending = THREE.AdditiveBlending
    const { uv, length, smoothstep, float, vec3, vec4, abs, sin } = tsl
    const r = length(uv().sub(0.5).mul(2)), ring = smoothstep(0.05, 0, abs(r.sub(0.94))).add(smoothstep(0.06, 0, abs(r.sub(float(0.94).mul(float(1).sub(markP))))).mul(0.8)).add(smoothstep(1, 0.2, r).mul(0.12).mul(sin(markP.mul(40)).mul(0.5).add(0.8)))
    mm.colorNode = vec4(vec3(5, 0.7, 0.12).mul(ring), 1)
    const g = new THREE.PlaneGeometry(6.2, 6.2); g.rotateX(-Math.PI / 2); const mark = new THREE.Mesh(g, mm); mark.visible = false; mark.renderOrder = 4
    this.group.add(root, load, mark)
    this.boss = { root, boom, trolley, cab, guns, eye, coup, load, mark, markP, recoil: 0 }
  }

  private updateBoss(g: Game, alpha: number, dt: number, time: number): void {
    const v = this.boss!, b = g.boss, near = g.area >= 2
    v.root.visible = near
    if (!near) { v.load.visible = v.mark.visible = false; return }
    const x = b.prev.x + (b.pos.x - b.prev.x) * alpha, y = b.prev.y + (b.pos.y - b.prev.y) * alpha, z = b.prev.z + (b.pos.z - b.prev.z) * alpha
    v.boom.rotation.y = -b.slew; v.trolley.position.z = -b.reach
    v.cab.position.set(x - PIVOT.x, y, z - PIVOT.z); v.cab.rotation.set(0, b.yaw, Math.sin(time * 1.3) * 0.025 - b.slewV * 0.25, 'YXZ')
    v.recoil = Math.max(0, v.recoil - dt * 12)
    v.guns.rotation.x = Math.max(-0.7, Math.min(0.2, b.pitch)) * 0.8; v.guns.position.z = v.recoil * 0.16
    const wind = b.state === 'tell' ? Math.min(1, b.t / 0.95) : b.state === 'burst' ? 1 : 0
    v.eye.power.value = b.state === 'dead' || b.state === 'sleep' ? 0.05 : b.state === 'stall' ? Math.random() * 4 : 5 + wind * wind * 40
    if (b.state === 'tell') {
      const from = { x: x - Math.sin(b.yaw) * 1.7, y: y - 0.45, z: z - Math.cos(b.yaw) * 1.7 }, h = g.world.ray(from, b.aim, 60, 2), l = h ? h.t : 60
      this.fx.beam(from, { x: from.x + b.aim.x * l, y: from.y + b.aim.y * l, z: from.z + b.aim.z * l }, 0.09 * (1 - wind * 0.6), 0.03, [2 + wind * 6, 0.3, 0.1], 0.9)
    }
    b.couplings.forEach((c, i) => {
      const o = v.coup[i], open = couplingOpen(b, i)
      o.m.visible = c.hp > 0
      ;(o.g.color.value as THREE.Color).setRGB(1, 0.35 + c.hp / c.max * 0.3, 0.06)
      o.g.power.value = open ? 5 + Math.sin(time * 7 + i) * 2 + c.flash * 24 : 0.12
      if (c.hp <= 0 && b.state !== 'dead' && Math.random() < dt * 14) { const p = o.m.getWorldPosition(new THREE.Vector3()); this.fx.spark(p, { x: 0, y: -0.4, z: 0 }, 5, 3.4); this.fx.smoke(p, { x: 0, y: 1, z: 0 }, 1, 0.5, 1, 1.5, 0.12, 0.5) }
    })
    const slam = b.state === 'slamTell' || b.state === 'slam'
    v.load.visible = slam; v.mark.visible = b.state === 'slamTell'
    if (slam) {
      const len = 1.45 * DIFFICULTY[g.difficulty].tell, t = Math.min(1, b.t / len)
      v.mark.position.set(b.slamAt.x, b.slamAt.y + 0.05, b.slamAt.z); v.markP.value = t
      const drop = b.state === 'slam' ? 0 : t < 0.86 ? 11 : 11 * (1 - ((t - 0.86) / 0.14) ** 2)
      v.load.position.set(b.slamAt.x, b.slamAt.y + drop + (b.state === 'slam' ? Math.max(0, b.t - 0.5) * 14 : 0), b.slamAt.z)
    }
    void RUBBER
  }
}

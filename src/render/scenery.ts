/** Weather and set dressing that moves: rain, swinging cargo, steam vents, pickups, the rescue aircraft. */
import * as THREE from 'three/webgpu'
import { type Game, HOLD_TIME } from '../sim/game.ts'
import type { Level } from '../sim/level.ts'
import type { Fx } from './fx.ts'
import { U, glowMaterial, propMaterial, volumeAt } from './shading.ts'
import { BRASS, GUNMETAL, type Paint, RUBBER, STEEL, Sculpt } from './sculpt.ts'
import { sculptProp } from './props.ts'
import { tsl } from './tsl.ts'

const { Fn, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cross, float, fract, instanceIndex, hash, mix, normalize, positionGeometry, smoothstep, uv, varying, vec3, vec4, abs, step } = tsl

export class Scenery {
  readonly group = new THREE.Group()
  /** 0 indoors .. 1 fully exposed to the storm at the camera. */
  exposure = 0
  lights: { x: number; y: number; z: number; r: number; c: [number, number, number] }[] = []
  private readonly rain: THREE.Mesh
  private readonly cargo: { swing: THREE.Group; rope: THREE.Mesh }[] = []
  private readonly pickups = new Map<object, THREE.Group>()
  private readonly mat = propMaterial({ moving: true })
  private readonly geo: Record<string, THREE.BufferGeometry> = {}
  private readonly halo = glowMaterial(0x59ffc4, 1.4)
  heli: THREE.Group; private rotor: THREE.Object3D; private tail: THREE.Object3D
  private exT = 0

  constructor(level: Level, rainCount: number) {
    this.rain = this.makeRain(rainCount); this.group.add(this.rain)
    level.cargo.forEach((c, i) => {
      const swing = new THREE.Group(), s = new Sculpt()
      sculptProp(s, { kind: 'container', pos: { x: 0, y: -c.size.y / 2, z: 0 }, size: c.size, yaw: 0, circuit: 0, tint: c.tint, ref: -1 }, i + 50)
      s.at(0, 0, 0)
      for (const x of [-1, 1]) for (const z of [-1, 1]) s.rod(STEEL, 0.025, [x * c.size.x * 0.45, c.size.y / 2, z * c.size.z * 0.45], [0, c.size.y / 2 + 1.4, 0], 6)
      s.box({ c: 0xc08a14, r: 0.5, m: 0.2, rust: 0.3 }, 0.3, 0.4, 0.3, 0, c.size.y / 2 + 1.55, 0, 0.05)
      swing.add(new THREE.Mesh(s.build(), this.mat))
      const r = new Sculpt(); r.cyl(STEEL, 0.03, 0.03, 1, 0, 0.5, 0, 0, 0, 0, 6)
      const rope = new THREE.Mesh(r.build(), this.mat)
      this.group.add(swing, rope); this.cargo.push({ swing, rope })
    })
    // Gas flare on its lattice boom: a landmark from both open decks.
    const f = new Sculpt(), T = level.torch, D: Paint = { c: 0x5a3a22, r: 0.7, m: 0.3, rust: 0.6 }, y0 = 8.6
    for (const x of [-1, 1]) for (const z of [-1, 1]) f.rod(D, 0.07, [T.x + x * 1.1, y0, T.z + z * 1.1], [T.x + x * 0.3, T.y - 1.4, T.z + z * 0.3], 6)
    for (let i = 0; i < 9; i++) {
      const a = i / 9, b = (i + 1) / 9, w = 1.1 - a * 0.8, v = 1.1 - b * 0.8, ya = y0 + (T.y - 1.4 - y0) * a, yb = y0 + (T.y - 1.4 - y0) * b, q = i % 2 ? 1 : -1
      for (const k of [-1, 1]) { f.rod(D, 0.035, [T.x - w * q, ya, T.z + w * k], [T.x + v * q, yb, T.z + v * k], 5); f.rod(D, 0.035, [T.x + w * k, ya, T.z - w * q], [T.x + v * k, yb, T.z + v * q], 5) }
    }
    f.cyl(GUNMETAL, 0.16, 0.16, T.y - y0, T.x, (T.y + y0) / 2, T.z, 0, 0, 0, 10); f.cyl(GUNMETAL, 0.36, 0.2, 0.9, T.x, T.y - 0.3, T.z, 0, 0, 0, 14)
    this.group.add(new THREE.Mesh(f.build(), this.mat))
    this.buildPickups()
    const h = this.buildHeli(); this.heli = h.root; this.rotor = h.rotor; this.tail = h.tail; this.group.add(h.root); h.root.visible = false
  }

  private makeRain(n: number): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1)
    g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv); g.instanceCount = n
    const m = new THREE.MeshBasicNodeMaterial(); m.lights = false; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide; m.blending = THREE.AdditiveBlending
    const vis = varying(float(0)), litV = varying(vec3(0))
    m.vertexNode = Fn(() => {
      // Drops live in a box that wraps around the camera.
      const id = float(instanceIndex), r = vec3(hash(id), hash(id.add(7131)), hash(id.add(15733)))
      const size = vec3(26, 17, 26), wind = vec3(4.2, -21, 1.6)
      const c0 = r.mul(size).add(wind.mul(U.time.mul(hash(id.add(99)).mul(0.25).add(0.85))))
      const p = fract(c0.sub(cameraPosition).div(size)).sub(0.5).mul(size).add(cameraPosition).toVar()
      const vol = volumeAt(p).toVar()
      vis.assign(smoothstep(0.1, 0.4, vol.a).mul(step(U.water, p.y)).mul(smoothstep(0.4, 1.6, p.sub(cameraPosition).length())))
      litV.assign(vol.rgb.mul(0.45).add(vec3(0.07, 0.085, 0.1)).add(vec3(0.8, 0.9, 1.1).mul(U.flash)))
      const a = cameraViewMatrix.mul(vec4(p, 1)).xyz, b = cameraViewMatrix.mul(vec4(p.sub(normalize(wind).mul(0.62)), 1)).xyz
      const mid = mix(a, b, positionGeometry.y.add(0.5)), side = normalize(cross(b.sub(a), mid)).mul(0.0062)
      return cameraProjectionMatrix.mul(vec4(mid.add(side.mul(positionGeometry.x)).mul(step(0.01, vis)), 1))
    })()
    m.colorNode = vec4(litV.mul(vis).mul(float(1).sub(abs(uv().x.sub(0.5).mul(2)))).mul(0.62), 1)
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 7
    return mesh
  }

  private buildPickups(): void {
    const O: Paint = { c: 0xc2551a, r: 0.5, m: 0.1, rust: 0.08 }, W: Paint = { c: 0xd8d8cc, r: 0.5, m: 0, rust: 0.05 }
    let s = new Sculpt(); s.box(W, 0.42, 0.16, 0.3, 0, 0.08, 0, 0.03); s.box(O, 0.43, 0.05, 0.31, 0, 0.09, 0, 0.01); s.box(O, 0.16, 0.012, 0.05, 0, 0.165, 0, 0.002); s.box(O, 0.05, 0.012, 0.16, 0, 0.165, 0, 0.002); s.torus(GUNMETAL, 0.05, 0.01, 0, 0.16, 0.12, 0, 0, 0, 12, Math.PI); this.geo.health = s.build()
    s = new Sculpt(); s.box({ c: 0x46523f, r: 0.6, m: 0.2, rust: 0.2 }, 0.36, 0.2, 0.22, 0, 0.1, 0, 0.02); s.box(BRASS, 0.1, 0.03, 0.12, -0.08, 0.205, 0, 0.006); s.box(BRASS, 0.1, 0.03, 0.12, 0.07, 0.205, 0, 0.006); s.box(GUNMETAL, 0.37, 0.025, 0.23, 0, 0.17, 0, 0.004); this.geo.ammo = s.build()
    s = new Sculpt(); s.box(GUNMETAL, 0.26, 0.09, 0.06, 0.05, 0.75, 0, 0.012); s.cyl(STEEL, 0.024, 0.024, 0.5, 0.42, 0.78, 0, 0, 0, Math.PI / 2, 12); s.cyl(GUNMETAL, 0.02, 0.02, 0.4, 0.38, 0.73, 0, 0, 0, Math.PI / 2, 12); s.box({ c: 0x5a3518, r: 0.55, rust: 0 }, 0.24, 0.09, 0.045, -0.2, 0.71, 0, 0.016, 0, 0, 0.16); this.geo.scatter = s.build()
    s = new Sculpt(); s.box({ c: 0x2f5a58, r: 0.5, m: 0.25 }, 0.3, 0.1, 0.07, -0.05, 0.75, 0, 0.014); s.box(GUNMETAL, 0.5, 0.035, 0.05, 0.36, 0.77, 0, 0.01); for (let i = 0; i < 6; i++) s.torus({ c: 0xa85a32, r: 0.3, m: 0.95, rust: 0 }, 0.034, 0.008, 0.16 + i * 0.07, 0.77, 0, 0, Math.PI / 2, 0, 16); s.cyl({ c: 0x59c8ff, glow: 0.5, rust: 0 }, 0.022, 0.022, 0.07, -0.02, 0.67, 0); s.box(RUBBER, 0.16, 0.1, 0.045, -0.26, 0.72, 0, 0.014); this.geo.arc = s.build()
    s = new Sculpt(); for (const [x, z, y] of [[-0.05, 0, 0.035], [0.05, 0, 0.035], [0, 0, 0.115]]) { s.cyl(O, 0.034, 0.034, 0.24, x, y, z, Math.PI / 2, 0, 0, 14); s.cyl(BRASS, 0.035, 0.035, 0.03, x, y, 0.12, Math.PI / 2, 0, 0, 14) } this.geo.flare = s.build()
    this.geo.ring = new THREE.TorusGeometry(0.34, 0.009, 6, 40).rotateX(Math.PI / 2)
  }

  private buildHeli(): { root: THREE.Group; rotor: THREE.Object3D; tail: THREE.Object3D } {
    // "Petrel Two": a stubby twin-boom rescue aircraft.
    const O: Paint = { c: 0xd2601a, r: 0.42, m: 0.15, rust: 0.05 }, W: Paint = { c: 0xcfd2cc, r: 0.4, m: 0.1, rust: 0.04 }, G: Paint = { c: 0x0b1216, r: 0.08, m: 0.1, rust: 0 }
    const root = new THREE.Group(), s = new Sculpt()
    s.sphere(O, 1.5, 0, 1.9, -1.2, 0.92, 0.88, 1.5, 24); s.sphere(G, 1.42, 0, 2.12, -2.05, 0.86, 0.72, 1.0, 22); s.box(O, 2.5, 2.1, 3.4, 0, 1.9, 0.7, 0.4); s.box(W, 2.54, 0.5, 3.4, 0, 1.7, 0.7, 0.1)
    s.box(G, 0.1, 1.5, 1.5, 1.25, 1.95, 0.6, 0.05); s.box(O, 1.5, 0.8, 2.6, 0, 3.15, 0.4, 0.3); s.cyl(GUNMETAL, 0.16, 0.12, 0.8, 0, 3.8, 0.2); for (const x of [-0.75, 0.75]) { s.cyl(O, 0.3, 0.17, 5, x, 2.4, 4.6, Math.PI / 2, 0, 0, 14); s.box(W, 0.1, 1.6, 0.9, x, 3, 7, 0.04, -0.3); s.cyl(GUNMETAL, 0.24, 0.3, 0.7, x * 0.8, 3.2, 1.9, Math.PI / 2) }
    s.box(W, 1.6, 0.1, 0.7, 0, 3.7, 7.2, 0.03)
    for (const x of [-1.25, 1.25]) { s.rod(STEEL, 0.07, [x, 0.12, -2], [x, 0.12, 2.2], 8); for (const z of [-1.1, 1.3]) s.rod(STEEL, 0.06, [x, 0.12, z], [x * 0.7, 1.1, z], 8) }
    root.add(new THREE.Mesh(s.build(), this.mat))
    const r = new Sculpt(); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; r.box({ c: 0x15181a, r: 0.6 }, 5.2, 0.05, 0.3, Math.cos(a) * 2.7, 0, -Math.sin(a) * 2.7, 0.01, 0, a) } r.cyl(GUNMETAL, 0.25, 0.25, 0.25, 0, 0, 0)
    const rotor = new THREE.Mesh(r.build(), this.mat); rotor.position.set(0, 4.25, 0.2); root.add(rotor)
    const t = new Sculpt(); for (let i = 0; i < 3; i++) t.box({ c: 0x15181a, r: 0.6 }, 0.05, 1.3, 0.14, 0, 0, 0, 0.01, i * 2.094); const tail = new THREE.Mesh(t.build(), this.mat); tail.position.set(0, 3, 7.3); root.add(tail)
    const lamp = glowMaterial(0xffffff, 16), l = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), lamp.mat); l.position.set(0, 0.9, -2.7); root.add(l)
    const red = glowMaterial(0xff2010, 12), rl = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), red.mat); rl.position.set(0, 0.8, 1); root.add(rl)
    root.traverse((o) => { o.frustumCulled = false })
    return { root, rotor, tail }
  }

  update(g: Game, alpha: number, dt: number, time: number, cam: THREE.Vector3, fx: Fx): void {
    this.exT -= dt
    if (this.exT <= 0) {
      this.exT = 0.2
      let open = 0
      for (const [x, z] of [[0, 0], [0.4, 0.2], [-0.4, 0.1], [0.1, -0.4]]) if (!g.world.ray(cam, { x: x * 0.8, y: 0.9, z: z * 0.8 }, 30, 4)) open++
      this.exposure = open / 4
    }
    this.rain.visible = g.area >= 1
    this.lights.length = 0
    g.cargo.forEach((c, i) => {
      const v = this.cargo[i], near = g.area >= 1
      v.swing.visible = near; v.rope.visible = near && c.state === 'swing'
      const x = c.prev.x + (c.pos.x - c.prev.x) * alpha, y = c.prev.y + (c.pos.y - c.prev.y) * alpha, z = c.prev.z + (c.pos.z - c.prev.z) * alpha
      v.swing.position.set(x, y, z)
      v.swing.rotation.set(c.def.axis === 'z' ? -c.angle : 0, 0, c.def.axis === 'x' ? c.angle : 0)
      const a = c.def.anchor, top = new THREE.Vector3(0, c.def.size.y / 2 + 1.7, 0).applyEuler(v.swing.rotation).add(v.swing.position), d = new THREE.Vector3(a.x, a.y, a.z).sub(top)
      v.rope.position.copy(top); v.rope.scale.set(1, d.length(), 1); v.rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())
    })
    const T = g.level.torch
    if (g.area >= 3 || this.exposure > 0.3) {
      // Wind drags the flame downrange; it gutters in the gusts.
      const gust = 0.75 + 0.25 * Math.sin(time * 1.3) * Math.sin(time * 0.47)
      if (Math.random() < dt * 60) { const k = 0.8 + Math.random() * 0.7; fx.puffs.spawn(T.x, T.y + 0.3, T.z, 4.4 * k, 4.6 * k * gust, 1.4 * k, 0.55, 0.65 + Math.random() * 0.45, 9, 3.1, 0.55, 0.8, { drag: 0.7, grow: 2.4 }) }
      this.lights.push({ x: T.x + 1.5, y: T.y + 1.5, z: T.z + 0.5, r: 46, c: [150 * gust, 62 * gust, 17 * gust] })
    }
    // Steam jets with a hiss of warning drips before each burst.
    g.level.vents.forEach((v, i) => {
      if (Math.hypot(v.pos.x - cam.x, v.pos.z - cam.z) > 22) return
      if (g.ventOn(i) && Math.random() < dt * 46) for (let k = 0; k < 2; k++) fx.puffs.spawn(v.pos.x, v.pos.y, v.pos.z, v.dir.x * 7 + (Math.random() - 0.5) * 1.3, v.dir.y * 7 + (Math.random() - 0.2) * 1.3, v.dir.z * 7 + (Math.random() - 0.5) * 1.3, 0.16, 0.5 + Math.random() * 0.4, 1.8, 1.9, 2, 0.4, { drag: 3.2, grow: 1.9 })
    })
    const live = new Set<object>()
    for (const p of g.pickups) {
      if (p.taken || Math.hypot(p.pos.x - cam.x, p.pos.z - cam.z) > 40 || p.pos.y < g.water - 1.5) continue
      live.add(p)
      let o = this.pickups.get(p)
      if (!o) {
        o = new THREE.Group(); const m = new THREE.Mesh(this.geo[p.kind], this.mat), r = new THREE.Mesh(this.geo.ring, this.halo.mat)
        o.add(m, r); o.position.set(p.pos.x, p.pos.y, p.pos.z); this.group.add(o); this.pickups.set(p, o)
      }
      const big = p.kind === 'scatter' || p.kind === 'arc'
      o.position.y = Math.max(p.pos.y, g.water - 0.04)
      o.children[0].position.y = big ? Math.sin(time * 2) * 0.05 : 0.02; o.children[0].rotation.y = big ? time * 1.1 : 0.4
      o.children[1].position.y = 0.04 + (Math.sin(time * 2.4) * 0.5 + 0.5) * 0.05
    }
    for (const [k, o] of this.pickups) if (!live.has(k)) { this.group.remove(o); this.pickups.delete(k) }

    const h = g.hold
    this.heli.visible = h.on && h.t > HOLD_TIME - 18
    if (this.heli.visible) {
      const s = g.level.pad, k = h.landed ? 1 : Math.min(1, (h.t - HOLD_TIME + 18) / 18), e = 1 - (1 - k) ** 2.2
      const y = s.y + (1 - Math.min(1, e * 1.02)) * 26 + (h.landed ? 0 : 0.25 + Math.sin(time * 1.7) * 0.15)
      this.heli.position.set(s.x - (1 - e) * 95, y, s.z - (1 - e) * 60); this.heli.rotation.set(-(1 - e) * 0.18, -2.1 + e * 0.5, Math.sin(time) * 0.02)
      this.rotor.rotation.y += dt * 31; this.tail.rotation.x += dt * 40
      const f = new THREE.Vector3(0, 0.9, -3).applyEuler(this.heli.rotation).add(this.heli.position)
      this.lights.push({ x: f.x, y: f.y, z: f.z, r: 24, c: [22, 23, 25] })
      if (y - s.y < 9 && Math.random() < dt * 26) { const a = Math.random() * 6.28; fx.puffs.spawn(s.x + Math.cos(a) * 3, s.y + 0.2, s.z + Math.sin(a) * 3, Math.cos(a) * 9, 0.6, Math.sin(a) * 9, 0.5, 0.8, 1.4, 1.5, 1.6, 0.18, { drag: 1.4, grow: 2 }) }
    }
  }
}

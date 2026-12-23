/** Pooled particles, decals, tracers, debris and arcs. Simulated on the CPU, drawn with instancing. */
import * as THREE from 'three/webgpu'
import type { V3 } from '../sim/math.ts'
import { U, lib, propMaterial, volumeAt } from './shading.ts'
import { tsl, type N } from './tsl.ts'

const { Fn, cameraViewMatrix, cameraProjectionMatrix, cross, cameraPosition, float, instancedBufferAttribute, length, max, mix, normalize, positionGeometry, pow, saturate, smoothstep, texture, uv, varying, vec2, vec3, vec4, abs, step } = tsl

type Mode = 'spark' | 'puff' | 'beam' | 'flash'

/** Camera-facing quads. Sparks and beams stretch along their velocity vector. */
class Quads {
  readonly mesh: THREE.Mesh
  private readonly a: Float32Array; private readonly b: Float32Array; private readonly c: Float32Array
  private readonly at: THREE.InstancedBufferAttribute[]
  private head = 0
  readonly n: number
  p: Float32Array; life: Float32Array; max: Float32Array; grav: Float32Array; drag: Float32Array; grow: Float32Array; col: Float32Array
  private readonly mode: Mode

  constructor(n: number, mode: Mode) {
    this.n = n; this.mode = mode
    this.a = new Float32Array(n * 4); this.b = new Float32Array(n * 4); this.c = new Float32Array(n * 4)
    this.p = new Float32Array(n * 3); this.life = new Float32Array(n); this.max = new Float32Array(n).fill(1); this.grav = new Float32Array(n); this.drag = new Float32Array(n); this.grow = new Float32Array(n); this.col = new Float32Array(n * 4)
    this.at = [this.a, this.b, this.c].map((x) => { const q = new THREE.InstancedBufferAttribute(x, 4); q.setUsage(THREE.DynamicDrawUsage); return q })
    const g = new THREE.InstancedBufferGeometry()
    const quad = new THREE.PlaneGeometry(1, 1)
    g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv)
    g.instanceCount = n
    const [A, B, C] = this.at.map((x) => instancedBufferAttribute(x)) as N[]
    const m = new THREE.MeshBasicNodeMaterial()
    m.lights = false; m.transparent = true; m.depthWrite = false
    m.blending = mode === 'puff' ? THREE.NormalBlending : THREE.AdditiveBlending
    if (mode === 'puff') m.premultipliedAlpha = false
    m.side = THREE.DoubleSide
    const vCol = varying(C)
    m.vertexNode = Fn(() => {
      const q = positionGeometry.xy
      const view = cameraViewMatrix.mul(vec4(A.xyz, 1)).toVar()
      if (mode === 'puff' || mode === 'flash') {
        const s = B.w.sin(), k = B.w.cos()
        view.xy.addAssign(vec2(q.x.mul(k).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(k))).mul(A.w))
        return cameraProjectionMatrix.mul(view)
      }
      // A is the head, B the vector back to the tail.
      const tail = cameraViewMatrix.mul(vec4(A.xyz.add(B.xyz), 1)).toVar()
      const mid = mix(view, tail, q.y.add(0.5)).toVar()
      const d = tail.xyz.sub(view.xyz), side = normalize(cross(d.add(vec3(1e-5, 0, 0)), mid.xyz)).mul(A.w)
      return cameraProjectionMatrix.mul(vec4(mid.xyz.add(side.mul(q.x)), 1))
    })()
    const u = uv()
    if (mode === 'puff') {
      const wp = varying(A.xyz)
      m.colorNode = Fn(() => {
        const t = texture(lib.sprite, u).r
        const v = volumeAt(wp)
        const lit = v.rgb.mul(0.9).add(vec3(0.12, 0.15, 0.18).mul(v.a)).add(vec3(0.7, 0.8, 1).mul(U.flash).mul(v.a)).add(0.012)
        const dyn = vec3(0).toVar()
        for (let i = 0; i < 4; i++) {
          const to = U.dynPos.element(i).xyz.sub(wp), l2 = to.dot(to), r = U.dynPos.element(i).w
          dyn.addAssign(U.dynCol.element(i).rgb.mul(pow(saturate(float(1).sub(l2.div(r.mul(r)))), 2)).div(l2.add(0.6)).mul(0.35))
        }
        return vec4(vCol.rgb.mul(lit.add(dyn)), t.mul(vCol.a))
      })()
    } else if (mode === 'flash') {
      m.colorNode = Fn(() => {
        const p = u.sub(0.5).mul(2), r = length(p), core = pow(saturate(float(1).sub(r)), 2.2)
        const ray = saturate(float(0.05).div(abs(p.x).mul(1.4).add(0.03)).mul(saturate(float(1).sub(abs(p.y))))).add(saturate(float(0.05).div(abs(p.y).mul(1.4).add(0.03)).mul(saturate(float(1).sub(abs(p.x))))))
        return vec4(vCol.rgb.mul(core.mul(2.2).add(ray.mul(0.35).mul(saturate(float(1).sub(r))))).mul(vCol.a), 1)
      })()
    } else {
      m.colorNode = Fn(() => {
        const x = float(1).sub(abs(u.x.sub(0.5).mul(2))), y = mode === 'spark' ? float(1).sub(u.y) : smoothstep(1, 0.6, u.y).mul(0.75).add(0.25)
        return vec4(vCol.rgb.mul(pow(x, 1.6)).mul(y).mul(vCol.a), 1)
      })()
    }
    this.mesh = new THREE.Mesh(g, m)
    this.mesh.frustumCulled = false; this.mesh.renderOrder = mode === 'puff' ? 5 : 6
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, r: number, g: number, b: number, a: number, o: { grav?: number; drag?: number; grow?: number; rot?: number } = {}): void {
    const i = this.head; this.head = (this.head + 1) % this.n
    this.p[i * 3] = vx; this.p[i * 3 + 1] = vy; this.p[i * 3 + 2] = vz
    this.a.set([x, y, z, size], i * 4)
    this.b.set(this.mode === 'beam' ? [vx, vy, vz, 0] : [0, 0, 0, o.rot ?? Math.random() * 6.28], i * 4)
    this.life[i] = this.max[i] = life; this.grav[i] = o.grav ?? 0; this.drag[i] = o.drag ?? 0; this.grow[i] = o.grow ?? 0
    this.col.set([r, g, b, a], i * 4)
  }

  update(dt: number, floor?: (x: number, y: number, z: number) => number): void {
    const { a, b, c, p, life } = this
    for (let i = 0; i < this.n; i++) {
      if (life[i] <= 0) { if (c[i * 4 + 3] !== 0 || a[i * 4 + 3] !== 0) { c[i * 4 + 3] = 0; a[i * 4 + 3] = 0 } continue }
      life[i] -= dt
      const k = Math.max(0, life[i] / this.max[i]), i3 = i * 3, i4 = i * 4
      if (this.mode !== 'beam') {
        const d = Math.exp(-this.drag[i] * dt)
        p[i3] *= d; p[i3 + 1] = p[i3 + 1] * d - this.grav[i] * dt; p[i3 + 2] *= d
        a[i4] += p[i3] * dt; a[i4 + 1] += p[i3 + 1] * dt; a[i4 + 2] += p[i3 + 2] * dt
        if (this.mode === 'spark') {
          if (floor && p[i3 + 1] < 0) { const f = floor(a[i4], a[i4 + 1], a[i4 + 2]); if (a[i4 + 1] < f + 0.02) { a[i4 + 1] = f + 0.02; p[i3 + 1] *= -0.38; p[i3] *= 0.6; p[i3 + 2] *= 0.6 } }
          b[i4] = -p[i3] * 0.032; b[i4 + 1] = -p[i3 + 1] * 0.032; b[i4 + 2] = -p[i3 + 2] * 0.032
        } else a[i4 + 3] += this.grow[i] * dt
      }
      c[i4] = this.col[i4]; c[i4 + 1] = this.col[i4 + 1]; c[i4 + 2] = this.col[i4 + 2]
      c[i4 + 3] = this.col[i4 + 3] * (this.mode === 'puff' ? Math.min(1, (1 - k) * 8) * k : k)
    }
    for (const q of this.at) q.needsUpdate = true
  }
}

export interface DynLight { pos: THREE.Vector3; color: THREE.Color; radius: number; power: number; life: number; max: number; follow?: () => THREE.Vector3 | null }

export class Fx {
  readonly group = new THREE.Group()
  readonly sparks = new Quads(900, 'spark')
  readonly puffs = new Quads(260, 'puff')
  readonly beams = new Quads(90, 'beam')
  readonly flashes = new Quads(40, 'flash')
  readonly lights: DynLight[] = []
  private readonly decals: THREE.InstancedMesh
  private readonly decalInfo: THREE.InstancedBufferAttribute
  private decalN = 0
  private readonly debris: THREE.InstancedMesh
  private readonly shards: THREE.InstancedMesh
  private readonly bits: { v: THREE.Vector3; p: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: THREE.Vector3; life: number }[] = []
  private readonly shardBits: typeof this.bits = []
  private bitHead = 0; private shardHead = 0
  floor: (x: number, y: number, z: number) => number = () => -100
  density = 1

  constructor() {
    const dg = new THREE.PlaneGeometry(1, 1)
    this.decalInfo = new THREE.InstancedBufferAttribute(new Float32Array(240 * 4), 4)
    const dm = new THREE.MeshBasicNodeMaterial()
    dm.lights = false; dm.transparent = true; dm.depthWrite = false; dm.polygonOffset = true; dm.polygonOffsetFactor = -4; dm.polygonOffsetUnits = -4
    const info = varying(instancedBufferAttribute(this.decalInfo))
    dm.colorNode = Fn(() => {
      // info: x kind (0 hole, 1 scorch, 2 arc burn), y birth time, z seed.
      const t = texture(lib.sprite, uv()), r = length(uv().sub(0.5).mul(2))
      const age = U.time.sub(info.y), hot = max(float(0), float(1).sub(age.div(1.4)))
      const hole = step(info.x, 0.5)
      const rim = smoothstep(0.22, 0.34, r).mul(smoothstep(0.62, 0.36, r))
      const vol = tsl.positionWorld
      const lit = volumeAt(vol).rgb.mul(0.5).add(0.02)
      const c = mix(vec3(0.004), vec3(0.42, 0.40, 0.36).mul(lit), rim.mul(hole))
      const glow = vec3(6, 1.7, 0.3).mul(hot.mul(hot)).mul(smoothstep(0.5, 0.05, r)).mul(hole.mul(0.85).add(0.15))
      const arc = vec3(0.7, 2.2, 4).mul(hot).mul(smoothstep(0.9, 0.2, r)).mul(step(1.5, info.x))
      const a = mix(t.b.mul(0.85), max(t.g, rim.mul(0.8)), hole)
      return vec4(c.add(glow).add(arc), a)
    })()
    this.decals = new THREE.InstancedMesh(dg, dm, 240)
    this.decals.count = 0; this.decals.frustumCulled = false; this.decals.renderOrder = 1

    const chip = new THREE.BoxGeometry(1, 1, 1)
    chip.setAttribute('tint', new THREE.Float32BufferAttribute(new Float32Array(24 * 4).map((_, i) => [0.4, 0.38, 0.34, 0][i % 4]), 4))
    chip.setAttribute('surf', new THREE.Float32BufferAttribute(new Float32Array(24 * 4).map((_, i) => [0.4, 0.8, 0.2, 0][i % 4]), 4))
    this.debris = new THREE.InstancedMesh(chip, propMaterial({ moving: true }), 140)
    this.debris.frustumCulled = false; this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const sg = new THREE.BufferGeometry()
    sg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.4, 0, 0.5, -0.3, 0, 0.1, 0.6, 0], 3)); sg.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3))
    const sm = new THREE.MeshBasicNodeMaterial(); sm.lights = false; sm.side = THREE.DoubleSide; sm.transparent = true; sm.depthWrite = false
    sm.colorNode = Fn(() => {
      const P = tsl.positionWorld, v = volumeAt(P), n = abs(normalize(tsl.normalWorld).dot(normalize(cameraPosition.sub(P))))
      return vec4(vec3(0.5, 0.65, 0.62).mul(v.rgb.add(vec3(0.15).mul(v.a)).add(0.03)).mul(pow(float(1).sub(n), 2).mul(3).add(0.5)), 0.55)
    })()
    this.shards = new THREE.InstancedMesh(sg, sm, 260)
    this.shards.frustumCulled = false; this.shards.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.shards.renderOrder = 4
    const zero = new THREE.Matrix4().makeScale(0, 0, 0)
    for (let i = 0; i < 140; i++) { this.bits.push(bit()); this.debris.setMatrixAt(i, zero) }
    for (let i = 0; i < 260; i++) { this.shardBits.push(bit()); this.shards.setMatrixAt(i, zero) }
    this.group.add(this.decals, this.debris, this.shards, this.puffs.mesh, this.sparks.mesh, this.beams.mesh, this.flashes.mesh)
  }

  light(p: V3, color: number, radius: number, power: number, life: number, follow?: () => THREE.Vector3 | null): DynLight {
    const l: DynLight = { pos: new THREE.Vector3(p.x, p.y, p.z), color: new THREE.Color(color), radius, power, life, max: life, follow }
    this.lights.push(l)
    return l
  }

  /** Fan of hot fragments bouncing off a surface. */
  spark(p: V3, n: V3, count: number, speed: number, col: [number, number, number] = [9, 4.2, 1.2], spread = 0.9, life = 0.5): void {
    for (let i = 0; i < count * this.density; i++) {
      const s = speed * (0.25 + Math.random() * 0.95)
      const x = n.x + (Math.random() * 2 - 1) * spread, y = n.y + (Math.random() * 2 - 1) * spread + 0.15, z = n.z + (Math.random() * 2 - 1) * spread
      this.sparks.spawn(p.x + n.x * 0.02, p.y + n.y * 0.02, p.z + n.z * 0.02, x * s, y * s, z * s, 0.012 + Math.random() * 0.012, life * (0.4 + Math.random()), col[0], col[1], col[2], 1, { grav: 13, drag: 1.1 })
    }
  }

  smoke(p: V3, n: V3, count: number, size: number, speed: number, life: number, shade = 0.5, alpha = 0.5, col: [number, number, number] = [1, 1, 1]): void {
    for (let i = 0; i < Math.max(1, count * this.density); i++) {
      const s = speed * (0.4 + Math.random() * 0.8)
      this.puffs.spawn(p.x + (Math.random() - 0.5) * size * 0.4, p.y + (Math.random() - 0.5) * size * 0.4, p.z + (Math.random() - 0.5) * size * 0.4,
        (n.x + Math.random() - 0.5) * s, (n.y + Math.random() - 0.3) * s, (n.z + Math.random() - 0.5) * s, size * (0.5 + Math.random() * 0.6), life * (0.6 + Math.random() * 0.7),
        shade * col[0], shade * col[1], shade * col[2], alpha, { drag: 2.2, grow: size * 1.3 / life, grav: -0.25 })
    }
  }

  beam(a: V3, b: V3, width: number, life: number, col: [number, number, number], alpha = 1): void {
    this.beams.spawn(a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z, width, life, col[0], col[1], col[2], alpha)
  }

  /** Jagged electric arc between two points. */
  arc(a: V3, b: V3, width = 0.05, life = 0.16): void {
    const n = Math.max(3, Math.min(11, Math.round(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 1.4)))
    for (let k = 0; k < 2; k++) {
      let p = a
      for (let i = 1; i <= n; i++) {
        const t = i / n, j = i === n ? 0 : 0.28
        const q = { x: a.x + (b.x - a.x) * t + (Math.random() - 0.5) * j, y: a.y + (b.y - a.y) * t + (Math.random() - 0.5) * j, z: a.z + (b.z - a.z) * t + (Math.random() - 0.5) * j }
        this.beam(p, q, width * (k ? 0.45 : 1), life * (0.7 + Math.random() * 0.6), k ? [9, 11, 13] : [1.6, 5, 9]); p = q
      }
    }
  }

  decal(p: V3, n: V3, size: number, kind: number): void {
    const i = this.decalN % 240; this.decalN++
    const N3 = new THREE.Vector3(n.x, n.y, n.z), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), N3).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.random() * 6.28))
    this.decals.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x + n.x * 0.006, p.y + n.y * 0.006, p.z + n.z * 0.006), q, new THREE.Vector3(size, size, size)))
    this.decalInfo.setXYZW(i, kind, U.time.value, Math.random(), 0)
    this.decals.count = Math.min(240, this.decalN)
    this.decals.instanceMatrix.needsUpdate = true; this.decalInfo.needsUpdate = true
  }

  chunk(p: V3, v: V3, sx: number, sy: number, sz: number, life = 3): void {
    const b = this.bits[this.bitHead]; this.bitHead = (this.bitHead + 1) % this.bits.length
    b.p.set(p.x, p.y, p.z); b.v.set(v.x, v.y, v.z); b.s.set(sx, sy, sz); b.life = life; b.w.set(Math.random() * 20 - 10, Math.random() * 20 - 10, Math.random() * 20 - 10)
  }

  glass(min: V3, max: V3, dir: V3): void {
    for (let i = 0; i < 70; i++) {
      const b = this.shardBits[this.shardHead]; this.shardHead = (this.shardHead + 1) % this.shardBits.length
      b.p.set(min.x + (max.x - min.x) * Math.random(), min.y + (max.y - min.y) * Math.random(), min.z + (max.z - min.z) * Math.random())
      const s = 1 + Math.random() * 3.4
      b.v.set(dir.x * s + (Math.random() - 0.5) * 1.6, dir.y * s + Math.random() * 1.3, dir.z * s + (Math.random() - 0.5) * 1.6)
      const k = 0.04 + Math.random() * 0.14; b.s.set(k, k * (0.6 + Math.random()), k); b.life = 4 + Math.random() * 3; b.w.set(Math.random() * 14 - 7, Math.random() * 14 - 7, Math.random() * 14 - 7)
    }
  }

  /** `raw` is unscaled time: flashes must not hang on screen during hit-stop. */
  update(dt: number, raw: number): void {
    this.sparks.update(dt, this.floor); this.puffs.update(dt); this.beams.update(Math.max(dt, raw * 0.5)); this.flashes.update(raw)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3()
    for (const [list, mesh] of [[this.bits, this.debris], [this.shardBits, this.shards]] as const) {
      let any = false
      list.forEach((b, i) => {
        if (b.life <= -1) return
        any = true
        b.life -= dt
        if (b.life <= 0) { b.life = -1; m.makeScale(0, 0, 0); mesh.setMatrixAt(i, m); return }
        b.v.y -= 15 * dt; b.p.addScaledVector(b.v, dt)
        const f = this.floor(b.p.x, b.p.y + 0.1, b.p.z) + 0.015
        if (b.p.y < f && b.v.y < 0) { b.p.y = f; b.v.y *= -0.32; b.v.x *= 0.55; b.v.z *= 0.55; b.w.multiplyScalar(0.45); if (Math.abs(b.v.y) < 0.5) { b.v.set(0, 0, 0); b.w.set(0, 0, 0) } }
        b.r.x += b.w.x * dt; b.r.y += b.w.y * dt; b.r.z += b.w.z * dt
        const k = Math.min(1, b.life * 2)
        mesh.setMatrixAt(i, m.compose(b.p, q.setFromEuler(b.r), s.copy(b.s).multiplyScalar(k)))
      })
      if (any) mesh.instanceMatrix.needsUpdate = true
    }
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const l = this.lights[i]
      l.life -= raw
      const f = l.follow?.()
      if (f) l.pos.copy(f)
      if (l.life <= 0 || (l.follow && !f)) this.lights.splice(i, 1)
    }
  }
}
const bit = (): { v: THREE.Vector3; p: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: THREE.Vector3; life: number } => ({ v: new THREE.Vector3(), p: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), life: -1 })

/** Static level geometry: lightmapped boxes, merged props, fixtures, doors, glass and the light volume. */
import * as THREE from 'three/webgpu'
import type { Game, Stage } from '../sim/game.ts'
import type { Box, Mat } from '../sim/world.ts'
import { FACE_N, LM_H, LM_W, VOL, buildCharts } from '../bake/charts.ts'
import { LIGHT_SCALE, isEmergency } from '../bake/trace.ts'
import { type MatStyle, N_FIX, S, U, boxMaterial, lib, propMaterial, shade, volumeAt } from './shading.ts'
import { DYNAMIC_PROPS, sculptLight, sculptProp } from './props.ts'
import { Sculpt } from './sculpt.ts'
import { tsl } from './tsl.ts'

const STYLES: Record<Mat, MatStyle> = {
  plate: { pattern: 'plate', scale: 2.4, paint: [0.19, 0.245, 0.23], rust: 0.45, rough: 0.46, metal: 0.3, wet: 0.09, bump: 1.25 },
  paint: { pattern: 'plate', scale: 3.2, paint: [0.50, 0.50, 0.42], rust: 0.22, rough: 0.55, metal: 0.05, wet: 0, bump: 0.5 },
  tread: { pattern: 'tread', scale: 0.8, paint: [0.15, 0.165, 0.17], rust: 0.3, rough: 0.42, metal: 0.55, wet: 0.05, bump: 0.75 },
  grate: { pattern: 'grate', scale: 0.7, paint: [0.17, 0.18, 0.18], rust: 0.34, rough: 0.45, metal: 0.6, wet: 0, bump: 0.6 },
  ceiling: { pattern: 'corrugated', scale: 1.6, paint: [0.16, 0.175, 0.175], rust: 0.4, rough: 0.65, metal: 0.2, wet: 0, bump: 0.8 },
  container: { pattern: 'corrugated', scale: 1.2, paint: [1, 1, 1], rust: 0.3, rough: 0.5, metal: 0.2, wet: 0.05, bump: 0.8 },
  crate: { pattern: 'smooth', scale: 1.5, paint: [0.35, 0.4, 0.34], rust: 0.2, rough: 0.65, metal: 0.1, wet: 0, bump: 0.5 },
  tile: { pattern: 'tile', scale: 1.2, paint: [0.56, 0.60, 0.57], rust: 0.12, rough: 0.28, metal: 0, wet: 0.05, bump: 0.7 },
  fabric: { pattern: 'smooth', scale: 1, paint: [0.26, 0.2, 0.16], rust: 0, rough: 0.95, metal: 0, wet: 0, bump: 0.6 },
  dark: { pattern: 'smooth', scale: 1.5, paint: [0.105, 0.12, 0.13], rust: 0.36, rough: 0.5, metal: 0.45, wet: 0, bump: 0.5 },
  hazard: { pattern: 'smooth', scale: 2, paint: [0.62, 0.42, 0.045], paint2: [0.045, 0.045, 0.045], rust: 0.26, rough: 0.5, metal: 0.15, wet: 0, bump: 0.4 },
  deck: { pattern: 'deck', scale: 1.6, paint: [0.10, 0.17, 0.15], rust: 0.3, rough: 0.5, metal: 0.3, wet: 0.08, bump: 0.7 },
  pad: { pattern: 'smooth', scale: 2, paint: [0.09, 0.13, 0.12], rust: 0.16, rough: 0.6, metal: 0.1, wet: 0.08, bump: 0.5 },
  glass: { pattern: 'smooth', scale: 2, paint: [0.3, 0.4, 0.4], rust: 0, rough: 0.1, metal: 0, wet: 0, bump: 0.1 },
}

/** Corner order chosen so (u, v) x winding faces along the outward normal. */
const FLIP = [true, false, true, false, false, true]

interface Gate { mesh: THREE.Object3D; box: Box; lift: number; id: string }

export class StageView {
  readonly group = new THREE.Group()
  readonly barrels: THREE.Mesh[] = []
  readonly panels = new Map<number, THREE.Object3D>()
  readonly interactMeshes: { id: string; mesh: THREE.Mesh; prop: number }[] = []
  readonly drawnByBox: Mat[] = []
  private gates: Gate[] = []
  private readonly stage: Stage
  private readonly volume: Uint8Array
  private lastComp: number[] = []
  private compT = 0
  private slots = Array.from({ length: N_FIX }, () => ({ light: -1, w: 0 }))

  constructor(stage: Stage, volume: Uint8Array) {
    this.stage = stage; this.volume = volume
    this.buildBoxes(); this.buildProps(); this.buildPanels()
  }

  private buildBoxes(): void {
    const { world } = this.stage
    const groups = new Map<string, { mat: Mat; pos: number[]; nor: number[]; lm: number[]; face: number[]; tint: number[]; idx: number[] }>()
    const col = new THREE.Color()
    for (const c of buildCharts(world)) {
      const b = world.boxes[c.box], key = `${b.mat}:${b.circuit}`
      let g = groups.get(key)
      if (!g) groups.set(key, g = { mat: b.mat, pos: [], nor: [], lm: [], face: [], tint: [], idx: [] })
      const n = FACE_N[c.face], s = g.pos.length / 3
      col.set(b.tint)
      for (const [a, k] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const u = a * c.w, v = k * c.h
        g.pos.push(c.o.x + c.u.x * u + c.v.x * v, c.o.y + c.u.y * u + c.v.y * v, c.o.z + c.u.z * u + c.v.z * v)
        g.nor.push(n.x, n.y, n.z)
        g.lm.push((c.tx + a * c.tw) / LM_W, (c.ty + k * c.th) / LM_H)
        g.face.push(u, v, c.w, c.h)
        g.tint.push(col.r, col.g, col.b, b.circuit)
      }
      if (FLIP[c.face]) g.idx.push(s, s + 2, s + 1, s, s + 3, s + 2); else g.idx.push(s, s + 1, s + 2, s, s + 2, s + 3)
    }
    const mats = new Map<Mat, THREE.Material>()
    for (const g of groups.values()) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3))
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3))
      geo.setAttribute('lm', new THREE.Float32BufferAttribute(g.lm, 2))
      geo.setAttribute('face', new THREE.Float32BufferAttribute(g.face, 4))
      geo.setAttribute('tint', new THREE.Float32BufferAttribute(g.tint, 4))
      geo.setIndex(g.idx)
      let m = mats.get(g.mat)
      if (!m) mats.set(g.mat, m = boxMaterial(STYLES[g.mat], { alphaGrate: g.mat === 'grate', marks: g.mat === 'pad' ? 'pad' : g.mat === 'deck' ? 'deck' : g.mat === 'paint' ? 'dado' : undefined }))
      const mesh = new THREE.Mesh(geo, m)
      mesh.matrixAutoUpdate = false
      this.group.add(mesh)
    }
  }

  private buildProps(): void {
    const { level } = this.stage
    const st = new Map<string, Sculpt>()
    const mat = propMaterial()
    // Merge by circuit and coarse cell so the frustum can reject whole chunks.
    const cell = (c: number, x: number, z: number): Sculpt => {
      const k = `${c}:${Math.floor(x / 16)}:${Math.floor(z / 16)}`
      let s = st.get(k)
      if (!s) st.set(k, s = new Sculpt())
      return s
    }
    const live = propMaterial({ moving: true })
    level.props.forEach((p, i) => {
      if (!DYNAMIC_PROPS.has(p.kind)) { sculptProp(cell(p.circuit, p.pos.x, p.pos.z), p, i); return }
      const s = new Sculpt()
      sculptProp(s, { ...p, pos: { x: 0, y: 0, z: 0 }, yaw: 0 }, i)
      const m = new THREE.Mesh(s.build(), live)
      m.position.set(p.pos.x, p.pos.y, p.pos.z); m.rotation.y = p.yaw
      this.group.add(m)
      if (p.kind === 'barrel') this.barrels[level.barrels.findIndex((b) => b.prop === i)] = m
      const it = level.interacts.find((k) => k.prop === i)
      if (it) this.interactMeshes.push({ id: it.id, mesh: m, prop: i })
    })
    for (const l of level.lights) sculptLight(cell(l.circuit, l.pos.x, l.pos.z), l)
    this.extraPipes(cell)
    for (const s of st.values()) if (!s.empty) { const m = new THREE.Mesh(s.build(), mat); m.matrixAutoUpdate = false; this.group.add(m) }
  }

  /** Overhead services: runs of pipe, cable trays and ducts that make the rooms read as machinery. */
  private extraPipes(cell: (c: number, x: number, z: number) => Sculpt): void {
    const cols = [0x5f6e68, 0x7d5a3a, 0x3f5560, 0x8f3b22, 0x8b8a80]
    const run = (c: number, axis: 'x' | 'z', a: number, b: number, y: number, k: number, r: number, i: number): void => {
      const step = 8
      for (let s = a; s < b; s += step) {
        const e = Math.min(b, s + step), g = cell(c, axis === 'x' ? s : k, axis === 'x' ? k : s)
        g.circuit = c; g.at(0, 0, 0)
        const p = { c: cols[i % 5], rust: 0.42, r: 0.5, m: 0.3 }
        if (axis === 'x') { g.rod(p, r, [s, y, k], [e, y, k], 12); g.cyl({ c: 0x24282b, r: 0.6, m: 0.5 }, r * 1.4, r * 1.4, 0.09, s + 1, y, k, 0, 0, Math.PI / 2, 12) } else { g.rod(p, r, [k, y, s], [k, y, e], 12); g.cyl({ c: 0x24282b, r: 0.6, m: 0.5 }, r * 1.4, r * 1.4, 0.09, k, y, s + 1, Math.PI / 2, 0, 0, 12) }
      }
    }
    for (const p of this.stage.level.runs) run(p.circuit, p.axis, p.a, p.b, p.y, p.k, p.r, p.i)
  }

  private buildPanels(): void {
    const { world, level } = this.stage
    const { Fn, positionWorld, normalWorld, normalize, vec3, vec4, float, texture, cameraPosition, dot, saturate, pow, abs, } = tsl
    const glass = new THREE.MeshBasicNodeMaterial()
    glass.lights = false; glass.transparent = true; glass.side = THREE.DoubleSide; glass.depthWrite = false
    glass.colorNode = Fn(() => {
      const P = positionWorld, Ng = normalize(normalWorld)
      const V = normalize(cameraPosition.sub(P)), f = pow(float(1).sub(saturate(abs(dot(Ng, V)))), 3)
      const vol = volumeAt(P)
      const d = texture(lib.detail, P.xy.add(P.zy).mul(0.4))
      const c = shade({ P, Ng, Nm: Ng, albedo: vec3(0.16, 0.2, 0.19), rough: float(0.08).add(d.r.mul(0.12)), metal: float(0), emissive: vec3(0), light: vol.rgb, sky: vol.a, ao: float(1) })
      return vec4(c, saturate(f.mul(0.6).add(0.16).add(d.b.mul(0.12))))
    })()
    const door = propMaterial({ moving: true })
    for (const b of world.boxes) {
      if (b.kind === 'static' || b.kind === 'cargo' || b.kind === 'prop') continue
      const s = { x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z }
      const c = new THREE.Vector3((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2)
      const w = Math.max(s.x, s.z), turn = s.z > s.x
      let o: THREE.Object3D
      if (b.kind === 'glass') {
        const g = new THREE.BoxGeometry(s.x, s.y, s.z); g.translate(0, s.y / 2, 0)
        o = new THREE.Mesh(g, glass); o.renderOrder = 3
        const f = new Sculpt(); f.circuit = b.circuit; if (turn) f.at(0, 0, 0, Math.PI / 2)
        const fr = { c: 0x2a3033, r: 0.5, m: 0.5, rust: 0.2 }
        for (const k of [-1, 1]) f.box(fr, 0.07, s.y, 0.1, k * (w / 2 - 0.035), s.y / 2, 0, 0.01)
        for (const y of [0.035, s.y - 0.035]) f.box(fr, w, 0.07, 0.1, 0, y, 0, 0.01)
        const frame = new THREE.Mesh(f.build(), door); frame.position.copy(c); this.group.add(frame)
      } else if (b.kind === 'breakable') {
        const f = new Sculpt(); f.circuit = b.circuit; if (turn) f.at(0, 0, 0, Math.PI / 2)
        const p = { c: 0x4a5052, r: 0.5, m: 0.7, rust: 0.45 }
        for (let x = -w / 2 + 0.06; x < w / 2; x += 0.16) f.rod(p, 0.014, [x, 0, 0], [x, s.y, 0], 6)
        for (let y = 0.05; y < s.y; y += 0.3) f.rod(p, 0.016, [-w / 2, y, 0.02], [w / 2, y, 0.02], 6)
        o = new THREE.Mesh(f.build(), door)
      } else {
        const f = new Sculpt(); f.circuit = b.circuit; if (turn) f.at(0, 0, 0, Math.PI / 2)
        const p = { c: 0x59645f, r: 0.5, m: 0.35, rust: 0.34 }, y = { c: 0xc08a14, r: 0.5, m: 0.2, rust: 0.3 }, dk = { c: 0x1d2022, r: 0.6, m: 0.5, rust: 0.2 }
        f.box(p, w, s.y, 0.14, 0, s.y / 2, 0, 0.03)
        for (const z of [-0.09, 0.09]) {
          for (const k of [0.2, 0.5, 0.8]) f.box(dk, w * 0.96, 0.09, 0.05, 0, s.y * k, z, 0.02)
          for (let i = 0; i < Math.floor(w / 0.24); i++) f.box(i % 2 ? y : dk, 0.24, 0.2, 0.03, -w / 2 + 0.12 + i * 0.24, 0.12, z, 0.004)
          f.torus({ c: 0x9c2f1c, r: 0.4, m: 0.3, rust: 0.3 }, 0.26, 0.035, 0, s.y * 0.5, z * 1.7, 0, 0, 0, 20); f.cyl(dk, 0.09, 0.09, 0.12, 0, s.y * 0.5, z * 1.2, Math.PI / 2)
        }
        o = new THREE.Mesh(f.build(), door)
      }
      o.position.copy(c)
      this.group.add(o)
      this.panels.set(b.id, o)
      const g = level.gates.find((k) => k.box === b.id)
      if (g) this.gates.push({ mesh: o, box: b, lift: 0, id: g.id })
    }
  }

  /** Per-frame sync with the simulation. */
  update(g: Game, cam: THREE.Vector3, dt: number): void {
    const { level, world } = this.stage
    g.barrels.forEach((b, i) => { this.barrels[i].visible = !b.dead })
    for (const b of world.boxes) if (b.kind === 'glass' || b.kind === 'breakable') this.panels.get(b.id)!.visible = b.active
    for (const k of this.gates) {
      const gate = level.gates.find((q) => q.id === k.id)!
      if (k.box.kind === 'breakable') continue
      k.mesh.visible = true
      const h = k.box.max.y - k.box.min.y, want = gate.open ? h * 0.97 : 0
      // Doors grind up slowly and slam down.
      k.lift += Math.max(-9 * dt, Math.min(1.7 * dt, want - k.lift))
      k.mesh.position.y = k.box.min.y + k.lift
      if (gate.sealed && (k.mesh as THREE.Mesh).visible === false) k.mesh.visible = true
    }
    for (const it of this.interactMeshes) {
      const done = g.doneInteracts.has(it.id)
      if (level.props[it.prop].kind === 'valve') {
        const t = done ? 7 : g.useId === it.id ? g.useT * 5 : 0
        it.mesh.rotation.z += (t - it.mesh.rotation.z) * Math.min(1, dt * 6)
      } else it.mesh.visible = !done
    }

    // Circuits.
    let dirty = this.lastComp.length === 0
    g.circuits.forEach((c, i) => {
      const d = level.circuits[i]
      S.circMain[i].set(d.main[0] * c.main, d.main[1] * c.main, d.main[2] * c.main, d.ambient)
      S.circEmerg[i].set(d.emerg[0] * c.emerg, d.emerg[1] * c.emerg, d.emerg[2] * c.emerg, 0)
      if (Math.abs((this.lastComp[i * 2] ?? -1) - c.main) > 0.05 || Math.abs((this.lastComp[i * 2 + 1] ?? -1) - c.emerg) > 0.07) dirty = true
    })
    this.compT -= dt
    if (dirty && this.compT <= 0) { this.compT = 0.11; this.compose(g) }

    // Nearest fixtures feed the highlight loop, cross-fading as the player moves.
    const want = level.lights.map((l, i) => {
      const st = g.circuits[l.circuit], p = isEmergency(l) ? st.emerg : st.main
      const dx = l.pos.x - cam.x, dy = l.pos.y - cam.y, dz = l.pos.z - cam.z
      return { i, s: l.power * (p + 0.02) / (dx * dx + dy * dy * 1.5 + dz * dz + 4) }
    }).sort((a, b) => b.s - a.s).slice(0, N_FIX).map((k) => k.i)
    for (const s of this.slots) {
      const keep = want.includes(s.light)
      s.w += ((keep ? 1 : 0) - s.w) * Math.min(1, dt * 7)
      if (!keep && s.w < 0.06) { s.light = want.find((i) => !this.slots.some((q) => q.light === i)) ?? -1; s.w = 0 }
    }
    this.slots.forEach((s, i) => {
      if (s.light < 0) { S.fixCol[i].set(0, 0, 0, 1); return }
      const l = level.lights[s.light], c = isEmergency(l) ? S.circEmerg[l.circuit] : S.circMain[l.circuit], k = l.power * s.w
      S.fixPos[i].set(l.pos.x, l.pos.y - 0.08, l.pos.z, l.kind === 'tube' ? 0.75 : 0.02)
      S.fixAxis[i].set(l.axis === 'x' ? 1 : 0, 0, l.axis === 'z' ? 1 : 0, 0)
      S.fixCol[i].set(c.x * k, c.y * k, c.z * k, l.radius)
    })
  }

  /** Mix the baked channels with the current power state into the light volume texture. */
  private compose(g: Game): void {
    const n = VOL.nx * VOL.ny * VOL.nz, src = this.volume, out = lib.volume.image.data as unknown as Uint8Array
    const K = 256, m = new Float32Array(K * 3), e = new Float32Array(K * 3)
    for (let c = 0; c < K; c++) {
      const i = Math.min(c, g.circuits.length - 1), d = this.stage.level.circuits[i], s = g.circuits[i]
      for (let k = 0; k < 3; k++) { m[c * 3 + k] = d.main[k] * s.main; e[c * 3 + k] = d.emerg[k] * s.emerg }
    }
    g.circuits.forEach((c, i) => { this.lastComp[i * 2] = c.main; this.lastComp[i * 2 + 1] = c.emerg })
    void LIGHT_SCALE
    for (let i = 0; i < n; i++) {
      const o = i * 4, a = src[o] * src[o], b = src[o + 1] * src[o + 1], c = src[o + 3] * 3
      out[o] = Math.sqrt(a * m[c] + b * e[c]); out[o + 1] = Math.sqrt(a * m[c + 1] + b * e[c + 1]); out[o + 2] = Math.sqrt(a * m[c + 2] + b * e[c + 2]); out[o + 3] = src[o + 2]
    }
    lib.volume.needsUpdate = true
  }
}
void U

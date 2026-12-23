/** Collision world: axis-aligned boxes in a uniform grid, ray casts and body movement. */
import type { V3 } from './math.ts'

export const MOVE = 1, SHOT = 2, SIGHT = 4, SOLID = 7

export type Mat =
  | 'plate' | 'paint' | 'tread' | 'grate' | 'ceiling' | 'container' | 'crate' | 'tile'
  | 'fabric' | 'dark' | 'hazard' | 'deck' | 'pad' | 'glass'

export interface Box {
  id: number
  min: V3
  max: V3
  mat: Mat
  /** Which queries this box blocks: MOVE | SHOT | SIGHT. */
  flags: number
  /** Lighting circuit, also the area the box belongs to. */
  circuit: number
  tint: number
  /** Collision only: a prop draws it. */
  hidden: boolean
  active: boolean
  /** Boxes that can change state: doors, glass, breakable grates, falling cargo. */
  kind: 'static' | 'door' | 'glass' | 'breakable' | 'cargo' | 'prop'
}

export interface Hit { t: number; box: Box; nx: number; ny: number; nz: number }

const CELL = 2

export class World {
  readonly boxes: Box[]
  /** Moving boxes tested linearly. */
  movers: Box[] = []
  private readonly cells: Int32Array[]
  private readonly nx: number
  private readonly nz: number
  private readonly ox: number
  private readonly oz: number
  private readonly stamp: Int32Array
  private tick = 0

  constructor(boxes: Box[]) {
    this.boxes = boxes
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const b of boxes) {
      x0 = Math.min(x0, b.min.x); z0 = Math.min(z0, b.min.z)
      x1 = Math.max(x1, b.max.x); z1 = Math.max(z1, b.max.z)
    }
    this.ox = Math.floor(x0 / CELL) - 1
    this.oz = Math.floor(z0 / CELL) - 1
    this.nx = Math.ceil(x1 / CELL) + 1 - this.ox
    this.nz = Math.ceil(z1 / CELL) + 1 - this.oz
    const lists: number[][] = Array.from({ length: this.nx * this.nz }, () => [])
    for (const b of boxes) {
      const ax = Math.floor(b.min.x / CELL) - this.ox, bx = Math.floor(b.max.x / CELL) - this.ox
      const az = Math.floor(b.min.z / CELL) - this.oz, bz = Math.floor(b.max.z / CELL) - this.oz
      for (let i = ax; i <= bx; i++) for (let k = az; k <= bz; k++) lists[k * this.nx + i].push(b.id)
    }
    this.cells = lists.map((l) => Int32Array.from(l))
    this.stamp = new Int32Array(boxes.length)
  }

  /** First box overlapping the given volume, or null. */
  overlap(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mask = MOVE): Box | null {
    const ax = Math.max(0, Math.floor(x0 / CELL) - this.ox), bx = Math.min(this.nx - 1, Math.floor(x1 / CELL) - this.ox)
    const az = Math.max(0, Math.floor(z0 / CELL) - this.oz), bz = Math.min(this.nz - 1, Math.floor(z1 / CELL) - this.oz)
    for (let k = az; k <= bz; k++) for (let i = ax; i <= bx; i++) {
      const c = this.cells[k * this.nx + i]
      for (let n = 0; n < c.length; n++) {
        const b = this.boxes[c[n]]
        if (b.active && b.flags & mask && b.min.x < x1 && b.max.x > x0 && b.min.y < y1 && b.max.y > y0 && b.min.z < z1 && b.max.z > z0) return b
      }
    }
    for (const b of this.movers) {
      if (b.active && b.flags & mask && b.min.x < x1 && b.max.x > x0 && b.min.y < y1 && b.max.y > y0 && b.min.z < z1 && b.max.z > z0) return b
    }
    return null
  }

  /** Every static box whose footprint contains the point, for navigation building. */
  column(x: number, z: number, out: Box[]): Box[] {
    out.length = 0
    const i = Math.floor(x / CELL) - this.ox, k = Math.floor(z / CELL) - this.oz
    if (i < 0 || k < 0 || i >= this.nx || k >= this.nz) return out
    for (const id of this.cells[k * this.nx + i]) {
      const b = this.boxes[id]
      if (b.min.x <= x && b.max.x >= x && b.min.z <= z && b.max.z >= z) out.push(b)
    }
    return out
  }

  /** Nearest hit along a unit direction, or null. `skip` ignores one box id. */
  ray(o: V3, d: V3, max: number, mask = SHOT, skip = -1): Hit | null {
    const best: Hit = { t: max, box: null as unknown as Box, nx: 0, ny: 0, nz: 0 }
    const stamp = ++this.tick
    const inv = { x: 1 / (d.x || 1e-12), y: 1 / (d.y || 1e-12), z: 1 / (d.z || 1e-12) }
    let i = Math.floor(o.x / CELL) - this.ox, k = Math.floor(o.z / CELL) - this.oz
    const si = d.x > 0 ? 1 : -1, sk = d.z > 0 ? 1 : -1
    let tx = (((i + this.ox + (si > 0 ? 1 : 0)) * CELL) - o.x) * inv.x
    let tz = (((k + this.oz + (sk > 0 ? 1 : 0)) * CELL) - o.z) * inv.z
    const dtx = Math.abs(CELL * inv.x), dtz = Math.abs(CELL * inv.z)
    let t = 0
    for (let guard = 0; guard < 400 && t <= best.t; guard++) {
      if (i >= 0 && k >= 0 && i < this.nx && k < this.nz) {
        const c = this.cells[k * this.nx + i]
        for (let n = 0; n < c.length; n++) {
          const id = c[n]
          if (this.stamp[id] === stamp) continue
          this.stamp[id] = stamp
          const b = this.boxes[id]
          if (b.active && b.flags & mask && id !== skip) slab(o, inv, b, best)
        }
      } else if ((i < 0 && si < 0) || (k < 0 && sk < 0) || (i >= this.nx && si > 0) || (k >= this.nz && sk > 0)) break
      if (tx < tz) { t = tx; tx += dtx; i += si } else { t = tz; tz += dtz; k += sk }
    }
    for (const b of this.movers) if (b.active && b.flags & mask) slab(o, inv, b, best)
    return best.box ? best : null
  }

  /** True when nothing blocks the segment. */
  clear(a: V3, b: V3, mask = SIGHT): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
    const l = Math.hypot(dx, dy, dz)
    if (l < 1e-6) return true
    return this.ray(a, { x: dx / l, y: dy / l, z: dz / l }, l - 1e-3, mask) === null
  }

  /**
   * Slide a body (feet position, half width, height) through the world.
   * Steps up low ledges when grounded and sticks to stairs going down.
   */
  move(p: V3, hw: number, h: number, dx: number, dy: number, dz: number, step: number, grounded: boolean): MoveResult {
    const r: MoveResult = { hitX: false, hitZ: false, ground: false, ceil: false, stepped: 0 }
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.22))
    const y0 = p.y
    for (let s = 0; s < n; s++) {
      if (dx) { p.x += dx / n; r.hitX = this.resolve(p, hw, h, dx, 'x', step, grounded) || r.hitX }
      if (dz) { p.z += dz / n; r.hitZ = this.resolve(p, hw, h, dz, 'z', step, grounded) || r.hitZ }
      if (dy) {
        const was = p.y
        p.y += dy / n
        const b = this.overlap(p.x - hw, p.y, p.z - hw, p.x + hw, p.y + h, p.z + hw)
        if (b) {
          // A box that already reached past the feet or head is a wall we grazed, not a floor or ceiling: stay put.
          if (dy < 0) { p.y = b.max.y <= was + step ? b.max.y + EPS : was; r.ground = true } else { p.y = b.min.y >= was + h * 0.5 ? b.min.y - h - EPS : was; r.ceil = true }
        }
      }
    }
    if (grounded && !r.ground && dy <= 0) {
      const b = this.overlap(p.x - hw, p.y - step, p.z - hw, p.x + hw, p.y, p.z + hw)
      if (b) {
        let top = b.max.y
        // Several treads may overlap; rest on the highest one below the feet.
        for (let i = 0; i < 4; i++) {
          const o = this.overlap(p.x - hw, top + EPS, p.z - hw, p.x + hw, p.y, p.z + hw)
          if (!o || o.max.y > p.y + EPS) break
          top = o.max.y
        }
        if (top <= p.y + EPS) { p.y = top + EPS; r.ground = true }
      }
    }
    r.stepped = p.y - y0
    return r
  }

  private resolve(p: V3, hw: number, h: number, d: number, ax: 'x' | 'z', step: number, grounded: boolean): boolean {
    for (let i = 0; i < 4; i++) {
      const b = this.overlap(p.x - hw, p.y, p.z - hw, p.x + hw, p.y + h, p.z + hw)
      if (!b) return false
      const rise = b.max.y - p.y
      if (grounded && rise <= step && !this.overlap(p.x - hw, b.max.y + EPS, p.z - hw, p.x + hw, b.max.y + EPS + h, p.z + hw)) {
        p.y = b.max.y + EPS
        continue
      }
      p[ax] = d > 0 ? b.min[ax] - hw - EPS : b.max[ax] + hw + EPS
      return true
    }
    return true
  }
}

export interface MoveResult { hitX: boolean; hitZ: boolean; ground: boolean; ceil: boolean; stepped: number }
const EPS = 1e-4

function slab(o: V3, inv: V3, b: Box, best: Hit): void {
  const x1 = (b.min.x - o.x) * inv.x, x2 = (b.max.x - o.x) * inv.x
  const y1 = (b.min.y - o.y) * inv.y, y2 = (b.max.y - o.y) * inv.y
  const z1 = (b.min.z - o.z) * inv.z, z2 = (b.max.z - o.z) * inv.z
  const nx = Math.min(x1, x2), ny = Math.min(y1, y2), nz = Math.min(z1, z2)
  const t0 = Math.max(nx, ny, nz), t1 = Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2))
  if (t1 < Math.max(t0, 0) || t0 < 0 || t0 >= best.t) return
  best.t = t0; best.box = b; best.nx = 0; best.ny = 0; best.nz = 0
  if (t0 === nx) best.nx = inv.x > 0 ? -1 : 1
  else if (t0 === ny) best.ny = inv.y > 0 ? -1 : 1
  else best.nz = inv.z > 0 ? -1 : 1
}

/** Ray against a sphere; returns distance or -1. */
export function raySphere(o: V3, d: V3, c: V3, r: number): number {
  const x = o.x - c.x, y = o.y - c.y, z = o.z - c.z
  const b = x * d.x + y * d.y + z * d.z
  const q = b * b - (x * x + y * y + z * z - r * r)
  if (q < 0) return -1
  const t = -b - Math.sqrt(q)
  return t >= 0 ? t : -b + Math.sqrt(q) >= 0 ? 0 : -1
}

/** Ray against a vertical capsule given by foot, height and radius. */
export function rayCapsule(o: V3, d: V3, foot: V3, h: number, r: number): number {
  const a = d.x * d.x + d.z * d.z
  const ox = o.x - foot.x, oz = o.z - foot.z
  if (a > 1e-9) {
    const b = ox * d.x + oz * d.z, c = ox * ox + oz * oz - r * r, q = b * b - a * c
    if (q < 0) return -1
    const t = (-b - Math.sqrt(q)) / a
    const y = o.y + d.y * t
    if (t >= 0 && y >= foot.y + r && y <= foot.y + h - r) return t
  }
  const t1 = raySphere(o, d, { x: foot.x, y: foot.y + r, z: foot.z }, r)
  const t2 = raySphere(o, d, { x: foot.x, y: foot.y + h - r, z: foot.z }, r)
  return t1 < 0 ? t2 : t2 < 0 ? t1 : Math.min(t1, t2)
}

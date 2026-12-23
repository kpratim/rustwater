/** Navigation grid generated from collision, with A* over stairs, doors and breakable panels. */
import type { V3 } from './math.ts'
import type { Box, World } from './world.ts'
import { MOVE, SHOT } from './world.ts'

export const NAV_CELL = 0.5
/** Height change allowed between neighbours: two stair treads. */
const STEP = 0.52
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1]

export interface PathOpts {
  /** May use crawl spaces. */
  crouch?: boolean
  /** Treat breakable panels as passable (the caller will smash them). */
  smash?: boolean
  /** Avoid nodes below this height (flooded). */
  minY?: number
  /** Extra cost for being visible, supplied per node. */
  cost?: (n: number) => number
  limit?: number
}

export class Nav {
  readonly x: Float32Array
  readonly y: Float32Array
  readonly z: Float32Array
  readonly crouch: Uint8Array
  /** Box id of a door or panel standing on the node, or -1. */
  readonly gate: Int32Array
  readonly links: Int32Array
  readonly count: number
  /** Nodes next to something solid at crouch height. */
  readonly coverNodes: number[] = []
  private readonly index = new Map<number, number[]>()
  private readonly g: Float32Array
  private readonly from: Int32Array
  private readonly seen: Int32Array
  private readonly done: Int32Array
  private run = 0
  private readonly world: World

  constructor(world: World) {
    this.world = world
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], cr: number[] = [], gt: number[] = []
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const b of world.boxes) {
      x0 = Math.min(x0, b.min.x); z0 = Math.min(z0, b.min.z); x1 = Math.max(x1, b.max.x); z1 = Math.max(z1, b.max.z)
    }
    const gates = world.boxes.filter((b) => b.kind !== 'static')
    const was = gates.map((b) => b.active)
    gates.forEach((b) => { b.active = false })
    const col: Box[] = [], R = 0.3
    for (let i = Math.floor(x0 / NAV_CELL); i <= x1 / NAV_CELL; i++) {
      for (let k = Math.floor(z0 / NAV_CELL); k <= z1 / NAV_CELL; k++) {
        const x = (i + 0.5) * NAV_CELL, z = (k + 0.5) * NAV_CELL
        for (const b of world.column(x, z, col)) {
          if (b.kind !== 'static' || !(b.flags & MOVE) || !(b.flags & SHOT)) continue
          const y = b.max.y
          const low = 0.45
          const tall = !world.overlap(x - R, y + low, z - R, x + R, y + 1.82, z + R)
          if (!tall && world.overlap(x - R, y + low, z - R, x + R, y + 1.1, z + R)) continue
          if (world.overlap(x - 0.004, y + 0.02, z - 0.004, x + 0.004, y + low, z + 0.004)) continue
          const n = xs.length
          xs.push(x); ys.push(y); zs.push(z); cr.push(tall ? 0 : 1)
          const g = gates.find((q) => q.min.x < x + 0.32 && q.max.x > x - 0.32 && q.min.z < z + 0.32 && q.max.z > z - 0.32 && q.min.y < y + 1.5 && q.max.y > y + 0.1)
          gt.push(g ? g.id : -1)
          const key = this.key(i, k)
          const list = this.index.get(key)
          if (list) list.push(n); else this.index.set(key, [n])
        }
      }
    }
    gates.forEach((b, i) => { b.active = was[i] })
    this.count = xs.length
    this.x = Float32Array.from(xs); this.y = Float32Array.from(ys); this.z = Float32Array.from(zs)
    this.crouch = Uint8Array.from(cr); this.gate = Int32Array.from(gt)
    this.links = new Int32Array(this.count * 8).fill(-1)
    this.g = new Float32Array(this.count); this.from = new Int32Array(this.count)
    this.seen = new Int32Array(this.count); this.done = new Int32Array(this.count)
    for (let n = 0; n < this.count; n++) {
      const i = Math.floor(this.x[n] / NAV_CELL), k = Math.floor(this.z[n] / NAV_CELL)
      for (let d = 0; d < 8; d++) {
        const o = this.at(i + DX[d], k + DZ[d], this.y[n], STEP)
        if (o < 0) continue
        if (d >= 4) {
          if (this.at(i + DX[d], k, this.y[n], STEP) < 0 || this.at(i, k + DZ[d], this.y[n], STEP) < 0) continue
        }
        this.links[n * 8 + d] = o
      }
      const x = this.x[n], y = this.y[n], z = this.z[n]
      if (!cr[n] && world.overlap(x - 0.8, y + 0.5, z - 0.8, x + 0.8, y + 0.9, z + 0.8, SHOT)) this.coverNodes.push(n)
    }
  }

  private key(i: number, k: number): number { return (i + 1000) * 4096 + (k + 1000) }

  private at(i: number, k: number, y: number, tol: number): number {
    const l = this.index.get(this.key(i, k))
    if (!l) return -1
    let best = -1, bd = tol
    for (const n of l) { const d = Math.abs(this.y[n] - y); if (d <= bd) { bd = d; best = n } }
    return best
  }

  pos(n: number): V3 { return { x: this.x[n], y: this.y[n], z: this.z[n] } }

  /** Closest node to a point, searching a small neighbourhood. */
  nearest(p: V3, reach = 4): number {
    const i = Math.floor(p.x / NAV_CELL), k = Math.floor(p.z / NAV_CELL)
    let best = -1, bd = Infinity
    for (let r = 0; r <= reach; r++) {
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue
        for (const n of this.index.get(this.key(i + a, k + b)) ?? []) {
          const dy = Math.abs(this.y[n] - p.y)
          const d = Math.hypot(this.x[n] - p.x, this.z[n] - p.z) + dy * (dy > 1 ? 4 : 1.5)
          if (d < bd) { bd = d; best = n }
        }
      }
      if (best >= 0 && bd < (r + 0.5) * NAV_CELL) break
    }
    return best
  }

  open(n: number, smash = false): boolean {
    const g = this.gate[n]
    if (g < 0) return true
    const b = this.world.boxes[g]
    return !b.active || (smash && b.kind !== 'door')
  }

  /** A* path as points, or null when unreachable. */
  path(a: V3, b: V3, o: PathOpts = {}): V3[] | null {
    const s = this.nearest(a), e = this.nearest(b)
    if (s < 0 || e < 0) return null
    const run = ++this.run
    const { x, y, z, g, from, seen, done } = this
    const h = (n: number): number => Math.hypot(x[n] - x[e], y[n] - y[e], z[n] - z[e])
    const heap: number[] = [], pri: number[] = []
    const push = (n: number, p: number): void => {
      let i = heap.length; heap.push(n); pri.push(p)
      while (i > 0) {
        const q = (i - 1) >> 1
        if (pri[q] <= p) break
        heap[i] = heap[q]; pri[i] = pri[q]; i = q
      }
      heap[i] = n; pri[i] = p
    }
    const pop = (): number => {
      const top = heap[0], n = heap.pop()!, p = pri.pop()!
      const L = heap.length
      if (L) {
        let i = 0
        for (;;) {
          let c = i * 2 + 1
          if (c >= L) break
          if (c + 1 < L && pri[c + 1] < pri[c]) c++
          if (pri[c] >= p) break
          heap[i] = heap[c]; pri[i] = pri[c]; i = c
        }
        heap[i] = n; pri[i] = p
      }
      return top
    }
    g[s] = 0; from[s] = -1; seen[s] = run
    push(s, h(s))
    let budget = o.limit ?? 60000
    while (heap.length && budget-- > 0) {
      const n = pop()
      if (n === e) {
        const out: V3[] = []
        for (let c = n; c >= 0; c = from[c]) out.push(this.pos(c))
        out.reverse()
        return this.simplify(out)
      }
      if (done[n] === run) continue
      done[n] = run
      for (let d = 0; d < 8; d++) {
        const m = this.links[n * 8 + d]
        if (m < 0 || done[m] === run) continue
        if (this.crouch[m] && !o.crouch) continue
        if (o.minY !== undefined && y[m] < o.minY && m !== e) continue
        if (!this.open(m, o.smash)) continue
        const c = g[n] + (d < 4 ? 0.5 : 0.7071) + (this.crouch[m] ? 0.3 : 0) + (o.cost ? o.cost(m) : 0)
        if (seen[m] !== run || c < g[m]) { seen[m] = run; g[m] = c; from[m] = n; push(m, c + h(m)) }
      }
    }
    return null
  }

  /** Drop collinear points so followers do not jitter from cell to cell. */
  private simplify(p: V3[]): V3[] {
    if (p.length < 3) return p
    const out = [p[0]]
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1], b = p[i], c = p[i + 1]
      if (Math.abs(b.x - a.x - (c.x - b.x)) > 1e-3 || Math.abs(b.z - a.z - (c.z - b.z)) > 1e-3 || Math.abs(b.y - a.y - (c.y - b.y)) > 0.05) out.push(b)
    }
    out.push(p[p.length - 1])
    return out
  }
}

/** Level building blocks: walls with openings, slabs with holes, stairs, props and lights. */
import type { V3 } from './math.ts'
import { v3 } from './math.ts'
import type { Box, Mat } from './world.ts'
import { MOVE, SHOT, SOLID } from './world.ts'

export interface Opening { a: number; b: number; y0: number; y1: number }
export interface Rect { x0: number; z0: number; x1: number; z1: number }

export type PropKind =
  | 'pump' | 'pipebank' | 'lowpipes' | 'barrel' | 'console' | 'locker' | 'bunk' | 'table' | 'valve' | 'fob'
  | 'crate' | 'container' | 'rail' | 'stove' | 'shower' | 'bench' | 'mast' | 'bollard' | 'fueltank' | 'heater' | 'sofa' | 'stairrail'

/** A thing the renderer models in detail; its collider is a hidden box. */
export interface Prop { kind: PropKind; pos: V3; size: V3; yaw: number; circuit: number; tint: number; ref: number }

export type LightKind = 'tube' | 'bulkhead' | 'emergency' | 'flood' | 'beacon' | 'pad'
export interface Light { pos: V3; circuit: number; kind: LightKind; power: number; radius: number; axis: 'x' | 'z' }

export interface Circuit { name: string; main: [number, number, number]; emerg: [number, number, number]; failWater: number; ambient: number }

export class Builder {
  boxes: Box[] = []
  props: Prop[] = []
  lights: Light[] = []
  circuit = 0

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Mat, o: Partial<Box> = {}): Box {
    const b: Box = {
      id: this.boxes.length, min: v3(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)),
      max: v3(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)),
      mat, flags: SOLID, circuit: this.circuit, tint: 0xffffff, hidden: false, active: true, kind: 'static', ...o,
    }
    this.boxes.push(b)
    return b
  }

  /** Floor or ceiling slab whose top is at y, with rectangular holes. */
  slab(r: Rect, y: number, th: number, mat: Mat, holes: Rect[] = [], o: Partial<Box> = {}): void {
    const xs = cuts(r.x0, r.x1, holes.flatMap((h) => [h.x0, h.x1]))
    for (let i = 0; i < xs.length - 1; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2
      const hs = holes.filter((h) => h.x0 < cx && h.x1 > cx).sort((a, b) => a.z0 - b.z0)
      let z = r.z0
      for (const h of hs) {
        if (h.z0 > z) this.box(xs[i], y - th, z, xs[i + 1], y, h.z0, mat, o)
        z = Math.max(z, h.z1)
      }
      if (z < r.z1) this.box(xs[i], y - th, z, xs[i + 1], y, r.z1, mat, o)
    }
  }

  /** Wall along X (axis 'x', at z = c) or along Z (axis 'z', at x = c). */
  wall(axis: 'x' | 'z', c: number, a: number, b: number, y0: number, y1: number, mat: Mat, open: Opening[] = [], th = 0.3, o: Partial<Box> = {}): void {
    const put = (s: number, e: number, l: number, h: number): void => {
      if (e - s < 1e-3 || h - l < 1e-3) return
      if (axis === 'x') this.box(s, l, c - th / 2, e, h, c + th / 2, mat, o)
      else this.box(c - th / 2, l, s, c + th / 2, h, e, mat, o)
    }
    let p = a
    for (const op of [...open].sort((m, n) => m.a - n.a)) {
      put(p, op.a, y0, y1)
      put(op.a, op.b, y0, op.y0)
      put(op.a, op.b, op.y1, y1)
      p = op.b
    }
    put(p, b, y0, y1)
  }

  /** Thin panel filling an opening: glass, grate or a door. */
  panel(axis: 'x' | 'z', c: number, op: Opening, kind: 'glass' | 'breakable' | 'door', th = 0.06): Box {
    const mat: Mat = kind === 'glass' ? 'glass' : kind === 'door' ? 'hazard' : 'grate'
    const flags = kind === 'door' ? SOLID : MOVE | SHOT
    const o: Partial<Box> = { kind, flags, hidden: true }
    return axis === 'x'
      ? this.box(op.a, op.y0, c - th / 2, op.b, op.y1, c + th / 2, mat, o)
      : this.box(c - th / 2, op.y0, op.a, c + th / 2, op.y1, op.b, mat, o)
  }

  /** Straight stairs climbing along +/-axis from start (at y0) to y1. Returns the coordinate where they end. */
  stairs(axis: 'x' | 'z', dir: 1 | -1, start: number, s0: number, s1: number, y0: number, y1: number, run = 0.35, rise = 0.25): number {
    const n = Math.round((y1 - y0) / rise)
    for (let i = 0; i < n; i++) {
      const a = start + dir * run * i, b = start + dir * run * (i + 1), top = y0 + rise * (i + 1)
      const low = Math.max(y0 - 0.05, top - 0.5)
      if (axis === 'x') this.box(a, low, s0, b, top, s1, 'tread')
      else this.box(s0, low, a, s1, top, b, 'tread')
    }
    return start + dir * run * n
  }

  /** Handrail: stops bodies, lets shots and sight through. */
  rail(axis: 'x' | 'z', c: number, a: number, b: number, y: number, h = 1.05): void {
    const o: Partial<Box> = { flags: MOVE, hidden: true }
    const bx = axis === 'x' ? this.box(a, y, c - 0.05, b, y + h, c + 0.05, 'dark', o) : this.box(c - 0.05, y, a, c + 0.05, y + h, b, 'dark', o)
    this.props.push({
      kind: 'rail', pos: v3((bx.min.x + bx.max.x) / 2, y, (bx.min.z + bx.max.z) / 2),
      size: v3(Math.abs(b - a), h, 0.05), yaw: axis === 'x' ? 0 : Math.PI / 2, circuit: this.circuit, tint: 0xd9a21b, ref: bx.id,
    })
  }

  /** Sloping handrail beside a stair. `start` and `dir` match the stairs() call. */
  stairRail(axis: 'x' | 'z', dir: 1 | -1, start: number, s: number, y0: number, y1: number): void {
    const n = Math.round((y1 - y0) / 0.25), run = n * 0.35
    let ref = -1
    for (let i = 0; i < n; i += 3) {
      const e = Math.min(n, i + 3), a = start + dir * 0.35 * i, b = start + dir * 0.35 * e, lo = y0 + 0.25 * i, hi = y0 + 0.25 * e + 1.05
      const o: Partial<Box> = { flags: MOVE, hidden: true }
      ref = (axis === 'x' ? this.box(a, lo, s - 0.05, b, hi, s + 0.05, 'dark', o) : this.box(s - 0.05, lo, a, s + 0.05, hi, b, 'dark', o)).id
    }
    const yaw = axis === 'x' ? (dir > 0 ? 0 : Math.PI) : dir > 0 ? -Math.PI / 2 : Math.PI / 2
    this.props.push({ kind: 'stairrail', pos: axis === 'x' ? v3(start, y0, s) : v3(s, y0, start), size: v3(run, y1 - y0, 0.05), yaw, circuit: this.circuit, tint: 0xd9a21b, ref })
  }

  /** Detailed prop standing at foot position with a box collider. */
  prop(kind: PropKind, x: number, y: number, z: number, sx: number, sy: number, sz: number, o: Partial<Prop> & { solid?: number } = {}): Prop {
    const flags = o.solid ?? SOLID
    let ref = -1
    if (flags) {
      const turn = o.yaw !== undefined && Math.abs(Math.sin(o.yaw)) > 0.7
      const hx = (turn ? sz : sx) / 2, hz = (turn ? sx : sz) / 2
      ref = this.box(x - hx, y, z - hz, x + hx, y + sy, z + hz, 'dark', { hidden: true, flags }).id
    }
    const p: Prop = { kind, pos: v3(x, y, z), size: v3(sx, sy, sz), yaw: o.yaw ?? 0, circuit: this.circuit, tint: o.tint ?? 0xffffff, ref: o.ref ?? ref }
    this.props.push(p)
    return p
  }

  light(kind: LightKind, x: number, y: number, z: number, power: number, radius: number, axis: 'x' | 'z' = 'x'): void {
    this.lights.push({ pos: v3(x, y, z), circuit: this.circuit, kind, power, radius, axis })
  }
}

const cuts = (a: number, b: number, inner: number[]): number[] =>
  [...new Set([a, ...inner.filter((v) => v > a && v < b), b])].sort((m, n) => m - n)

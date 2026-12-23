/** Small vector and random helpers. Plain objects, no rendering types. */
export interface V3 { x: number; y: number; z: number }

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z })
export const copy = (a: V3): V3 => ({ x: a.x, y: a.y, z: a.z })
export const set = (o: V3, a: V3): V3 => { o.x = a.x; o.y = a.y; o.z = a.z; return o }
export const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
export const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
export const mul = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s })
export const addScaled = (a: V3, b: V3, s: number): V3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s })
export const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z
export const len = (a: V3): number => Math.hypot(a.x, a.y, a.z)
export const dist = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
export const distXZ = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.z - b.z)
export const norm = (a: V3): V3 => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l } }
export const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
export const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
/** Move v toward target by at most step. */
export const approach = (v: number, target: number, step: number): number =>
  v < target ? Math.min(v + step, target) : Math.max(v - step, target)
/** Frame-rate independent exponential damping. */
export const damp = (v: number, target: number, rate: number, dt: number): number => target + (v - target) * Math.exp(-rate * dt)
export const wrapAngle = (a: number): number => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI }

/** Yaw 0 looks down -Z, positive yaw turns left (matches a right-handed Y-up camera). */
export const dirFrom = (yaw: number, pitch: number): V3 => {
  const c = Math.cos(pitch)
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c }
}
export const yawTo = (from: V3, to: V3): number => Math.atan2(-(to.x - from.x), -(to.z - from.z))
export const pitchTo = (from: V3, to: V3): number => Math.atan2(to.y - from.y, Math.hypot(to.x - from.x, to.z - from.z))

export type Rng = () => number
/** mulberry32: tiny seeded generator so every run of the simulation can be replayed. */
export const makeRng = (seed: number): Rng => {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Random direction inside a cone of half-angle `spread` radians around d. */
export const spreadDir = (d: V3, spread: number, rng: Rng): V3 => {
  const up = Math.abs(d.y) > 0.95 ? v3(1, 0, 0) : v3(0, 1, 0)
  const r = norm(cross(d, up)), u = cross(r, d)
  const a = rng() * Math.PI * 2, m = Math.tan(spread) * Math.sqrt(rng())
  return norm({
    x: d.x + (r.x * Math.cos(a) + u.x * Math.sin(a)) * m,
    y: d.y + (r.y * Math.cos(a) + u.y * Math.sin(a)) * m,
    z: d.z + (r.z * Math.cos(a) + u.z * Math.sin(a)) * m,
  })
}

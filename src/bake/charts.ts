/** Turns level boxes into quads and packs one lightmap chart per visible face. Used by the baker and the renderer. */
import type { V3 } from '../sim/math.ts'
import type { World } from '../sim/world.ts'
import { SIGHT } from '../sim/world.ts'

export const LM_W = 2048, LM_H = 1024, LM_DENSITY = 5
/** Light volume bounds: one texel per metre. */
export const VOL = { x: -10, y: -2, z: -12, nx: 88, ny: 32, nz: 80 }

/** Face directions: 0 +X, 1 -X, 2 +Y, 3 -Y, 4 +Z, 5 -Z. U and V run along the two other axes. */
export const FACE_N: V3[] = [{ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }]

export interface Chart {
  box: number; face: number
  /** World origin and extents along U and V. */
  o: V3; u: V3; v: V3; w: number; h: number
  /** Texel rectangle, without the one-texel gutter. */
  tx: number; ty: number; tw: number; th: number
}

const AX = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } }

export function buildCharts(world: World): Chart[] {
  const out: Chart[] = []
  for (const b of world.boxes) {
    if (b.hidden) continue
    const sx = b.max.x - b.min.x, sy = b.max.y - b.min.y, sz = b.max.z - b.min.z
    for (let f = 0; f < 6; f++) {
      const n = FACE_N[f]
      const o = { x: n.x > 0 ? b.max.x : b.min.x, y: n.y > 0 ? b.max.y : b.min.y, z: n.z > 0 ? b.max.z : b.min.z }
      const [u, v, w, h] = f < 2 ? [AX.z, AX.y, sz, sy] : f < 4 ? [AX.x, AX.z, sx, sz] : [AX.x, AX.y, sx, sy]
      if (covered(world, b.id, o, u, v, w, h, n)) continue
      out.push({ box: b.id, face: f, o, u, v, w, h, tx: 0, ty: 0, tw: 0, th: 0 })
    }
  }
  pack(out)
  return out
}

/** True when every sampled point of the face is buried in other solid boxes. */
function covered(world: World, id: number, o: V3, u: V3, v: V3, w: number, h: number, n: V3): boolean {
  const nu = Math.max(2, Math.min(24, Math.ceil(w / 0.6))), nv = Math.max(2, Math.min(24, Math.ceil(h / 0.6)))
  const was = world.boxes[id].active
  world.boxes[id].active = false
  let open = false
  for (let i = 0; i < nu && !open; i++) for (let k = 0; k < nv && !open; k++) {
    const a = (i + 0.5) / nu * w, b = (k + 0.5) / nv * h
    const x = o.x + u.x * a + v.x * b + n.x * 0.01, y = o.y + u.y * a + v.y * b + n.y * 0.01, z = o.z + u.z * a + v.z * b + n.z * 0.01
    const q = world.overlap(x - 0.004, y - 0.004, z - 0.004, x + 0.004, y + 0.004, z + 0.004, SIGHT)
    if (!q || q.hidden || q.kind !== 'static') open = true
  }
  world.boxes[id].active = was
  return !open
}

function pack(charts: Chart[]): void {
  for (let density = LM_DENSITY; density > 1; density *= 0.94) {
    for (const c of charts) {
      c.tw = Math.max(2, Math.min(LM_W - 2, Math.ceil(c.w * density)))
      c.th = Math.max(2, Math.min(LM_H - 2, Math.ceil(c.h * density)))
    }
    const order = [...charts].sort((a, b) => b.th - a.th || b.tw - a.tw)
    let x = 0, y = 0, row = 0, ok = true
    for (const c of order) {
      const w = c.tw + 2, h = c.th + 2
      if (x + w > LM_W) { x = 0; y += row; row = 0 }
      if (y + h > LM_H) { ok = false; break }
      c.tx = x + 1; c.ty = y + 1
      x += w; row = Math.max(row, h)
    }
    if (ok) return
  }
  throw new Error('Lightmap atlas overflow')
}

/** Cheap content hash so a stale bake is detected. */
export function levelHash(world: World, lights: { pos: V3; power: number; radius: number }[]): number {
  let h = 2166136261
  const mix = (v: number): void => { h = Math.imul(h ^ (Math.round(v * 1000) | 0), 16777619) }
  mix(3) // Bump when the baking method changes.
  for (const b of world.boxes) { mix(b.min.x); mix(b.min.y); mix(b.min.z); mix(b.max.x); mix(b.max.y); mix(b.max.z); mix(b.flags); mix(b.hidden ? 1 : 0); mix(b.circuit) }
  for (const l of lights) { mix(l.pos.x); mix(l.pos.y); mix(l.pos.z); mix(l.power); mix(l.radius) }
  return h >>> 0
}

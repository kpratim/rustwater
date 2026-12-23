/** Offline light transport: direct light with soft shadows, one bounce, sky visibility. */
import { type V3, clamp, makeRng, type Rng } from '../sim/math.ts'
import type { Light } from '../sim/build.ts'
import { type World, SIGHT } from '../sim/world.ts'
import { type Chart, FACE_N, LM_W, VOL } from './charts.ts'

export const isEmergency = (l: Light): boolean => l.kind === 'emergency' || l.kind === 'beacon'

const falloff = (d: number, r: number): number => { const q = clamp(1 - (d / r) ** 4, 0, 1); return (q * q) / (d * d + 0.5) }

/** Irradiance at p facing n (or omnidirectional when n is null) as [main, emergency]. */
export function direct(world: World, lights: Light[], p: V3, n: V3 | null, rng: Rng, samples: number, out: [number, number]): void {
  out[0] = 0; out[1] = 0
  for (const l of lights) {
    const dx = l.pos.x - p.x, dy = l.pos.y - p.y, dz = l.pos.z - p.z
    const d2 = dx * dx + dy * dy + dz * dz
    if (d2 > l.radius * l.radius) continue
    let s = 0
    const spread = l.kind === 'tube' ? 0.75 : 0.12
    for (let i = 0; i < samples; i++) {
      const a = ((i + rng()) / samples * 2 - 1) * spread, j = (rng() - 0.5) * 0.12
      const t = { x: l.pos.x + (l.axis === 'x' ? a : j), y: l.pos.y - 0.12, z: l.pos.z + (l.axis === 'z' ? a : j) }
      const ex = t.x - p.x, ey = t.y - p.y, ez = t.z - p.z, d = Math.hypot(ex, ey, ez) || 1e-3
      const c = n ? (ex * n.x + ey * n.y + ez * n.z) / d : 0.55
      if (c <= 0) continue
      if (!world.clear(p, t, SIGHT)) continue
      s += c * falloff(d, l.radius)
    }
    out[isEmergency(l) ? 1 : 0] += s / samples * l.power
  }
}

const enc = (v: number, scale: number): number => clamp(Math.round(Math.sqrt(Math.max(0, v) / scale) * 255), 0, 255)
/** Values are stored as sqrt(v / scale) in 8 bits. */
export const LIGHT_SCALE = 6

/** First pass over a range of charts: direct light only, as floats (2 per texel). */
export function bakeDirect(world: World, lights: Light[], charts: Chart[], from: number, to: number, out: Float32Array): void {
  const r: [number, number] = [0, 0]
  for (let i = from; i < to; i++) {
    const c = charts[i], n = FACE_N[c.face], rng = makeRng(i * 7919 + 13)
    for (let y = 0; y < c.th; y++) for (let x = 0; x < c.tw; x++) {
      const p = texel(c, x, y, n)
      const k = ((c.ty + y) * LM_W + c.tx + x) * 2
      direct(world, lights, p, n, rng, 4, r)
      out[k] = r[0]; out[k + 1] = r[1]
    }
  }
}

function texel(c: Chart, x: number, y: number, n: V3): V3 {
  // Pull edge samples slightly inside so corners do not start within a neighbour.
  const a = clamp((x + 0.5) / c.tw, 0.02, 0.98) * c.w, b = clamp((y + 0.5) / c.th, 0.02, 0.98) * c.h
  return { x: c.o.x + c.u.x * a + c.v.x * b + n.x * 0.02, y: c.o.y + c.u.y * a + c.v.y * b + n.y * 0.02, z: c.o.z + c.u.z * a + c.v.z * b + n.z * 0.02 }
}

const cosDir = (n: V3, rng: Rng): V3 => {
  const u = rng() * 2 - 1, a = rng() * Math.PI * 2, s = Math.sqrt(1 - u * u)
  const x = n.x + Math.cos(a) * s * 0.999, y = n.y + u * 0.999, z = n.z + Math.sin(a) * s * 0.999, l = Math.hypot(x, y, z) || 1
  return { x: x / l, y: y / l, z: z / l }
}

/** Looks up direct light at the surface a ray hit. */
function radiance(map: Map<number, Chart>, d: Float32Array, box: number, nx: number, ny: number, nz: number, p: V3, out: [number, number]): void {
  const f = nx > 0 ? 0 : nx < 0 ? 1 : ny > 0 ? 2 : ny < 0 ? 3 : nz > 0 ? 4 : 5
  const c = map.get(box * 6 + f)
  if (!c) { out[0] = out[1] = 0; return }
  const a = ((p.x - c.o.x) * c.u.x + (p.y - c.o.y) * c.u.y + (p.z - c.o.z) * c.u.z) / c.w
  const b = ((p.x - c.o.x) * c.v.x + (p.y - c.o.y) * c.v.y + (p.z - c.o.z) * c.v.z) / c.h
  const x = c.tx + clamp(Math.floor(a * c.tw), 0, c.tw - 1), y = c.ty + clamp(Math.floor(b * c.th), 0, c.th - 1)
  const k = (y * LM_W + x) * 2
  out[0] = d[k]; out[1] = d[k + 1]
}

export const chartMap = (charts: Chart[]): Map<number, Chart> => new Map(charts.map((c) => [c.box * 6 + c.face, c]))

/** Second pass: gather one bounce, sky visibility and short-range occlusion; writes encoded RGBA (main, emergency, sky, ao). */
export function bakeGather(world: World, charts: Chart[], map: Map<number, Chart>, d: Float32Array, from: number, to: number, out: Uint8Array, rays: number): void {
  const r: [number, number] = [0, 0]
  for (let i = from; i < to; i++) {
    const c = charts[i], n = FACE_N[c.face], rng = makeRng(i * 104729 + 5)
    const buf = new Float32Array(c.tw * c.th * 4)
    for (let y = 0; y < c.th; y++) for (let x = 0; x < c.tw; x++) {
      const p = texel(c, x, y, n)
      let m = 0, e = 0, sky = 0, ao = 0
      for (let k = 0; k < rays; k++) {
        const q = cosDir(n, rng), h = world.ray(p, q, 40, SIGHT)
        if (!h) { if (q.y > -0.15) sky += q.y > 0 ? 1 : 0.4; ao += 1; continue }
        ao += clamp(h.t / 1.6, 0, 1)
        radiance(map, d, h.box.id, h.nx, h.ny, h.nz, { x: p.x + q.x * h.t, y: p.y + q.y * h.t, z: p.z + q.z * h.t }, r)
        m += r[0]; e += r[1]
      }
      const k = ((c.ty + y) * LM_W + c.tx + x) * 2, j = (y * c.tw + x) * 4
      buf[j] = d[k] + m / rays * 0.55; buf[j + 1] = d[k + 1] + e / rays * 0.55
      buf[j + 2] = sky / rays; buf[j + 3] = ao / rays
    }
    // 3x3 smoothing inside the chart, then write with a one-texel gutter.
    for (let y = -1; y <= c.th; y++) for (let x = -1; x <= c.tw; x++) {
      const v = [0, 0, 0, 0]; let w = 0
      const cx = clamp(x, 0, c.tw - 1), cy = clamp(y, 0, c.th - 1)
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const sx = cx + a, sy = cy + b
        if (sx < 0 || sy < 0 || sx >= c.tw || sy >= c.th) continue
        const g = (a ? 1 : 2) * (b ? 1 : 2), j = (sy * c.tw + sx) * 4
        for (let q = 0; q < 4; q++) v[q] += buf[j + q] * g
        w += g
      }
      const o = ((c.ty + y) * LM_W + c.tx + x) * 4
      out[o] = enc(v[0] / w, LIGHT_SCALE); out[o + 1] = enc(v[1] / w, LIGHT_SCALE)
      out[o + 2] = enc(v[2] / w, 1); out[o + 3] = Math.round(clamp(v[3] / w, 0, 1) * 255)
    }
  }
}

/** Light volume slab for z slices [from, to): RGBA = main, emergency, sky, circuit index. */
export function bakeVolume(world: World, lights: Light[], map: Map<number, Chart>, d: Float32Array, from: number, to: number, out: Uint8Array, rays: number): void {
  const { nx, ny } = VOL, r: [number, number] = [0, 0]
  for (let k = from; k < to; k++) {
    const rng = makeRng(k * 31 + 7)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const o = (k * ny * nx + j * nx + i) * 4
      let p: V3 | null = null
      // Find a free point in the cell, otherwise mark it empty for dilation.
      for (let t = 0; t < 8 && !p; t++) {
        const q = t === 0 ? { x: VOL.x + i + 0.5, y: VOL.y + j + 0.5, z: VOL.z + k + 0.5 } : { x: VOL.x + i + rng(), y: VOL.y + j + rng(), z: VOL.z + k + rng() }
        if (!world.overlap(q.x - 0.05, q.y - 0.05, q.z - 0.05, q.x + 0.05, q.y + 0.05, q.z + 0.05, SIGHT)) p = q
      }
      if (!p) { out[o + 3] = 255; continue }
      direct(world, lights, p, null, rng, 2, r)
      let m = r[0], e = r[1], sky = 0, bm = 0, be = 0
      for (let s = 0; s < rays; s++) {
        const u = rng() * 2 - 1, a = rng() * Math.PI * 2, w = Math.sqrt(1 - u * u)
        const q = { x: Math.cos(a) * w, y: u, z: Math.sin(a) * w }, h = world.ray(p, q, 40, SIGHT)
        if (!h) { if (u > -0.15) sky += u > 0 ? 1.6 : 0.5; continue }
        radiance(map, d, h.box.id, h.nx, h.ny, h.nz, { x: p.x + q.x * h.t, y: p.y + q.y * h.t, z: p.z + q.z * h.t }, r)
        bm += r[0]; be += r[1]
      }
      m += bm / rays * 0.55; e += be / rays * 0.55
      const f = world.ray(p, { x: 0, y: -1, z: 0 }, 40, SIGHT)
      out[o] = enc(m, LIGHT_SCALE); out[o + 1] = enc(e, LIGHT_SCALE); out[o + 2] = enc(Math.min(1, sky / rays), 1)
      out[o + 3] = f ? Math.min(f.box.circuit, 254) : 254
    }
  }
}

/** Fill voxels that lie inside solids from their neighbours so filtering does not darken walls. */
export function dilateVolume(v: Uint8Array): void {
  const { nx, ny, nz } = VOL, src = v.slice()
  const at = (i: number, j: number, k: number): number => (k * ny * nx + j * nx + i) * 4
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const o = at(i, j, k)
    if (src[o + 3] !== 255) continue
    let n = 0; const s = [0, 0, 0]; let c = 254
    for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const x = i + a, y = j + b, z = k + d
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue
      const q = at(x, y, z)
      if (src[q + 3] === 255) continue
      for (let t = 0; t < 3; t++) s[t] += src[q + t]
      c = src[q + 3]; n++
    }
    for (let t = 0; t < 3; t++) v[o + t] = n ? s[t] / n : 0
    v[o + 3] = c
  }
}

/** All surface detail is generated here at start-up. Nothing is downloaded. */
import * as THREE from 'three/webgpu'
import { makeRng } from '../sim/math.ts'

/** Tileable value noise summed over octaves, normalised to 0..1. */
export function fbm(size: number, freq: number, octaves: number, seed: number, fx = 1, fy = 1): Float32Array {
  const out = new Float32Array(size * size)
  let amp = 1, total = 0
  for (let o = 0; o < octaves; o++) {
    const px = freq * fx * 2 ** o, py = freq * fy * 2 ** o
    const rng = makeRng(seed + o * 101)
    const g = new Float32Array(px * py)
    for (let i = 0; i < g.length; i++) g[i] = rng()
    for (let y = 0; y < size; y++) {
      const v = y / size * py, y0 = Math.floor(v), ty = v - y0, sy = ty * ty * (3 - 2 * ty)
      const r0 = (y0 % py) * px, r1 = ((y0 + 1) % py) * px
      for (let x = 0; x < size; x++) {
        const u = x / size * px, x0 = Math.floor(u), tx = u - x0, sx = tx * tx * (3 - 2 * tx)
        const a = x0 % px, b = (x0 + 1) % px
        const p = g[r0 + a] + (g[r0 + b] - g[r0 + a]) * sx, q = g[r1 + a] + (g[r1 + b] - g[r1 + a]) * sx
        out[y * size + x] += (p + (q - p) * sy) * amp
      }
    }
    total += amp; amp *= 0.5
  }
  let lo = Infinity, hi = -Infinity
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo)
  void total
  return out
}

function tex(data: Uint8Array<ArrayBuffer>, size: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true
  return t
}
const b8 = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)))

/** R broad blotches, G fine grain, B vertical streaks, A pitting. */
export function detailTexture(): THREE.DataTexture {
  const n = 512
  const r = fbm(n, 4, 6, 11), g = fbm(n, 32, 4, 23), b = fbm(n, 4, 4, 37, 12, 1), a = fbm(n, 24, 3, 53)
  const d = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    d[i * 4] = b8(r[i]); d[i * 4 + 1] = b8(g[i]); d[i * 4 + 2] = b8(b[i]); d[i * 4 + 3] = b8(Math.max(0, a[i] * 2.4 - 1.4))
  }
  return tex(d, n)
}

/** Height field to RG normal, B cavity, A raised mask. `scale` is world metres per tile. */
function fromHeight(h: Float32Array, mask: Float32Array, n: number, strength: number): THREE.DataTexture {
  const d = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x
    const l = h[y * n + ((x + n - 1) % n)], r = h[y * n + ((x + 1) % n)], u = h[((y + n - 1) % n) * n + x], w = h[((y + 1) % n) * n + x]
    const nx = (l - r) * strength, ny = (u - w) * strength, k = 1 / Math.hypot(nx, ny, 1)
    const cav = Math.max(0, Math.min(1, 0.5 + (h[i] * 4 - l - r - u - w) * 1.4))
    d[i * 4] = b8(nx * k * 0.5 + 0.5); d[i * 4 + 1] = b8(ny * k * 0.5 + 0.5); d[i * 4 + 2] = b8(cav); d[i * 4 + 3] = b8(mask[i])
  }
  return tex(d, n)
}

const sstep = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t) }

export type PatternName = 'plate' | 'tread' | 'grate' | 'corrugated' | 'tile' | 'smooth' | 'deck'

export function patternTexture(kind: PatternName): THREE.DataTexture {
  const n = 512, h = new Float32Array(n * n), m = new Float32Array(n * n)
  const grain = fbm(n, 16, 5, 71), dents = fbm(n, 3, 3, 91)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, u = x / n, v = y / n
    let q = grain[i] * 0.06 + dents[i] * 0.5, k = 0
    if (kind === 'plate') {
      // Two welded sheets per tile with a bead along the seam and a row of rivets.
      const sx = Math.abs(((u * 2) % 1) - 0.5) * 2, sy = Math.abs(v - 0.5) * 2
      const ex = 1 - sx, ey = 1 - sy
      const seam = Math.max(1 - sstep(0, 0.02, ex), 1 - sstep(0, 0.01, ey))
      const near = Math.max(sstep(0.02, 0.03, ex) * (1 - sstep(0.1, 0.11, ex)), sstep(0.012, 0.018, ey) * (1 - sstep(0.055, 0.06, ey)))
      const rx = ((u * 16) % 1) - 0.5, ry = ((v * 16) % 1) - 0.5
      const rivet = 1 - sstep(0.12, 0.2, Math.hypot(rx, ry))
      q += seam * 0.8 + near * rivet * 1.1; k = near * rivet
    } else if (kind === 'tread' || kind === 'deck') {
      // Raised lozenges alternating direction.
      const c = kind === 'tread' ? 8 : 4, gx = u * c, gy = v * c, cell = (Math.floor(gx) + Math.floor(gy)) % 2
      const fx = (gx % 1) - 0.5, fy = (gy % 1) - 0.5
      const a = cell ? 0.785 : -0.785, px = fx * Math.cos(a) - fy * Math.sin(a), py = fx * Math.sin(a) + fy * Math.cos(a)
      const lump = 1 - sstep(0.7, 1, Math.hypot(px / 0.42, py / 0.13))
      q = q * 0.6 + lump * (kind === 'tread' ? 0.9 : 0.35); k = lump
    } else if (kind === 'grate') {
      const bx = Math.abs(((u * 16) % 1) - 0.5), by = Math.abs(((v * 4) % 1) - 0.5)
      k = Math.max(sstep(0.3, 0.36, bx), sstep(0.42, 0.45, by)); q = k
    } else if (kind === 'corrugated') {
      const t = Math.abs(((u * 4) % 1) - 0.5) * 2
      k = sstep(0.3, 0.55, t); q += k * 3.2
    } else if (kind === 'tile') {
      const tx = Math.abs(((u * 8) % 1) - 0.5) * 2, ty = Math.abs(((v * 8) % 1) - 0.5) * 2
      k = 1 - sstep(0.93, 0.98, Math.max(tx, ty)); q = q * 0.15 + k * 0.6
    }
    h[i] = q; m[i] = k
  }
  return fromHeight(h, m, n, kind === 'corrugated' ? 4 : 5)
}

/** Two layers of ripple normals (RG, BA) for water and wet floors. */
export function rippleTexture(): THREE.DataTexture {
  const n = 256, a = fbm(n, 5, 5, 131), b = fbm(n, 9, 4, 177), d = new Uint8Array(n * n * 4)
  const g = (h: Float32Array, x: number, y: number): [number, number] => {
    const l = h[y * n + ((x + n - 1) % n)], r = h[y * n + ((x + 1) % n)], u = h[((y + n - 1) % n) * n + x], w = h[((y + 1) % n) * n + x]
    return [(l - r) * 9, (u - w) * 9]
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4, p = g(a, x, y), q = g(b, x, y)
    d[i] = b8(p[0] * 0.5 + 0.5); d[i + 1] = b8(p[1] * 0.5 + 0.5); d[i + 2] = b8(q[0] * 0.5 + 0.5); d[i + 3] = b8(q[1] * 0.5 + 0.5)
  }
  return tex(d, n)
}

/** Soft particle and decal shapes: R puff, G crater, B scorch, A droplet. */
export function spriteTexture(): THREE.DataTexture {
  const n = 128, f = fbm(n, 5, 4, 211), d = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, u = x / n * 2 - 1, v = y / n * 2 - 1, r = Math.hypot(u, v), a = Math.atan2(v, u)
    const edge = Math.max(0, 1 - r)
    d[i * 4] = b8(sstep(0, 0.9, edge) * (0.45 + f[i] * 0.75))
    const jag = r + (f[i] - 0.5) * 0.22 + Math.sin(a * 9) * 0.03
    d[i * 4 + 1] = b8(1 - sstep(0.24, 0.5, jag))
    d[i * 4 + 2] = b8((1 - sstep(0.2, 0.95, r + (f[i] - 0.5) * 0.7)) * 0.95)
    d[i * 4 + 3] = b8(1 - sstep(0.6, 0.95, r))
  }
  const t = tex(d, n)
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
  return t
}

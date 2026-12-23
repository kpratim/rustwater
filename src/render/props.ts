/** Models for level props. Static ones are merged per circuit; anything that changes gets its own mesh. */
import { type Light, type Prop } from '../sim/build.ts'
import { makeRng } from '../sim/math.ts'
import { BRASS, GLOW_EMERGENCY, GLOW_MAIN, GUNMETAL, RUBBER, STEEL, Sculpt, type Paint } from './sculpt.ts'

const paint = (c: number, rust = 0.3, r = 0.55, m = 0.25): Paint => ({ c, rust, r, m })
const YELLOW = paint(0xc08a14, 0.34), DARK = paint(0x24282b, 0.3, 0.6, 0.5), GREY = paint(0x6d7472, 0.35), RED = paint(0x9c2f1c, 0.32), WHITE = paint(0xb9bcb4, 0.2, 0.5)
const PIPES = [paint(0x5f6e68, 0.42), paint(0x7d5a3a, 0.5), paint(0x3f5560, 0.36), paint(0x8b8a80, 0.42), paint(0x8f3b22, 0.36)]

export const DYNAMIC_PROPS = new Set(['barrel', 'valve', 'fob'])

export function sculptProp(s: Sculpt, p: Prop, seed: number): void {
  const rng = makeRng(seed * 977 + 3)
  s.circuit = p.circuit
  s.at(p.pos.x, p.pos.y, p.pos.z, p.yaw)
  const { x: w, y: h, z: d } = p.size
  switch (p.kind) {
    case 'pump': {
      s.cyl(paint(0x3f6a62, 0.36), 1.12, 1.12, h * 0.72, 0, h * 0.4, 0, 0, 0, 0, 26)
      s.sphere(paint(0x3f6a62, 0.36), 1.12, 0, h * 0.76, 0, 1, 0.42, 1, 24)
      for (const y of [0.18, h * 0.4, h * 0.74]) s.cyl(DARK, 1.2, 1.2, 0.1, 0, y, 0, 0, 0, 0, 26)
      for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; s.bolt(STEEL, 0.05, Math.cos(a) * 1.16, h * 0.74 + 0.07, Math.sin(a) * 1.16) }
      s.cyl(GUNMETAL, 0.42, 0.42, 0.7, 0, h * 1.02, 0, 0, 0, 0, 16)
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; s.box(GUNMETAL, 0.05, 0.56, 0.14, Math.cos(a) * 0.46, h * 1.02, Math.sin(a) * 0.46, 0.01, 0, -a, 0) }
      s.pipe(PIPES[0], 0.2, [[1.05, 0.8, 0], [1.5, 0.8, 0], [1.5, h + 2.9, 0]], 14)
      s.pipe(PIPES[1], 0.13, [[-1.0, 1.5, 0.4], [-1.4, 1.5, 0.4], [-1.4, h + 2.9, 0.4]], 12)
      s.torus(RED, 0.24, 0.03, 1.5, 1.7, 0.27, 0, 0, 0, 18); s.rod(STEEL, 0.03, [1.5, 1.7, 0], [1.5, 1.7, 0.27])
      for (const y of [1.2, 2.6]) s.cyl(DARK, 0.27, 0.27, 0.1, 1.5, y, 0, 0, 0, 0, 14)
      for (const z of [-1.14, 1.14]) { s.cyl(BRASS, 0.13, 0.13, 0.06, -0.3, 1.7, z, Math.PI / 2, 0, 0, 16); s.cyl({ c: 0xe8e4d0, r: 0.3, glow: 0.006 }, 0.105, 0.105, 0.07, -0.3, 1.7, z, Math.PI / 2, 0, 0, 16) }
      break
    }
    case 'crate': {
      const c = paint(p.tint === 0xffffff ? 0x5c6a5a : p.tint, 0.3, 0.7, 0.1)
      s.box(c, w * 0.96, h * 0.96, d * 0.96, 0, h / 2, 0, 0.03)
      for (const x of [-1, 1]) for (const z of [-1, 1]) s.box(DARK, 0.09, h, 0.09, x * (w / 2 - 0.045), h / 2, z * (d / 2 - 0.045), 0.012)
      for (const y of [0.05, h - 0.05]) for (const k of [-1, 1]) { s.box(DARK, w, 0.09, 0.07, 0, y, k * (d / 2 - 0.035), 0.012); s.box(DARK, 0.07, 0.09, d, k * (w / 2 - 0.035), y, 0, 0.012) }
      s.box(STEEL, 0.22, 0.12, 0.03, 0, h * 0.72, d / 2, 0.01); s.box(STEEL, 0.22, 0.12, 0.03, 0, h * 0.72, -d / 2, 0.01)
      break
    }
    case 'console': {
      s.box(paint(p.tint, 0.26), w, h * 0.78, d, 0, h * 0.39, 0, 0.03)
      s.box(GUNMETAL, w * 0.95, 0.09, d * 1.02, 0.02, h * 0.86, 0, 0.02, 0, 0, 0.32)
      for (let i = 0; i < 16; i++) {
        const z = (i / 15 - 0.5) * d * 0.88, on = rng()
        s.box({ c: on < 0.5 ? 0xffa53a : on < 0.8 ? 0x59d6a0 : 0xff3a22, glow: GLOW_MAIN, r: 0.3 }, 0.035, 0.03, 0.05, -0.2 + rng() * 0.12, h * 0.86 - 0.02, z, 0.006, 0, 0, 0.32)
      }
      for (let i = 0; i < 3; i++) {
        const z = (i - 1) * d * 0.3
        s.box(DARK, 0.1, 0.42, d * 0.26, w * 0.3, h + 0.16, z, 0.02); s.box({ c: 0x5fb8a4, glow: 0.05, r: 0.15 }, 0.02, 0.33, d * 0.22, w * 0.3 - 0.055, h + 0.16, z, 0.004)
      }
      break
    }
    case 'locker': {
      const n = Math.max(1, Math.round(d / 0.5))
      for (let i = 0; i < n; i++) {
        const z = (i + 0.5) / n * d - d / 2
        s.box(paint(p.tint === 0xffffff ? 0x4e6470 : p.tint, 0.3), w, h, d / n - 0.015, 0, h / 2, z, 0.012)
        for (const x of [-1, 1]) { for (let k = 0; k < 4; k++) s.box(DARK, 0.01, 0.018, d / n * 0.5, x * w / 2, h * 0.84 - k * 0.05, z, 0); s.box(STEEL, 0.03, 0.12, 0.025, x * (w / 2 + 0.01), h * 0.5, z + d / n * 0.3, 0.005) }
      }
      break
    }
    case 'bench': {
      s.box(paint(0x6b4a2c, 0.08, 0.75, 0), w, 0.06, d, 0, h - 0.03, 0, 0.015)
      for (const x of [-1, 1]) s.box(DARK, 0.06, h - 0.06, d * 0.8, x * (w / 2 - 0.2), (h - 0.06) / 2, 0, 0.01)
      break
    }
    case 'rail': {
      const n = Math.max(1, Math.round(w / 1.4))
      for (const y of [h, h * 0.52]) s.rod(YELLOW, 0.026, [-w / 2, y, 0], [w / 2, y, 0], 8)
      for (let i = 0; i <= n; i++) { const x = -w / 2 + w * i / n; s.rod(YELLOW, 0.026, [x, 0, 0], [x, h, 0], 8); s.box(DARK, 0.12, 0.02, 0.12, x, 0.01, 0, 0) }
      s.box(YELLOW, w, 0.12, 0.012, 0, 0.07, 0, 0)
      break
    }
    case 'stairrail': {
      const n = Math.max(1, Math.round(w / 1.4)), len = Math.hypot(w, h), a = Math.atan2(h, w)
      for (const y of [1.05, 0.55]) s.rod(YELLOW, 0.026, [0, y, 0], [w, h + y, 0], 8)
      for (let i = 0; i <= n; i++) { const x = w * i / n, y = h * i / n; s.rod(YELLOW, 0.026, [x, y - 0.1, 0], [x, y + 1.05, 0], 8) }
      s.box(DARK, len, 0.34, 0.05, w / 2, h / 2 - 0.02, 0, 0.01, 0, 0, a)
      break
    }
    case 'pipebank': {
      // A wall of vertical and horizontal runs packed into the cell.
      s.box(DARK, w * 0.72, h, d * 0.72, 0, h / 2, 0, 0.02)
      for (let i = 0; i < 5; i++) {
        const r = 0.1 + rng() * 0.13, t = (i + 0.5) / 5 - 0.5, q = PIPES[Math.floor(rng() * 5)]
        s.cyl(q, r, r, h, t * w * 0.94, h / 2, d / 2 - r, 0, 0, 0, 10); s.cyl(PIPES[Math.floor(rng() * 5)], r, r, h, t * w * 0.94, h / 2, -d / 2 + r, 0, 0, 0, 10)
        s.cyl(q, r, r, h, w / 2 - r, h / 2, t * d * 0.94, 0, 0, 0, 10); s.cyl(PIPES[Math.floor(rng() * 5)], r, r, h, -w / 2 + r, h / 2, t * d * 0.94, 0, 0, 0, 10)
        const y = 0.4 + rng() * (h - 0.8)
        for (const z of [1, -1]) s.cyl(DARK, r * 1.35, r * 1.35, 0.08, t * w * 0.94, y, z * (d / 2 - r), 0, 0, 0, 10)
      }
      if (rng() < 0.4) { const y = 1.2 + rng() * 0.5, z = rng() < 0.5 ? 1 : -1; s.torus(RED, 0.17, 0.025, 0, y, z * (d / 2 + 0.1)); s.rod(STEEL, 0.025, [0, y, z * d * 0.4], [0, y, z * (d / 2 + 0.1)]) }
      break
    }
    case 'lowpipes': {
      const along = w >= d, l = along ? w : d, t = along ? d : w
      for (let i = 0; i < 6; i++) {
        const r = h / 4.4, x = ((i % 3) - 1) * t * 0.31, y = r + Math.floor(i / 3) * r * 2.05 + 0.08, q = PIPES[Math.floor(rng() * 5)]
        if (along) s.cyl(q, r, r, l, 0, y, x, 0, 0, Math.PI / 2, 12); else s.cyl(q, r, r, l, x, y, 0, Math.PI / 2, 0, 0, 12)
      }
      for (const k of [-0.42, 0, 0.42]) { if (along) s.box(DARK, 0.1, h, t, k * l, h / 2, 0, 0.01); else s.box(DARK, t, h, 0.1, 0, h / 2, k * l, 0.01) }
      break
    }
    case 'bunk': {
      const m = paint(0x46525a, 0.25)
      for (const y of [0.42, 1.38]) {
        s.box(m, w, 0.08, d, 0, y, 0, 0.012); s.box({ c: 0x6d6a5c, r: 0.95, rust: 0 }, w * 0.93, 0.14, d * 0.96, 0, y + 0.1, 0, 0.05)
        s.box({ c: 0x8f8c80, r: 0.95, rust: 0 }, w * 0.7, 0.1, 0.34, 0, y + 0.2, -d * 0.38, 0.045)
        s.box({ c: [0x3d5247, 0x5b3a34, 0x37475a][Math.floor(rng() * 3)], r: 0.98, rust: 0 }, w * 0.96, 0.06, d * (0.4 + rng() * 0.25), 0, y + 0.18, d * 0.16, 0.025)
      }
      for (const x of [-1, 1]) for (const z of [-1, 1]) s.rod(m, 0.03, [x * w * 0.48, 0, z * d * 0.48], [x * w * 0.48, h, z * d * 0.48])
      break
    }
    case 'table': {
      s.box(WHITE, w, 0.05, d, 0, h - 0.025, 0, 0.015)
      for (const x of [-1, 1]) for (const z of [-1, 1]) s.rod(STEEL, 0.03, [x * w * 0.42, 0, z * d * 0.38], [x * w * 0.42, h, z * d * 0.38])
      for (let i = 0; i < 3; i++) s.cyl(rng() < 0.5 ? WHITE : RED, 0.04, 0.045, 0.1, (rng() - 0.5) * w * 0.8, h + 0.05, (rng() - 0.5) * d * 0.7, 0, 0, 0, 10)
      break
    }
    case 'stove': {
      s.box(STEEL, w, h, d, 0, h / 2, 0, 0.02)
      for (let i = 0; i < Math.round(w / 0.5); i++) s.cyl(GUNMETAL, 0.15, 0.15, 0.03, -w / 2 + 0.3 + i * 0.5, h + 0.015, 0, 0, 0, 0, 16)
      break
    }
    case 'shower': {
      s.box(WHITE, w, h, 0.05, 0, h / 2, -d / 2, 0.01); s.rod(STEEL, 0.02, [0, 1.0, -d / 2 + 0.06], [0, 2.15, -d / 2 + 0.06]); s.cyl(STEEL, 0.09, 0.05, 0.05, 0, 2.12, -d / 2 + 0.2, 0.5)
      break
    }
    case 'sofa': {
      const c: Paint = { c: 0x5a3b2c, r: 0.85, rust: 0 }
      s.box(c, w, h * 0.45, d, 0, h * 0.25, 0, 0.07); s.box(c, w, h * 0.7, d * 0.28, 0, h * 0.62, -d * 0.36, 0.08)
      for (const x of [-1, 1]) s.box(c, 0.2, h * 0.7, d, x * (w / 2 - 0.1), h * 0.36, 0, 0.07)
      break
    }
    case 'heater': {
      for (let i = 0; i < Math.round(w / 0.1); i++) s.box(WHITE, 0.06, h, d, -w / 2 + 0.05 + i * 0.1, h / 2 + 0.05, 0, 0.02)
      break
    }
    case 'container': {
      const c = paint(p.tint, 0.32, 0.6, 0.2)
      s.box(c, w - 0.12, h - 0.14, d - 0.12, 0, h / 2, 0, 0.02)
      const along = w > d, l = along ? w : d, t = along ? d : w, n = Math.round(l / 0.3)
      for (let i = 0; i < n; i++) {
        const k = (i + 0.5) / n * (l - 0.3) - (l - 0.3) / 2
        for (const q of [-1, 1]) { if (along) s.box(c, 0.15, h - 0.3, 0.07, k, h / 2, q * (t / 2 - 0.045), 0.02); else s.box(c, 0.07, h - 0.3, 0.15, q * (t / 2 - 0.045), h / 2, k, 0.02) }
      }
      for (const x of [-1, 1]) for (const z of [-1, 1]) s.box(DARK, 0.17, h, 0.17, x * (w / 2 - 0.085), h / 2, z * (d / 2 - 0.085), 0.02)
      for (const y of [0.07, h - 0.07]) for (const q of [-1, 1]) { s.box(DARK, w, 0.14, 0.12, 0, y, q * (d / 2 - 0.06), 0.02); s.box(DARK, 0.12, 0.14, d, q * (w / 2 - 0.06), y, 0, 0.02) }
      for (const q of [-0.28, -0.1, 0.1, 0.28]) { if (along) s.rod(STEEL, 0.022, [l / 2 + 0.01, 0.15, q * t], [l / 2 + 0.01, h - 0.15, q * t]); else s.rod(STEEL, 0.022, [q * t, 0.15, l / 2 + 0.01], [q * t, h - 0.15, l / 2 + 0.01]) }
      break
    }
    case 'mast': {
      // Lattice tower.
      const n = Math.round(h / 1.6), a = w * 0.46
      for (const x of [-1, 1]) for (const z of [-1, 1]) s.rod(YELLOW, 0.11, [x * a, 0, z * a], [x * a, h, z * a])
      for (let i = 0; i < n; i++) {
        const y0 = i * h / n, y1 = (i + 1) * h / n, f = i % 2 ? 1 : -1
        for (const k of [-1, 1]) {
          s.rod(YELLOW, 0.05, [-a * f, y0, k * a], [a * f, y1, k * a], 6); s.rod(YELLOW, 0.05, [k * a, y0, -a * f], [k * a, y1, a * f], 6)
          s.rod(YELLOW, 0.05, [-a, y1, k * a], [a, y1, k * a], 6); s.rod(YELLOW, 0.05, [k * a, y1, -a], [k * a, y1, a], 6)
        }
      }
      break
    }
    case 'bollard': { s.cyl(YELLOW, w / 2, w / 2, h, 0, h / 2, 0, 0, 0, 0, 14); s.sphere(YELLOW, w / 2, 0, h, 0, 1, 0.4, 1); s.cyl(DARK, w / 2 + 0.01, w / 2 + 0.01, h * 0.2, 0, h * 0.6, 0, 0, 0, 0, 14); break }
    case 'fueltank': {
      const l = Math.max(w, d), r = Math.min(w, d) / 2, along = w > d
      s.cyl(WHITE, r, r, l - r, 0, r + 0.12, 0, along ? 0 : Math.PI / 2, 0, along ? Math.PI / 2 : 0, 22)
      for (const k of [-1, 1]) { s.sphere(WHITE, r, along ? k * (l - r) / 2 : 0, r + 0.12, along ? 0 : k * (l - r) / 2, along ? 0.5 : 1, 1, along ? 1 : 0.5, 18); s.box(DARK, along ? 0.2 : r * 1.5, r, along ? r * 1.5 : 0.2, along ? k * l * 0.28 : 0, r / 2, along ? 0 : k * l * 0.28, 0.02) }
      break
    }
    case 'barrel': {
      const c = paint(0xa8341a, 0.24, 0.45, 0.3), r = w / 2
      s.cyl(c, r, r, h, 0, h / 2, 0, 0, 0, 0, 20)
      for (const y of [0.03, h * 0.35, h * 0.66, h - 0.03]) s.torus(c, r, 0.022, 0, y, 0, Math.PI / 2, 0, 0, 20)
      s.cyl(YELLOW, r + 0.004, r + 0.004, h * 0.16, 0, h * 0.5, 0, 0, 0, 0, 20, true); s.cyl(DARK, 0.05, 0.05, 0.04, r * 0.5, h + 0.01, 0, 0, 0, 0, 10)
      break
    }
    case 'valve': {
      s.torus(RED, 0.3, 0.035, 0, 0, 0.12, 0, 0, 0, 22)
      for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI; s.rod(RED, 0.022, [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.12], [-Math.cos(a) * 0.3, -Math.sin(a) * 0.3, 0.12]) }
      s.cyl(STEEL, 0.06, 0.06, 0.24, 0, 0, 0.05, Math.PI / 2)
      break
    }
    case 'fob': {
      s.box({ c: 0xffb030, r: 0.4, glow: 0.12 }, 0.16, 0.03, 0.1, 0, 0.02, 0, 0.01); s.torus(STEEL, 0.04, 0.006, 0.11, 0.02, 0, Math.PI / 2)
      break
    }
  }
}

export function sculptLight(s: Sculpt, l: Light): void {
  s.circuit = l.circuit
  const { x, y, z } = l.pos
  s.at(x, y, z, l.axis === 'z' ? Math.PI / 2 : 0)
  if (l.kind === 'tube') {
    s.box(GREY, 1.7, 0.07, 0.3, 0, 0.09, 0, 0.02)
    for (const k of [-0.08, 0.08]) s.cyl({ c: 0xffffff, glow: GLOW_MAIN, r: 0.3, rust: 0 }, 0.028, 0.028, 1.5, 0, 0.02, k, 0, 0, Math.PI / 2, 8)
    for (let i = 0; i < 7; i++) s.box(STEEL, 0.012, 0.012, 0.28, -0.72 + i * 0.24, -0.035, 0, 0)
  } else if (l.kind === 'emergency' || l.kind === 'bulkhead') {
    const g = l.kind === 'emergency' ? GLOW_EMERGENCY : GLOW_MAIN
    s.cyl(DARK, 0.17, 0.15, 0.09, 0, 0, 0, Math.PI / 2, 0, 0, 16); s.sphere({ c: 0xffffff, glow: g, r: 0.3, rust: 0 }, 0.115, 0, 0, 0, 1, 1, 1, 12)
    for (const k of [0, 1]) s.torus(DARK, 0.15, 0.012, 0, 0, 0, 0, k * Math.PI / 2, 0, 14)
  } else if (l.kind === 'flood') {
    s.box(DARK, 0.7, 0.36, 0.26, 0, 0.06, 0, 0.03); s.box({ c: 0xffffff, glow: GLOW_MAIN, r: 0.2, rust: 0 }, 0.6, 0.02, 0.2, 0, -0.13, 0, 0)
  } else if (l.kind === 'beacon') {
    s.cyl(DARK, 0.12, 0.12, 0.1, 0, -0.1, 0); s.sphere({ c: 0xffffff, glow: GLOW_EMERGENCY, r: 0.3, rust: 0 }, 0.13, 0, 0, 0)
  } else {
    s.cyl(STEEL, 0.14, 0.11, 0.06, 0, -0.02, 0); s.sphere({ c: 0xffffff, glow: GLOW_MAIN, r: 0.3, rust: 0 }, 0.08, 0, 0.02, 0, 1, 0.6, 1)
  }
}
void RUBBER

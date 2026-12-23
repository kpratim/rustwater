/** Builds detailed models out of primitives, merged into one geometry with per-vertex surface data. */
import * as THREE from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export interface Paint { c: number; r?: number; m?: number; rust?: number; glow?: number }
export const STEEL: Paint = { c: 0x8a8d8f, r: 0.38, m: 0.9, rust: 0.12 }
export const GUNMETAL: Paint = { c: 0x34383c, r: 0.42, m: 0.8, rust: 0.05 }
export const RUBBER: Paint = { c: 0x17181a, r: 0.85, m: 0, rust: 0 }
export const BRASS: Paint = { c: 0xb58a3c, r: 0.32, m: 0.95, rust: 0 }
/** Glow values above one tie a surface to the power circuits. */
export const GLOW_MAIN = 2, GLOW_EMERGENCY = 3

const _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _n = new THREE.Matrix3()
const _v = new THREE.Vector3()

export class Sculpt {
  private pos: number[] = []; private nor: number[] = []; private tint: number[] = []; private surf: number[] = []; private idx: number[] = []
  /** Applied to every part added after it is set. */
  base = new THREE.Matrix4()
  circuit = 0

  at(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this {
    this.base.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1))
    return this
  }

  add(g: THREE.BufferGeometry, p: Paint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1)).premultiply(this.base)
    _n.getNormalMatrix(_m)
    const P = g.attributes.position, N = g.attributes.normal, start = this.pos.length / 3
    _c.set(p.c)
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(_m); this.pos.push(_v.x, _v.y, _v.z)
      _v.fromBufferAttribute(N, i).applyMatrix3(_n).normalize(); this.nor.push(_v.x, _v.y, _v.z)
      this.tint.push(_c.r, _c.g, _c.b, this.circuit)
      this.surf.push(p.r ?? 0.6, p.m ?? 0.1, p.rust ?? 0.2, p.glow ?? 0)
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(start + g.index.getX(i))
    else for (let i = 0; i < P.count; i++) this.idx.push(start + i)
    g.dispose()
    return this
  }

  /** Bevelled box centred at x, y, z. */
  box(p: Paint, w: number, h: number, d: number, x = 0, y = 0, z = 0, bevel = 0.012, rx = 0, ry = 0, rz = 0): this {
    const b = Math.min(bevel, w / 2.1, h / 2.1, d / 2.1)
    return this.add(b > 0.002 ? new RoundedBoxGeometry(w, h, d, 1, b) : new THREE.BoxGeometry(w, h, d), p, x, y, z, rx, ry, rz)
  }
  /** Cylinder along Y unless rotated. */
  cyl(p: Paint, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 14, open = false): this {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, seg, 1, open), p, x, y, z, rx, ry, rz)
  }
  sphere(p: Paint, r: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seg = 14): this {
    const g = new THREE.SphereGeometry(r, seg, Math.ceil(seg * 0.7)); g.scale(sx, sy, sz)
    return this.add(g, p, x, y, z)
  }
  torus(p: Paint, r: number, t: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 16, arc = Math.PI * 2): this {
    return this.add(new THREE.TorusGeometry(r, t, 6, seg, arc), p, x, y, z, rx, ry, rz)
  }
  capsule(p: Paint, r: number, h: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    return this.add(new THREE.CapsuleGeometry(r, h, 4, 10), p, x, y, z, rx, ry, rz)
  }
  /** Cylinder between two points. */
  rod(p: Paint, r: number, a: [number, number, number], b: [number, number, number], seg = 8): this {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), l = d.length()
    const g = new THREE.CylinderGeometry(r, r, l, seg, 1)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()))
    return this.add(g, p, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
  }
  /** Pipe through points with elbow balls. */
  pipe(p: Paint, r: number, pts: [number, number, number][], seg = 10): this {
    for (let i = 0; i < pts.length - 1; i++) {
      this.rod(p, r, pts[i], pts[i + 1], seg)
      if (i) this.sphere(p, r * 1.12, ...pts[i], 1, 1, 1, 10)
    }
    return this
  }
  /** Hexagonal bolt head facing +Y before rotation. */
  bolt(p: Paint, r: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    return this.add(new THREE.CylinderGeometry(r, r, r * 0.8, 6), p, x, y, z, rx, ry, rz)
  }

  get empty(): boolean { return this.pos.length === 0 }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('tint', new THREE.Float32BufferAttribute(this.tint, 4))
    g.setAttribute('surf', new THREE.Float32BufferAttribute(this.surf, 4))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

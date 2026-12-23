/** Sky dome, lightning and the rising sea. */
import * as THREE from 'three/webgpu'
import { reflector } from 'three/tsl'
import { U, lib, volumeAt } from './shading.ts'
import { tsl, type N } from './tsl.ts'

const {
  Fn, abs, cameraPosition, cos, dot, exp, float, length, max, mix, normalize, positionLocal, positionWorld, pow, reflect, saturate, sin,
  smoothstep, texture, uniform, vec2, vec3, vec4, varying,
} = tsl

/** Storm sky colour for a direction; shared by the dome and the sea's distant reflection. */
export const skyColor = (d: N): N => {
  const h = max(d.y, 0.02)
  const uv = d.xz.div(h.add(0.22)).mul(0.07)
  const a = texture(lib.detail, uv.add(vec2(U.time.mul(0.0022), U.time.mul(0.0011)))).r
  const b = texture(lib.detail, uv.mul(2.7).sub(vec2(U.time.mul(0.004), 0))).r
  const c = a.mul(0.66).add(b.mul(0.34))
  const base = mix(vec3(0.018, 0.026, 0.034), vec3(0.085, 0.108, 0.128), smoothstep(0.25, 0.8, c))
  const horizon = mix(vec3(0.075, 0.095, 0.105), base, smoothstep(0, 0.35, d.y))
  const glow = pow(saturate(dot(normalize(d), normalize(U.flashDir))), 5).mul(1.5).add(0.25)
  return horizon.add(vec3(0.5, 0.6, 0.85).mul(U.flash).mul(glow).mul(c.mul(c).mul(1.3).add(0.12)))
}

export function makeSky(): THREE.Mesh {
  const m = new THREE.MeshBasicNodeMaterial()
  m.lights = false; m.side = THREE.BackSide; m.depthWrite = false
  m.colorNode = vec4(skyColor(normalize(positionLocal)), 1)
  const s = new THREE.Mesh(new THREE.SphereGeometry(380, 32, 20), m)
  s.renderOrder = -10; s.frustumCulled = false
  return s
}

/** Rig footprint inside which the water stays calm. */
const CALM = { x0: -9, x1: 76, z0: -9, z1: 67 }

/** Swell height at a point; mirrored on the CPU for nothing but looks, so it stays shader-only. */
const swell = (p: N, t: N): N => {
  const w = (dx: number, dz: number, l: number, a: number, s: number): N => sin(p.x.mul(dx).add(p.y.mul(dz)).mul(6.283 / l).add(t.mul(s))).mul(a)
  return w(0.8, 0.6, 31, 0.95, 1.1).add(w(-0.5, 0.86, 19, 0.5, 1.45)).add(w(0.95, -0.3, 11, 0.24, 2)).add(w(0.2, 0.98, 6.3, 0.1, 2.7))
}

export interface Water { mesh: THREE.Mesh; mirror: N; floorY: N; setMirror(on: boolean): void; mirrorOn: N }

export function makeWater(quality: { mirror: boolean; scale: number }): Water {
  // Dense near the player, stretched toward the horizon.
  const n = 150, geo = new THREE.PlaneGeometry(2, 2, n, n)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i)
    pos.setX(i, Math.sign(x) * (Math.abs(x) * 40 + Math.abs(x) ** 4 * 300)); pos.setZ(i, Math.sign(z) * (Math.abs(z) * 40 + Math.abs(z) ** 4 * 300))
  }
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 600)
  const floorY = uniform(0), mirrorOn = uniform(quality.mirror ? 1 : 0)
  const mirror = (reflector as unknown as (o: object) => N)({ resolutionScale: quality.scale, bounces: false, generateMipmaps: false })
  mirror.target.rotateX(-Math.PI / 2)

  const m = new THREE.MeshBasicNodeMaterial()
  m.lights = false; m.transparent = true; m.side = THREE.DoubleSide
  const out = (p: N): N => {
    const dx = max(max(float(CALM.x0).sub(p.x), p.x.sub(CALM.x1)), 0), dz = max(max(float(CALM.z0).sub(p.y), p.y.sub(CALM.z1)), 0)
    return smoothstep(0, 16, length(vec2(dx, dz)))
  }
  const base = positionLocal
  const wp = base.xz.add(vec2(uniform(new THREE.Vector2()).onObjectUpdate(({ object }: N) => new THREE.Vector2(object.position.x, object.position.z))))
  const amp = varying(out(wp))
  const h = swell(wp, U.time).mul(out(wp)).add(sin(wp.x.mul(1.3).add(U.time.mul(1.7))).add(cos(wp.y.mul(1.6).sub(U.time.mul(1.3)))).mul(0.012))
  m.positionNode = vec3(base.x, h, base.z)

  m.colorNode = Fn(() => {
    const P = positionWorld.toVar(), V = normalize(cameraPosition.sub(P)).toVar(), t = U.time
    const dist = length(cameraPosition.sub(P)).toVar()
    // Swell slope by finite differences, then two scrolling ripple layers.
    const e = 0.35, h0 = swell(P.xz, t), hx = swell(P.xz.add(vec2(e, 0)), t), hz = swell(P.xz.add(vec2(0, e)), t)
    const slope = vec2(h0.sub(hx), h0.sub(hz)).div(e).mul(amp)
    const r1 = texture(lib.ripple, P.xz.mul(0.16).add(vec2(t.mul(0.028), t.mul(0.019)))), r2 = texture(lib.ripple, P.xz.mul(0.43).sub(vec2(t.mul(0.037), t.mul(-0.024))))
    const rip = r1.rg.add(r2.ba).sub(1).mul(mix(float(0.42), float(1.15), amp)).mul(float(1).div(dist.mul(0.02).add(1)))
    const Nw = normalize(vec3(slope.x.add(rip.x), 1, slope.y.add(rip.y))).toVar()
    const under = cameraPosition.y.lessThan(U.water)
    const NoV = saturate(abs(dot(Nw, V))).toVar()
    const F = float(0.025).add(float(0.975).mul(pow(float(1).sub(NoV), 5))).toVar()
    const vol = volumeAt(P.add(vec3(0, 0.45, 0))).toVar()
    const R = reflect(V.negate(), Nw).toVar()
    const env = lib.env.sample(vec3(R.x, abs(R.y), R.z)).level(0.6).rgb
    const far = skyColor(vec3(R.x, abs(R.y), R.z))
    const uv = mirror.uvNode.add(Nw.xz.mul(0.09))
    const mir = mirror.sample(uv).rgb
    const lum = saturate(dot(vol.rgb, vec3(0.4)).mul(1.4).add(0.05))
    const refl = mix(mix(env.mul(lum), mir, mirrorOn), far, saturate(amp.mul(1.2).sub(0.1)).mul(float(1).sub(mirrorOn.mul(0.0)))).toVar()
    // Highlights from nearby fixtures and flares.
    const spec = vec3(0).toVar()
    const add = (p4: N, c4: N, rad: N): void => {
      const to = p4.xyz.sub(P), l2 = dot(to, to), L = to.div(l2.sqrt()), H = normalize(L.add(V))
      const q = saturate(float(1).sub(l2.div(rad.mul(rad))))
      spec.addAssign(c4.rgb.mul(q.mul(q)).div(l2.add(0.5)).mul(pow(saturate(dot(Nw, H)), 260)).mul(14))
    }
    for (let i = 0; i < 4; i++) add(U.fixPos.element(i), U.fixCol.element(i), U.fixCol.element(i).w)
    for (let i = 0; i < 4; i++) add(U.dynPos.element(i), U.dynCol.element(i), U.dynPos.element(i).w)
    // Body colour: clear when shallow, heavy green-black at sea.
    const depth = max(U.water.sub(floorY), 0.02)
    const light = vol.rgb.mul(0.45).add(vec3(0.10, 0.14, 0.17).mul(vol.a)).add(vec3(0.6, 0.7, 0.9).mul(U.flash).mul(vol.a).mul(0.7))
    const body = mix(vec3(0.030, 0.075, 0.068), vec3(0.018, 0.055, 0.060), amp).mul(light.mul(1.6).add(0.02))
    const crest = smoothstep(0.55, 1.35, h0.mul(amp).add(r1.r.sub(0.5).mul(1.8))).mul(amp)
    const scum = smoothstep(0.60, 0.74, texture(lib.detail, P.xz.mul(0.07).add(vec2(t.mul(0.004), 0))).r).mul(texture(lib.detail, P.xz.mul(0.61)).r).mul(0.32)
    const foam = max(crest, scum.mul(float(1).sub(amp)))
    const alpha = saturate(float(1).sub(exp(depth.mul(-0.55))).mul(0.6).add(F.mul(0.95)).add(amp).add(foam.mul(0.5)))
    const c = mix(body, refl, F).add(spec).add(vec3(0.42, 0.48, 0.48).mul(foam).mul(light.mul(0.8).add(0.03))).toVar()
    // Seen from below: a bright rippling ceiling.
    const below = mix(vec3(0.02, 0.06, 0.06), vol.rgb.mul(0.5).add(0.02), pow(NoV, 3))
    return vec4(under.select(below, c), under.select(float(0.75), alpha))
  })()
  const mesh = new THREE.Mesh(geo, m)
  mesh.renderOrder = 2; mesh.frustumCulled = false
  mesh.add(mirror.target)
  return { mesh, mirror, floorY, mirrorOn, setMirror(on) { mirrorOn.value = on ? 1 : 0 } }
}

/** Forked lightning bolt drawn as crossed ribbons. */
export class Lightning {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.BufferGeometry()
  private readonly power: N
  private t = 9; private next = 3.5; private pulses: number[] = []
  /** Fires with the distance to the strike so audio can delay the thunder. */
  onStrike: (dist: number, dir: THREE.Vector3) => void = () => {}
  private readonly MAX = 160
  intensity = 1

  constructor() {
    this.power = uniform(0)
    const m = new THREE.MeshBasicNodeMaterial()
    m.lights = false; m.side = THREE.DoubleSide; m.transparent = true; m.blending = THREE.AdditiveBlending; m.depthWrite = false
    m.colorNode = vec4(vec3(0.72, 0.82, 1).mul(this.power).mul(26), 1)
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.MAX * 12), 3))
    const idx: number[] = []
    for (let i = 0; i < this.MAX; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3)
    this.geo.setIndex(idx)
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.mesh.visible = false
  }

  strike(cam: THREE.Vector3, near = false): void {
    const a = Math.random() * Math.PI * 2, d = near ? 70 : 110 + Math.random() * 160
    const top = new THREE.Vector3(cam.x + Math.cos(a) * d, 150, cam.z + Math.sin(a) * d), arr = this.geo.attributes.position as THREE.BufferAttribute
    let n = 0
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a))
    const seg = (p: THREE.Vector3, q: THREE.Vector3, w: number): void => {
      if (n >= this.MAX) return
      arr.setXYZ(n * 4, p.x + side.x * w, p.y, p.z + side.z * w); arr.setXYZ(n * 4 + 1, p.x - side.x * w, p.y, p.z - side.z * w)
      arr.setXYZ(n * 4 + 2, q.x + side.x * w, q.y, q.z + side.z * w); arr.setXYZ(n * 4 + 3, q.x - side.x * w, q.y, q.z - side.z * w)
      n++
    }
    const grow = (p: THREE.Vector3, steps: number, w: number, fork: number): void => {
      let c = p.clone()
      for (let i = 0; i < steps && c.y > 0; i++) {
        const k = 9 * (0.6 + Math.random() * 0.8)
        const q = c.clone().add(new THREE.Vector3((Math.random() - 0.5) * k * 1.3, -k * (fork ? 0.6 : 0.95), (Math.random() - 0.5) * k * 1.3))
        seg(c, q, w); c = q
        if (fork < 2 && Math.random() < 0.2) grow(c, 6, w * 0.45, fork + 1)
      }
    }
    grow(top, 40, 0.55, 0)
    for (let i = n * 4; i < this.MAX * 4; i++) arr.setXYZ(i, 0, -500, 0)
    arr.needsUpdate = true
    this.mesh.visible = true
    this.t = 0
    this.pulses = [0, 0.07 + Math.random() * 0.05, 0.19 + Math.random() * 0.12, 0.4 + Math.random() * 0.2].slice(0, 2 + Math.floor(Math.random() * 3))
    U.flashDir.value.set(Math.cos(a), 0.75, Math.sin(a)).normalize()
    this.onStrike(d, new THREE.Vector3(Math.cos(a) * d, 40, Math.sin(a) * d).add(cam))
  }

  update(dt: number, cam: THREE.Vector3): void {
    this.t += dt; this.next -= dt
    if (this.next <= 0) { this.next = 5 + Math.random() * 9; this.strike(cam) }
    let f = 0
    for (const p of this.pulses) if (this.t >= p) f += Math.exp(-(this.t - p) * 11) * (p === 0 ? 1 : 0.7)
    U.flash.value = Math.min(1.3, f) * this.intensity
    this.power.value = f
    if (this.t > 0.9) this.mesh.visible = false
  }
}

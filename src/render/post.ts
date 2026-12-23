/** Final image: volumetric light, bloom, rain on the visor, damage and underwater treatment. */
import * as THREE from 'three/webgpu'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { N_DYN, U, volumeAt } from './shading.ts'
import { tsl, type N } from './tsl.ts'

const { Fn, If, Loop, atan, clamp, dot, exp, float, floor, fract, getViewPosition, int, interleavedGradientNoise, length, max, min, mix, normalize, pass, renderOutput, rtt, saturate, screenCoordinate, screenUV, screenSize, sin, smoothstep, sqrt, step, uniform, vec2, vec3, vec4, abs, luminance } = tsl

export interface PostUniforms { visor: N; hurt: N; hurtDir: N; under: N; low: N; fogGain: N; bloomGain: N; grain: N; aberr: N; aspect: N; steam: N }

export class Post {
  readonly pipeline: THREE.RenderPipeline
  readonly u: PostUniforms
  readonly scenePass: N
  readonly fog: N
  readonly bloomNode: N
  private readonly camW: N; private readonly projI: N; private readonly camP: N
  private readonly camera: THREE.PerspectiveCamera

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, q: { samples: number; fogScale: number; fogSteps: number; bloom: boolean }) {
    this.camera = camera
    this.camW = uniform(new THREE.Matrix4()); this.projI = uniform(new THREE.Matrix4()); this.camP = uniform(new THREE.Vector3())
    this.u = { visor: uniform(0), hurt: uniform(0), hurtDir: uniform(new THREE.Vector2()), under: uniform(0), low: uniform(0), fogGain: uniform(1), bloomGain: uniform(1), grain: uniform(0.022), aberr: uniform(0), aspect: uniform(1.6), steam: uniform(0) }
    const u = this.u
    this.scenePass = pass(scene, camera, { samples: q.samples, type: THREE.HalfFloatType })
    const color = this.scenePass.getTextureNode('output'), depth = this.scenePass.getTextureNode('depth')

    // In-scattered light along each view ray, marched through the baked volume at low resolution.
    const steps = q.fogSteps
    const fogNode = Fn(() => {
      const uv = screenUV, d = depth.sample(uv).r
      const vp = getViewPosition(uv, d, this.projI)
      const wp = this.camW.mul(vec4(vp, 1)).xyz, ray = wp.sub(this.camP).toVar(), dist = length(ray).toVar(), dir = ray.div(dist).toVar()
      const far = min(dist, 46).toVar()
      const jitter = interleavedGradientNoise(screenCoordinate.xy).toVar()
      const acc = vec3(0).toVar(), dens = float(0).toVar()
      Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, ({ i }: N) => {
        // Quadratic spacing puts samples where they matter.
        const a = float(i).add(jitter).div(steps), t = a.mul(a).mul(far), dt = a.mul(2).mul(far).div(steps)
        const p = this.camP.add(dir.mul(t)).toVar()
        const v = volumeAt(p)
        const mist = exp(max(p.y.sub(U.water), 0).mul(-0.9)).mul(0.026)
        const dn = float(0.0075).add(mist).add(v.a.mul(0.010)).toVar()
        const li = v.rgb.mul(0.62).add(vec3(0.075, 0.1, 0.125).mul(v.a)).add(vec3(0.75, 0.85, 1.1).mul(U.flash).mul(v.a).mul(1.5))
        const tr = exp(dens.negate())
        acc.addAssign(li.mul(dn).mul(tr).mul(dt)); dens.addAssign(dn.mul(dt))
      })
      // Closed-form glow around moving lights.
      for (let i = 0; i < N_DYN; i++) {
        const lp = U.dynPos.element(i), lc = U.dynCol.element(i)
        const q0 = this.camP.sub(lp.xyz), b = dot(dir, q0), c = dot(q0, q0), s = float(1).div(sqrt(max(c.sub(b.mul(b)), 0.09)))
        acc.addAssign(lc.rgb.mul(s.mul(atan(min(dist, 40).add(b).mul(s)).sub(atan(b.mul(s))))).mul(lc.w))
      }
      const steamy = u.steam.mul(0.5)
      return vec4(acc.mul(u.fogGain).add(vec3(0.03).mul(steamy)), exp(dens.mul(-0.55)))
    })()
    this.fog = rtt(fogNode, null, null, { resolutionScale: q.fogScale, depthBuffer: false })
    this.bloomNode = bloom(color.min(vec4(5)), 0.24, 0.45, 1.2)

    const hash = (p: N): N => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453))
    /** One layer of beads and runners on the visor; returns offset.xy and mask. */
    const drops = (uv: N, scale: number, speed: number, seed: number): N => {
      const g = uv.mul(vec2(scale, scale * 0.55)).toVar()
      const col = floor(g.x), rnd = hash(vec2(col, seed))
      g.y.addAssign(U.time.mul(speed).mul(rnd.mul(0.8).add(0.5)).add(rnd.mul(17)))
      const id = floor(g), f = fract(g).sub(0.5), h1 = hash(id.add(seed)), h2 = hash(id.add(seed + 9.2))
      const wob = sin(g.y.mul(5).add(h1.mul(6))).mul(0.08)
      const c = vec2(h1.sub(0.5).mul(0.62).add(wob), h2.sub(0.5).mul(0.5)), p = f.sub(c).mul(vec2(1, 1.7)).toVar()
      const size = h2.mul(0.16).add(0.05).mul(step(0.45, hash(id.add(seed + 3.7))))
      const r = length(p), m = smoothstep(size, size.mul(0.3), r)
      const trail = smoothstep(size.mul(0.5), 0, abs(p.x)).mul(smoothstep(0, 0.5, p.y)).mul(smoothstep(0.55, 0.15, p.y)).mul(0.35)
      const mask = max(m, trail.mul(step(0.01, size)))
      return vec3(p.mul(mask).mul(-1), mask)
    }

    this.pipeline = new THREE.RenderPipeline(renderer)
    this.pipeline.outputColorTransform = false
    const out = Fn(() => {
      const uv = screenUV.toVar(), asp = vec2(u.aspect, 1)
      const drop = vec3(0).toVar()
      If(u.visor.greaterThan(0.01), () => {
        const q0 = uv.mul(asp)
        drop.addAssign(drops(q0, 9, 0.32, 1.3)); drop.addAssign(drops(q0.add(3.1), 17, 0.14, 7.9).mul(0.8))
        drop.mulAssign(u.visor)
      })
      const c0 = uv.sub(0.5)
      const wob = vec2(sin(uv.y.mul(17).add(U.time.mul(2.1))), sin(uv.x.mul(14).add(U.time.mul(1.7)))).mul(0.0035).mul(u.under)
      const suv = clamp(uv.add(drop.xy.mul(0.42)).add(wob), 0.001, 0.999).toVar()
      const ca = c0.mul(dot(c0, c0)).mul(u.aberr.add(0.0035))
      const col = vec3(color.sample(suv.add(ca)).r, color.sample(suv).g, color.sample(suv.sub(ca)).b).toVar()
      // Four taps between texels hide the march's dither pattern.
      const px = vec2(1).div(screenSize.mul(q.fogScale)).mul(0.75)
      const fg = this.fog.sample(suv.add(px.mul(vec2(1, 0.4)))).add(this.fog.sample(suv.add(px.mul(vec2(-0.4, 1))))).add(this.fog.sample(suv.add(px.mul(vec2(-1, -0.4))))).add(this.fog.sample(suv.add(px.mul(vec2(0.4, -1))))).mul(0.25).toVar()
      col.assign(col.mul(fg.a).add(fg.rgb))
      if (q.bloom) col.addAssign(this.bloomNode.sample ? this.bloomNode.sample(suv).rgb.mul(u.bloomGain) : this.bloomNode.rgb.mul(u.bloomGain))
      col.addAssign(vec3(0.3, 0.36, 0.4).mul(drop.z).mul(0.05))
      // Vignette, damage and low-health treatment in linear light.
      const v = dot(c0, c0)
      col.mulAssign(float(1).sub(v.mul(0.85)))
      const side = saturate(dot(normalize(c0.mul(asp).add(1e-4)), u.hurtDir).mul(0.6).add(0.4))
      col.assign(mix(col, col.mul(vec3(1.35, 0.32, 0.22)).add(vec3(0.16, 0.006, 0.0)), saturate(u.hurt.mul(side).mul(smoothstep(0.05, 0.42, v)))))
      const l = luminance(col)
      col.assign(mix(col, vec3(l).mul(vec3(1.05, 0.93, 0.9)), u.low.mul(0.65)))
      col.assign(mix(col, col.mul(vec3(0.42, 0.85, 0.82)).add(vec3(0.002, 0.012, 0.012)), u.under))
      const ldr = renderOutput(vec4(col, 1)).rgb.toVar()
      ldr.addAssign(hash(screenCoordinate.xy.add(fract(U.time).mul(61))).sub(0.5).mul(u.grain))
      return vec4(ldr, 1)
    })()
    this.pipeline.outputNode = out
  }

  render(): void {
    const c = this.camera
    this.camW.value.copy(c.matrixWorld); this.projI.value.copy(c.projectionMatrixInverse); this.camP.value.setFromMatrixPosition(c.matrixWorld)
    this.u.aspect.value = c.aspect
    this.pipeline.render()
  }
}

/**
 * One lighting model for every surface: baked light for static geometry, a light volume for everything that moves,
 * analytic highlights from nearby fixtures, short-lived dynamic lights, wetness, and the waterline.
 */
import * as THREE from 'three/webgpu'
import { tsl, type N } from './tsl.ts'
import { LM_H, LM_W, VOL } from '../bake/charts.ts'
import { LIGHT_SCALE } from '../bake/trace.ts'
import { type PatternName, detailTexture, patternTexture, rippleTexture, spriteTexture } from './textures.ts'

const {
  Fn, If, Loop, abs, attribute, cameraPosition, clamp, cross, cubeTexture, dot, exp, float, fract, int, length, max, min, mix, normalize,
  normalWorld, positionLocal, positionWorld, pow, reflect, saturate, smoothstep, sqrt, step, texture, texture3D, uniform, uniformArray, vec2, vec3, vec4,
  normalLocal, select,
} = tsl

export const N_FIX = 6, N_DYN = 6, N_CIRC = 10

const v4s = (n: number): THREE.Vector4[] => Array.from({ length: n }, () => new THREE.Vector4())
export const S = {
  circMain: v4s(N_CIRC), circEmerg: v4s(N_CIRC),
  fixPos: v4s(N_FIX), fixCol: v4s(N_FIX), fixAxis: v4s(N_FIX),
  dynPos: v4s(N_DYN), dynCol: v4s(N_DYN),
}
export const U = {
  time: uniform(0), water: uniform(0), flash: uniform(0), flashDir: uniform(new THREE.Vector3(0.3, 0.8, 0.2)),
  skyAmb: uniform(new THREE.Color(0.17, 0.222, 0.275)), envGain: uniform(1), rain: uniform(1),
  circMain: uniformArray(S.circMain, 'vec4'), circEmerg: uniformArray(S.circEmerg, 'vec4'),
  fixPos: uniformArray(S.fixPos, 'vec4'), fixCol: uniformArray(S.fixCol, 'vec4'), fixAxis: uniformArray(S.fixAxis, 'vec4'),
  dynPos: uniformArray(S.dynPos, 'vec4'), dynCol: uniformArray(S.dynCol, 'vec4'),
}

export interface Library {
  detail: THREE.Texture; ripple: THREE.Texture; sprite: THREE.Texture
  patterns: Record<PatternName, THREE.Texture>
  lightmap: THREE.DataTexture; volume: THREE.Data3DTexture
  env: N
}
export let lib: Library

const blackCube = (): THREE.CubeTexture => {
  const c = Array.from({ length: 6 }, () => { const t = new THREE.DataTexture(new Uint8Array([6, 8, 10, 255]), 1, 1); t.needsUpdate = true; return t })
  const q = new THREE.CubeTexture(c as unknown as HTMLImageElement[])
  q.needsUpdate = true
  return q
}
export const dummyEnv = blackCube()

export function initLibrary(lm: Uint8Array<ArrayBuffer>): Library {
  const lightmap = new THREE.DataTexture(lm, LM_W, LM_H, THREE.RGBAFormat)
  lightmap.minFilter = lightmap.magFilter = THREE.LinearFilter; lightmap.needsUpdate = true
  const volume = new THREE.Data3DTexture(new Uint8Array(VOL.nx * VOL.ny * VOL.nz * 4), VOL.nx, VOL.ny, VOL.nz)
  volume.format = THREE.RGBAFormat; volume.minFilter = volume.magFilter = THREE.LinearFilter
  volume.wrapS = volume.wrapT = volume.wrapR = THREE.ClampToEdgeWrapping; volume.needsUpdate = true
  const names: PatternName[] = ['plate', 'tread', 'grate', 'corrugated', 'tile', 'smooth', 'deck']
  lib = {
    detail: detailTexture(), ripple: rippleTexture(), sprite: spriteTexture(),
    patterns: Object.fromEntries(names.map((n) => [n, patternTexture(n)])) as unknown as Record<PatternName, THREE.Texture>,
    lightmap, volume, env: cubeTexture(dummyEnv),
  }
  return lib
}

const VO = vec3(VOL.x, VOL.y, VOL.z), VS = vec3(VOL.nx, VOL.ny, VOL.nz)
/** Composited light colour (rgb) and sky visibility (a) at a world position. */
export const volumeAt = (p: N): N => {
  const t = texture3D(lib.volume, p.sub(VO).div(VS)).level(0)
  return vec4(t.rgb.mul(t.rgb).mul(LIGHT_SCALE), t.a.mul(t.a))
}

export interface Surf { P: N; Ng: N; Nm: N; albedo: N; rough: N; metal: N; emissive: N; light: N; sky: N; ao: N; spec?: N }

/** GGX lobe with a cheap visibility term. */
const ggx = (NoH: N, NoL: N, NoV: N, LoH: N, a2: N, f0: N): N => {
  const d = NoH.mul(NoH).mul(a2.sub(1)).add(1)
  const D = a2.div(d.mul(d).mul(3.1416))
  const V = float(0.25).div(max(LoH.mul(LoH).mul(0.9).add(0.1), 0.08))
  void NoV
  return f0.add(vec3(1).sub(f0).mul(pow(float(1).sub(LoH), 5))).mul(D.mul(V).mul(NoL))
}

/** Final outgoing light. `light` is irradiance without direction; nearby fixtures restore normal-map shading and highlights. */
export const shade = (s: Surf): N => Fn(() => {
  const P = s.P.toVar(), Nm = normalize(s.Nm).toVar(), Ng = s.Ng.toVar()
  const albedo = vec3(s.albedo).toVar(), rough = clamp(s.rough, 0.045, 1).toVar(), metal = float(s.metal).toVar()
  const V = normalize(cameraPosition.sub(P)).toVar()
  const NoV = saturate(dot(Nm, V)).add(1e-3).toVar()
  const a2 = pow(rough, 4).max(0.0008).toVar()
  const f0 = mix(vec3(0.04), albedo, metal).toVar()
  const light = vec3(s.light).toVar(), sky = float(s.sky).toVar(), ao = float(s.ao).toVar()
  const lum = dot(light, vec3(0.3, 0.55, 0.15)).toVar()

  const spec = vec3(0).toVar(), dynD = vec3(0).toVar(), wN = float(0.08).toVar(), wG = float(0.08).toVar()
  const R = reflect(V.negate(), Nm).toVar()
  Loop({ start: int(0), end: int(N_FIX), type: 'int', condition: '<' }, ({ i }: N) => {
    const lp = U.fixPos.element(i), lc = U.fixCol.element(i), ax = U.fixAxis.element(i).xyz
    const to = lp.xyz.sub(P).toVar()
    // Nearest point on the tube to the mirror ray gives long wet streaks.
    const rd = dot(R, ax).toVar()
    const t = clamp(dot(R, to).mul(rd).sub(dot(to, ax)).div(max(float(1).sub(rd.mul(rd)), 0.01)), lp.w.negate(), lp.w)
    const d = to.add(ax.mul(t)).toVar(), l2 = dot(d, d).toVar()
    const L = d.div(sqrt(l2)).toVar()
    const q = saturate(float(1).sub(l2.div(lc.w.mul(lc.w))))
    const at = q.mul(q).div(l2.add(0.5)).toVar()
    const NoL = saturate(dot(Nm, L)).toVar()
    wN.addAssign(at.mul(NoL)); wG.addAssign(at.mul(saturate(dot(Ng, L))))
    const H = normalize(L.add(V)).toVar()
    spec.addAssign(lc.rgb.mul(at).mul(ggx(saturate(dot(Nm, H)), NoL, NoV, saturate(dot(L, H)), a2, f0)))
  })
  // Fixture highlights fade where the baked light says the fixture is hidden.
  spec.mulAssign(saturate(lum.mul(3.2)))
  Loop({ start: int(0), end: int(N_DYN), type: 'int', condition: '<' }, ({ i }: N) => {
    const lp = U.dynPos.element(i), lc = U.dynCol.element(i)
    const to = lp.xyz.sub(P).toVar(), l2 = dot(to, to).toVar()
    If(l2.lessThan(lp.w.mul(lp.w)), () => {
      const L = to.div(sqrt(l2)).toVar(), q = saturate(float(1).sub(l2.div(lp.w.mul(lp.w))))
      const at = q.mul(q).div(l2.add(0.35)).toVar(), NoL = saturate(dot(Nm, L)).toVar()
      dynD.addAssign(lc.rgb.mul(at).mul(NoL))
      const H = normalize(L.add(V)).toVar()
      spec.addAssign(lc.rgb.mul(at).mul(ggx(saturate(dot(Nm, H)), NoL, NoV, saturate(dot(L, H)), a2, f0)))
    })
  })
  const bump = clamp(wN.div(wG), 0.35, 1.7)
  const flash = U.flash.mul(sky).mul(saturate(dot(Nm, U.flashDir)).mul(0.75).add(0.25))
  const skyL = vec3(U.skyAmb).mul(sky).mul(Nm.y.mul(0.35).add(0.65)).add(vec3(0.72, 0.82, 1).mul(flash).mul(2.6))
  const irr = light.mul(bump).add(skyL).add(dynD).toVar()
  // Unlit rooms never go fully black: a trace of cold light keeps shapes readable.
  const floorL = vec3(0.008, 0.011, 0.014).mul(ao)
  const diffuse = albedo.mul(float(1).sub(metal.mul(0.75))).mul(irr.add(floorL))
  const F = f0.add(max(vec3(float(1).sub(rough)), f0).sub(f0).mul(pow(float(1).sub(NoV), 5)))
  const env = lib.env.sample(R).level(rough.mul(5.5)).rgb
  const reach = saturate(lum.mul(1.3).add(sky.mul(0.9)).add(0.03)).mul(ao.mul(0.7).add(0.3))
  const refl = env.mul(U.envGain).mul(reach).add(skyL.mul(0.25)).mul(F).mul(float(1).sub(rough.mul(0.45)))
  const out = diffuse.add(spec).add(refl).add(vec3(s.emissive)).toVar()

  // Anything under the surface is tinted and dimmed with depth, plus dancing caustics near the top.
  const depth = U.water.sub(P.y).toVar()
  If(depth.greaterThan(0), () => {
    const c1 = texture(lib.ripple, P.xz.mul(0.19).add(vec2(U.time.mul(0.021), U.time.mul(-0.017)))).r
    const c2 = texture(lib.ripple, P.xz.mul(0.23).sub(vec2(U.time.mul(0.019), U.time.mul(0.023)))).g
    const caust = pow(saturate(float(1).sub(abs(c1.sub(c2)).mul(5))), 6).mul(exp(depth.mul(-0.9))).mul(1.1)
    out.mulAssign(vec3(1).add(caust.mul(saturate(Ng.y.add(0.3)))))
    const view = depth.div(max(abs(V.y), 0.25))
    const trans = exp(vec3(0.62, 0.24, 0.27).mul(view).negate())
    out.assign(out.mul(trans).add(vec3(0.010, 0.030, 0.030).mul(float(1).sub(trans.g)).mul(lum.mul(1.2).add(sky.mul(0.8)).add(0.12))))
  })
  // Foam and grime where the water meets the surface.
  const lineN = texture(lib.detail, vec2(P.x.add(P.z).mul(0.35).add(U.time.mul(0.02)), P.y.mul(0.2))).r
  const foam = smoothstep(0.075, 0, abs(depth.add(lineN.mul(0.1).sub(0.05)))).mul(float(1).sub(abs(Ng.y)))
  out.addAssign(vec3(0.5, 0.56, 0.55).mul(foam).mul(irr).mul(0.55))
  return out
})()

export interface MatStyle {
  pattern: PatternName; scale: number
  paint: [number, number, number]; paint2?: [number, number, number]
  rust: number; rough: number; metal: number; wet: number
  bump: number
}

/** Material for lightmapped level boxes. World position drives texture coordinates, so nothing stretches. */
export function boxMaterial(style: MatStyle, opts: { alphaGrate?: boolean; marks?: 'pad' | 'deck' | 'dado' } = {}): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial()
  m.lights = false
  const face = attribute('face', 'vec4'), lmuv = attribute('lm', 'vec2'), tintC = attribute('tint', 'vec4')
  const parts = Fn(() => {
    const P = positionWorld.toVar(), Ng = normalize(normalWorld).toVar()
    const an = abs(Ng)
    const isX = step(0.5, an.x), isY = step(0.5, an.y)
    const T = mix(vec3(1, 0, 0), vec3(0, 0, 1), isX), B = mix(vec3(0, 1, 0), vec3(0, 0, 1), isY)
    const uv = vec2(dot(P, T), dot(P, B)).toVar()
    const pt = texture(lib.patterns[style.pattern], uv.div(style.scale)).toVar()
    const d1 = texture(lib.detail, uv.mul(0.11)).toVar(), d2 = texture(lib.detail, uv.mul(0.83).add(0.37)).toVar()

    const edge = min(min(face.x, face.z.sub(face.x)), min(face.y, face.w.sub(face.y)))
    const wear = smoothstep(0.075, 0.0, edge.add(d2.r.mul(0.07)).sub(0.012)).toVar()
    const streak = float(1).sub(isY).mul(d1.b)
    // Rust grows from blotches, runs down walls in streaks and eats edges and rivets.
    const rustA = d1.r.mul(0.62).add(d2.r.mul(0.3)).add(streak.mul(0.22)).add(wear.mul(0.2)).add(pt.b.sub(0.5).mul(-0.3))
    const rust = smoothstep(float(1.02).sub(style.rust), float(1.2).sub(style.rust), rustA).toVar()
    const paint = vec3(...style.paint).mul(tintC.rgb).toVar()
    if (style.paint2) paint.assign(mix(paint, vec3(...style.paint2), step(0.5, fract(uv.x.add(uv.y).mul(1.35)))))
    paint.mulAssign(d1.r.mul(0.35).add(d2.g.mul(0.22)).add(0.62))
    // Painted markings, worn thin by boots and weather.
    if (opts.marks === 'dado') {
      const y = P.y.sub(5), low = step(y, 1.12).mul(step(0, y)).mul(float(1).sub(isY)), line = smoothstep(0.045, 0.035, abs(y.sub(1.15))).mul(float(1).sub(isY))
      paint.assign(mix(paint, vec3(0.13, 0.235, 0.215).mul(d1.r.mul(0.35).add(0.75)), low)); paint.assign(mix(paint, vec3(0.5, 0.27, 0.04), line))
    } else if (opts.marks) {
      const wornN = smoothstep(0.28, 0.5, d2.r.mul(0.6).add(d1.g.mul(0.5))), yellow = vec3(0.62, 0.42, 0.04), white = vec3(0.62, 0.64, 0.6)
      const band = (v: N, c: number, w: number): N => step(abs(v.sub(c)), w)
      if (opts.marks === 'pad') {
        const q = P.xz.sub(vec2(15, 5)), r = length(q)
        const h = max(band(abs(q.x), 1.55, 0.32).mul(step(abs(q.y), 2.4)), step(abs(q.y), 0.32).mul(step(abs(q.x), 1.55)))
        paint.assign(mix(paint, white, h.mul(wornN))); paint.assign(mix(paint, yellow, band(r, 8.6, 0.28).mul(wornN)))
        paint.assign(mix(paint, white, max(max(band(P.x, 2.9, 0.09), band(P.x, 27.1, 0.09)), max(band(P.z, -7.1, 0.09), band(P.z, 18.7, 0.09))).mul(wornN)))
      } else {
        const inX = step(1.5, P.x).mul(step(P.x, 31.5)), inZ = step(29.5, P.z).mul(step(P.z, 64.5))
        const edgeL = max(max(band(P.x, 1.6, 0.08), band(P.x, 31.4, 0.08)).mul(inZ), max(band(P.z, 29.6, 0.08), band(P.z, 64.4, 0.08)).mul(inX))
        const lane = max(band(P.x, 14.1, 0.07), band(P.x, 16.9, 0.07)).mul(step(P.z, 38)), swing = band(length(P.xz.sub(vec2(16.5, 64))), 6, 0.16)
        paint.assign(mix(paint, yellow, saturate(max(max(edgeL, lane), swing)).mul(wornN).mul(isY)))
      }
    }
    const rustC = mix(vec3(0.16, 0.052, 0.020), vec3(0.34, 0.135, 0.045), d2.r).mul(d2.g.mul(0.6).add(0.6))
    const bare = vec3(0.42, 0.42, 0.41)
    const chip = wear.mul(step(rust, 0.4)).mul(0.65)
    const albedo = mix(mix(paint, bare, chip), rustC, rust).mul(pt.b.mul(0.7).add(0.62)).toVar()

    const lt = texture(lib.lightmap, lmuv).toVar()
    const c = int(tintC.w.add(0.5))
    const main = lt.r.mul(lt.r).mul(LIGHT_SCALE), emerg = lt.g.mul(lt.g).mul(LIGHT_SCALE), sky = lt.b.mul(lt.b)
    const light = U.circMain.element(c).rgb.mul(main).add(U.circEmerg.element(c).rgb.mul(emerg)).add(U.circMain.element(c).w.mul(lt.a).mul(U.circMain.element(c).rgb))

    // Wetness: rain outside, puddles on floors, and a soaked band above the waterline.
    const above = P.y.sub(U.water)
    const band = smoothstep(float(0.75).add(d1.r.mul(0.5)), 0.05, above)
    const rainW = smoothstep(0.12, 0.4, sky).mul(U.rain)
    const pud = smoothstep(0.52, 0.64, d1.r.mul(0.8).add(d2.r.mul(0.2)).add(rainW.mul(0.12)).add(style.wet)).mul(saturate(Ng.y)).toVar()
    const run = saturate(streak.mul(1.6).sub(0.55)).mul(float(1).sub(isY)).mul(style.wet * 2.2)
    const wet = saturate(max(max(band, rainW.mul(0.85)), max(pud, run))).toVar()
    albedo.mulAssign(mix(float(1), float(0.52), wet))
    const dryR = mix(float(style.rough), float(0.88), rust).add(d2.g.sub(0.5).mul(0.2))
    const rough = mix(dryR, mix(float(0.2), float(0.055), pud), wet).toVar()
    const metal = mix(float(style.metal), float(0.05), rust).add(chip.mul(0.5))

    const nx = pt.rg.mul(2).sub(1).mul(style.bump).mul(float(1).sub(pud.mul(0.88)))
    const grain = vec2(d2.g.sub(0.5), d1.a.sub(0.2)).mul(0.14).mul(float(1).sub(wet.mul(0.8)))
    const rip = texture(lib.ripple, P.xz.mul(2.3).add(U.time.mul(vec2(0.23, 0.31)))).rg.sub(0.5).mul(rainW.mul(pud).mul(0.12))
    const nn = nx.add(grain).add(rip)
    const Nm = normalize(Ng.add(T.mul(nn.x)).add(B.mul(nn.y)))
    const lit = shade({ P, Ng, Nm, albedo, rough, metal, emissive: vec3(0), light, sky, ao: lt.a })
    return vec4(lit, opts.alphaGrate ? pt.a : float(1))
  })()
  m.colorNode = parts
  if (opts.alphaGrate) { m.alphaTest = 0.5; m.side = THREE.DoubleSide }
  return m
}

/**
 * Material for props, enemies and weapons. Vertex data: tint.rgb colour, tint.w circuit,
 * surf = (roughness, metalness, rust, glow). Glow 0..1 uses the tint, 2 follows main power, 3 follows emergency power.
 */
export function propMaterial(o: { moving?: boolean; view?: boolean; hurt?: N; skinny?: boolean } = {}): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial()
  m.lights = false
  const tintC = attribute('tint', 'vec4'), sf = attribute('surf', 'vec4')
  m.colorNode = Fn(() => {
    const P = positionWorld.toVar(), Ng = normalize(normalWorld).toVar()
    const Q = (o.moving ? positionLocal : positionWorld).toVar(), an = abs(o.moving ? normalLocal : Ng).toVar()
    const uv = select(an.y.greaterThan(0.7), Q.xz, select(an.x.greaterThan(an.z), Q.zy, Q.xy)).toVar()
    const k = o.view ? 2.6 : 0.5
    const d1 = texture(lib.detail, uv.mul(k)).toVar(), d2 = texture(lib.detail, uv.mul(k * 3.7).add(0.21)).toVar()
    const rust = smoothstep(float(1.02).sub(sf.z), float(1.18).sub(sf.z), d1.r.mul(0.6).add(d2.r.mul(0.35)).add(d1.b.mul(0.2))).toVar()
    const rustC = mix(vec3(0.15, 0.05, 0.02), vec3(0.33, 0.13, 0.045), d2.r)
    const albedo = mix(tintC.rgb.mul(d1.r.mul(0.3).add(d2.g.mul(0.2)).add(0.7)), rustC, rust).toVar()
    const vol = volumeAt(P.add(Ng.mul(0.55))).toVar()
    const light = o.view ? vol.rgb.mul(1.5).add(vec3(0.05, 0.055, 0.06)).add(vec3(0.10, 0.11, 0.12).mul(pow(saturate(dot(Ng, normalize(vec3(cameraPosition.sub(P)).add(vec3(0, 0.35, 0))))), 2))) : vol.rgb.mul(1.0), sky = vol.a
    const band = smoothstep(0.7, 0.05, P.y.sub(U.water))
    const wet = saturate(max(band, smoothstep(0.12, 0.4, sky).mul(U.rain).mul(0.8))).toVar()
    albedo.mulAssign(mix(float(1), float(0.6), wet))
    const rough = mix(mix(sf.x, float(0.88), rust).add(d2.g.sub(0.5).mul(0.22)), float(0.16), wet.mul(0.8))
    const g = vec2(d2.g.sub(0.5), d2.r.sub(0.5)).mul(o.view ? 0.1 : 0.16)
    const tan = normalize(cross(Ng, vec3(0.31, 0.93, 0.17)))
    const Nm = Ng.add(tan.mul(g.x)).add(cross(Ng, tan).mul(g.y))
    const c = int(tintC.w.add(0.5)), gl = sf.w
    const own = tintC.rgb.mul(gl.mul(9)).mul(step(gl, 1.5))
    const mainG = U.circMain.element(c).rgb.mul(7.5).mul(step(1.5, gl)).mul(step(gl, 2.5))
    const emG = U.circEmerg.element(c).rgb.mul(9).mul(step(2.5, gl))
    let emissive: N = own.add(mainG).add(emG)
    if (o.hurt) emissive = emissive.add(o.hurt)
    // Undersides of props sit in their own shade.
    const ao = Ng.y.mul(0.2).add(0.8)
    return vec4(shade({ P, Ng, Nm, albedo, rough, metal: mix(sf.y, float(0.05), rust), emissive, light: light.mul(ao), sky, ao }), 1)
  })()
  return m
}

/** Unlit glowing material with its own colour and strength. */
export function glowMaterial(color: number, strength = 6): { mat: THREE.MeshBasicNodeMaterial; color: N; power: N } {
  const c = uniform(new THREE.Color(color)), p = uniform(strength)
  const mat = new THREE.MeshBasicNodeMaterial()
  mat.lights = false; mat.colorNode = vec4(vec3(c).mul(p), 1)
  return { mat, color: c, power: p }
}

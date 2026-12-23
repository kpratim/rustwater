/** Every sound in the game, generated live. Listens to simulation events; places sources in 3D around the camera. */
import { type Game, HOLD_TIME } from '../sim/game.ts'
import type { GameEvent, WeaponId } from '../sim/types.ts'
import type { Enemy } from '../sim/enemies.ts'
import { SIGHT } from '../sim/world.ts'
import { type V, Synth, impulse } from './synth.ts'
import { Score as Music } from './music.ts'

export interface SoundSettings { master: number; effects: number; ambience: number; music: number }

interface Spot { in: GainNode; pan: PannerNode; lp: BiquadFilterNode; gain: GainNode }
interface Loop { spot: Spot; nodes: AudioScheduledSourceNode[]; pitch: AudioParam | null; level: GainNode; alive: boolean }

const POS: V = { x: 0, y: 0, z: 0 }

export class AudioSystem {
  ctx: AudioContext | null = null
  settings: SoundSettings
  private s!: Synth
  private out!: { end: DynamicsCompressorNode; master: GainNode; fx: GainNode; amb: GainNode; mus: GainNode; under: BiquadFilterNode; hall: ConvolverNode; open: ConvolverNode; hallG: GainNode; openG: GainNode; send: GainNode; local: GainNode }
  private wind!: { gain: GainNode; f: BiquadFilterNode }; private rain!: { gain: GainNode; f: BiquadFilterNode }; private slosh!: GainNode; private hum!: GainNode
  private loops = new Map<string, Loop>()
  private music: Music | null = null
  private cam: V = POS
  private game: Game | null = null
  private charge: { o: OscillatorNode; o2: OscillatorNode; g: GainNode } | null = null
  private t = { creak: 4, drip: 1, heart: 0, sense: 0, slide: 0, alarm: 0 }
  private steps = new Map<number, number>()
  private expo = 0
  private spots = 0
  private pausedV = false

  constructor(settings: SoundSettings) { this.settings = settings }

  /** Browsers only allow sound after a click or key press. */
  start(): void {
    if (this.ctx) { void this.ctx.resume(); return }
    const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.s = new Synth(ctx)
    const g = (v: number, to: AudioNode): GainNode => { const n = ctx.createGain(); n.gain.value = v; n.connect(to); return n }
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -15; comp.knee.value = 14; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.16; 
    // Safety limiter: several explosions at once must not clip.
    const end = ctx.createDynamicsCompressor(); end.threshold.value = -4; end.knee.value = 0; end.ratio.value = 20; end.attack.value = 0.001; end.release.value = 0.08; comp.connect(end).connect(ctx.destination)
    const master = g(1, comp), under = ctx.createBiquadFilter(); under.type = 'lowpass'; under.frequency.value = 20000; under.connect(master)
    const fx = g(1, under), amb = g(1, under), mus = g(1, master)
    const hall = ctx.createConvolver(); hall.buffer = impulse(ctx, 2.6, 2.6, 0.5, [0.011, 0.019, 0.031, 0.047]); const hallG = g(0.5, fx); hall.connect(hallG)
    const open = ctx.createConvolver(); open.buffer = impulse(ctx, 1.9, 4.2, 0.22, [0.09, 0.17]); const openG = g(0, fx); open.connect(openG)
    const send = ctx.createGain(); send.connect(hall); send.connect(open)
    const local = g(1, fx); const ls = g(0.24, send); local.connect(ls)
    this.out = { end, master, fx, amb, mus, under, hall, open, hallG, openG, send, local }
    this.buildAmbience()
    this.music = new Music(this.s, mus)
    this.apply(this.settings)
  }

  apply(s: SoundSettings): void {
    this.settings = s
    if (!this.ctx) return
    const t = this.ctx.currentTime, sq = (v: number): number => v * v
    this.out.master.gain.setTargetAtTime(sq(s.master) * 0.9, t, 0.05); this.out.fx.gain.setTargetAtTime(sq(s.effects), t, 0.05)
    this.out.amb.gain.setTargetAtTime(sq(s.ambience), t, 0.05); this.out.mus.gain.setTargetAtTime(sq(s.music) * 0.62, t, 0.05)
  }

  pause(on: boolean): void {
    this.pausedV = on
    if (!this.ctx) return
    this.out.fx.gain.setTargetAtTime(on ? 0 : this.settings.effects ** 2, this.ctx.currentTime, 0.05)
    this.out.amb.gain.setTargetAtTime((on ? 0.35 : 1) * this.settings.ambience ** 2, this.ctx.currentTime, 0.1)
  }

  /** Number of 3D voices playing, for tests and debugging. */
  get voices(): number { return this.spots }

  reset(g: Game): void { this.game = g; for (const k of [...this.loops.keys()]) this.stopLoop(k); this.steps.clear(); this.stopCharge() }

  private loopNoise(kind: 'pink' | 'brown' | 'white' | 'crackle', type: BiquadFilterType, f: number, q: number, to: AudioNode, level: number): { gain: GainNode; f: BiquadFilterNode } {
    const ctx = this.ctx!, src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), gain = ctx.createGain()
    src.buffer = this.s.noise[kind]; src.loop = true; flt.type = type; flt.frequency.value = f; flt.Q.value = q; gain.gain.value = level
    src.connect(flt).connect(gain).connect(to); src.start(0, Math.random() * 2)
    return { gain, f: flt }
  }

  private buildAmbience(): void {
    const ctx = this.ctx!, a = this.out.amb
    this.wind = this.loopNoise('pink', 'bandpass', 420, 1.6, a, 0)
    this.rain = this.loopNoise('white', 'lowpass', 900, 0.4, a, 0)
    this.slosh = this.loopNoise('brown', 'lowpass', 520, 0.6, a, 0).gain
    this.loopNoise('brown', 'lowpass', 70, 0.8, a, 0.5)
    this.hum = ctx.createGain(); this.hum.gain.value = 0; this.hum.connect(a)
    for (const [f, v] of [[50, 0.4], [100, 0.26], [150, 0.09], [301, 0.035]]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.value = f; g.gain.value = v * 0.16; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; o.connect(lp).connect(g).connect(this.hum); o.start() }
  }

  // ---------------------------------------------------------------- placement

  private makeSpot(p: V, ref: number, wet: number): Spot {
    const ctx = this.ctx!, inn = ctx.createGain(), lp = ctx.createBiquadFilter(), gain = ctx.createGain(), pan = ctx.createPanner(), send = ctx.createGain()
    pan.panningModel = this.spots > 14 ? 'equalpower' : 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = ref; pan.rolloffFactor = 1.15; pan.maxDistance = 200
    lp.type = 'lowpass'; lp.frequency.value = 20000; send.gain.value = wet
    pan.positionX.value = p.x; pan.positionY.value = p.y; pan.positionZ.value = p.z
    inn.connect(lp).connect(gain).connect(pan).connect(this.out.fx); gain.connect(send).connect(this.out.send)
    const sp = { in: inn, pan, lp, gain }
    this.muffle(sp, p, true)
    return sp
  }

  /** Walls between the source and the listener take the top end off. */
  private muffle(s: Spot, p: V, now = false): void {
    const c = this.cam, blocked = this.game ? !this.game.world.clear(c, p, SIGHT) : false
    const d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z), f = Math.max(320, (blocked ? 900 : 20000) / (1 + d * (blocked ? 0.02 : 0.03))), t = this.ctx!.currentTime
    if (now) { s.lp.frequency.value = f; s.gain.gain.value = blocked ? 0.62 : 1 } else { s.lp.frequency.setTargetAtTime(f, t, 0.12); s.gain.gain.setTargetAtTime(blocked ? 0.62 : 1, t, 0.12) }
  }

  /** One-shot source at a world position; `life` seconds until it is disconnected. */
  private at(p: V, life: number, ref = 3, wet = 0.4): AudioNode | null {
    if (!this.ctx || Math.hypot(p.x - this.cam.x, p.y - this.cam.y, p.z - this.cam.z) > ref * 28 || this.spots > 40) return null
    const s = this.makeSpot(p, ref, wet)
    this.spots++
    setTimeout(() => { s.pan.disconnect(); s.gain.disconnect(); this.spots-- }, life * 1000 + 120)
    return s.in
  }

  private loop(key: string, p: V, make: (out: AudioNode, l: Loop) => void, ref = 2.5): Loop {
    let l = this.loops.get(key)
    if (!l) {
      const spot = this.makeSpot(p, ref, 0.25), level = this.ctx!.createGain(); level.gain.value = 0; level.connect(spot.in)
      l = { spot, nodes: [], pitch: null, level, alive: true }
      make(level, l); this.loops.set(key, l)
    }
    l.alive = true
    const t = this.ctx!.currentTime
    l.spot.pan.positionX.setTargetAtTime(p.x, t, 0.03); l.spot.pan.positionY.setTargetAtTime(p.y, t, 0.03); l.spot.pan.positionZ.setTargetAtTime(p.z, t, 0.03)
    return l
  }

  private stopLoop(key: string): void {
    const l = this.loops.get(key)
    if (!l || !this.ctx) return
    this.loops.delete(key)
    const t = this.ctx.currentTime
    l.level.gain.cancelScheduledValues(t); l.level.gain.setTargetAtTime(0, t, 0.06)
    l.nodes.forEach((n) => n.stop(t + 0.4)); setTimeout(() => { l.spot.pan.disconnect(); l.spot.gain.disconnect() }, 600)
  }

  // ---------------------------------------------------------------- per frame

  update(g: Game, dt: number, cam: { pos: V; fwd: V; up: V }, exposure: number): void {
    if (!this.ctx || !this.out) return
    this.game = g; this.cam = { ...cam.pos }
    const ctx = this.ctx, t = ctx.currentTime, L = ctx.listener, p = g.player
    if (L.positionX) {
      L.positionX.value = cam.pos.x; L.positionY.value = cam.pos.y; L.positionZ.value = cam.pos.z
      L.forwardX.value = cam.fwd.x; L.forwardY.value = cam.fwd.y; L.forwardZ.value = cam.fwd.z; L.upX.value = cam.up.x; L.upY.value = cam.up.y; L.upZ.value = cam.up.z
    } else { L.setPosition(cam.pos.x, cam.pos.y, cam.pos.z); L.setOrientation(cam.fwd.x, cam.fwd.y, cam.fwd.z, cam.up.x, cam.up.y, cam.up.z) }
    this.expo += (exposure - this.expo) * Math.min(1, dt * 2.4)
    const ex = this.expo, wet = cam.pos.y < g.water, gust = 0.7 + 0.3 * Math.sin(g.time * 0.37) + 0.25 * Math.sin(g.time * 0.91 + 1)
    const set = (a: AudioParam, v: number, k = 0.15): void => { a.setTargetAtTime(v, t, k) }
    set(this.out.under.frequency, wet ? 420 : 20000, 0.05)
    set(this.out.hallG.gain, 0.55 * (1 - ex)); set(this.out.openG.gain, 0.4 * ex)
    set(this.wind.gain.gain, (0.05 + ex * 0.42) * gust); set(this.wind.f.frequency, 260 + ex * 330 * gust)
    set(this.rain.gain.gain, g.area === 0 ? 0.012 : 0.03 + ex * 0.115); set(this.rain.f.frequency, 420 + ex * 6200)
    const wh = Math.max(0, 1 - Math.abs(cam.pos.y - g.water) / 7)
    set(this.slosh.gain, wh * (0.32 + 0.22 * Math.sin(g.time * 1.3) + Math.min(0.5, p.wade * 0.4)))
    const c = g.circuits[g.playerCircuit]
    set(this.hum.gain, (c?.main ?? 0) * (1 - ex) * 0.55)
    if (this.pausedV) return

    // Occasional groans of stressed steel and drips.
    this.t.creak -= dt
    if (this.t.creak <= 0) {
      this.t.creak = Math.max(3, 14 - g.water * 0.5) * (0.5 + Math.random())
      const o = this.at({ x: cam.pos.x + (Math.random() - 0.5) * 40, y: cam.pos.y + (Math.random() - 0.3) * 10, z: cam.pos.z + (Math.random() - 0.5) * 40 }, 4, 9, 1)
      if (o) { const f = 46 + Math.random() * 60; this.s.tone(o, { f0: f, f1: f * (0.6 + Math.random() * 0.7), dur: 1.6 + Math.random() * 1.8, gain: 0.34, type: 'sawtooth', attack: 0.4, lp: 420, fm: { f: 7 + Math.random() * 12, depth: f * 0.22 } }); this.s.metal(o, f * 3.1, 1.8, 0.05, 0.4) }
    }
    this.t.drip -= dt
    if (this.t.drip <= 0) {
      this.t.drip = 0.5 + Math.random() * 1.6
      if (ex < 0.4 && !wet) { const o = this.at({ x: cam.pos.x + (Math.random() - 0.5) * 14, y: cam.pos.y - 1, z: cam.pos.z + (Math.random() - 0.5) * 14 }, 0.4, 1.6, 0.9); if (o) this.s.tone(o, { f0: 900 + Math.random() * 900, f1: 2200 + Math.random() * 900, dur: 0.05, gain: 0.14 }) }
    }
    // Heartbeat when badly hurt; bubbles when out of air.
    this.t.heart -= dt
    if (p.hp > 0 && p.hp < 35 && this.t.heart <= 0) { this.t.heart = 0.62 + p.hp / 90; for (const k of [0, 0.16]) this.s.tone(this.out.local, { t: k, f0: 62, f1: 38, dur: 0.16, gain: 0.5 }) }
    if (p.sliding && (this.t.slide -= dt) <= 0) { this.t.slide = 0.09; this.s.burst(this.out.local, { kind: 'pink', dur: 0.16, gain: 0.17, filter: 'bandpass', f0: 1500, f1: 700, q: 0.8 }) }

    this.sources(g, dt)
    this.t.sense -= dt
    if (this.t.sense <= 0) { this.t.sense = 0.22; for (const l of this.loops.values()) this.muffle(l.spot, { x: l.spot.pan.positionX.value, y: l.spot.pan.positionY.value, z: l.spot.pan.positionZ.value }) }

    let heat = 0
    for (const e of g.enemies) if (e.state === 'combat' || e.state === 'call') heat += e.kind === 'drone' ? 0.22 : 0.34
    const boss = g.area === 3 && g.boss.state !== 'sleep' && g.boss.state !== 'dead'
    this.music?.update(g.dead > 0 || g.finished ? 0 : Math.min(1, (boss ? 0.7 : 0) + heat + (g.hold.on && !g.hold.landed ? 0.55 : 0) + (g.cycle ? 0.4 : 0)), g.progress, dt)
  }

  /** Continuous emitters: drone rotors, steam, flares, crane motor, rescue aircraft. */
  private sources(g: Game, dt: number): void {
    for (const l of this.loops.values()) l.alive = false
    const ctx = this.ctx!, t = ctx.currentTime, c = this.cam, near = (q: V, r: number): boolean => Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) < r
    const osc = (l: Loop, out: AudioNode, type: OscillatorType, f: number, v: number): OscillatorNode => { const o = ctx.createOscillator(), k = ctx.createGain(); o.type = type; o.frequency.value = f; k.gain.value = v; o.connect(k).connect(out); o.start(); l.nodes.push(o); return o }
    const hiss = (l: Loop, out: AudioNode, kind: 'white' | 'pink' | 'brown' | 'crackle', type: BiquadFilterType, f: number, q: number, v: number): void => { const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), k = ctx.createGain(); s.buffer = this.s.noise[kind]; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; k.gain.value = v; s.connect(b).connect(k).connect(out); s.start(0, Math.random()); l.nodes.push(s) }

    const drones = g.enemies.filter((e) => e.kind === 'drone' && near(e.pos, 24)).sort((a, b) => dist2(a, c) - dist2(b, c)).slice(0, 4)
    for (const e of drones) {
      const l = this.loop(`d${e.id}`, e.pos, (o, k) => { const a = osc(k, o, 'sawtooth', 148, 0.075); osc(k, o, 'square', 299, 0.02); hiss(k, o, 'pink', 'bandpass', 1500, 1.3, 0.12); k.pitch = a.frequency }, 1.7)
      const v = Math.hypot(e.vel.x, e.vel.y, e.vel.z)
      l.level.gain.setTargetAtTime(e.state === 'idle' ? 0.5 : 0.95, t, 0.1); l.pitch?.setTargetAtTime(130 + v * 11 + (e.fire === 'tell' ? 90 : 0), t, 0.06)
    }
    for (const e of g.enemies) if (e.kind !== 'drone' && near(e.pos, 20)) this.boots(e)
    g.level.vents.forEach((v, i) => { if (near(v.pos, 17) && g.ventOn(i)) { const l = this.loop(`v${i}`, v.pos, (o, k) => { hiss(k, o, 'white', 'highpass', 2400, 0.5, 0.4); hiss(k, o, 'pink', 'bandpass', 900, 1, 0.4) }, 1.8); l.level.gain.setTargetAtTime(0.75, t, 0.03) } })
    for (const f of g.flares.slice(0, 3)) { const l = this.loop(`f${f.id}`, f.pos, (o, k) => { hiss(k, o, 'white', 'bandpass', 3600, 0.8, 0.22); hiss(k, o, 'crackle', 'highpass', 900, 0.4, 0.8) }, 1.6); l.level.gain.setTargetAtTime(Math.min(1, f.life / 2) * 0.7, t, 0.05) }
    if (g.cycle) {
      const q = g.world.boxes[g.level.gates.find((k) => k.id === g.cycle!.id)!.box], l = this.loop('door', { x: (q.min.x + q.max.x) / 2, y: q.min.y + 1.5, z: (q.min.z + q.max.z) / 2 }, (o, k) => { osc(k, o, 'sawtooth', 41, 0.2); osc(k, o, 'square', 62, 0.06); hiss(k, o, 'crackle', 'bandpass', 700, 1, 0.9) }, 5)
      // Warning horn over the motor, once a second.
      l.level.gain.setTargetAtTime(0.45 + (g.cycle.t % 1 > 0.6 ? 0.25 : 0), t, 0.04)
    }
    const b = g.boss
    if (g.area === 3 && b.state !== 'sleep' && b.state !== 'dead') { const l = this.loop('boss', b.pos, (o, k) => { const a = osc(k, o, 'sawtooth', 48, 0.3); osc(k, o, 'square', 24.5, 0.2); hiss(k, o, 'brown', 'lowpass', 300, 0.7, 0.7); k.pitch = a.frequency }, 6); l.level.gain.setTargetAtTime(b.state === 'stall' ? 0.3 : 0.55, t, 0.1); l.pitch?.setTargetAtTime(b.state === 'falling' ? 22 : 44 + Math.abs(b.slewV) * 60, t, 0.1) }
    if (g.hold.on && g.hold.t > HOLD_TIME - 26) {
      const k = g.hold.landed ? 1 : Math.min(1, (g.hold.t - HOLD_TIME + 26) / 26), P = g.level.pad, e = 1 - (1 - k) ** 2
      const l = this.loop('heli', { x: P.x - (1 - e) * 95, y: P.y + 3 + (1 - e) * 26, z: P.z - (1 - e) * 60 }, (o, q) => {
        // Blade slap: brown noise chopped at the blade-pass rate.
        const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), am = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain()
        s.buffer = this.s.noise.brown; s.loop = true; f.type = 'lowpass'; f.frequency.value = 420; am.gain.value = 0.7; lfo.type = 'sawtooth'; lfo.frequency.value = 17; lg.gain.value = 0.8; lfo.connect(lg).connect(am.gain); s.connect(f).connect(am).connect(o); s.start(); lfo.start(); q.nodes.push(s, lfo)
        osc(q, o, 'sawtooth', 410, 0.022); hiss(q, o, 'white', 'bandpass', 2600, 1.2, 0.05)
      }, 9)
      l.level.gain.setTargetAtTime(1.5, t, 0.2)
    }
    for (const [k, l] of [...this.loops]) if (!l.alive) this.stopLoop(k)
    void dt
  }

  private boots(e: Enemy): void {
    const was = this.steps.get(e.id) ?? e.stepCount
    if (e.stepCount !== was) {
      const o = this.at(e.pos, 0.35, e.kind === 'breacher' ? 2.4 : 1.7, 0.4)
      if (o) { this.s.tone(o, { f0: e.kind === 'breacher' ? 74 : 98, f1: 46, dur: 0.1, gain: 0.5 }); this.s.burst(o, { dur: 0.07, gain: 0.2, filter: 'bandpass', f0: 1300, f1: 500 }); if (Math.random() < 0.4) this.s.metal(o, 640 + Math.random() * 300, 0.16, 0.035) }
    }
    this.steps.set(e.id, e.stepCount)
  }

  // ---------------------------------------------------------------- events

  thunder(dist: number, dir: V): void {
    if (!this.ctx) return
    // Sound lags the flash; compressed so near strikes land within a second.
    const wait = Math.min(3.5, dist / 170), near = Math.max(0.15, 1 - dist / 420), ind = 0.35 + this.expo * 0.65
    setTimeout(() => {
      if (this.pausedV) return
      const o = this.at(dir, 6, 70, 1); if (!o) return
      if (near > 0.45) this.s.burst(o, { dur: 0.32, gain: 1.2 * near * ind, filter: 'highpass', f0: 900, f1: 300 })
      this.s.burst(o, { kind: 'brown', dur: 3.6, gain: 2.6 * near * ind, f0: 900 * near + 140, f1: 60, attack: 0.03 })
      for (let i = 0; i < 4; i++) this.s.burst(o, { t: 0.2 + Math.random() * 1.6, kind: 'brown', dur: 0.8 + Math.random(), gain: 1.4 * near * ind, f0: 300, f1: 60, attack: 0.08 })
    }, wait * 1000)
  }

  ui(kind: 'move' | 'ok' | 'back'): void {
    if (!this.ctx) return
    const o = this.out.master
    if (kind === 'move') this.s.tone(o, { f0: 520, f1: 460, dur: 0.04, gain: 0.09, type: 'triangle' })
    else { this.s.metal(o, kind === 'ok' ? 620 : 400, 0.24, 0.12); this.s.burst(o, { dur: 0.03, gain: 0.14, filter: 'highpass', f0: 1800 }) }
  }

  handle(ev: GameEvent[], g: Game): void {
    if (!this.ctx) return
    this.game = g
    const { s } = this, me = this.out.local
    for (const e of ev) switch (e.t) {
      case 'shot': this.shot(e.weapon); break
      case 'dry': s.burst(me, { dur: 0.02, gain: 0.3, filter: 'highpass', f0: 2600 }); s.tone(me, { f0: 900, f1: 500, dur: 0.03, gain: 0.14, type: 'square' }); break
      case 'charge': if (e.on) this.startCharge(); else this.stopCharge(); break
      case 'reload': this.reload(e.weapon, e.phase, e.empty); break
      case 'switch': s.burst(me, { dur: 0.09, gain: 0.14, filter: 'bandpass', f0: 900, f1: 2200, attack: 0.03 }); s.metal(me, 760, 0.1, 0.06, 0.1); break
      case 'impact': this.impact(e.weapon, e.mat, e.pos); break
      case 'hit': {
        // Confirmation ticks play dry in the centre so they cut through.
        if (e.kill) { s.tone(me, { f0: 1250, f1: 620, dur: 0.12, gain: 0.26, type: 'triangle' }); s.tone(me, { t: 0.05, f0: 1880, dur: 0.12, gain: 0.13 }) } else if (e.crit) { s.tone(me, { f0: 2350, dur: 0.07, gain: 0.2, type: 'triangle' }); s.tone(me, { f0: 3520, dur: 0.05, gain: 0.08 }) } else s.tone(me, { f0: 1500, f1: 1150, dur: 0.035, gain: 0.17, type: 'triangle' })
        break
      }
      case 'melee': s.burst(me, { dur: 0.16, gain: e.hit ? 0.5 : 0.2, filter: 'bandpass', f0: 500, f1: 1700, attack: 0.05 }); if (e.hit) { s.metal(me, 290, 0.5, 0.3); s.tone(me, { f0: 120, f1: 48, dur: 0.16, gain: 0.7 }) } break
      case 'step': this.step(e.speed, e.mat, e.wet); break
      case 'jump': s.burst(me, { kind: 'pink', dur: 0.12, gain: 0.14, filter: 'bandpass', f0: 700, f1: 1100, attack: 0.02 }); break
      case 'land': s.tone(me, { f0: 90, f1: 40, dur: 0.16, gain: Math.min(0.8, 0.1 + e.speed * 0.06) }); s.burst(me, { dur: 0.12, gain: Math.min(0.4, e.speed * 0.04), filter: 'lowpass', f0: 1500, f1: 300 }); break
      case 'slide': s.burst(me, { kind: 'pink', dur: 0.4, gain: 0.3, filter: 'bandpass', f0: 2100, f1: 800, attack: 0.02 }); break
      case 'splash': { const o = this.at(e.pos, 0.8, 2 + e.size * 2, 0.5); if (o) { s.burst(o, { dur: 0.3 + e.size * 0.3, gain: 0.25 + e.size * 0.6, filter: 'bandpass', f0: 1700, f1: 480, q: 0.6, attack: 0.008 }); s.tone(o, { f0: 260, f1: 640, dur: 0.1, gain: 0.16 }) } break }
      case 'hurt': this.hurt(e.kind, e.dmg); break
      case 'death': s.tone(me, { f0: 180, f1: 32, dur: 1.5, gain: 0.7, type: 'sawtooth', lp: 500 }); s.burst(me, { kind: 'brown', dur: 1.6, gain: 1, f0: 700, f1: 60 }); break
      case 'respawn': s.tone(me, { f0: 90, f1: 440, dur: 0.6, gain: 0.2, type: 'triangle', attack: 0.2 }); break
      case 'enemyTell': this.tell(e.id, e.kind, e.time, g); break
      case 'enemyShot': this.enemyShot(e.kind, e.pos); break
      case 'enemyAlert': { const q = g.enemies.find((k) => k.id === e.id); if (q) this.voice(q.pos, q.kind, e.why === 'heard' ? 'huh' : 'contact') ; break }
      case 'enemyCall': { const q = g.enemies.find((k) => k.id === e.id); if (q && (e.on || e.done)) this.radio(q.pos, e.done ? 3 : 7); break }
      case 'enemyDeath': { const o = this.at(e.pos, 1.6, 3); if (!o) break; if (e.kind === 'drone') { s.tone(o, { f0: 700, f1: 60, dur: 0.7, gain: 0.4, type: 'sawtooth', fm: { f: 33, depth: 120 } }); s.burst(o, { dur: 0.4, gain: 0.7, f0: 4000, f1: 200 }) } else { s.tone(o, { f0: 240, f1: 70, dur: 0.5, gain: 0.35, type: 'square', lp: 900, fm: { f: 21, depth: 40 } }); s.tone(o, { t: 0.42, f0: 70, f1: 40, dur: 0.2, gain: 0.9 }); s.metal(o, 330, 0.5, 0.2, 0.44) } break }
      case 'explosion': this.explosion(e.pos, e.size); break
      case 'arc': { const q = e.pts[e.pts.length - 1], o = this.at(q, 0.5); if (o) { s.burst(o, { kind: 'crackle', dur: 0.35, gain: 2, filter: 'highpass', f0: 700 }); s.tone(o, { f0: 1700, f1: 180, dur: 0.2, gain: 0.2, type: 'sawtooth', fm: { f: 97, depth: 500 } }) } break }
      case 'break': { const o = this.at(e.pos, 1.8, 4, 0.6); if (!o) break; if (e.glass) { s.burst(o, { dur: 0.22, gain: 0.8, filter: 'highpass', f0: 2600 }); for (let i = 0; i < 16; i++) s.tone(o, { t: 0.02 + Math.random() ** 2 * 1.1, f0: 2200 + Math.random() * 4800, dur: 0.05 + Math.random() * 0.14, gain: 0.09 }) } else { s.metal(o, 240, 0.7, 0.4); s.burst(o, { dur: 0.2, gain: 0.5, filter: 'bandpass', f0: 1400, f1: 400 }) } break }
      case 'cycle': { const b = g.world.boxes[e.box], o = this.at({ x: (b.min.x + b.max.x) / 2, y: b.min.y + 2, z: (b.min.z + b.max.z) / 2 }, 3, 12, 1); if (o) for (let i = 0; i < 4; i++) { s.tone(o, { t: i * 0.6, f0: 392, f1: 311, dur: 0.5, gain: 0.5, type: 'square', lp: 1500, attack: 0.03 }) } break }
      case 'gate': { const b = g.world.boxes[e.box], p = { x: (b.min.x + b.max.x) / 2, y: b.min.y + 1, z: (b.min.z + b.max.z) / 2 }, o = this.at(p, 3, 6, 0.9); if (!o) break; if (e.open) { s.tone(o, { f0: 60, f1: 92, dur: 1.5, gain: 0.5, type: 'sawtooth', lp: 500, attack: 0.1, fm: { f: 27, depth: 16 } }); s.burst(o, { kind: 'pink', dur: 1.5, gain: 0.3, filter: 'bandpass', f0: 700, attack: 0.1 }); s.metal(o, 170, 1, 0.4, 1.45) } else { s.tone(o, { f0: 88, f1: 34, dur: 0.6, gain: 1.3 }); s.metal(o, 118, 2.2, 0.7); s.burst(o, { dur: 0.3, gain: 0.8, f0: 2400, f1: 200 }) } break }
      case 'interact': { const o = this.at(e.pos, 1.4, 3); if (!o) break; if (e.id === 'fob') { s.tone(o, { f0: 880, dur: 0.09, gain: 0.25 }); s.tone(o, { t: 0.1, f0: 1320, dur: 0.16, gain: 0.25 }) } else { s.tone(o, { f0: 300, f1: 520, dur: 0.5, gain: 0.25, type: 'sawtooth', lp: 1400, fm: { f: 13, depth: 60 } }); s.burst(o, { t: 0.35, kind: 'white', dur: 0.8, gain: 0.35, filter: 'highpass', f0: 1800 }) } break }
      case 'pickup': { const w = e.kind === 'scatter' || e.kind === 'arc'; for (const [i, f] of (w ? [330, 440, 660] : e.kind === 'health' ? [520, 780] : [440, 590]).entries()) s.tone(me, { t: i * 0.07, f0: f, dur: 0.14, gain: 0.16, type: 'triangle' }); s.burst(me, { dur: 0.06, gain: 0.2, filter: 'highpass', f0: 1500 }); if (w) s.metal(me, 420, 0.3, 0.2, 0.12); break }
      case 'power': s.tone(me, { f0: 210, f1: 28, dur: 1.7, gain: 0.5, type: 'sawtooth', lp: 700 }); s.burst(me, { dur: 0.12, gain: 0.6, filter: 'bandpass', f0: 1200, f1: 300 }); break
      case 'area': s.tone(me, { f0: 110, dur: 1.6, gain: 0.25, type: 'triangle', attack: 0.05 }); s.tone(me, { t: 0.12, f0: 164.8, dur: 1.6, gain: 0.18, type: 'triangle', attack: 0.05 }); break
      case 'objective': s.tone(me, { t: 0.05, f0: 660, dur: 0.12, gain: 0.09 }); s.tone(me, { t: 0.18, f0: 880, dur: 0.2, gain: 0.09 }); break
      case 'say': for (let i = 0; i < Math.min(26, e.text.length / 2.6); i++) this.syllable(me, 0.12 + i * 0.105 + Math.random() * 0.03, 118 + Math.random() * 34, 0.1); s.burst(me, { dur: 0.09, gain: 0.12, filter: 'bandpass', f0: 2100 }); break
      case 'style': if (e.tag !== 'KILL') s.tone(me, { t: 0.06, f0: 500 * e.mult, dur: 0.09, gain: 0.06, type: 'triangle' }); break
      case 'boss': this.boss(e.what, e.pos); break
      case 'cargoFall': { const o = this.at(e.pos, 1.4, 6); if (o) { s.metal(o, 900, 0.5, 0.5); s.burst(o, { dur: 0.2, gain: 0.8, filter: 'highpass', f0: 1400 }); s.tone(o, { t: 0.1, f0: 900, f1: 260, dur: 0.6, gain: 0.2 }) } break }
      case 'finish': this.stopCharge(); for (const [i, f] of (e.won ? [220, 277, 330, 440, 554] : [220, 208, 175, 131]).entries()) s.tone(this.out.mus, { t: i * 0.16, f0: f, dur: 2.4, gain: 0.3, type: 'triangle', attack: 0.02 }); break
    }
  }

  private shot(w: WeaponId): void {
    const { s } = this, o = this.out.local
    this.stopCharge()
    if (w === 'rivet') {
      // Pneumatic hammer: thump, air crack, bolt ring.
      s.tone(o, { f0: 190, f1: 46, dur: 0.11, gain: 0.95 }); s.burst(o, { dur: 0.085, gain: 0.85, filter: 'lowpass', f0: 7500, f1: 700 }); s.burst(o, { dur: 0.02, gain: 0.6, filter: 'highpass', f0: 3200 })
      s.metal(o, 1180 + Math.random() * 90, 0.13, 0.09, 0.012); s.burst(o, { t: 0.05, dur: 0.12, gain: 0.12, filter: 'highpass', f0: 3800, attack: 0.02 })
    } else if (w === 'scatter') {
      s.tone(o, { f0: 130, f1: 30, dur: 0.34, gain: 1.35 }); s.burst(o, { dur: 0.42, gain: 1.25, f0: 5200, f1: 160 }); s.burst(o, { kind: 'brown', dur: 0.5, gain: 1.3, f0: 800, f1: 80 }); s.burst(o, { dur: 0.03, gain: 0.8, filter: 'highpass', f0: 2500 })
      for (const [t, f] of [[0.36, 900], [0.5, 1250]]) { s.burst(o, { t, dur: 0.05, gain: 0.34, filter: 'bandpass', f0: f, q: 1.4 }); s.metal(o, f * 0.6, 0.1, 0.1, t) }
    } else if (w === 'arc') {
      s.tone(o, { f0: 2300, f1: 70, dur: 0.34, gain: 0.5, type: 'sawtooth', fm: { f: 143, depth: 900 } }); s.tone(o, { f0: 88, f1: 34, dur: 0.4, gain: 1.1 }); s.burst(o, { dur: 0.1, gain: 0.9, filter: 'highpass', f0: 2200 }); s.burst(o, { kind: 'crackle', dur: 0.6, gain: 1.6, filter: 'highpass', f0: 900 })
      s.tone(o, { t: 0.2, f0: 420, f1: 160, dur: 0.7, gain: 0.08, type: 'square', lp: 1500 })
    } else { s.tone(o, { f0: 260, f1: 70, dur: 0.18, gain: 0.8 }); s.burst(o, { dur: 0.7, gain: 0.55, filter: 'bandpass', f0: 1100, f1: 3600, q: 0.6, attack: 0.01 }) }
  }

  private startCharge(): void {
    this.stopCharge()
    const c = this.ctx!, t = c.currentTime, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter()
    o.type = 'sawtooth'; o2.type = 'square'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(980, t + 0.42); o2.frequency.setValueAtTime(71, t); o2.frequency.exponentialRampToValueAtTime(492, t + 0.42)
    f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(3400, t + 0.42)
    g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.34, t + 0.4)
    o.connect(f); o2.connect(f); f.connect(g).connect(this.out.local); o.start(); o2.start(); this.charge = { o, o2, g }
  }
  private stopCharge(): void { const c = this.charge; if (!c || !this.ctx) return; const t = this.ctx.currentTime; c.g.gain.cancelScheduledValues(t); c.g.gain.setTargetAtTime(0, t, 0.02); c.o.stop(t + 0.15); c.o2.stop(t + 0.15); this.charge = null }

  private reload(w: WeaponId, phase: 'start' | 'shell' | 'end', empty: boolean): void {
    const { s } = this, o = this.out.local
    const clack = (t: number, f: number, g = 0.3): void => { s.burst(o, { t, dur: 0.035, gain: g, filter: 'bandpass', f0: f * 2.2, q: 1.2 }); s.metal(o, f, 0.09, g * 0.32, t) }
    if (w === 'scatter') { if (phase === 'shell') { clack(0, 520, 0.36); clack(0.06, 760, 0.18) } else if (phase === 'end' && empty) { clack(0.02, 440, 0.4); clack(0.16, 620, 0.4) } return }
    if (phase === 'end') { clack(0, w === 'arc' ? 380 : 820, 0.34); return }
    if (phase !== 'start') return
    if (w === 'rivet') { clack(0.06, 560); s.burst(o, { t: 0.12, dur: 0.24, gain: 0.2, filter: 'highpass', f0: 3000 }); clack(0.62, 700, 0.4); if (empty) clack(1.05, 960, 0.42) } else if (w === 'arc') { clack(0.1, 300, 0.4); s.tone(o, { t: 0.2, f0: 600, f1: 120, dur: 0.5, gain: 0.12, type: 'sawtooth', lp: 1600 }); clack(1.0, 420, 0.44); s.tone(o, { t: 1.15, f0: 180, f1: 760, dur: 0.5, gain: 0.12, type: 'triangle' }) } else { clack(0.12, 640); clack(0.6, 500, 0.4) }
  }

  private impact(w: string, mat: string, p: V): void {
    const o = this.at(p, 0.9, w === 'scatter' ? 1.5 : 2.4, 0.5)
    if (!o) return
    const { s } = this, k = w === 'scatter' ? 0.4 : 1
    if (mat === 'flesh') { s.tone(o, { f0: 190, f1: 70, dur: 0.09, gain: 0.7 * k }); s.burst(o, { dur: 0.06, gain: 0.5 * k, filter: 'lowpass', f0: 1800, f1: 400 }) } else if (mat === 'armour') { s.metal(o, 880 + Math.random() * 300, 0.22, 0.42 * k); s.burst(o, { dur: 0.05, gain: 0.5 * k, filter: 'highpass', f0: 2200 }) } else if (mat === 'crate' || mat === 'fabric' || mat === 'tile') { s.tone(o, { f0: 210, f1: 90, dur: 0.07, gain: 0.5 * k }); s.burst(o, { dur: 0.09, gain: 0.5 * k, filter: 'bandpass', f0: 1500, f1: 500 }) } else { s.metal(o, 520 + Math.random() * 520, 0.35 + Math.random() * 0.3, 0.3 * k); s.burst(o, { dur: 0.05, gain: 0.55 * k, filter: 'highpass', f0: 1800 }); if (w === 'rivet' && Math.random() < 0.3) s.tone(o, { f0: 2700, f1: 900, dur: 0.24, gain: 0.12, curve: 'lin' }) }
    if (w === 'arc') { s.burst(o, { kind: 'crackle', dur: 0.7, gain: 2.2, filter: 'highpass', f0: 800 }); s.tone(o, { f0: 1100, f1: 90, dur: 0.24, gain: 0.35, type: 'sawtooth', fm: { f: 71, depth: 400 } }) }
    if (w === 'bolt') s.burst(o, { dur: 0.16, gain: 0.35, filter: 'highpass', f0: 3000, f1: 1200 })
  }

  private step(speed: number, mat: string, wet: boolean): void {
    const { s } = this, o = this.out.local, v = Math.min(1, 0.35 + speed / 11)
    if (wet) { s.burst(o, { kind: 'pink', dur: 0.2, gain: 0.34 * v, filter: 'bandpass', f0: 700 + Math.random() * 300, f1: 1700, q: 0.7, attack: 0.02 }); return }
    s.tone(o, { f0: 104 + Math.random() * 16, f1: 52, dur: 0.075, gain: 0.3 * v })
    if (mat === 'grate' || mat === 'tread' || mat === 'deck' || mat === 'pad') { s.metal(o, (mat === 'grate' ? 520 : 300) + Math.random() * 80, mat === 'grate' ? 0.16 : 0.09, 0.055 * v); s.burst(o, { dur: 0.045, gain: 0.16 * v, filter: 'bandpass', f0: 2100, f1: 900 }) } else s.burst(o, { dur: 0.05, gain: 0.15 * v, filter: 'bandpass', f0: 1100, f1: 500 })
  }

  private hurt(kind: string, dmg: number): void {
    const { s } = this, o = this.out.local, k = Math.min(1, 0.4 + dmg / 30)
    s.tone(o, { f0: 150, f1: 58, dur: 0.17, gain: 0.8 * k }); s.burst(o, { dur: 0.09, gain: 0.5 * k, f0: 2200, f1: 300 })
    if (kind === 'shock') s.burst(o, { kind: 'crackle', dur: 0.4, gain: 1.8, filter: 'highpass', f0: 800 })
    if (kind === 'steam') s.burst(o, { dur: 0.3, gain: 0.3, filter: 'highpass', f0: 2600 })
    if (kind === 'drown' && Math.random() < 0.08) for (let i = 0; i < 4; i++) s.tone(o, { t: i * 0.05, f0: 300 + Math.random() * 300, f1: 700, dur: 0.06, gain: 0.2 })
  }

  /** Rising whine that ends exactly when the shot leaves; pitch tells the kinds apart. */
  private tell(id: number, kind: string, time: number, g: Game): void {
    const p = kind === 'boss' ? g.boss.pos : g.enemies.find((e) => e.id === id)?.pos
    const o = p && this.at(p, time + 0.3, kind === 'boss' ? 9 : 4.5, 0.2)
    if (!o) return
    const f = kind === 'drone' ? 900 : kind === 'guard' ? 520 : kind === 'breacher' ? 240 : 150
    this.s.tone(o, { f0: f, f1: f * 2.6, dur: time, gain: 0.34, type: 'sawtooth', attack: time * 0.7, lp: 5200 })
    for (let i = 0; i < 4; i++) this.s.tone(o, { t: time * (1 - 0.62 ** i), f0: f * 2, dur: 0.045, gain: 0.3, type: 'square', lp: 4200 })
  }

  private enemyShot(kind: string, p: V): void {
    const o = this.at(p, 0.7, kind === 'boss' ? 9 : 4.5, 0.6)
    if (!o) return
    const { s } = this
    if (kind === 'drone') { s.tone(o, { f0: 1500, f1: 210, dur: 0.11, gain: 0.5, type: 'sawtooth' }); s.burst(o, { dur: 0.05, gain: 0.4, filter: 'highpass', f0: 2000 }) } else if (kind === 'guard') { s.tone(o, { f0: 170, f1: 50, dur: 0.12, gain: 0.9 }); s.burst(o, { dur: 0.13, gain: 0.8, f0: 5200, f1: 320 }) } else { s.tone(o, { f0: 110, f1: 32, dur: 0.24, gain: 1.2 }); s.burst(o, { dur: 0.26, gain: 1, f0: 4000, f1: 180 }) }
  }

  /** Formant-filtered buzz: a helmet speaker talking, without words. */
  private syllable(o: AudioNode, t: number, f: number, gain: number): void {
    const c = this.ctx!, at = c.currentTime + t, src = c.createOscillator(), g = c.createGain(), a = c.createBiquadFilter(), b = c.createBiquadFilter()
    src.type = 'sawtooth'; src.frequency.setValueAtTime(f, at); src.frequency.linearRampToValueAtTime(f * (0.86 + Math.random() * 0.3), at + 0.1)
    a.type = b.type = 'bandpass'; a.frequency.value = 420 + Math.random() * 480; b.frequency.value = 1100 + Math.random() * 1200; a.Q.value = 5; b.Q.value = 7
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(gain * 5, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.11)
    src.connect(a).connect(g); src.connect(b).connect(g); g.connect(o); src.start(at); src.stop(at + 0.14)
  }
  private voice(p: V, kind: string, what: 'huh' | 'contact'): void {
    const o = this.at(p, 1, 4, 0.4); if (!o) return
    if (kind === 'drone') { for (const [i, f] of (what === 'huh' ? [700, 940] : [1200, 900, 1500]).entries()) this.s.tone(o, { t: i * 0.09, f0: f, dur: 0.07, gain: 0.3, type: 'square', lp: 4000 }); return }
    const n = what === 'huh' ? 2 : 4, f = kind === 'breacher' ? 78 : 122
    for (let i = 0; i < n; i++) this.syllable(o, i * 0.11, f * (what === 'huh' ? 1 + i * 0.25 : 1.35 - i * 0.08), 0.3)
  }
  private radio(p: V, n: number): void { const o = this.at(p, 2, 5, 0.3); if (!o) return; this.s.burst(o, { dur: 0.1, gain: 0.4, filter: 'bandpass', f0: 2300 }); for (let i = 0; i < n; i++) this.syllable(o, 0.15 + i * 0.12, 135 + Math.random() * 30, 0.3); for (const t of [0.05, 0.6, 1.15]) this.s.tone(o, { t, f0: 1150, dur: 0.2, gain: 0.13, type: 'square', lp: 3000 }) }

  private explosion(p: V, size: number): void {
    const o = this.at(p, 3.2, 7 * Math.sqrt(size) + 1, 1); if (!o) return
    const { s } = this, k = Math.min(1.6, 0.5 + size * 0.8)
    s.tone(o, { f0: 105, f1: 24, dur: 0.75 * Math.sqrt(size) + 0.15, gain: 1.9 * k }); s.burst(o, { dur: 0.09, gain: 1.4 * k, filter: 'highpass', f0: 1200 }); s.burst(o, { dur: 0.6 + size * 0.4, gain: 1.7 * k, f0: 3600, f1: 90 }); s.burst(o, { kind: 'brown', dur: 1.2 + size * 0.7, gain: 2.2 * k, f0: 700, f1: 55 })
    for (let i = 0; i < 7 * size; i++) s.metal(o, 380 + Math.random() * 900, 0.2, 0.09, 0.25 + Math.random() * 1.2)
  }

  private boss(what: string, p: V): void {
    const o = this.at(p, 3.2, 14, 1); if (!o) return
    const { s } = this
    if (what === 'wake') for (let i = 0; i < 3; i++) { s.tone(o, { t: i * 0.62, f0: 196, f1: 147, dur: 0.55, gain: 0.8, type: 'sawtooth', lp: 1300, attack: 0.03 }); s.tone(o, { t: i * 0.62, f0: 98, f1: 73, dur: 0.55, gain: 0.7, type: 'square', lp: 600 }) } else if (what === 'slam') { for (let i = 0; i < 6; i++) s.tone(o, { t: i * 0.2, f0: 620, dur: 0.1, gain: 0.5, type: 'square', lp: 2400 }); s.tone(o, { t: 0.7, f0: 900, f1: 220, dur: 0.75, gain: 0.35 }) } else if (what === 'drop') { s.tone(o, { f0: 90, f1: 26, dur: 0.8, gain: 2 }); s.metal(o, 96, 2.4, 1) } else if (what === 'stall') { s.tone(o, { f0: 130, f1: 24, dur: 1.8, gain: 1, type: 'sawtooth', lp: 700 }); s.burst(o, { t: 0.2, dur: 1.6, gain: 0.5, filter: 'highpass', f0: 1800 }) } else if (what === 'dead') { s.metal(o, 62, 4, 1.4); s.tone(o, { f0: 70, f1: 20, dur: 2.4, gain: 2 }) } else s.metal(o, 210, 1.4, 0.9)
  }
}
const dist2 = (e: Enemy, c: V): number => (e.pos.x - c.x) ** 2 + (e.pos.y - c.y) ** 2 + (e.pos.z - c.z) ** 2

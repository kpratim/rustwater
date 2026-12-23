/** Building blocks for synthesised sound: noise, envelopes, filtered bursts, struck metal, generated reverb. */
export interface V { x: number; y: number; z: number }
export type NoiseKind = 'white' | 'pink' | 'brown' | 'crackle'

export function noiseBuffer(ctx: BaseAudioContext, kind: NoiseKind, seconds: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0)
  let last = 0; const p = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1
    if (kind === 'white') d[i] = w
    else if (kind === 'pink') { p[0] = 0.997 * p[0] + 0.03 * w; p[1] = 0.963 * p[1] + 0.1 * w; p[2] = 0.57 * p[2] + 0.4 * w; d[i] = (p[0] + p[1] + p[2] + w * 0.1) * 0.75 }
    else if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.4 }
    else { last *= 0.82; if (Math.random() < 0.0016) last = (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.7); d[i] = last }
  }
  // Fold the tail into the head so loops are seamless.
  const f = Math.min(2000, n >> 2)
  for (let i = 0; i < f; i++) { const k = i / f; d[i] = d[i] * k + d[n - f + i] * (1 - k) }
  return b
}

/** Impulse response: early slaps plus a diffuse tail that darkens as it decays. */
export function impulse(ctx: BaseAudioContext, seconds: number, decay: number, bright: number, slaps: number[]): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let lp = 0
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate, k = bright * Math.exp(-t * 2.2)
      lp += (Math.random() * 2 - 1 - lp) * Math.max(0.03, k)
      d[i] = lp * Math.exp(-t * decay) * Math.min(1, t * 140)
    }
    slaps.forEach((s, j) => { const at = Math.floor((s + c * 0.0023) * ctx.sampleRate); for (let i = 0; i < 260 && at + i < n; i++) d[at + i] += (Math.random() * 2 - 1) * (1 - i / 260) * 0.55 / (j + 1.4) })
  }
  return b
}

export interface Burst { kind?: NoiseKind; t?: number; dur: number; gain: number; filter?: BiquadFilterType; f0: number; f1?: number; q?: number; attack?: number }
export interface Tone { t?: number; dur: number; gain: number; f0: number; f1?: number; type?: OscillatorType; attack?: number; curve?: 'exp' | 'lin'; detune?: number; fm?: { f: number; depth: number }; lp?: number }

export class Synth {
  readonly ctx: AudioContext
  readonly noise: Record<NoiseKind, AudioBuffer>
  constructor(ctx: AudioContext) {
    this.ctx = ctx
    this.noise = { white: noiseBuffer(ctx, 'white', 2), pink: noiseBuffer(ctx, 'pink', 4), brown: noiseBuffer(ctx, 'brown', 4), crackle: noiseBuffer(ctx, 'crackle', 3) }
  }

  private env(g: AudioParam, t: number, attack: number, dur: number, peak: number): void {
    g.setValueAtTime(0.0001, t); g.linearRampToValueAtTime(peak, t + attack); g.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.005, dur))
  }

  burst(out: AudioNode, b: Burst): void {
    const { ctx } = this, t = ctx.currentTime + (b.t ?? 0)
    const s = ctx.createBufferSource(); s.buffer = this.noise[b.kind ?? 'white']; s.loop = true
    const f = ctx.createBiquadFilter(); f.type = b.filter ?? 'lowpass'; f.Q.value = b.q ?? 0.7
    f.frequency.setValueAtTime(b.f0, t); if (b.f1) f.frequency.exponentialRampToValueAtTime(b.f1, t + b.dur)
    const g = ctx.createGain(); this.env(g.gain, t, b.attack ?? 0.001, b.dur, b.gain)
    s.connect(f).connect(g).connect(out)
    s.start(t, Math.random() * 1.5); s.stop(t + b.dur + 0.05)
  }

  tone(out: AudioNode, o: Tone): void {
    const { ctx } = this, t = ctx.currentTime + (o.t ?? 0)
    const s = ctx.createOscillator(); s.type = o.type ?? 'sine'; if (o.detune) s.detune.value = o.detune
    s.frequency.setValueAtTime(o.f0, t)
    if (o.f1) { if (o.curve === 'lin') s.frequency.linearRampToValueAtTime(o.f1, t + o.dur); else s.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur) }
    const g = ctx.createGain(); this.env(g.gain, t, o.attack ?? 0.002, o.dur, o.gain)
    if (o.fm) { const m = ctx.createOscillator(), mg = ctx.createGain(); m.frequency.value = o.fm.f; mg.gain.value = o.fm.depth; m.connect(mg).connect(s.frequency); m.start(t); m.stop(t + o.dur + 0.05) }
    if (o.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; s.connect(f).connect(g) } else s.connect(g)
    g.connect(out); s.start(t); s.stop(t + o.dur + 0.05)
  }

  /** Inharmonic partials of a struck plate or pipe. */
  metal(out: AudioNode, f: number, dur: number, gain: number, t = 0, partials = [1, 1.51, 2.27, 2.89, 3.94, 5.3]): void {
    partials.forEach((p, i) => this.tone(out, { t, f0: f * p * (0.99 + Math.random() * 0.02), dur: dur / (1 + i * 0.55), gain: gain / (1 + i * 0.8) }))
  }
}

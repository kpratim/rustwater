/** Generative score: a slow drone that grows a pulse, bass line and struck pipes as fights heat up. */
import type { Synth } from './synth.ts'

const ROOTS = [36.7, 41.2, 43.65, 38.9, 49]
const LINE = [0, 0, 12, 0, 3, 0, 10, 7, 0, 0, 12, 0, 5, 3, 0, -2]
const semi = (f: number, n: number): number => f * 2 ** (n / 12)

export class Score {
  private readonly s: Synth
  private readonly pad: GainNode; private readonly beat: GainNode; private readonly lp: BiquadFilterNode
  private readonly osc: OscillatorNode[] = []
  private next = 0; private n = 0; private heat = 0; private root = ROOTS[0]

  constructor(s: Synth, out: AudioNode) {
    this.s = s
    const c = s.ctx
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 240; this.lp.Q.value = 2
    this.pad = c.createGain(); this.pad.gain.value = 0.0; this.lp.connect(this.pad).connect(out)
    this.beat = c.createGain(); this.beat.gain.value = 0; this.beat.connect(out)
    for (const [n, d] of [[0, -6], [0, 7], [7, 3], [12, -4], [15, 5]]) { const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth'; o.detune.value = d + n * 100; o.frequency.value = this.root * 2; g.gain.value = 0.12; o.connect(g).connect(this.lp); o.start(); this.osc.push(o) }
  }

  update(target: number, area: number, dt: number): void {
    const c = this.s.ctx, t = c.currentTime
    this.heat += (target - this.heat) * Math.min(1, dt * (target > this.heat ? 1.6 : 0.28))
    const h = this.heat, root = ROOTS[Math.min(area, ROOTS.length - 1)]
    if (root !== this.root) { this.root = root; for (const o of this.osc) o.frequency.setTargetAtTime(root * 2, t, 1.2) }
    this.pad.gain.setTargetAtTime(0.32 + h * 0.2, t, 0.4)
    this.lp.frequency.setTargetAtTime(190 + 90 * Math.sin(t * 0.13) + h * 620, t, 0.3)
    this.beat.gain.setTargetAtTime(h < 0.06 ? 0 : 0.35 + h * 0.65, t, 0.3)
    const step = 60 / (104 + area * 5) / 4
    if (this.next < t) this.next = t + 0.05
    // Schedule a little ahead so frame hitches never disturb the rhythm.
    while (this.next < t + 0.14) { if (h > 0.05) this.tick(this.next - t, this.n, h); this.next += step; this.n++ }
  }

  private tick(t: number, n: number, h: number): void {
    const { s, beat: o } = this, k = n % 16
    if (k % 8 === 0 || (h > 0.6 && k === 6)) s.tone(o, { t, f0: 120, f1: 38, dur: 0.2, gain: 0.85 })
    if (h > 0.22 && k % 8 === 4) { s.burst(o, { t, dur: 0.16, gain: 0.3, filter: 'bandpass', f0: 1500, f1: 600 }); s.metal(o, 210, 0.3, 0.13, t) }
    if (h > 0.38 && k % 2 === 1) s.burst(o, { t, dur: 0.035, gain: 0.1 + (k % 4 === 3 ? 0.06 : 0), filter: 'highpass', f0: 6200 })
    if (h > 0.12 && (k % 2 === 0 || h > 0.7)) s.tone(o, { t, f0: semi(this.root * 2, LINE[k]), dur: 0.15, gain: 0.34, type: 'sawtooth', lp: 260 + h * 900 })
    if (h > 0.65 && k % 16 === 14) s.metal(o, semi(this.root * 16, LINE[(n >> 4) % 16]), 0.7, 0.12, t)
  }
}

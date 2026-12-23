/** Fixed-step driver: feeds input to the simulation, handles hit-stop, and hands events to renderer, audio and HUD. */
import { DT, type Game } from '../sim/game.ts'
import type { GameEvent, Input } from '../sim/types.ts'
import { type V3, copy } from '../sim/math.ts'
import { WEAPONS } from '../sim/weapons.ts'

export interface LoopHooks {
  look(dt: number): { yaw: number; pitch: number }
  sample(): Input
  events(ev: GameEvent[]): void
  draw(alpha: number, dt: number, raw: number, pending: { yaw: number; pitch: number }, dx: number, dy: number, prevEye: V3): void
}

export class Loop {
  game: Game
  paused = false
  /** Seconds of near-freeze left; sells the weight of a hit. */
  stop = 0
  hitStop = 1
  slowmo = 0
  private acc = 0
  private pend = { yaw: 0, pitch: 0 }
  private prevEye: V3
  private readonly hooks: LoopHooks

  constructor(game: Game, hooks: LoopHooks) { this.game = game; this.hooks = hooks; this.prevEye = copy(game.eye) }
  reset(g: Game): void { this.game = g; this.acc = 0; this.stop = 0; this.slowmo = 0; this.pend = { yaw: 0, pitch: 0 }; this.prevEye = copy(g.eye) }

  frame(real: number): void {
    const dt = Math.max(0, Math.min(real, 0.1)), g = this.game
    const l = this.hooks.look(dt)
    if (!this.paused && g.dead <= 0) { this.pend.yaw += l.yaw; this.pend.pitch += l.pitch }
    let scale = this.paused ? 0 : 1
    if (this.stop > 0) { this.stop -= dt; scale *= 0.04 }
    if (this.slowmo > 0) { this.slowmo -= dt; scale *= 0.35 }
    this.acc += dt * scale
    let n = 0
    while (this.acc >= DT && n < 6) {
      const i = this.hooks.sample()
      i.dyaw += this.pend.yaw; i.dpitch += this.pend.pitch
      this.pend.yaw = this.pend.pitch = 0
      this.prevEye = copy(g.eye)
      g.step(i)
      this.acc -= DT; n++
      const ev = g.events.splice(0)
      if (ev.length) { this.punch(ev); this.hooks.events(ev) }
      if (this.stop > 0) break
    }
    if (n === 6) this.acc = 0
    this.hooks.draw(Math.min(1, this.acc / DT), dt * Math.max(scale, this.stop > 0 ? 0.04 : 0), this.paused ? 0 : dt, this.pend, l.yaw, l.pitch, this.prevEye)
  }

  private punch(ev: GameEvent[]): void {
    const d = WEAPONS[this.game.arms.cur]
    let s = 0
    for (const e of ev) {
      if (e.t === 'hit') s = Math.max(s, e.kill ? d.stopKill : e.crit ? d.stop * 1.6 : d.stop)
      if (e.t === 'melee' && e.hit) s = Math.max(s, 0.07)
      if (e.t === 'explosion' && e.size >= 1) s = Math.max(s, 0.05)
      if (e.t === 'boss' && e.what === 'phase') this.slowmo = 0.55
      if (e.t === 'boss' && e.what === 'dead') this.slowmo = 1.1
    }
    this.stop = Math.max(this.stop, s * this.hitStop)
  }
}

import { describe, expect, it } from 'vitest'
import { couplingOpen, couplingPos } from '../src/sim/boss.ts'
import { dist } from '../src/sim/math.ts'
import type { Game } from '../src/sim/game.ts'
import type { GameEvent } from '../src/sim/types.ts'
import { lookAt, newGame, of, run } from './helpers.ts'

function shootCouplings(g: Game, seconds: number): GameEvent[] {
  const all: GameEvent[] = []
  for (let n = 0; n < seconds * 60 && g.boss.state !== 'dead'; n++) {
    g.player.hp = 100; g.enemies = []; g.arms.ammo.rivet = { mag: 14, reserve: 50 }; g.arms.cur = 'rivet'
    const open = [0, 1, 2].filter((i) => couplingOpen(g.boss, i)).sort((a, b) => dist(couplingPos(g.boss, a), g.eye) - dist(couplingPos(g.boss, b), g.eye))
    if (open.length) lookAt(g, couplingPos(g.boss, open[n % 240 < 120 ? 0 : open.length - 1]))
    all.push(...run(g, 1, { fire: n % 10 < 2 }))
  }
  return all
}

describe('Halyard, the crane boss', () => {
  it('wakes on arrival, warns before bursts and slams, and shutters the belly first', () => {
    const g = newGame({ startArea: 'crane' })
    g.enemies = []
    expect(couplingOpen(g.boss, 2)).toBe(false)
    let tell = -1, shot = -1, slam = -1, drop = -1
    for (let n = 0; n < 3600; n++) {
      g.player.hp = 100; g.enemies = []
      for (const e of run(g, 1)) {
        if (e.t === 'enemyTell' && e.kind === 'boss' && tell < 0) tell = g.time
        if (e.t === 'enemyShot' && e.kind === 'boss' && shot < 0) shot = g.time
        if (e.t === 'boss' && e.what === 'slam' && slam < 0) slam = g.time
        if (e.t === 'boss' && e.what === 'drop' && drop < 0) drop = g.time
      }
    }
    expect(shot - tell).toBeGreaterThan(0.9)
    expect(drop - slam).toBeGreaterThan(1.4)
  })

  it('falls after three couplings and opens the helipad stairs', () => {
    const g = newGame({ startArea: 'crane' }), gate = g.level.gates.find((k) => k.id === 'helistairs')!
    expect(gate.open).toBe(false)
    const ev = shootCouplings(g, 180)
    expect(g.boss.state).toBe('dead')
    expect(of(ev, 'style').filter((e) => e.tag === 'COUPLING')).toHaveLength(3)
    expect(gate.open).toBe(true)
    expect(g.objective).toMatch(/helipad/)
  })
})

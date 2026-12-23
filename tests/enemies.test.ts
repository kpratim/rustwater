import { describe, expect, it } from 'vitest'
import { ENEMY, makeEnemy } from '../src/sim/enemies.ts'
import { v3 } from '../src/sim/math.ts'
import { DIFFICULTY, type EnemyKind } from '../src/sim/types.ts'
import type { Game } from '../src/sim/game.ts'
import { lookAt, newGame, of, run } from './helpers.ts'

/** Empty crane deck with chosen enemies on it. */
function arena(list: [EnemyKind, number, number, number][], o: Parameters<typeof newGame>[0] = {}): Game {
  const g = newGame({ startArea: 'crane', ...o })
  g.boss.state = 'dead'; g.cargo.forEach((c) => { c.state = 'down' })
  g.enemies = list.map(([k, x, z, yaw], i) => makeEnemy(500 + i, k, v3(x, k === 'drone' ? 16.4 : 14, z), yaw, 'crane', 1))
  g.player.pos = v3(24, 14, 56); g.player.yaw = Math.PI / 2; g.player.invuln = 0
  return g
}

describe('Wardens', () => {
  it.each(['drone', 'guard', 'breacher'] as const)('%s always warns before the first shot, for the promised time', (kind) => {
    const g = arena([[kind, 17, 56, -Math.PI / 2]])
    let tell = -1, shot = -1
    for (let n = 0; n < 900 && shot < 0; n++) {
      g.player.hp = 100
      for (const e of run(g, 1)) { if (e.t === 'enemyTell' && tell < 0) tell = g.time; if (e.t === 'enemyShot') shot = g.time }
    }
    expect(tell).toBeGreaterThan(0)
    expect(shot - tell).toBeGreaterThanOrEqual(ENEMY[kind].tell * DIFFICULTY.normal.tell - 0.05)
  })

  it('warns for longer on easy than on hard', () => {
    expect(DIFFICULTY.easy.tell).toBeGreaterThan(DIFFICULTY.normal.tell)
    expect(DIFFICULTY.hard.tell).toBeLessThan(DIFFICULTY.normal.tell)
  })

  it('goes to look when it hears a shot behind its back', () => {
    const g = arena([['guard', 8, 56, Math.PI / 2]])
    run(g, 20)
    expect(g.enemies[0].state).toBe('idle')
    lookAt(g, v3(24, 30, 50))
    const ev = run(g, 40, { fire: true })
    expect(of(ev, 'enemyAlert').some((e) => e.why === 'heard')).toBe(true)
    expect(g.enemies[0].state).not.toBe('idle')
  })

  it('calls for help, and a hit cuts the call off', () => {
    let called = false, finished = false
    for (let seed = 1; seed < 12 && !(called && finished); seed++) {
      const g = arena([['guard', 12, 56, -Math.PI / 2], ['guard', 10, 50, -Math.PI / 2]], { seed })
      for (let n = 0; n < 900; n++) {
        g.player.hp = 100
        for (const e of run(g, 1)) if (e.t === 'enemyCall') { called ||= e.on; finished ||= e.done }
        if (finished) { expect(g.enemies.length).toBeGreaterThan(2); break }
      }
    }
    expect(called).toBe(true); expect(finished).toBe(true)

    const g = arena([['guard', 18, 56, -Math.PI / 2]]), e = g.enemies[0]
    e.state = 'call'; e.stateT = 0; e.hp = 130
    lookAt(g, v3(e.pos.x, e.pos.y + 1.68, e.pos.z))
    const ev = run(g, 6, { fire: true })
    expect(of(ev, 'enemyCall').some((k) => !k.on && !k.done)).toBe(true)
    expect(of(ev, 'style').some((k) => k.tag === 'SILENCED')).toBe(true)
  })

  it('uses cover and flanking over a longer fight', () => {
    const plans = new Set<string>()
    for (let seed = 1; seed < 8; seed++) {
      const g = arena([['guard', 8, 52, -Math.PI / 2], ['guard', 8, 58, -Math.PI / 2], ['guard', 12, 62, -Math.PI / 2]], { seed })
      for (let n = 0; n < 1200; n++) { g.player.hp = 100; run(g, 1); for (const e of g.enemies) plans.add(e.plan) }
    }
    expect([...plans]).toEqual(expect.arrayContaining(['cover', 'flank']))
  })

  it('never has more shooters aiming at once than the difficulty allows', () => {
    const g = arena([8, 10, 12, 14].map((x, i) => ['guard', x, 50 + i * 3, -Math.PI / 2] as [EnemyKind, number, number, number]))
    let most = 0
    for (let n = 0; n < 1500; n++) { g.player.hp = 100; run(g, 1); most = Math.max(most, g.enemies.filter((e) => e.fire === 'tell' || e.fire === 'burst').length) }
    expect(most).toBeGreaterThan(0)
    expect(most).toBeLessThanOrEqual(DIFFICULTY.normal.tokens)
  })
})

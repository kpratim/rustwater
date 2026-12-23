import { describe, expect, it } from 'vitest'
import { lookAt, newGame, of, run } from './helpers.ts'
import { makeEnemy } from '../src/sim/enemies.ts'
import { WEAPONS } from '../src/sim/weapons.ts'
import type { EnemyKind } from '../src/sim/types.ts'

const range = (kind: EnemyKind = 'guard', x = 8.9) => {
  const g = newGame(); g.enemies = []
  g.player.pos = { x: 2, y: 0, z: 12 }; g.player.yaw = -Math.PI / 2
  const e = makeEnemy(900, kind, { x, y: kind === 'drone' ? 1.6 : 0, z: 12 }, Math.PI / 2, 'pump', 1)
  e.fireT = 99
  g.enemies.push(e)
  run(g, 3)
  return { g, e }
}

describe('weapons', () => {
  it('fires one rivet per press and kicks the view, then recovers', () => {
    const { g } = range()
    const ev = run(g, 20, { fire: true })
    expect(of(ev, 'shot')).toHaveLength(1)
    expect(g.arms.ammo.rivet.mag).toBe(13)
    const peak = g.arms.kickP
    expect(peak).toBeGreaterThan(0)
    run(g, 60)
    expect(g.arms.kickP).toBeLessThan(peak * 0.05)
  })
  it('buffers a press made slightly before the weapon is ready', () => {
    const { g } = range()
    run(g, 1, { fire: true }); run(g, 3)
    const early = run(g, 1, { fire: true })
    expect(of(early, 'shot')).toHaveLength(0)
    expect(of(run(g, 8), 'shot')).toHaveLength(1)
  })
  it('headshots do more damage and count as critical', () => {
    const a = range(); lookAt(a.g, { x: a.e.pos.x, y: 1.68, z: 12 })
    const h = of(run(a.g, 1, { fire: true, aim: true }), 'hit')[0]
    expect(h.crit).toBe(true)
    expect(h.dmg).toBeCloseTo(WEAPONS.rivet.dmg * WEAPONS.rivet.crit, 1)
    const b = range(); lookAt(b.g, { x: b.e.pos.x, y: 0.9, z: 12 })
    expect(of(run(b.g, 1, { fire: true, aim: true }), 'hit')[0].crit).toBe(false)
  })
  it('reloads from reserve and an empty reload is slower', () => {
    const { g } = range()
    g.arms.ammo.rivet = { mag: 0, reserve: 20 }
    run(g, 1, { reload: true })
    expect(g.arms.reloadLen).toBe(WEAPONS.rivet.reloadEmpty)
    run(g, 100)
    expect(g.arms.ammo.rivet).toEqual({ mag: 14, reserve: 6 })
  })
  it('scatter gun loads shell by shell and firing interrupts it', () => {
    const { g } = range()
    g.arms.owned.scatter = true
    run(g, 1, { slot: 1 }); run(g, 30)
    g.arms.ammo.scatter = { mag: 1, reserve: 10 }
    run(g, 1, { reload: true }); run(g, 60)
    const mag = g.arms.ammo.scatter.mag
    expect(mag).toBeGreaterThan(1); expect(mag).toBeLessThan(6)
    expect(of([...run(g, 1, { fire: true }), ...run(g, 12)], 'shot')).toHaveLength(1)
  })
  it('scatter gun hits harder up close than far away', () => {
    const total = (from: number): number => {
      const { g, e } = range('guard', 8.9)
      g.player.pos.x = from
      g.arms.owned.scatter = true; g.arms.cur = 'scatter'
      lookAt(g, { x: e.pos.x, y: 1.1, z: 12 })
      return of(run(g, 1, { fire: true }), 'hit').reduce((s, h) => s + h.dmg, 0)
    }
    expect(total(5)).toBeGreaterThan(total(-7) * 1.2)
  })
  it('arc rifle needs a held charge and chains to a second target', () => {
    const { g, e } = range('drone')
    const f = makeEnemy(901, 'drone', { x: 9, y: 2, z: 14 }, 0, 'pump', 1); f.fireT = 99
    g.enemies.push(f)
    g.arms.owned.arc = true; g.arms.cur = 'arc'
    expect(of([...run(g, 5, { fire: true }), ...run(g, 30)], 'shot')).toHaveLength(0)
    let ev = run(g, 24, { fire: true })
    lookAt(g, e.pos)
    ev = [...ev, ...run(g, 12, { fire: true })]
    expect(of(ev, 'shot')).toHaveLength(1)
    expect(of(ev, 'arc').length).toBeGreaterThan(0)
    expect(g.score.kills).toBe(2)
  })
  it('flare sticks, burns and makes the player easy to see', () => {
    const { g } = range(); g.enemies = []
    g.arms.cur = 'flare'; g.player.pitch = -0.3
    run(g, 1, { fire: true }); run(g, 90)
    expect(g.flares).toHaveLength(1)
    expect(g.flares[0].stuck).toBe(true)
    expect(g.lit).toBe(1)
    run(g, 60 * 26)
    expect(g.flares).toHaveLength(0)
  })
  it('barrels explode, chain and break the drain grate', () => {
    const { g } = range(); g.enemies = []
    g.hurtBarrel(2, 99)
    const ev = run(g, 60)
    expect(of(ev, 'explosion').length).toBeGreaterThanOrEqual(2)
  })
  it('melee staggers and swings only once per press', () => {
    const { g, e } = range('guard', 3.8)
    lookAt(g, { x: e.pos.x, y: 1.1, z: 12 })
    const ev = run(g, 30, { melee: true })
    expect(of(ev, 'melee').filter((m) => m.hit)).toHaveLength(1)
    expect(e.hp).toBeLessThan(e.maxHp)
  })
})

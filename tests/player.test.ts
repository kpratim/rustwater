import { describe, expect, it } from 'vitest'
import { newGame, of, run } from './helpers.ts'
import { TUNE } from '../src/sim/player.ts'

const at = (x: number, y: number, z: number, yaw = -Math.PI / 2) => {
  const g = newGame(); g.enemies = []
  g.player.pos = { x, y, z }; g.player.yaw = yaw
  run(g, 5)
  return g
}

describe('movement', () => {
  it('walks, sprints and crouches at tuned speeds', () => {
    for (const [i, v] of [[{ mz: 1 }, TUNE.walk], [{ mz: 1, sprint: true }, TUNE.sprint], [{ mz: 1, crouch: true }, TUNE.crouch]] as const) {
      const g = at(1, 0, 12)
      run(g, 40, i)
      expect(Math.hypot(g.player.vel.x, g.player.vel.z)).toBeGreaterThan(v * 0.85)
      expect(Math.hypot(g.player.vel.x, g.player.vel.z)).toBeLessThanOrEqual(v + 0.01)
    }
  })
  it('stops at walls', () => {
    const g = at(-7, 0, 13, 0)
    run(g, 120, { mz: 1 })
    expect(g.player.pos.z).toBeGreaterThan(9.4)
  })
  it('climbs the stairs to the catwalk without jumping', () => {
    const g = at(12.6, 0, 22.5)
    run(g, 130, { mz: 1 })
    expect(g.player.pos.y).toBeCloseTo(3.5, 1)
  })
  it('allows a late jump (coyote time) but not a very late one', () => {
    for (const [wait, ok] of [[3, true], [14, false]] as const) {
      const g = at(20, 3.5, 22.4)
      g.player.pos = { x: 20, y: 3.5, z: 15 }
      g.player.grounded = false; g.player.coyote = TUNE.coyote
      run(g, wait)
      expect(of(run(g, 1, { jump: true }), 'jump').length > 0).toBe(ok)
    }
  })
  it('buffers a jump pressed just before landing', () => {
    const g = at(3, 0, 12)
    run(g, 1, { jump: true })
    let ev = 0
    for (let i = 0; i < 90 && !g.player.grounded; i++) {
      const soon = g.player.vel.y < 0 && g.player.pos.y < 0.45
      ev += of(run(g, 1, { jump: soon }), 'jump').length
    }
    ev += of(run(g, 2, { jump: true }), 'jump').length
    expect(ev).toBe(1)
  })
  it('slides from a sprint, is faster than sprinting and fits under low gaps', () => {
    const g = at(0.8, 0, 14.5)
    run(g, 30, { mz: 1, sprint: true })
    const ev = run(g, 2, { mz: 1, sprint: true, crouch: true })
    expect(of(ev, 'slide')).toHaveLength(1)
    expect(Math.hypot(g.player.vel.x, g.player.vel.z)).toBeGreaterThan(TUNE.sprint)
    expect(g.player.height).toBe(TUNE.low)
    run(g, 120, { crouch: true })
    expect(g.player.sliding).toBe(false)
  })
  it('leans, and walls stop the lean', () => {
    const g = at(4, 0, 12)
    run(g, 40, { lean: 1 })
    expect(g.player.lean).toBeGreaterThan(0.9)
    const h = at(4, 0, 0.5)
    run(h, 40, { lean: 1 })
    const k = at(4, 0, 23.4)
    run(k, 40, { lean: 1 })
    expect(Math.min(h.player.lean, k.player.lean)).toBeLessThan(0.5)
  })
  it('floats in deep water and drowns when held under', () => {
    const g = at(5, 0, 12)
    g.floodClock = 175
    run(g, 200)
    expect(g.player.swimming).toBe(true)
    expect(g.eye.y).toBeGreaterThan(g.water - 0.1)
    const hp = g.player.hp
    const ev = run(g, 60 * 15, { crouch: true })
    expect(of(ev, 'hurt').some((e) => e.kind === 'drown')).toBe(true)
    expect(g.player.hp).toBeLessThan(hp)
  })
})

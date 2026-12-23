import { describe, expect, it } from 'vitest'
import { v3 } from '../src/sim/math.ts'
import { floodLevel, floodTime, FLOOD } from '../src/sim/water.ts'
import { lookAt, newGame, of, run } from './helpers.ts'
import { HOLD_TIME } from '../src/sim/game.ts'

const g0 = newGame(), { level, nav, world } = g0
const area = (id: string) => level.areas.find((a) => a.id === id)!

describe('flood', () => {
  it('only ever rises, and its inverse agrees', () => {
    let last = -1
    for (let t = 0; t <= 900; t += 7) { const y = floodLevel(t); expect(y).toBeGreaterThanOrEqual(last); last = y }
    for (const [t, y] of FLOOD) expect(floodTime(y)).toBeCloseTo(t, 3)
  })
  it('seals the drain, trips the pump room lights and says so', () => {
    const g = newGame(); g.player.invuln = 1e9
    g.enemies = []
    const ev = run(g, 60 * 105)
    expect(level.gates.find((k) => k.id === 'drain')!.sealed).toBe(true)
    expect(of(ev, 'gate').some((e) => e.id === 'drain' && e.sealed)).toBe(true)
    expect(of(ev, 'power').some((e) => e.circuit === 0 && !e.on)).toBe(true)
    expect(g.circuits[0].main).toBe(0)
  })
  it('drowns a player who stays under', () => {
    const g = newGame(); g.enemies = []; g.floodClock = 320; g.player.pos = v3(0, 0, 12)
    let died = false
    for (let n = 0; n < 60 * 40 && !died; n++) { g.player.pos.y = Math.min(g.player.pos.y, 2); died = of(run(g, 1, { crouch: true }), 'death').some((e) => e.cause === 'drown') }
    expect(died).toBe(true)
  })
})

describe('main doors', () => {
  it('two valves start the bulkhead, Wardens answer, then it opens', () => {
    const g = newGame(), gate = level.gates.find((k) => k.id === 'bulkhead')!
    g.enemies = []; g.player.invuln = 1e9
    for (const id of ['v1', 'v2']) {
      const u = level.interacts.find((k) => k.id === id)!
      g.player.pos = v3(u.pos.x, 0.05, u.pos.z + (u.pos.z < 12 ? 1.1 : -1.1)); lookAt(g, u.pos)
      const ev = run(g, 100, { interact: true })
      expect(of(ev, 'interact').map((e) => e.id)).toContain(id)
    }
    expect(gate.open).toBe(false)
    expect(g.cycle).not.toBeNull()
    run(g, 60 * 6)
    expect(g.enemies.length).toBeGreaterThan(0)
    run(g, Math.ceil(60 * gate.cycle!))
    expect(gate.open).toBe(true)
  })
})

describe('level', () => {
  const doors = level.gates.map((k) => world.boxes[k.box])
  const withDoors = <T>(open: (id: string) => boolean, f: () => T): T => {
    const was = doors.map((d) => d.active)
    level.gates.forEach((k, i) => { doors[i].active = !open(k.id) })
    try { return f() } finally { doors.forEach((d, i) => { d.active = was[i] }) }
  }
  it('has five areas in climbing order', () => {
    expect(level.areas.map((a) => a.id)).toEqual(['pump', 'crew', 'maze', 'crane', 'helipad'])
    for (let i = 1; i < 5; i++) expect(level.areas[i].entry.y).toBeGreaterThan(level.areas[i - 1].entry.y)
  })
  it('connects every area through the main doors', () => withDoors(() => true, () => {
    for (let i = 1; i < 5; i++) expect(nav.path(level.areas[i - 1].entry, level.areas[i].entry, {}), level.areas[i].id).not.toBeNull()
  }))
  it('has three ways round that need no main door', () => {
    const alone = (id: string, a: string, b: string) => withDoors((k) => k === id, () => nav.path(area(a).entry, area(b).entry, { crouch: true, smash: true }))
    expect(alone('drain', 'pump', 'crew')).not.toBeNull()
    expect(alone('hatch', 'crew', 'maze')).not.toBeNull()
    expect(alone('steamway', 'maze', 'crane')).not.toBeNull()
  })
  it('leaves room overhead on every stair the player must climb', () => withDoors(() => true, () => {
    for (let i = 1; i < 5; i++) for (const p of nav.path(level.areas[i - 1].entry, level.areas[i].entry, {})!) {
      const h = world.overlap(p.x - 0.1, p.y + 0.6, p.z - 0.1, p.x + 0.1, p.y + 1.95, p.z + 0.1)
      expect(h, `blocked at ${p.x},${p.y},${p.z}`).toBeNull()
    }
  }))
})

describe('helipad', () => {
  it('beacon, hold, landing, boarding, results', () => {
    const g = newGame({ startArea: 'helipad' }), b = level.interacts.find((k) => k.id === 'beacon')!
    g.player.invuln = 1e9
    g.player.pos = v3(b.pos.x - 1.2, 20.05, b.pos.z); lookAt(g, b.pos); run(g, 100, { interact: true })
    expect(g.hold.on).toBe(true)
    g.player.pos = v3(level.pad.x + 7, 20.05, level.pad.z)
    run(g, 60 * (HOLD_TIME + 2))
    expect(g.hold.landed).toBe(true)
    const d = level.interacts.find((k) => k.id === 'board')!
    g.player.pos = v3(d.pos.x + 3.4, 20.05, d.pos.z); lookAt(g, d.pos)
    const ev = run(g, 120, { interact: true })
    expect(of(ev, 'finish')[0]?.won).toBe(true)
    expect(g.finished!.won).toBe(true)
  })
  it('ends a hard run on the third death', () => {
    const g = newGame({ difficulty: 'hard' })
    for (let i = 0; i < 3; i++) { expect(g.finished).toBeNull(); g.player.invuln = 0; g.hurtPlayer(500, null, 'shot'); run(g, 200) }
    expect(g.finished?.won).toBe(false)
  })
})

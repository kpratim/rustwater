import { describe, expect, it } from 'vitest'
import { AVERAGE, Bot, NEWCOMER, playThrough } from '../src/sim/bot.ts'
import type { BotSkill } from '../src/sim/bot.ts'
import type { Difficulty } from '../src/sim/types.ts'
import { newGame } from './helpers.ts'

const play = (difficulty: Difficulty, skill: BotSkill, seed: number) => {
  const g = newGame({ difficulty, seed }), r = playThrough(g, new Bot(skill, seed), 1000)
  return { g, r }
}

describe('a bot using only player controls', () => {
  it.each([[20], [22], [25]])('finishes the rig on normal (seed %i)', (seed) => {
    const { g, r } = play('normal', AVERAGE, seed)
    expect(r.won, r.log.join('\n')).toBe(true)
    expect(r.areas).toHaveLength(5)
    expect([...r.areas].sort((a, b) => a - b)).toEqual(r.areas)
    expect(r.time).toBeGreaterThan(330)
    expect(r.time).toBeLessThan(600)
    expect(g.finished!.total).toBeGreaterThan(0)
  }, 40000)

  it('finishes on easy while playing like a newcomer, inside ten minutes', () => {
    const { r } = play('easy', NEWCOMER, 42)
    expect(r.won, r.log.join('\n')).toBe(true)
    expect(r.time).toBeLessThan(600)
  }, 40000)

  it('plays the same run twice from the same seed', () => {
    const a = newGame({ seed: 5 }), b = newGame({ seed: 5 }), p = playThrough(a, new Bot(AVERAGE, 5), 60), at = { ...a.player.pos }
    // Both games share one stage, so they must run one after the other.
    const c = newGame({ seed: 5 }), q = playThrough(c, new Bot(AVERAGE, 5), 60)
    void b
    expect(c.player.pos).toEqual(at)
    expect(q.areas).toEqual(p.areas)
  }, 20000)
})

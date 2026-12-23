import { describe, expect, it } from 'vitest'
import { DEFAULTS, clock, loadBests, loadSettings, recordBest, saveSettings } from '../src/app/save.ts'
import { ResolutionScaler } from '../src/render/scaler.ts'
import { stick } from '../src/input/input.ts'
import { friction, rumbleFor } from '../src/input/feel.ts'
import { award, finalResult, makeScore, multOf, rankOf, stepScore, type Result } from '../src/sim/score.ts'
import { makeEnemy } from '../src/sim/enemies.ts'
import { v3 } from '../src/sim/math.ts'
import { lookAt, newGame } from './helpers.ts'

const store = (init: Record<string, string> = {}) => { const m = { ...init }; return { m, getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v } } }
const result = (o: Partial<Result>): Result => ({ won: true, time: 500, difficulty: 'normal', accuracy: 0.5, speedPts: 1, accuracyPts: 1, stylePts: 1, total: 1000, grade: 'C', kills: 9, deaths: 0, crits: 0, ...o })

describe('saves', () => {
  it('round-trips settings and repairs bad ones', () => {
    const s = store()
    saveSettings(s, { ...DEFAULTS, fov: 110, invertY: true })
    expect(loadSettings(s)).toEqual({ ...DEFAULTS, fov: 110, invertY: true })
    const bad = store({ 'rustwater.settings.v1': JSON.stringify({ fov: 9000, sensitivity: 'x', quality: 'ultra', music: null, shake: -4 }) })
    expect(loadSettings(bad)).toEqual({ ...DEFAULTS, fov: 120, shake: 0 })
    expect(loadSettings(store({ 'rustwater.settings.v1': '{oops' }))).toEqual(DEFAULTS)
    expect(loadSettings(null)).toEqual(DEFAULTS)
  })
  it('keeps best score and best time separately, per difficulty', () => {
    const s = store()
    expect(recordBest(s, result({}))).toEqual({ score: true, time: true })
    expect(recordBest(s, result({ total: 2000, time: 600, grade: 'B' }))).toEqual({ score: true, time: false })
    expect(recordBest(s, result({ total: 10, time: 400 }))).toEqual({ score: false, time: true })
    expect(recordBest(s, result({ won: false, total: 99999, time: 1 }))).toEqual({ score: false, time: false })
    expect(loadBests(s).normal).toMatchObject({ total: 2000, time: 400, grade: 'B' })
    expect(loadBests(s).easy).toBeUndefined()
  })
  it('survives storage that throws', () => {
    const s = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
    expect(loadSettings(s)).toEqual(DEFAULTS)
    expect(() => recordBest(s, result({}))).not.toThrow()
  })
  it('formats time', () => { expect(clock(605.9)).toBe('10:05') })
})

describe('score', () => {
  it('builds a combo, pays more at higher ranks, then cools off', () => {
    const s = makeScore(), ev: never[] = []
    for (let i = 0; i < 8; i++) award(s, i % 2 ? 'HEADSHOT' : 'BARREL', ev)
    expect(rankOf(s)).toBeGreaterThan(0); expect(multOf(s)).toBeGreaterThan(1)
    for (let i = 0; i < 60 * 14; i++) stepScore(s, 1 / 60)
    expect(rankOf(s)).toBe(0)
  })
  it('rewards speed, accuracy and style, and charges for deaths', () => {
    const s = { ...makeScore(), shots: 100, hits: 80, kills: 30, style: 5000 }, base = finalResult(s, 500, 'normal', true).total
    expect(finalResult(s, 400, 'normal', true).total).toBeGreaterThan(base)
    expect(finalResult({ ...s, hits: 40 }, 500, 'normal', true).total).toBeLessThan(base)
    expect(finalResult({ ...s, style: 9000 }, 500, 'normal', true).total).toBeGreaterThan(base)
    expect(finalResult({ ...s, deaths: 2 }, 500, 'normal', true).total).toBe(base - 1500)
    expect(finalResult(s, 500, 'normal', false).speedPts).toBe(0)
  })
})

describe('resolution scaling', () => {
  const feed = (s: ResolutionScaler, ms: number, sec: number) => { for (let t = 0; t < sec * 1000; t += ms) s.push(ms) }
  it('drops under load, stops at the floor, recovers, and ignores hitches', () => {
    const s = new ResolutionScaler()
    feed(s, 16.7, 5); expect(s.scale).toBe(1)
    s.push(2000); expect(s.scale).toBe(1)
    feed(s, 24, 3); expect(s.scale).toBeLessThan(0.9)
    feed(s, 40, 30); expect(s.scale).toBe(s.min)
    feed(s, 16.7, 120); expect(s.scale).toBeGreaterThan(0.8)
  })
})

describe('controls', () => {
  it('has a dead zone, full travel and a fine-aim curve', () => {
    expect(stick(0.1, 0.05)).toEqual([0, 0])
    expect(Math.hypot(...stick(1, 0))).toBeCloseTo(1)
    expect(stick(0.5, 0)[0]).toBeLessThan(0.35)
  })
  it('slows aim on a visible target only', () => {
    const g = newGame({ startArea: 'crane' }); g.boss.state = 'dead'; g.cargo.forEach((c) => { c.state = 'down' })
    g.player.pos = v3(24, 14, 56)
    g.enemies = [makeEnemy(1, 'guard', v3(17, 14, 56), 0, 'crane', 1)]
    lookAt(g, v3(17, 15.2, 56)); expect(friction(g)).toBeCloseTo(0.45)
    lookAt(g, v3(24, 15.2, 40)); expect(friction(g)).toBe(1)
  })
  it('gives each weapon its own rumble', () => {
    const g = newGame(), r = (['rivet', 'scatter', 'arc', 'flare'] as const).map((weapon) => rumbleFor([{ t: 'shot', weapon, from: v3(), dir: v3(), charge: 1 }], g)!.strong)
    expect(new Set(r).size).toBe(4)
    expect(rumbleFor([], g)).toBeNull()
  })
})

/** Style meter, combo and the final grade. */
import type { Difficulty, GameEvent, StyleTag, WeaponId } from './types.ts'
import { DIFFICULTY } from './types.ts'
import { clamp } from './math.ts'

const POINTS: Record<StyleTag, number> = {
  KILL: 100, HEADSHOT: 60, BARREL: 130, CARGO: 260, SLIDE: 70, AIRBORNE: 90, MELEE: 60, CHAIN: 80, SHOCK: 90, BURN: 50,
  MULTI: 90, SILENCED: 110, UNTOUCHED: 300, COUPLING: 400, SHORTCUT: 250,
}
export const RANKS = ['Damp', 'Soaked', 'Rising', 'Surge', 'Riptide'] as const
/** Par time in seconds; every second under it is worth points. */
export const PAR = 600

export interface Score {
  style: number; combo: number; comboT: number; lastTag: StyleTag | null
  shots: number; hits: number; crits: number; kills: number; deaths: number; damage: number
  lastKillT: number; chain: number
  byWeapon: Record<WeaponId, number>
  secrets: number
}
export const makeScore = (): Score => ({
  style: 0, combo: 0, comboT: 0, lastTag: null, shots: 0, hits: 0, crits: 0, kills: 0, deaths: 0, damage: 0, lastKillT: -99, chain: 0,
  byWeapon: { rivet: 0, scatter: 0, arc: 0, flare: 0 }, secrets: 0,
})

/** Combo 0..100 maps to rank 0..4 and a multiplier of 1x..3x. */
export const rankOf = (s: Score): number => Math.min(4, Math.floor(s.combo / 20))
export const multOf = (s: Score): number => 1 + rankOf(s) * 0.5

export function award(s: Score, tag: StyleTag, ev: GameEvent[]): void {
  // Repeating one trick builds the meter more slowly than mixing them.
  const fresh = tag === s.lastTag ? 0.6 : 1
  s.combo = clamp(s.combo + (POINTS[tag] / 9) * fresh, 0, 100)
  s.comboT = 3.2
  if (tag !== 'KILL') s.lastTag = tag
  const mult = multOf(s), pts = Math.round(POINTS[tag] * mult)
  s.style += pts
  ev.push({ t: 'style', tag, pts, mult })
}

export function stepScore(s: Score, dt: number): void {
  if (s.comboT > 0) s.comboT -= dt
  else s.combo = Math.max(0, s.combo - dt * 11)
}

export interface Result {
  won: boolean; time: number; difficulty: Difficulty
  accuracy: number; speedPts: number; accuracyPts: number; stylePts: number; total: number; grade: string
  kills: number; deaths: number; crits: number
}

export function finalResult(s: Score, time: number, difficulty: Difficulty, won: boolean): Result {
  const accuracy = s.shots ? clamp(s.hits / s.shots, 0, 1) : 0
  const speedPts = won ? Math.round(clamp(PAR + 120 - time, 0, 420) * 14) : 0
  const accuracyPts = Math.round(accuracy * accuracy * 4500 * clamp(s.kills / 15, 0, 1))
  const raw = speedPts + accuracyPts + s.style - s.deaths * 750
  const total = Math.max(0, Math.round(raw * DIFFICULTY[difficulty].score))
  const grade = !won ? 'Lost' : total >= 24000 ? 'S' : total >= 19000 ? 'A' : total >= 14000 ? 'B' : total >= 9000 ? 'C' : 'D'
  return { won, time, difficulty, accuracy, speedPts, accuracyPts, stylePts: s.style, total, grade, kills: s.kills, deaths: s.deaths, crits: s.crits }
}

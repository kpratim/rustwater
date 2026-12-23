/** Settings and best runs. Anything malformed in storage falls back to defaults. */
import type { Difficulty } from '../sim/types.ts'
import type { Result } from '../sim/score.ts'

export interface Settings {
  sensitivity: number; padSensitivity: number; invertY: boolean; toggleCrouch: boolean; aimAssist: boolean; rumble: boolean
  fov: number; quality: 'low' | 'medium' | 'high'; autoRes: boolean; shake: number; flash: number; bob: number
  master: number; effects: number; ambience: number; music: number
}
export const DEFAULTS: Settings = {
  sensitivity: 1, padSensitivity: 1, invertY: false, toggleCrouch: false, aimAssist: true, rumble: true,
  fov: 95, quality: 'medium', autoRes: true, shake: 1, flash: 1, bob: 1, master: 0.8, effects: 1, ambience: 0.9, music: 0.7,
}
export const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  sensitivity: [0.2, 3], padSensitivity: [0.3, 2.5], fov: [70, 120], shake: [0, 1], flash: [0, 1], bob: [0, 1], master: [0, 1], effects: [0, 1], ambience: [0, 1], music: [0, 1],
}
export interface Best { time: number; total: number; grade: string; accuracy: number; kills: number }
export type Bests = Partial<Record<Difficulty, Best>>
export type Store = Pick<Storage, 'getItem' | 'setItem'>

const KEY_S = 'rustwater.settings.v1', KEY_B = 'rustwater.bests.v1'
const read = (s: Store | null, k: string): Record<string, unknown> => {
  try { const v: unknown = JSON.parse(s?.getItem(k) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {} } catch { return {} }
}
const write = (s: Store | null, k: string, v: unknown): void => { try { s?.setItem(k, JSON.stringify(v)) } catch { /* Private mode or full disk: play on without saving. */ } }

export function loadSettings(s: Store | null): Settings {
  const raw = read(s, KEY_S), out: Settings = { ...DEFAULTS }
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = raw[k], r = RANGES[k]
    if (typeof v !== typeof DEFAULTS[k]) continue
    if (r) { if (Number.isFinite(v)) (out[k] as number) = Math.min(r[1], Math.max(r[0], v as number)) } else if (k === 'quality') { if (v === 'low' || v === 'medium' || v === 'high') out.quality = v } else (out[k] as boolean) = v as boolean
  }
  return out
}
export const saveSettings = (s: Store | null, v: Settings): void => write(s, KEY_S, v)

export function loadBests(s: Store | null): Bests {
  const raw = read(s, KEY_B), out: Bests = {}
  for (const d of ['easy', 'normal', 'hard'] as const) {
    const b = raw[d] as Partial<Best> | undefined
    if (b && Number.isFinite(b.time) && Number.isFinite(b.total) && typeof b.grade === 'string') out[d] = { time: b.time!, total: b.total!, grade: b.grade.slice(0, 4), accuracy: Number(b.accuracy) || 0, kills: Number(b.kills) || 0 }
  }
  return out
}
/** Keeps the best score and the best time separately. Returns which of them this run beat. */
export function recordBest(s: Store | null, r: Result): { score: boolean; time: boolean } {
  if (!r.won) return { score: false, time: false }
  const all = loadBests(s), b = all[r.difficulty]
  const score = !b || r.total > b.total, time = !b || r.time < b.time
  all[r.difficulty] = {
    time: time ? r.time : b!.time, total: score ? r.total : b!.total, grade: score ? r.grade : b!.grade,
    accuracy: score ? r.accuracy : b!.accuracy, kills: score ? r.kills : b!.kills,
  }
  if (score || time) write(s, KEY_B, all)
  return { score, time }
}
export const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

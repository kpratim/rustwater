import type { V3 } from './math.ts'
import type { Mat } from './world.ts'
import type { AreaId } from './level.ts'

export type WeaponId = 'rivet' | 'scatter' | 'arc' | 'flare'
export type EnemyKind = 'drone' | 'guard' | 'breacher'
export type Difficulty = 'easy' | 'normal' | 'hard'

/** One tick of intent. Every device (keyboard, pad, touch, bot) produces this and nothing else. */
export interface Input {
  /** Strafe right and move forward, each -1..1. */
  mx: number; mz: number
  /** Look change this tick in radians. */
  dyaw: number; dpitch: number
  jump: boolean; crouch: boolean; sprint: boolean
  fire: boolean; aim: boolean; reload: boolean; melee: boolean; interact: boolean
  /** -1 left, 1 right. */
  lean: number
  /** Weapon slot to select, or -1. */
  slot: number
  cycle: number
}
export const idleInput = (): Input => ({
  mx: 0, mz: 0, dyaw: 0, dpitch: 0, jump: false, crouch: false, sprint: false, fire: false, aim: false,
  reload: false, melee: false, interact: false, lean: 0, slot: -1, cycle: 0,
})

export type StyleTag =
  | 'KILL' | 'HEADSHOT' | 'BARREL' | 'CARGO' | 'SLIDE' | 'AIRBORNE' | 'MELEE' | 'CHAIN' | 'SHOCK' | 'BURN'
  | 'MULTI' | 'SILENCED' | 'UNTOUCHED' | 'COUPLING' | 'SHORTCUT'

/** Everything the outside world (renderer, audio, HUD, rumble) learns about a tick. */
export type GameEvent =
  | { t: 'shot'; weapon: WeaponId; from: V3; dir: V3; charge: number }
  | { t: 'dry' }
  /** A main door has started to grind open. */
  | { t: 'cycle'; box: number; time: number }
  | { t: 'charge'; on: boolean }
  | { t: 'tracer'; weapon: WeaponId; from: V3; to: V3 }
  | { t: 'impact'; weapon: WeaponId | 'bolt' | 'melee'; pos: V3; n: V3; mat: Mat | 'flesh' | 'armour' | 'water' }
  | { t: 'arc'; pts: V3[] }
  | { t: 'hit'; id: number; pos: V3; dir: V3; dmg: number; crit: boolean; kill: boolean }
  | { t: 'reload'; weapon: WeaponId; phase: 'start' | 'shell' | 'end'; empty: boolean }
  | { t: 'switch'; weapon: WeaponId }
  | { t: 'melee'; hit: boolean }
  | { t: 'step'; speed: number; mat: Mat; wet: boolean }
  | { t: 'jump' } | { t: 'land'; speed: number } | { t: 'slide' }
  | { t: 'splash'; pos: V3; size: number }
  | { t: 'hurt'; dmg: number; from: V3 | null; kind: 'shot' | 'blast' | 'steam' | 'drown' | 'shock' | 'slam' | 'sea' }
  | { t: 'death'; cause: string } | { t: 'respawn' }
  | { t: 'enemyTell'; id: number; kind: EnemyKind | 'boss'; time: number }
  | { t: 'enemyShot'; id: number; kind: EnemyKind | 'boss'; pos: V3; dir: V3 }
  | { t: 'enemyAlert'; id: number; kind: EnemyKind; why: 'saw' | 'heard' | 'called' }
  | { t: 'enemyCall'; id: number; on: boolean; done: boolean }
  | { t: 'enemyDeath'; id: number; kind: EnemyKind; pos: V3; dir: V3 }
  | { t: 'explosion'; pos: V3; size: number }
  | { t: 'break'; box: number; pos: V3; dir: V3; glass: boolean }
  | { t: 'flare'; id: number; pos: V3; on: boolean }
  | { t: 'gate'; id: string; box: number; open: boolean; sealed: boolean }
  | { t: 'interact'; id: string; pos: V3 }
  | { t: 'pickup'; kind: string; label: string; pos: V3 }
  | { t: 'power'; circuit: number; on: boolean }
  | { t: 'area'; id: AreaId; name: string }
  | { t: 'objective'; text: string }
  | { t: 'say'; who: string; text: string }
  | { t: 'style'; tag: StyleTag; pts: number; mult: number }
  | { t: 'boss'; what: 'wake' | 'phase' | 'stall' | 'slam' | 'drop' | 'dead'; pos: V3 }
  | { t: 'cargoFall'; pos: V3 }
  | { t: 'finish'; won: boolean }

export interface DifficultyDef { name: string; dmg: number; water: number; tell: number; tokens: number; aim: number; score: number; hp: number; /** Deaths that end the run. */ lives: number }
export const DIFFICULTY: Record<Difficulty, DifficultyDef> = {
  easy: { name: 'Swell', dmg: 0.55, water: 0.8, tell: 1.35, tokens: 1, aim: 1.7, score: 0.8, hp: 0.85, lives: Infinity },
  normal: { name: 'Gale', dmg: 1, water: 1, tell: 1, tokens: 2, aim: 1, score: 1, hp: 1, lives: Infinity },
  hard: { name: 'Rogue wave', dmg: 1.2, water: 1.1, tell: 0.82, tokens: 3, aim: 0.8, score: 1.35, hp: 1.1, lives: 3 },
}

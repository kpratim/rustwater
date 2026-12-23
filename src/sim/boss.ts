/** "Halyard": a gun cab riding the deck crane. Break three couplings to bring it down. */
import { type V3, add, clamp, damp, dirFrom, norm, pitchTo, smooth, spreadDir, sub, v3, wrapAngle, yawTo } from './math.ts'
import type { Ctx } from './enemies.ts'
import { SIGHT } from './world.ts'

export const PIVOT: V3 = v3(16.5, 14, 64), RAIL_Y = 20.4
export type BossState = 'sleep' | 'wake' | 'track' | 'tell' | 'burst' | 'slamTell' | 'slam' | 'stall' | 'falling' | 'dead'
export interface Coupling { local: V3; hp: number; max: number; flash: number }
export interface Boss {
  pos: V3; prev: V3; yaw: number; pitch: number
  /** Crane slew angle and trolley distance. */
  slew: number; reach: number; slewV: number
  state: BossState; t: number; aim: V3; left: number; next: number
  slamAt: V3; drop: number
  couplings: Coupling[]; phase: number
}

export const makeBoss = (hpScale: number): Boss => {
  const c = (x: number, y: number, z: number, hp: number): Coupling => ({ local: v3(x, y, z), hp: hp * hpScale, max: hp * hpScale, flash: 0 })
  return {
    pos: v3(16.5, RAIL_Y, 56), prev: v3(16.5, RAIL_Y, 56), yaw: 0, pitch: 0, slew: 0, reach: 8, slewV: 0,
    state: 'sleep', t: 0, aim: v3(0, 0, -1), left: 0, next: 0, slamAt: v3(), drop: 0,
    couplings: [c(-1.55, 0.1, 0.1, 320), c(1.55, 0.1, 0.1, 320), c(0, -1.15, 0.2, 420)], phase: 0,
  }
}

export const couplingPos = (b: Boss, i: number): V3 => {
  const l = b.couplings[i].local, s = Math.sin(b.yaw), c = Math.cos(b.yaw)
  return v3(b.pos.x + l.x * c + l.z * s, b.pos.y + l.y, b.pos.z - l.x * s + l.z * c)
}
/** The belly coupling stays shuttered until both side couplings are gone. */
export const couplingOpen = (b: Boss, i: number): boolean =>
  b.couplings[i].hp > 0 && b.state !== 'sleep' && b.state !== 'falling' && b.state !== 'dead' && (i < 2 || b.phase >= 2)

export interface BossHooks {
  bolt(from: V3, dir: V3, dmg: number, speed: number): void
  slam(at: V3, radius: number, dmg: number): void
  wave(phase: number): void
  dead(): void
}

export function stepBoss(b: Boss, c: Ctx, h: BossHooks, dt: number): void {
  b.prev = { ...b.pos }
  for (const k of b.couplings) k.flash = Math.max(0, k.flash - dt * 6)
  if (b.state === 'sleep' || b.state === 'dead') return
  b.t += dt
  const rate = 1 + b.phase * 0.18
  const gun = add(b.pos, v3(-Math.sin(b.yaw) * 1.7, -0.45, -Math.cos(b.yaw) * 1.7))
  const want = norm(sub(add(c.eye, v3(0, -0.3, 0)), gun))

  if (b.state === 'falling') {
    b.pos.y -= (4 + b.t * 14) * dt
    b.yaw += dt * 1.4; b.pitch = damp(b.pitch, -0.7, 2, dt)
    if (b.pos.y < 14.9) {
      b.pos.y = 14.9; b.state = 'dead'
      c.ev.push({ t: 'boss', what: 'dead', pos: { ...b.pos } }, { t: 'explosion', pos: { ...b.pos }, size: 2.4 })
      h.dead()
    }
    return
  }

  // Slew toward a firing position beside the player rather than straight above.
  if (b.state !== 'stall' && b.state !== 'slam') {
    const dx = c.feet.x - PIVOT.x, dz = PIVOT.z - c.feet.z
    const side = Math.sin(c.time * 0.23) > 0 ? 1 : -1
    const goalS = clamp(Math.atan2(dx, Math.max(dz, 4)) + side * 0.35, -0.95, 0.95)
    const goalR = clamp(Math.hypot(dx, dz) - 7, 6, 25)
    const pin = b.state === 'burst' || b.state === 'slamTell' ? 0.15 : 1
    b.slewV = damp(b.slewV, clamp((goalS - b.slew) * 1.5, -0.42, 0.42) * pin * rate, 1.6, dt)
    b.slew += b.slewV * dt
    b.reach = damp(b.reach, goalR, 0.55 * pin, dt)
  } else b.slewV = damp(b.slewV, 0, 1.5, dt)
  b.pos.x = PIVOT.x + Math.sin(b.slew) * b.reach
  b.pos.z = PIVOT.z - Math.cos(b.slew) * b.reach
  b.pos.y = RAIL_Y + Math.sin(c.time * 1.1) * 0.12 - (b.state === 'stall' ? 1.1 * smooth(0, 0.6, b.t) : 0)

  const turn = (b.state === 'burst' ? 0.5 : b.state === 'stall' ? 0 : 1.05) * rate
  b.yaw += clamp(wrapAngle(yawTo(b.pos, c.eye) - b.yaw), -turn * dt, turn * dt)
  b.pitch = damp(b.pitch, b.state === 'stall' ? -0.35 : pitchTo(gun, c.eye), 3, dt)
  // Aim at the chest, so the warning beam stays below the player's eyes.
  const facing = dirFrom(b.yaw, pitchTo(gun, add(c.eye, v3(0, -0.6, 0))))
  b.aim = norm(add(b.aim, v3((facing.x - b.aim.x) * 5 * dt, (facing.y - b.aim.y) * 5 * dt, (facing.z - b.aim.z) * 5 * dt)))
  const seen = c.playerAlive && c.world.clear(gun, c.eye, SIGHT)
  const lined = want.x * b.aim.x + want.y * b.aim.y + want.z * b.aim.z > 0.93

  switch (b.state) {
    case 'wake':
      if (b.t > 2.4) { b.state = 'track'; b.t = 0; b.next = 0.6 }
      break
    case 'track':
      if (b.t < b.next || !c.playerAlive) break
      if (!seen || c.rng() < 0.32 + b.phase * 0.08) {
        b.state = 'slamTell'; b.t = 0; b.slamAt = { ...c.feet }
        const g = c.world.ray(v3(c.feet.x, c.feet.y + 0.5, c.feet.z), v3(0, -1, 0), 6, 1)
        if (g) b.slamAt.y = c.feet.y + 0.5 - g.t
        c.ev.push({ t: 'boss', what: 'slam', pos: { ...b.slamAt } })
      } else if (lined) {
        b.state = 'tell'; b.t = 0
        c.ev.push({ t: 'enemyTell', id: -1, kind: 'boss', time: 0.95 * c.diff.tell })
      }
      break
    case 'tell':
      if (b.t > 0.95 * c.diff.tell) { b.state = 'burst'; b.t = 0; b.left = 9 + b.phase * 3 }
      break
    case 'burst':
      if (b.t > 0.085) {
        b.t = 0
        const d = spreadDir(b.aim, 1.5 * c.diff.aim * Math.PI / 180, c.rng)
        h.bolt(gun, d, 6.5, 42)
        c.ev.push({ t: 'enemyShot', id: -1, kind: 'boss', pos: gun, dir: d })
        if (--b.left <= 0) { b.state = 'track'; b.next = 1.5 / rate }
      }
      break
    case 'slamTell':
      if (b.t > 1.45 * c.diff.tell) { b.state = 'slam'; b.t = 0; b.drop = 1; h.slam(b.slamAt, 3.1, 40) }
      break
    case 'slam':
      b.drop = Math.max(0, 1 - b.t / 0.9)
      if (b.t > 0.9) { b.state = 'track'; b.t = 0; b.next = 1.2 / rate }
      break
    case 'stall':
      if (b.t > 4.2) { b.state = 'track'; b.t = 0; b.next = 0.8 }
  }
}

/** Damage a coupling. Returns true when it breaks. */
export function hurtCoupling(b: Boss, i: number, dmg: number, c: Ctx, h: BossHooks): boolean {
  const k = b.couplings[i]
  if (!couplingOpen(b, i)) return false
  k.hp -= dmg; k.flash = 1
  if (k.hp > 0) return false
  k.hp = 0
  b.phase++
  c.ev.push({ t: 'explosion', pos: couplingPos(b, i), size: 1 }, { t: 'boss', what: 'phase', pos: { ...b.pos } })
  if (b.phase >= 3) { b.state = 'falling'; b.t = 0 } else {
    b.state = 'stall'; b.t = 0
    c.ev.push({ t: 'boss', what: 'stall', pos: { ...b.pos } })
    h.wave(b.phase)
  }
  return true
}

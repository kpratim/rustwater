/** Enemy brains: perception, cover, flanking, calling for help and readable attack wind-ups. */
import {
  type Rng, type V3, add, addScaled, approach, clamp, copy, damp, dirFrom, dist, distXZ, dot, len, mul, norm, pitchTo, spreadDir, sub, v3, wrapAngle, yawTo,
} from './math.ts'
import type { World } from './world.ts'
import { MOVE, SIGHT } from './world.ts'
import type { Nav } from './nav.ts'
import type { AreaId } from './level.ts'
import type { DifficultyDef, EnemyKind, GameEvent } from './types.ts'

export interface EnemyDef {
  hp: number; speed: number; sight: number; range: number
  tell: number; shots: number; gap: number; rest: number; dmg: number; bolt: number; spread: number; pellets: number
}
export const ENEMY: Record<EnemyKind, EnemyDef> = {
  drone: { hp: 46, speed: 5.4, sight: 26, range: 17, tell: 0.62, shots: 3, gap: 0.12, rest: 1.5, dmg: 7, bolt: 27, spread: 1.6, pellets: 1 },
  guard: { hp: 105, speed: 3.9, sight: 34, range: 32, tell: 0.7, shots: 4, gap: 0.11, rest: 1.1, dmg: 9, bolt: 46, spread: 1.5, pellets: 1 },
  breacher: { hp: 170, speed: 4.5, sight: 28, range: 9.5, tell: 0.72, shots: 1, gap: 0.1, rest: 1.35, dmg: 7, bolt: 34, spread: 4.6, pellets: 7 },
}

export type EnemyState = 'idle' | 'investigate' | 'combat' | 'call' | 'stagger'
export type FireState = 'ready' | 'tell' | 'burst' | 'rest'
export type Plan = 'none' | 'cover' | 'flank' | 'push' | 'search'

export interface Enemy {
  id: number; kind: EnemyKind; area: AreaId
  /** Feet for guards, centre for drones. */
  pos: V3; prev: V3; vel: V3; yaw: number; pitch: number; home: V3; patrol: V3 | null
  hp: number; maxHp: number
  state: EnemyState; stateT: number
  alert: number; seen: boolean; seenT: number; lastKnown: V3
  plan: Plan; goal: V3 | null; path: V3[]; pathI: number; planT: number; atGoal: boolean; peeks: number
  crouch: boolean; crouchA: number
  fire: FireState; fireT: number; left: number
  aim: V3
  senseT: number; stuckT: number; stagger: number; burn: number; lastHurt: number
  grounded: boolean; orbit: number; bob: number; stepCount: number; wet: number
}

export interface Ctx {
  world: World; nav: Nav; rng: Rng; ev: GameEvent[]
  enemies: Enemy[]; diff: DifficultyDef
  eye: V3; feet: V3; playerYaw: number; playerVel: V3; playerAlive: boolean
  water: number; time: number
  /** 0 dark .. 1 bright at the player. */
  lit: number
  /** Areas that already called for help. */
  called: Set<AreaId>
  shoot(e: Enemy, from: V3, dir: V3): void
  reinforce(e: Enemy): void
  hurtEnemy(e: Enemy, dmg: number, dir: V3): void
}

export function makeEnemy(id: number, kind: EnemyKind, pos: V3, yaw: number, area: AreaId, hpScale: number, patrol: V3 | null = null): Enemy {
  const hp = ENEMY[kind].hp * hpScale
  return {
    id, kind, area, pos: copy(pos), prev: copy(pos), vel: v3(), yaw, pitch: 0, home: copy(pos), patrol,
    hp, maxHp: hp, state: 'idle', stateT: 0, alert: 0, seen: false, seenT: 99, lastKnown: copy(pos),
    plan: 'none', goal: null, path: [], pathI: 0, planT: 0, atGoal: false, peeks: 0, crouch: false, crouchA: 0,
    fire: 'rest', fireT: 0.6, left: 0, aim: dirFrom(yaw, 0), senseT: 0, stuckT: 0, stagger: 0, burn: 0, lastHurt: 99,
    grounded: true, orbit: 1, bob: id * 1.7, stepCount: 0, wet: 0,
  }
}

export const enemyEye = (e: Enemy): V3 => e.kind === 'drone' ? copy(e.pos) : v3(e.pos.x, e.pos.y + 1.62 - e.crouchA * 0.62, e.pos.z)
export const enemyChest = (e: Enemy): V3 => e.kind === 'drone' ? copy(e.pos) : v3(e.pos.x, e.pos.y + 1.2 - e.crouchA * 0.45, e.pos.z)
export const muzzle = (e: Enemy): V3 => {
  if (e.kind === 'drone') return add(e.pos, mul(e.aim, 0.42))
  const s = Math.sin(e.yaw), c = Math.cos(e.yaw)
  return v3(e.pos.x - s * 0.55 + c * 0.16, e.pos.y + 1.36 - e.crouchA * 0.5, e.pos.z - c * 0.55 - s * 0.16)
}

export function alertEnemy(e: Enemy, why: 'saw' | 'heard' | 'called', at: V3, ev: GameEvent[]): void {
  e.lastKnown = copy(at)
  if (e.state === 'combat' || e.state === 'call' || e.state === 'stagger') return
  if (why === 'heard') {
    if (e.state !== 'investigate') ev.push({ t: 'enemyAlert', id: e.id, kind: e.kind, why })
    e.state = 'investigate'; e.stateT = 0; e.goal = null; e.path = []; e.alert = Math.max(e.alert, 0.5)
    return
  }
  ev.push({ t: 'enemyAlert', id: e.id, kind: e.kind, why })
  e.state = 'combat'; e.stateT = 0; e.plan = 'none'; e.alert = 1; e.seenT = 0
  e.fire = 'rest'; e.fireT = 0.35
}

export function stepEnemy(e: Enemy, c: Ctx, dt: number): void {
  const def = ENEMY[e.kind]
  e.prev = copy(e.pos)
  e.stateT += dt; e.planT += dt; e.lastHurt += dt; e.seenT += dt
  if (e.burn > 0) { e.burn -= dt; c.hurtEnemy(e, 9 * dt, v3(0, 1, 0)); if (e.hp <= 0) return }

  sense(e, c, dt, def)

  if (e.state === 'stagger') {
    e.stagger -= dt
    e.vel.x = damp(e.vel.x, 0, 6, dt); e.vel.z = damp(e.vel.z, 0, 6, dt)
    if (e.stagger <= 0) { e.state = 'combat'; e.plan = 'none'; e.fire = 'rest'; e.fireT = 0.4 }
    integrate(e, c, dt)
    return
  }
  if (e.kind === 'drone') drone(e, c, dt, def)
  else guard(e, c, dt, def)
  attack(e, c, dt, def)
  integrate(e, c, dt)
}

function sense(e: Enemy, c: Ctx, dt: number, def: EnemyDef): void {
  e.senseT -= dt
  if (e.senseT > 0) return
  e.senseT = 0.09 + c.rng() * 0.03
  const eye = enemyEye(e), d = dist(eye, c.eye)
  e.seen = false
  if (!c.playerAlive) return
  const fight = e.state === 'combat' || e.state === 'call' || e.state === 'stagger'
  // Darkness hides the player, which is why flares are a trade-off.
  const reach = def.sight * (fight ? 1.4 : 0.35 + 0.65 * c.lit)
  if (d > reach) { e.alert = fight ? 1 : Math.max(0, e.alert - 0.03); return }
  const to = norm(sub(c.eye, eye))
  const facing = dot(dirFrom(e.yaw, 0), to)
  if (!fight && facing < 0.25 && d > 2.2) { e.alert = Math.max(0, e.alert - 0.02); return }
  const chest = v3(c.feet.x, c.feet.y + (c.eye.y - c.feet.y) * 0.62, c.feet.z)
  if (c.world.clear(eye, c.eye, SIGHT) || c.world.clear(eye, chest, SIGHT)) {
    e.seen = true; e.seenT = 0; e.lastKnown = copy(c.feet)
    if (!fight) {
      e.alert += 0.1 * (1.4 + (1 - d / reach) * 5) * (e.state === 'investigate' ? 1.7 : 1)
      if (e.alert >= 1) alertEnemy(e, 'saw', c.feet, c.ev)
    }
  }
}

function guard(e: Enemy, c: Ctx, dt: number, def: EnemyDef): void {
  const here = e.pos
  let speed = 0
  e.crouch = false

  if (e.state === 'idle') {
    if (e.patrol) {
      if (!e.path.length) {
        const to = distXZ(here, e.home) < 1.2 ? e.patrol : e.home
        if (e.stateT > 2.4) { go(e, c, to, 6000); e.stateT = 0 }
      }
      speed = def.speed * 0.36
      if (e.path.length) e.stateT = 0
    }
  } else if (e.state === 'investigate') {
    if (!e.goal) { e.goal = copy(e.lastKnown); go(e, c, e.goal, 12000) }
    speed = def.speed * 0.62
    if (!e.path.length) {
      e.yaw += Math.sin(e.stateT * 1.3) * dt * 1.4
      if (e.stateT > 9) { e.state = 'idle'; e.alert = 0; e.goal = null; go(e, c, e.home, 12000) }
    }
  } else if (e.state === 'call') {
    // Standing still with a raised hand: the player's cue to interrupt.
    faceTo(e, c.eye, 5, dt)
    if (e.stateT > 1.8) {
      c.ev.push({ t: 'enemyCall', id: e.id, on: false, done: true })
      e.state = 'combat'; e.plan = 'none'; e.fire = 'rest'; e.fireT = 0.5
      c.reinforce(e)
    }
  } else {
    if (!c.called.has(e.area) && e.kind === 'guard' && e.stateT > 1.1 && e.seenT < 2.5 && e.fire !== 'tell' && e.fire !== 'burst' && dist(here, c.feet) > 6) {
      c.called.add(e.area)
      e.state = 'call'; e.stateT = 0; e.path = []; e.goal = null
      c.ev.push({ t: 'enemyCall', id: e.id, on: true, done: false })
      return
    }
    const busy = e.fire === 'tell' || e.fire === 'burst'
    if (e.plan === 'none' || (e.planT > 14 && !busy)) choosePlan(e, c)
    const d = dist(here, c.feet)
    switch (e.plan) {
      case 'cover': case 'flank': {
        if (!e.atGoal) {
          speed = def.speed * (e.plan === 'flank' ? 1.18 : 1.05)
          if (!e.path.length) { e.atGoal = true; e.planT = 0; e.peeks = 0 }
          if (e.planT > 7) e.plan = 'none'
        } else {
          // Crouch while resting, stand to shoot.
          e.crouch = e.fire === 'rest'
          faceTo(e, e.seenT < 3 ? c.eye : add(e.lastKnown, v3(0, 1.4, 0)), 9, dt)
          if (e.peeks >= 3 || (e.fire === 'ready' && e.seenT > 2.2)) e.plan = e.seenT > 3.5 ? 'search' : 'none'
          if (e.plan === 'search') { e.goal = null; e.planT = 0 }
          if (d < 3.4 && e.seen) e.plan = 'none'
        }
        break
      }
      case 'push': {
        if (e.seen && d < def.range * 0.62) { e.path = []; faceTo(e, c.eye, 8, dt) } else {
          speed = def.speed
          if (e.planT > 0.9 || !e.path.length) { go(e, c, e.lastKnown, 14000); e.planT = 0 }
        }
        if (e.kind === 'guard' && e.stateT > 5 && d > 8) e.plan = 'none'
        break
      }
      default: {
        speed = def.speed * 0.8
        if (!e.goal) { e.goal = copy(e.lastKnown); go(e, c, e.goal, 14000) }
        if (e.seen) e.plan = 'none'
        else if (!e.path.length && e.planT > 5) { e.state = 'investigate'; e.stateT = 0; e.goal = null }
      }
    }
    if (busy) speed *= 0.25
  }
  follow(e, c, speed, dt)
}

/** Pick a role: one guard pins from cover while another works round the side. */
function choosePlan(e: Enemy, c: Ctx): void {
  e.planT = 0; e.atGoal = false; e.goal = null; e.path = []
  const mates = c.enemies.filter((o) => o !== e && o.kind !== 'drone' && o.hp > 0 && o.state === 'combat' && dist(o.pos, e.pos) < 30)
  const flankers = mates.filter((o) => o.plan === 'flank').length
  if (e.kind === 'breacher') { e.plan = 'push'; go(e, c, e.lastKnown, 14000, true); return }
  const flank = mates.length > 0 && flankers < Math.ceil(mates.length / 2) && c.rng() < 0.75
  const spot = findCover(e, c, flank, mates)
  if (spot) {
    e.plan = flank ? 'flank' : 'cover'; e.goal = spot
    if (go(e, c, spot, 14000, flank)) return
  }
  e.plan = 'push'
}

function findCover(e: Enemy, c: Ctx, flank: boolean, mates: Enemy[]): V3 | null {
  const { nav, world } = c
  const reach = flank ? 17 : 11
  let best: V3 | null = null, bs = -Infinity, tests = 0
  const anchor = mates.length ? norm(sub(mates[0].pos, c.feet)) : norm(sub(e.pos, c.feet))
  const n = nav.coverNodes.length, start = Math.floor(c.rng() * n)
  // Walk the list from a random start with a coprime stride so choices vary but stay cheap.
  for (let i = 0; i < n && tests < 22; i++) {
    const k = nav.coverNodes[(start + i * 37) % n]
    const p = nav.pos(k)
    const de = dist(p, e.pos)
    if (de > reach || Math.abs(p.y - e.pos.y) > 4 || p.y < c.water - 0.7) continue
    const dp = dist(p, c.feet)
    if (dp < 4.5 || dp > ENEMY[e.kind].range) continue
    if (mates.some((o) => o.goal && dist(o.goal, p) < 1.6)) continue
    tests++
    if (world.clear(v3(p.x, p.y + 0.8, p.z), c.eye, SIGHT)) continue
    const sees = world.clear(v3(p.x, p.y + 1.6, p.z), c.eye, SIGHT)
    const side = 1 - dot(anchor, norm(sub(p, c.feet)))
    const s = (sees ? 6 : 0) - de * 0.28 - Math.abs(dp - 11) * 0.3 + (flank ? side * 6 : 0) + c.rng()
    if (s > bs) { bs = s; best = p }
  }
  return best
}

function drone(e: Enemy, c: Ctx, dt: number, def: EnemyDef): void {
  e.bob += dt
  let goal: V3 | null = null, speed = def.speed
  if (e.state === 'idle') {
    speed *= 0.3
    const to = e.patrol && Math.floor((e.bob / 7) % 2) ? e.patrol : e.home
    goal = add(to, v3(Math.sin(e.bob * 0.7) * 0.4, Math.sin(e.bob * 1.3) * 0.15, Math.cos(e.bob * 0.6) * 0.4))
    e.yaw += dt * 0.5
    e.pitch = damp(e.pitch, 0, 3, dt)
    if (!c.world.clear(e.pos, goal, MOVE)) goal = null
  } else if (e.state === 'investigate') {
    speed *= 0.6
    goal = hoverPath(e, c, e.lastKnown)
    faceTo(e, add(e.lastKnown, v3(0, 1, 0)), 3, dt)
    if (e.stateT > 8) { e.state = 'idle'; e.alert = 0; e.home = copy(e.pos); e.patrol = null }
  } else {
    faceTo(e, c.eye, e.fire === 'tell' || e.fire === 'burst' ? 5 : 9, dt)
    if (e.seenT < 0.6) {
      e.path = []
      if (!e.goal || e.planT > 1.9 || dist(e.pos, e.goal) < 0.8) {
        e.planT = c.rng() * 0.7
        e.goal = null
        for (let k = 0; k < 7 && !e.goal; k++) {
          if (c.rng() < 0.35) e.orbit = -e.orbit
          // Every so often swing wide to get behind the player.
          const wide = c.rng() < 0.4
          const a = Math.atan2(e.pos.z - c.feet.z, e.pos.x - c.feet.x) + e.orbit * (wide ? 1.7 : 0.75) * (0.6 + c.rng() * 0.7)
          const r = 5.4 + c.rng() * 4.2
          const g = v3(c.feet.x + Math.cos(a) * r, c.feet.y + 1.7 + c.rng() * 1.7, c.feet.z + Math.sin(a) * r)
          if (c.world.clear(e.pos, g, MOVE) && !c.world.overlap(g.x - 0.6, g.y - 0.5, g.z - 0.6, g.x + 0.6, g.y + 0.5, g.z + 0.6) && c.world.clear(g, c.eye, SIGHT)) e.goal = g
        }
      }
      goal = e.goal
      if (e.fire === 'tell' || e.fire === 'burst') speed *= 0.22
    } else goal = hoverPath(e, c, e.lastKnown)
  }
  let want = v3()
  if (goal) {
    const d = sub(goal, e.pos), l = len(d)
    want = mul(norm(d), Math.min(speed, l * 2.4))
  }
  // Keep off the water and away from other drones.
  if (e.pos.y < c.water + 0.8) want.y = 2.5
  for (const o of c.enemies) if (o !== e && o.kind === 'drone') {
    const d = dist(o.pos, e.pos)
    if (d < 1.5 && d > 0.01) want = addScaled(want, sub(e.pos, o.pos), (1.5 - d) * 3 / d)
  }
  e.vel.x = damp(e.vel.x, want.x, 4.2, dt); e.vel.y = damp(e.vel.y, want.y, 4.2, dt); e.vel.z = damp(e.vel.z, want.z, 4.2, dt)
}

/** Follow the ground path at hover height; returns the current waypoint. */
function hoverPath(e: Enemy, c: Ctx, to: V3): V3 | null {
  const lift = 1.75
  if (e.planT > (e.path.length ? 2.2 : 0.8)) {
    e.planT = 0
    const p = c.nav.path(v3(e.pos.x, e.pos.y - lift, e.pos.z), to, { limit: 5000, crouch: false })
    e.path = p ?? []; e.pathI = 0
  }
  if (!e.path.length) return null
  while (e.pathI < e.path.length && distXZ(e.pos, e.path[e.pathI]) < 0.7) e.pathI++
  if (e.pathI >= e.path.length) { e.path = []; return null }
  return add(e.path[e.pathI], v3(0, lift, 0))
}

function attack(e: Enemy, c: Ctx, dt: number, def: EnemyDef): void {
  const from = muzzle(e)
  const want = norm(sub(add(c.eye, v3(0, -0.28, 0)), from))
  // The aim lags, so strafing during the wind-up is a real defence.
  const track = e.fire === 'burst' ? 2.6 : 7
  const k = 1 - Math.exp(-track * dt)
  e.aim = norm(v3(e.aim.x + (want.x - e.aim.x) * k, e.aim.y + (want.y - e.aim.y) * k, e.aim.z + (want.z - e.aim.z) * k))
  if (e.kind !== 'drone') e.pitch = damp(e.pitch, e.state === 'combat' ? pitchTo(from, c.eye) : 0, 8, dt)
  e.fireT -= dt
  if (e.state !== 'combat' || !c.playerAlive) {
    if (e.fire === 'tell') { e.fire = 'rest'; e.fireT = 0.5 }
    return
  }
  const d = dist(from, c.eye)
  switch (e.fire) {
    case 'rest':
      if (e.fireT <= 0) e.fire = 'ready'
      break
    case 'ready': {
      const settled = e.kind === 'drone' || e.plan === 'push' || e.atGoal
      if (!e.seen || d > def.range || !settled) break
      // Attack tokens: only a few enemies shoot at once.
      const busy = c.enemies.filter((o) => o !== e && (o.fire === 'tell' || o.fire === 'burst')).length
      if (busy >= c.diff.tokens) break
      if (!c.world.clear(from, c.eye, SIGHT)) break
      e.fire = 'tell'; e.fireT = def.tell * c.diff.tell
      c.ev.push({ t: 'enemyTell', id: e.id, kind: e.kind, time: e.fireT })
      break
    }
    case 'tell':
      if (e.fireT <= 0) {
        if (e.seenT > 0.5) { e.fire = 'rest'; e.fireT = 0.3; break }
        e.fire = 'burst'; e.left = def.shots; e.fireT = 0
      }
      break
    case 'burst':
      if (e.fireT <= 0) {
        for (let i = 0; i < def.pellets; i++) c.shoot(e, from, spreadDir(e.aim, def.spread * c.diff.aim * Math.PI / 180, c.rng))
        c.ev.push({ t: 'enemyShot', id: e.id, kind: e.kind, pos: from, dir: e.aim })
        e.fireT = def.gap
        if (--e.left <= 0) { e.fire = 'rest'; e.fireT = def.rest * (0.8 + c.rng() * 0.6); e.peeks++ }
      }
  }
}

function go(e: Enemy, c: Ctx, to: V3, limit: number, wide = false): boolean {
  const feet = c.feet
  const cost = wide ? (n: number): number => {
    const d = Math.hypot(c.nav.x[n] - feet.x, c.nav.z[n] - feet.z)
    return d < 6 ? (6 - d) * 0.35 : 0
  } : undefined
  const p = c.nav.path(e.pos, to, { limit, cost })
  e.path = p ?? []; e.pathI = 0; e.stuckT = 0
  return p !== null
}

function follow(e: Enemy, c: Ctx, speed: number, dt: number): void {
  let wx = 0, wz = 0
  if (e.path.length && speed > 0) {
    while (e.pathI < e.path.length && distXZ(e.pos, e.path[e.pathI]) < 0.32) e.pathI++
    if (e.pathI >= e.path.length) e.path = []
    else {
      const t = e.path[e.pathI], d = distXZ(e.pos, t)
      wx = (t.x - e.pos.x) / d; wz = (t.z - e.pos.z) / d
      const face = e.state === 'combat' && e.seenT < 1 && e.plan !== 'flank' ? yawTo(e.pos, c.feet) : Math.atan2(-wx, -wz)
      e.yaw += clamp(wrapAngle(face - e.yaw), -8 * dt, 8 * dt)
      e.stuckT = Math.hypot(e.vel.x, e.vel.z) < speed * 0.2 ? e.stuckT + dt : 0
      if (e.stuckT > 0.9) { e.path = []; e.stuckT = 0; if (e.state === 'combat') e.plan = 'none' }
    }
  }
  const slow = 1 - clamp((c.water - e.pos.y) / 1.3, 0, 1) * 0.5
  for (const o of c.enemies) if (o !== e && o.kind !== 'drone') {
    const d = distXZ(o.pos, e.pos)
    if (d < 0.8 && d > 0.01 && Math.abs(o.pos.y - e.pos.y) < 1) { wx += (e.pos.x - o.pos.x) / d * 0.5; wz += (e.pos.z - o.pos.z) / d * 0.5 }
  }
  const a = 26 * dt
  e.vel.x = approach(e.vel.x, wx * speed * slow, a); e.vel.z = approach(e.vel.z, wz * speed * slow, a)
}

function faceTo(e: Enemy, p: V3, rate: number, dt: number): void {
  const o = e.kind === 'drone' ? e.pos : enemyEye(e)
  e.yaw += wrapAngle(yawTo(o, p) - e.yaw) * (1 - Math.exp(-rate * dt))
  if (e.kind === 'drone') e.pitch += (pitchTo(o, p) - e.pitch) * (1 - Math.exp(-rate * dt))
}

function integrate(e: Enemy, c: Ctx, dt: number): void {
  if (e.kind === 'drone') {
    const p = v3(e.pos.x, e.pos.y - 0.25, e.pos.z)
    const r = c.world.move(p, 0.38, 0.5, e.vel.x * dt, e.vel.y * dt, e.vel.z * dt, 0, false)
    if (r.hitX) e.vel.x *= -0.3
    if (r.hitZ) e.vel.z *= -0.3
    e.pos.x = p.x; e.pos.y = p.y + 0.25; e.pos.z = p.z
    return
  }
  e.crouchA = damp(e.crouchA, e.crouch ? 1 : 0, 9, dt)
  e.vel.y = e.grounded ? -1 : e.vel.y - 17 * dt
  const r = c.world.move(e.pos, 0.3, 1.75, e.vel.x * dt, e.vel.y * dt, e.vel.z * dt, 0.42, e.grounded)
  e.grounded = r.ground
  // Drowning: water over the head for a while.
  e.wet = c.water > e.pos.y + 1.7 ? e.wet + dt : 0
  if (e.wet > 4) c.hurtEnemy(e, 40 * dt, v3(0, 1, 0))
}

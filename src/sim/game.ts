/** The whole game as a deterministic fixed-step simulation. No rendering, audio or DOM types in here. */
import {
  type Rng, type V3, add, addScaled, clamp, copy, dirFrom, dist, distXZ, dot, len, makeRng, mul, norm, spreadDir, sub, v3,
} from './math.ts'
import { type Box, type Hit, MOVE, SHOT, SIGHT, World, rayCapsule, raySphere } from './world.ts'
import { Nav } from './nav.ts'
import { type AreaId, type CargoDef, type Level, buildLevel } from './level.ts'
import { type Player, TUNE, eyePos, makePlayer, stepPlayer } from './player.ts'
import { type Arsenal, type Ammo, MELEE, SLOTS, WEAPONS, makeArsenal, stepArsenal } from './weapons.ts'
import { type Ctx, type Enemy, alertEnemy, enemyEye, makeEnemy, stepEnemy } from './enemies.ts'
import { type Boss, type BossHooks, couplingOpen, couplingPos, hurtCoupling, makeBoss, stepBoss } from './boss.ts'
import { type Score, award, finalResult, makeScore, stepScore, type Result } from './score.ts'
import { DIFFICULTY, type Difficulty, type EnemyKind, type GameEvent, type Input, type WeaponId } from './types.ts'
import { floodLevel, floodTime } from './water.ts'

export const DT = 1 / 60
export const HOLD_TIME = 70

export interface Bolt { id: number; pos: V3; prev: V3; vel: V3; dmg: number; life: number; boss: boolean }
export interface Flare { id: number; pos: V3; prev: V3; vel: V3; life: number; stuck: boolean; on: boolean }
export interface CargoState { def: CargoDef; phase: number; pos: V3; prev: V3; vel: V3; box: Box; hp: number; state: 'swing' | 'fall' | 'down'; angle: number }
export interface BarrelState { hp: number; fuse: number; dead: boolean }
export interface PickupState { kind: string; pos: V3; taken: boolean; amount: number }
export interface CircuitState { main: number; emerg: number; failed: boolean; dead: boolean; t: number }

/** Built once and shared between runs, since navigation takes a moment to generate. */
export interface Stage { level: Level; world: World; nav: Nav }
export function makeStage(): Stage {
  const level = buildLevel()
  const world = new World(level.boxes)
  return { level, world, nav: new Nav(world) }
}

export interface GameOptions { difficulty: Difficulty; seed: number; stage?: Stage; startArea?: AreaId }

export class Game {
  readonly level: Level
  readonly world: World
  readonly nav: Nav
  readonly rng: Rng
  readonly difficulty: Difficulty
  readonly events: GameEvent[] = []
  player: Player
  arms: Arsenal = makeArsenal()
  enemies: Enemy[] = []
  boss: Boss
  bolts: Bolt[] = []
  flares: Flare[] = []
  cargo: CargoState[] = []
  barrels: BarrelState[]
  pickups: PickupState[]
  circuits: CircuitState[]
  score: Score = makeScore()
  time = 0
  floodClock = 0
  water = floodLevel(0)
  area = 0
  progress = 0
  doneInteracts = new Set<string>()
  useId: string | null = null
  useT = 0
  objective = ''
  hold = { on: false, t: 0, wave: 0, landed: false }
  /** Main door grinding open while Wardens close in. */
  cycle: { id: string; t: number; len: number; wave: number } | null = null
  dead = 0
  finished: Result | null = null
  lit = 1
  playerCircuit = 0
  outdoors = false
  unhurtArea = true
  stage: Stage
  private called = new Set<AreaId>()
  private ids = 1
  private checkpoint: { area: number; clock: number; ammo: Record<WeaponId, Ammo>; pos: V3; yaw: number }
  private cargoHurt = 0
  private steamT = 0
  private killsThisShot = 0
  private pendingBlasts: { t: number; pos: V3; size: number; barrel: boolean }[] = []

  constructor(o: GameOptions) {
    this.stage = o.stage ?? makeStage()
    this.level = this.stage.level; this.world = this.stage.world; this.nav = this.stage.nav
    this.difficulty = o.difficulty
    this.rng = makeRng(o.seed)
    const D = DIFFICULTY[o.difficulty]
    for (const b of this.world.boxes) b.active = true
    this.world.movers = []
    for (const g of this.level.gates) { g.open = !!g.startOpen; g.sealed = false; if (g.open) this.world.boxes[g.box].active = false }
    this.world.boxes[this.level.aircraft].active = false
    this.player = makePlayer(this.level.start, this.level.startYaw)
    this.boss = makeBoss(D.hp)
    this.barrels = this.level.barrels.map(() => ({ hp: 26, fuse: 0, dead: false }))
    this.pickups = this.level.pickups.map((p) => ({ kind: p.kind, pos: copy(p.pos), taken: false, amount: 1 }))
    this.circuits = this.level.circuits.map(() => ({ main: 1, emerg: 0.55, failed: false, dead: false, t: 0 }))
    for (const s of this.level.spawns) if (!s.reserve) this.enemies.push(makeEnemy(this.ids++, s.kind, s.pos, s.yaw, s.area, D.hp, s.patrol ?? null))
    this.cargo = this.level.cargo.map((def, i) => {
      const pos = v3(def.anchor.x, def.anchor.y - def.length, def.anchor.z)
      const box: Box = {
        id: -100 - i, min: v3(), max: v3(), mat: 'container', flags: MOVE | SHOT | SIGHT, circuit: 0, tint: def.tint, hidden: true, active: true, kind: 'cargo',
      }
      this.world.movers.push(box)
      const st: CargoState = { def, phase: i * 2.1, pos, prev: copy(pos), vel: v3(), box, hp: 70, state: 'swing', angle: 0 }
      setBox(box, pos, def.size)
      return st
    })
    this.checkpoint = { area: 0, clock: 0, ammo: cloneAmmo(this.arms.ammo), pos: copy(this.level.start), yaw: this.level.startYaw }
    this.setObjective()
    if (o.startArea) this.skipTo(o.startArea)
  }

  get eye(): V3 { return eyePos(this.player) }
  /** Direction bullets leave, including recoil. */
  get aimDir(): V3 { return dirFrom(this.player.yaw + this.arms.kickY, clamp(this.player.pitch + this.arms.kickP, -1.55, 1.55)) }

  /** Advance one tick of 1/60 s. */
  step(input: Input): void {
    const dt = DT, ev = this.events, p = this.player
    if (this.finished) return
    this.time += dt
    const D = DIFFICULTY[this.difficulty]
    if (this.time > 2) this.floodClock += dt * D.water
    this.water = floodLevel(this.floodClock)
    stepScore(this.score, dt)

    if (this.dead > 0) {
      this.dead -= dt
      if (this.dead <= 0) this.respawn()
    } else {
      const gust = this.outdoors && !p.grounded ? Math.sin(this.time * 0.6) * 0.7 + 0.6 : 0
      stepPlayer(p, input, this.world, this.water, v3(gust * 1.6, 0, gust * 0.6), dt, ev)
      const speed = Math.hypot(p.vel.x, p.vel.z)
      const r = stepArsenal(this.arms, input, speed, !p.grounded && !p.swimming, dt, this.rng, ev)
      if (r.shot) this.fire(r.shot.def.id, r.shot.spread)
      if (input.melee && this.arms.meleeT === MELEE.time) ev.push({ t: 'melee', hit: false })
      if (r.swing) this.melee()
      if (p.swimming && !this.level.hulls.some((h) => p.pos.x > h.min.x && p.pos.x < h.max.x && p.pos.y > h.min.y && p.pos.y < h.max.y && p.pos.z > h.min.z && p.pos.z < h.max.z)) {
        p.invuln = 0; this.hurtPlayer(999, null, 'sea')
      }
      if (this.dead <= 0) this.breathe(dt)
      if (this.dead <= 0) this.interact(input, dt)
      this.collect()
    }

    this.stepCargo(dt)
    const ctx = this.ctx(D)
    const near = this.area
    for (const e of this.enemies) {
      const ai = this.areaIndex(e.area)
      if (Math.abs(ai - near) > 1) continue
      stepEnemy(e, ctx, dt)
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0)
    if (near === 3 || this.boss.state === 'falling') stepBoss(this.boss, ctx, this.bossHooks, dt)
    this.stepBolts(dt)
    this.stepFlares(dt)
    for (let i = this.pendingBlasts.length - 1; i >= 0; i--) {
      const b = this.pendingBlasts[i]
      if ((b.t -= dt) <= 0) { this.pendingBlasts.splice(i, 1); this.explode(b.pos, b.size, b.barrel) }
    }
    this.stepVents(dt)
    this.stepPower(dt)
    this.stepCycle(dt)
    this.stepGates()
    this.stepArea()
    if (this.hold.on) this.stepHold(dt)
  }

  private ctx(diff: (typeof DIFFICULTY)[Difficulty]): Ctx {
    return {
      world: this.world, nav: this.nav, rng: this.rng, ev: this.events, enemies: this.enemies, diff,
      eye: this.eye, feet: this.player.pos, playerYaw: this.player.yaw, playerVel: this.player.vel, playerAlive: this.dead <= 0,
      water: this.water, time: this.time, lit: this.lit, called: this.called,
      shoot: (e, from, dir) => {
        const def = { drone: [7, 27], guard: [9, 46], breacher: [7, 34] }[e.kind]
        this.bolts.push({ id: this.ids++, pos: copy(from), prev: copy(from), vel: mul(dir, def[1]), dmg: def[0], life: 2.2, boss: false })
      },
      reinforce: (e) => this.reinforce(e),
      hurtEnemy: (e, dmg, dir) => this.hurtEnemy(e, dmg, dir, false, null),
    }
  }

  // ---------------------------------------------------------------- player attacks

  private fire(id: WeaponId, spread: number): void {
    const def = WEAPONS[id], from = this.eye, dir = this.aimDir, ev = this.events
    ev.push({ t: 'shot', weapon: id, from, dir, charge: 1 })
    this.noise(from, def.loud)
    if (id === 'flare') {
      const d = norm(add(dir, v3(0, 0.05, 0)))
      this.flares.push({ id: this.ids++, pos: addScaled(from, d, 0.4), prev: copy(from), vel: mul(d, 26), life: 24, stuck: false, on: true })
      ev.push({ t: 'flare', id: this.ids - 1, pos: from, on: true })
      return
    }
    this.score.shots++
    this.killsThisShot = 0
    let any = false
    for (let i = 0; i < def.pellets; i++) if (this.pellet(id, from, spreadDir(dir, spread, this.rng))) any = true
    if (any) this.score.hits++
    if (this.killsThisShot > 1) award(this.score, 'MULTI', ev)
  }

  private pellet(id: WeaponId, from: V3, dir: V3): boolean {
    const def = WEAPONS[id], ev = this.events
    let o = from, left = def.range, travelled = 0
    for (let pass = 0; pass < 5; pass++) {
      const w = this.world.ray(o, dir, left, SHOT)
      const reach = w ? w.t : left
      const target = this.pickTarget(o, dir, reach)
      if (target) {
        const pos = addScaled(o, dir, target.t)
        const d = travelled + target.t
        const dmg = def.dmg * (d < def.falloff ? 1 : clamp(1 - (d - def.falloff) / (def.range - def.falloff), 0.2, 1)) * (target.crit ? def.crit : 1)
        ev.push({ t: 'tracer', weapon: id, from, to: pos })
        if (target.enemy) {
          ev.push({ t: 'impact', weapon: id, pos, n: mul(dir, -1), mat: target.enemy.kind === 'drone' ? 'armour' : target.crit ? 'flesh' : 'armour' })
          this.hurtEnemy(target.enemy, dmg, dir, target.crit, id, pos)
          if (id === 'arc') this.chain(target.enemy, pos)
        } else if (target.coupling >= 0) {
          ev.push({ t: 'impact', weapon: id, pos, n: mul(dir, -1), mat: 'armour' })
          this.hitCoupling(target.coupling, dmg / (target.crit ? def.crit : 1), pos, dir)
        } else {
          ev.push({ t: 'impact', weapon: id, pos, n: mul(dir, -1), mat: 'armour' })
          return false
        }
        return true
      }
      if (!w) {
        ev.push({ t: 'tracer', weapon: id, from, to: addScaled(o, dir, left) })
        this.hitWater(id, o, dir, left)
        return false
      }
      const pos = addScaled(o, dir, w.t)
      if (w.box.kind === 'glass' || w.box.kind === 'breakable') {
        this.smash(w.box, pos, dir)
        o = addScaled(pos, dir, 0.02); left -= w.t + 0.02; travelled += w.t
        continue
      }
      ev.push({ t: 'tracer', weapon: id, from, to: pos })
      this.hitWater(id, o, dir, w.t)
      ev.push({ t: 'impact', weapon: id, pos, n: v3(w.nx, w.ny, w.nz), mat: w.box.mat })
      const hitB = this.hitBox(w, def.dmg, pos)
      if (id === 'arc' && pos.y < this.water + 0.15) this.electrify(pos)
      return hitB
    }
    return false
  }

  private hitWater(id: WeaponId, o: V3, dir: V3, max: number): void {
    if (dir.y >= 0 || o.y < this.water) return
    const t = (this.water - o.y) / dir.y
    if (t > max) return
    const pos = addScaled(o, dir, t)
    this.events.push({ t: 'splash', pos, size: id === 'rivet' ? 0.3 : 0.45 })
    if (id === 'arc') this.electrify(pos)
  }

  /** Barrels and cargo react to being shot. Returns true when it counts as a hit. */
  private hitBox(h: Hit, dmg: number, pos: V3): boolean {
    const i = this.level.barrels.findIndex((b) => b.box === h.box.id)
    if (i >= 0) { this.hurtBarrel(i, dmg); return true }
    if (h.box.kind === 'cargo') {
      const c = this.cargo.find((k) => k.box === h.box)!
      this.hurtCargo(c, dmg)
      void pos
      return true
    }
    return false
  }

  private pickTarget(o: V3, d: V3, reach: number): { t: number; enemy: Enemy | null; coupling: number; crit: boolean } | null {
    let best: { t: number; enemy: Enemy | null; coupling: number; crit: boolean } | null = null
    const take = (t: number, enemy: Enemy | null, coupling: number, crit: boolean): void => {
      if (t >= 0 && t < reach && (!best || t < best.t)) best = { t, enemy, coupling, crit }
    }
    for (const e of this.enemies) {
      if (e.hp <= 0) continue
      if (e.kind === 'drone') {
        const eyeAt = addScaled(e.pos, dirFrom(e.yaw, e.pitch), 0.3)
        const te = raySphere(o, d, eyeAt, 0.17)
        take(raySphere(o, d, e.pos, 0.42), e, -1, false)
        if (te >= 0) take(te - 0.02, e, -1, true)
      } else {
        const h = 1.55 - e.crouchA * 0.55
        take(rayCapsule(o, d, e.pos, h, 0.34), e, -1, false)
        take(raySphere(o, d, v3(e.pos.x, e.pos.y + 1.68 - e.crouchA * 0.6, e.pos.z), 0.19), e, -1, true)
      }
    }
    const b = this.boss
    if (this.area === 3 && b.state !== 'sleep' && b.state !== 'dead') {
      for (let i = 0; i < 3; i++) if (couplingOpen(b, i)) {
        const t = raySphere(o, d, couplingPos(b, i), 0.62)
        if (t >= 0) take(Math.max(0, t - 0.6), null, i, false)
      }
      take(raySphere(o, d, b.pos, 1.35), null, -1, false)
    }
    return best
  }

  private chain(first: Enemy, at: V3): void {
    const pts = [at]
    const hit = new Set([first])
    let cur = first
    const wet = first.kind !== 'drone' && this.water > first.pos.y + 0.05
    for (let n = 0; n < 3; n++) {
      let best: Enemy | null = null, bd = wet ? 9 : 6.5
      for (const e of this.enemies) {
        if (e.hp <= 0 || hit.has(e)) continue
        const d = dist(e.pos, cur.pos)
        if (d < bd && this.world.clear(enemyEye(cur), enemyEye(e), SHOT)) { bd = d; best = e }
      }
      if (!best) break
      hit.add(best); cur = best
      pts.push(add(best.pos, v3(0, best.kind === 'drone' ? 0 : 1.1, 0)))
      this.hurtEnemy(best, 52, norm(sub(best.pos, first.pos)), false, 'arc', pts[pts.length - 1])
      award(this.score, 'CHAIN', this.events)
    }
    if (pts.length > 1) this.events.push({ t: 'arc', pts })
    if (wet) this.electrify(v3(first.pos.x, this.water, first.pos.z), hit)
  }

  /** Arc fire into water shocks everyone standing in it. */
  private electrify(at: V3, skip = new Set<Enemy>()): void {
    for (const e of [...this.enemies]) {
      if (e.kind === 'drone' || skip.has(e) || e.hp <= 0 || this.water < e.pos.y + 0.05 || dist(e.pos, at) > 8) continue
      this.events.push({ t: 'arc', pts: [at, add(e.pos, v3(0, 0.6, 0))] })
      this.hurtEnemy(e, 58, v3(0, 1, 0), false, 'arc')
      award(this.score, 'SHOCK', this.events)
    }
    if (this.player.wade > 0.02 && dist(this.player.pos, at) < 3.2) this.hurtPlayer(9, at, 'shock')
  }

  private melee(): void {
    const o = this.eye, d = dirFrom(this.player.yaw, this.player.pitch)
    this.noise(o, 5)
    let hit = false
    for (const e of [...this.enemies]) {
      const c = e.kind === 'drone' ? e.pos : add(e.pos, v3(0, 1.1, 0))
      const to = sub(c, o), l = len(to)
      if (l > MELEE.range + 0.3 || dot(norm(to), d) < 0.72) continue
      const back = e.state === 'idle' || e.state === 'investigate'
      this.events.push({ t: 'impact', weapon: 'melee', pos: addScaled(c, norm(to), -0.35), n: mul(d, -1), mat: 'armour' })
      e.vel.x += d.x * 6; e.vel.z += d.z * 6
      this.hurtEnemy(e, back ? 160 : MELEE.dmg, d, false, null, c, true)
      hit = true
      break
    }
    if (!hit) {
      const h = this.world.ray(o, d, MELEE.range, SHOT)
      if (h) {
        const pos = addScaled(o, d, h.t)
        if (h.box.kind === 'glass' || h.box.kind === 'breakable') this.smash(h.box, pos, d)
        else { this.hitBox(h, 20, pos); this.events.push({ t: 'impact', weapon: 'melee', pos, n: v3(h.nx, h.ny, h.nz), mat: h.box.mat }) }
        hit = true
      }
    }
    if (hit) this.events.push({ t: 'melee', hit: true })
  }

  smash(b: Box, pos: V3, dir: V3): void {
    if (!b.active) return
    b.active = false
    this.events.push({ t: 'break', box: b.id, pos, dir, glass: b.kind === 'glass' })
    this.noise(pos, 13)
  }

  // ---------------------------------------------------------------- damage

  private hurtEnemy(e: Enemy, dmg: number, dir: V3, crit: boolean, by: WeaponId | null, at?: V3, isMelee = false): void {
    if (e.hp <= 0) return
    e.hp -= dmg
    e.lastHurt = 0
    const kill = e.hp <= 0
    if (at) this.events.push({ t: 'hit', id: e.id, pos: at, dir, dmg, crit, kill })
    if (crit && at) this.score.crits++
    if (!kill) {
      if (at) {
        if (e.state !== 'combat') alertEnemy(e, 'saw', this.player.pos, this.events)
        if ((dmg > 45 || isMelee) && e.state !== 'stagger') {
          if (e.state === 'call') { this.events.push({ t: 'enemyCall', id: e.id, on: false, done: false }); award(this.score, 'SILENCED', this.events) }
          e.state = 'stagger'; e.stagger = isMelee ? 0.75 : 0.4; e.fire = 'rest'; e.fireT = 0.7; e.path = []
        }
        if (e.kind === 'drone') e.vel = addScaled(e.vel, dir, dmg * 0.07)
      }
      return
    }
    const ev = this.events, s = this.score, p = this.player
    ev.push({ t: 'enemyDeath', id: e.id, kind: e.kind, pos: copy(e.pos), dir: copy(dir) })
    if (e.state === 'call') { ev.push({ t: 'enemyCall', id: e.id, on: false, done: false }); award(s, 'SILENCED', ev) }
    s.kills++
    if (by) { s.byWeapon[by]++; this.killsThisShot++ }
    award(s, 'KILL', ev)
    if (crit) award(s, 'HEADSHOT', ev)
    if (isMelee) award(s, 'MELEE', ev)
    if (e.burn > 0) award(s, 'BURN', ev)
    if (by || isMelee) {
      if (p.sliding) award(s, 'SLIDE', ev)
      else if (!p.grounded && !p.swimming && p.airT > 0.15) award(s, 'AIRBORNE', ev)
    }
    if (this.time - s.lastKillT < 1.6 && this.killsThisShot <= 1) award(s, 'MULTI', ev)
    s.lastKillT = this.time
    const roll = this.rng()
    const kind = e.kind === 'drone' ? (roll < 0.22 ? 'ammo' : '') : roll < 0.5 ? 'ammo' : roll < 0.72 ? 'health' : ''
    if (kind) this.pickups.push({ kind, pos: v3(e.pos.x, this.floorBelow(e.pos), e.pos.z), taken: false, amount: 0.5 })
  }

  private floorBelow(p: V3): number {
    const h = this.world.ray(v3(p.x, p.y + 0.4, p.z), v3(0, -1, 0), 8, MOVE)
    return h ? p.y + 0.4 - h.t : p.y
  }

  private hitCoupling(i: number, dmg: number, pos: V3, dir: V3): void {
    const D = DIFFICULTY[this.difficulty]
    const broke = hurtCoupling(this.boss, i, dmg, this.ctx(D), this.bossHooks)
    this.events.push({ t: 'hit', id: -1, pos, dir, dmg, crit: true, kill: broke })
    if (broke) award(this.score, 'COUPLING', this.events)
  }

  hurtPlayer(dmg: number, from: V3 | null, kind: 'shot' | 'blast' | 'steam' | 'drown' | 'shock' | 'slam' | 'sea'): void {
    const p = this.player
    if (this.dead > 0 || this.finished || p.invuln > 0) return
    const d = dmg * (kind === 'drown' ? 1 : DIFFICULTY[this.difficulty].dmg)
    p.hp -= d; p.calm = 0
    this.unhurtArea = false
    this.score.damage += d
    this.score.combo = Math.max(0, this.score.combo - d * 0.5)
    this.events.push({ t: 'hurt', dmg: d, from: from ? copy(from) : null, kind })
    if (p.hp <= 0) {
      p.hp = 0
      this.score.deaths++
      this.events.push({ t: 'death', cause: kind })
      if (this.score.deaths >= DIFFICULTY[this.difficulty].lives) this.finish(false)
      else this.dead = 2.2
    }
  }

  private respawn(): void {
    const c = this.checkpoint
    this.dead = 0
    this.player = makePlayer(c.pos, c.yaw)
    this.player.invuln = 2
    // Roll the flood back to when this area was entered so the player is never respawned under water.
    this.floodClock = Math.min(this.floodClock, Math.max(c.clock, 0) + 12)
    this.water = floodLevel(this.floodClock)
    this.area = c.area
    for (const s of SLOTS) {
      const a = this.arms.ammo[s], k = c.ammo[s]
      a.mag = WEAPONS[s].mag; a.reserve = Math.max(a.reserve, k.reserve, Math.round(WEAPONS[s].reserve / 2))
    }
    this.arms.reloadT = 0; this.arms.charging = false; this.arms.charge = 0; this.arms.switchT = 0
    this.bolts = []
    for (const e of this.enemies) if (e.state !== 'idle') { e.state = 'investigate'; e.stateT = 4; e.alert = 0; e.path = []; e.goal = null; e.plan = 'none'; e.fire = 'rest'; e.fireT = 1 }
    if (this.hold.on && !this.hold.landed) this.hold.t = Math.max(0, this.hold.t - 8)
    this.events.push({ t: 'respawn' })
  }

  hurtBarrel(i: number, dmg: number): void {
    const b = this.barrels[i]
    if (b.dead) return
    b.hp -= dmg
    if (b.hp > 0) return
    b.dead = true
    this.world.boxes[this.level.barrels[i].box].active = false
    this.pendingBlasts.push({ t: 0.05 + this.rng() * 0.08, pos: add(this.level.barrels[i].pos, v3(0, 0.5, 0)), size: 1, barrel: true })
  }

  explode(pos: V3, size: number, barrel: boolean): void {
    const R = 4.6 * size, ev = this.events
    ev.push({ t: 'explosion', pos, size })
    this.noise(pos, 34)
    const fall = (d: number): number => clamp(1.15 - d / R, 0, 1)
    for (const e of [...this.enemies]) {
      const c = e.kind === 'drone' ? e.pos : add(e.pos, v3(0, 1, 0)), d = dist(c, pos)
      if (d > R || !this.world.clear(pos, c, SHOT)) continue
      const dir = norm(sub(c, pos)), was = e.hp
      this.hurtEnemy(e, 150 * fall(d) * size, dir, false, null, c)
      if (was > 0 && e.hp <= 0 && barrel) award(this.score, 'BARREL', ev)
      else { e.vel.x += dir.x * 7 * fall(d); e.vel.z += dir.z * 7 * fall(d) }
    }
    const pd = dist(this.eye, pos)
    if (pd < R && this.world.clear(pos, this.eye, SHOT)) {
      const dir = norm(sub(this.eye, pos)), f = fall(pd)
      this.hurtPlayer(52 * f, pos, 'blast')
      this.player.vel = add(this.player.vel, v3(dir.x * 7 * f, 3.5 * f, dir.z * 7 * f))
      if (f > 0.3) this.player.grounded = false
    }
    this.level.barrels.forEach((b, i) => { if (!this.barrels[i].dead && dist(b.pos, pos) < R * 0.8) this.hurtBarrel(i, 100) })
    for (const b of this.world.boxes) {
      if ((b.kind === 'glass' || b.kind === 'breakable') && b.active) {
        const c = mul(add(b.min, b.max), 0.5)
        if (dist(c, pos) < R * 1.3) this.smash(b, c, norm(sub(c, pos)))
      }
    }
    for (const c of this.cargo) if (c.state === 'swing' && dist(c.pos, pos) < R) this.hurtCargo(c, 100)
  }

  /** Sound travels to enemies; walls muffle it. */
  noise(at: V3, radius: number): void {
    for (const e of this.enemies) {
      if (e.state === 'combat' || Math.abs(this.areaIndex(e.area) - this.area) > 1) continue
      const d = dist(e.pos, at)
      if (d > radius) continue
      if (d < radius * 0.55 || this.world.clear(enemyEye(e), at, SIGHT)) alertEnemy(e, 'heard', at, this.events)
    }
  }

  // ---------------------------------------------------------------- moving parts

  private stepBolts(dt: number): void {
    const p = this.player
    const foot = p.pos, h = p.height
    this.bolts = this.bolts.filter((b) => {
      b.prev = copy(b.pos)
      const l = len(b.vel) * dt, d = norm(b.vel)
      const w = this.world.ray(b.pos, d, l, SHOT)
      const reach = w ? w.t : l
      if (this.dead <= 0) {
        // Leaning moves the head, so test it separately.
        const e = this.eye
        const t1 = rayCapsule(b.pos, d, foot, Math.max(0.7, h - 0.3), 0.33), t2 = raySphere(b.pos, d, e, 0.26)
        const t = t1 < 0 ? t2 : t2 < 0 ? t1 : Math.min(t1, t2)
        if (t >= 0 && t <= reach) { this.hurtPlayer(b.dmg, sub(b.pos, mul(d, 6)), 'shot'); return false }
      }
      if (w) {
        const pos = addScaled(b.pos, d, w.t)
        if (w.box.kind === 'glass' || w.box.kind === 'breakable') { this.smash(w.box, pos, d); b.pos = addScaled(pos, d, 0.05); return true }
        const bi = this.level.barrels.findIndex((k) => k.box === w.box.id)
        if (bi >= 0) this.hurtBarrel(bi, 5)
        this.events.push({ t: 'impact', weapon: 'bolt', pos, n: v3(w.nx, w.ny, w.nz), mat: w.box.mat })
        return false
      }
      b.pos = addScaled(b.pos, b.vel, dt)
      if (b.pos.y < this.water && b.prev.y >= this.water) { this.events.push({ t: 'splash', pos: copy(b.pos), size: 0.3 }); return false }
      b.life -= dt
      return b.life > 0
    })
  }

  private stepFlares(dt: number): void {
    this.flares = this.flares.filter((f) => {
      f.prev = copy(f.pos)
      f.life -= dt
      if (!f.stuck) {
        f.vel.y -= 11 * dt
        const l = len(f.vel) * dt, d = norm(f.vel)
        const w = this.world.ray(f.pos, d, l, SHOT)
        const t = this.pickTarget(f.pos, d, w ? w.t : l)
        if (t?.enemy) {
          t.enemy.burn = 4.5
          this.hurtEnemy(t.enemy, WEAPONS.flare.dmg, d, false, 'flare', addScaled(f.pos, d, t.t))
          f.vel = v3(d.x * -1.5, 1, d.z * -1.5)
        } else if (w) {
          if (w.box.kind === 'glass') this.smash(w.box, addScaled(f.pos, d, w.t), d)
          else {
            f.pos = add(addScaled(f.pos, d, w.t), v3(w.nx * 0.06, w.ny * 0.06, w.nz * 0.06))
            const i = this.level.barrels.findIndex((b) => b.box === w.box.id)
            if (i >= 0) this.hurtBarrel(i, 100)
            // Stick to floors and walls, bounce once off steep fast hits.
            if (len(f.vel) > 14 && w.ny < 0.5) {
              const n = v3(w.nx, w.ny, w.nz), k = dot(f.vel, n)
              f.vel = mul(sub(f.vel, mul(n, 2 * k)), 0.25)
            } else { f.stuck = true; f.vel = v3() }
          }
        } else f.pos = addScaled(f.pos, f.vel, dt)
      }
      if (f.pos.y < this.water - 0.1) f.life -= dt * 5
      if (f.life <= 0) { this.events.push({ t: 'flare', id: f.id, pos: copy(f.pos), on: false }); return false }
      return true
    })
  }

  hurtCargo(c: CargoState, dmg: number): void {
    if (c.state !== 'swing') return
    c.hp -= dmg
    if (c.hp <= 0) { c.state = 'fall'; c.vel = v3(c.vel.x, 0, c.vel.z); this.events.push({ t: 'cargoFall', pos: copy(c.pos) }) }
  }

  private stepCargo(dt: number): void {
    this.cargoHurt = Math.max(0, this.cargoHurt - dt)
    const p = this.player
    for (const c of this.cargo) {
      if (c.state === 'down') continue
      c.prev = copy(c.pos)
      if (c.state === 'swing') {
        const w = Math.sqrt(9.8 / c.def.length)
        // The rig lists harder as it sinks, so the arcs grow.
        const amp = c.def.amp * (0.75 + clamp(this.water / 16, 0, 1) * 0.5)
        c.angle = Math.sin(this.time * w + c.phase) * amp
        const off = Math.sin(c.angle) * c.def.length, y = c.def.anchor.y - Math.cos(c.angle) * c.def.length
        c.pos = v3(c.def.anchor.x + (c.def.axis === 'x' ? off : 0), y, c.def.anchor.z + (c.def.axis === 'z' ? off : 0))
        c.vel = mul(sub(c.pos, c.prev), 1 / dt)
      } else {
        c.vel.y -= 20 * dt
        const s = c.def.size
        c.box.active = false
        const foot = v3(c.pos.x, c.pos.y - s.y / 2, c.pos.z)
        const floor = this.world.overlap(foot.x - s.x / 2 + 0.05, foot.y + c.vel.y * dt, foot.z - s.z / 2 + 0.05, foot.x + s.x / 2 - 0.05, foot.y, foot.z + s.z / 2 - 0.05)
        c.box.active = true
        for (const e of [...this.enemies]) {
          if (Math.abs(e.pos.x - c.pos.x) < s.x / 2 + 0.4 && Math.abs(e.pos.z - c.pos.z) < s.z / 2 + 0.4 && e.pos.y < c.pos.y && e.pos.y > foot.y - 1.9) {
            this.hurtEnemy(e, 500, v3(0, -1, 0), false, null, e.pos)
            award(this.score, 'CARGO', this.events)
          }
        }
        if (floor || foot.y < this.water - 3) {
          c.state = 'down'
          if (floor) c.pos.y = floor.max.y + s.y / 2 + 0.01
          this.events.push({ t: 'explosion', pos: v3(c.pos.x, c.pos.y - s.y / 2, c.pos.z), size: 0.35 })
        } else c.pos = addScaled(c.pos, c.vel, dt)
      }
      setBox(c.box, c.pos, c.def.size)
      const b = c.box
      const hw = TUNE.hw
      if (b.min.x < p.pos.x + hw && b.max.x > p.pos.x - hw && b.min.z < p.pos.z + hw && b.max.z > p.pos.z - hw && b.min.y < p.pos.y + p.height && b.max.y > p.pos.y) {
        const v = Math.hypot(c.vel.x, c.vel.z)
        if (this.cargoHurt <= 0 && (v > 1.4 || c.state === 'fall')) {
          this.cargoHurt = 1
          this.hurtPlayer(c.state === 'fall' ? 60 : 6 + v * 4, c.pos, 'slam')
          p.vel = add(p.vel, v3(c.vel.x * 1.6, 2.5, c.vel.z * 1.6)); p.grounded = false
        }
        // Shove the player clear of the box without tunnelling through walls.
        b.active = false
        const sx = p.pos.x - c.pos.x, sz = p.pos.z - c.pos.z
        const ox = c.def.size.x / 2 + hw - Math.abs(sx) + 0.02, oz = c.def.size.z / 2 + hw - Math.abs(sz) + 0.02
        if (ox < oz) this.world.move(p.pos, hw, p.height, Math.sign(sx || 1) * ox, 0, 0, 0.4, p.grounded)
        else this.world.move(p.pos, hw, p.height, 0, 0, Math.sign(sz || 1) * oz, 0.4, p.grounded)
        b.active = true
      }
    }
  }

  ventOn(i: number): boolean {
    const v = this.level.vents[i]
    return (this.time + v.phase) % v.period < v.period * 0.42
  }

  private stepVents(dt: number): void {
    this.steamT = Math.max(0, this.steamT - dt)
    if (this.dead > 0) return
    this.level.vents.forEach((v, i) => {
      if (!this.ventOn(i)) return
      const to = sub(add(this.player.pos, v3(0, 1, 0)), v.pos), along = dot(to, v.dir)
      if (along < 0 || along > 2.3) return
      if (dist(add(this.player.pos, v3(0, 1, 0)), addScaled(v.pos, v.dir, along)) > 0.75) return
      if (this.steamT <= 0) { this.steamT = 0.3; this.hurtPlayer(6, v.pos, 'steam') }
    })
  }

  private stepPower(dt: number): void {
    this.level.circuits.forEach((c, i) => {
      const s = this.circuits[i]
      if (!s.failed && this.water > c.failWater) { s.failed = true; s.t = 0 }
      if (s.failed && !s.dead) {
        s.t += dt
        if (s.t < 2.6) {
          // Stutter before the breaker trips.
          const n = Math.sin(s.t * 47) + Math.sin(s.t * 31.7 + 1.3)
          s.main = n > -0.1 ? 1 - s.t * 0.22 : 0.05
          s.emerg = 0.55
        } else { s.dead = true; s.main = 0; s.emerg = 1; this.events.push({ t: 'power', circuit: i, on: false }) }
      } else if (s.dead) {
        s.t += dt
        // Emergency lamps pulse, then drown too.
        const gone = clamp((this.water - c.failWater - 1.6) / 0.6, 0, 1)
        s.emerg = (0.72 + 0.28 * Math.sin(this.time * 3.1 + i)) * (1 - gone)
      } else s.main = 1 - (Math.sin(this.time * 13.7 + i * 5) > 0.985 ? 0.35 : 0)
    })
    const p = this.player.pos
    const f = this.world.overlap(p.x - 0.1, p.y - 0.3, p.z - 0.1, p.x + 0.1, p.y - 0.001, p.z + 0.1)
    if (f && f.id >= 0) this.playerCircuit = f.circuit
    const s = this.circuits[this.playerCircuit]
    this.outdoors = this.area >= 3 || !this.world.ray(this.eye, v3(0, 1, 0), 30, SOLID_UP)
    let lit = Math.max(s.main, s.emerg * 0.3, this.outdoors ? 0.65 : 0.1)
    for (const k of this.flares) if (dist(k.pos, p) < 9) lit = 1
    this.lit = clamp(lit, 0, 1)
  }

  private stepGates(): void {
    for (const g of this.level.gates) {
      if (g.sealed || this.water < g.sealWater) continue
      const b = this.world.boxes[g.box], p = this.player.pos
      if (g.main && this.progress <= g.area) continue
      const c = mul(add(b.min, b.max), 0.5)
      if (distXZ(c, p) < 1.6) continue
      g.sealed = true; g.open = false; b.active = true; b.kind = 'door'; b.flags = SOLID_UP
      this.events.push({ t: 'gate', id: g.id, box: g.box, open: false, sealed: true })
    }
  }

  private startCycle(id: string): void {
    const g = this.level.gates.find((k) => k.id === id)
    if (!g || g.open || g.sealed) return
    if (!g.cycle) { this.openGate(id); return }
    this.cycle = { id, t: g.cycle, len: g.cycle, wave: 0 }
    this.events.push({ t: 'cycle', box: g.box, time: g.cycle }, { t: 'say', who: 'Control', text: 'Door is cycling. They heard that. Hold until it opens.' })
  }

  private stepCycle(dt: number): void {
    const c = this.cycle
    if (!c) return
    c.t -= dt
    const g = this.level.gates.find((k) => k.id === c.id)!, who = g.guards ?? []
    // Two groups: one at once, one half way.
    if (c.wave < 2 && c.len - c.t > (c.wave ? c.len * 0.5 : 1.2)) {
      const half = Math.ceil(who.length / 2)
      this.spawnWave(this.level.areas[g.area].id, c.wave ? who.slice(half) : who.slice(0, half)); c.wave++
    }
    if (c.t <= 0) { this.cycle = null; this.openGate(c.id); this.setObjective() }
  }

  openGate(id: string): void {
    const g = this.level.gates.find((k) => k.id === id)
    if (!g || g.open || g.sealed) return
    g.open = true
    this.world.boxes[g.box].active = false
    this.events.push({ t: 'gate', id, box: g.box, open: true, sealed: false })
  }

  private breathe(dt: number): void {
    const p = this.player
    p.calm += dt
    if (this.eye.y < this.water - 0.02) {
      p.breath = Math.max(0, p.breath - dt / 11)
      if (p.breath <= 0) this.hurtPlayer(16 * dt, null, 'drown')
    } else p.breath = Math.min(1, p.breath + dt * 0.7)
    if (p.calm > 6 && p.hp < 50 && p.hp > 0) p.hp = Math.min(50, p.hp + 7 * dt)
  }

  // ---------------------------------------------------------------- objectives

  areaIndex(id: AreaId): number { return this.level.areas.findIndex((a) => a.id === id) }

  private setObjective(): void {
    let text = ''
    const a = this.level.areas[this.progress]
    if (a) {
      const o = this.level.objectives.find((k) => k.area === a.id)
      if (o) {
        const left = o.needs.filter((n) => !this.doneInteracts.has(n)).length
        text = left ? o.text.replace('{n}', String(left)) : this.cycle ? 'Hold out until the door opens' : o.done
      }
      if (a.id === 'crane') text = this.boss.state === 'dead' ? 'Climb the stairs to the helipad' : 'Break the three couplings on Halyard'
      if (a.id === 'helipad') {
        text = this.hold.landed ? 'Board the aircraft' : this.hold.on ? 'Hold the pad until pickup' : 'Light the landing beacon'
      }
    }
    if (text !== this.objective) { this.objective = text; if (text) this.events.push({ t: 'objective', text }) }
  }

  /** Where the current objective wants the player: drives the HUD marker and the test bot. */
  goal(): V3 | null {
    const a = this.level.areas[this.progress], p = this.player.pos
    const o = this.level.objectives.find((k) => k.area === a.id)
    if (o) {
      const left = this.level.interacts.filter((k) => o.needs.includes(k.id) && !this.doneInteracts.has(k.id)).sort((m, n) => dist(m.pos, p) - dist(n.pos, p))
      if (left.length) return left[0].pos
      if (this.cycle) return null
      return add(this.level.areas[this.progress + 1].entry, v3(0, 1.2, 0))
    }
    if (a.id === 'crane') return this.boss.state === 'dead' ? add(this.level.areas[this.progress + 1].entry, v3(0, 1.2, 0)) : null
    if (this.hold.landed) return this.level.interacts.find((k) => k.id === 'board')!.pos
    return this.hold.on ? null : this.level.interacts.find((k) => k.id === 'beacon')!.pos
  }

  /** Seconds until the water reaches a height at the current rate. */
  floodIn(y: number): number { return Math.max(0, (floodTime(y) - this.floodClock) / DIFFICULTY[this.difficulty].water) }

  canUse(id: string): boolean {
    if (this.doneInteracts.has(id)) return false
    if (id === 'board') return this.hold.landed
    return true
  }

  private interact(i: Input, dt: number): void {
    const e = this.eye, d = dirFrom(this.player.yaw, this.player.pitch)
    let best: string | null = null, bs = 0.55
    for (const k of this.level.interacts) {
      if (!this.canUse(k.id)) continue
      const to = sub(k.pos, e), l = len(to)
      const reach = k.id === 'board' ? 4.2 : 2.5
      if (l > reach) continue
      const s = dot(norm(to), d)
      if (s > bs) { bs = s; best = k.id }
    }
    if (best !== this.useId) { this.useId = best; this.useT = 0 }
    if (!best) return
    const def = this.level.interacts.find((k) => k.id === best)!
    if (!i.interact) { this.useT = Math.max(0, this.useT - dt * 3); return }
    this.useT += dt
    if (this.useT < def.hold) return
    this.doneInteracts.add(best)
    this.useId = null; this.useT = 0
    this.events.push({ t: 'interact', id: best, pos: copy(def.pos) })
    this.noise(def.pos, 9)
    for (const o of this.level.objectives) if (o.needs.includes(best) && o.needs.every((n) => this.doneInteracts.has(n))) this.startCycle(o.opens)
    if (best === 'beacon') { this.hold.on = true; this.hold.t = 0; this.events.push({ t: 'say', who: 'Petrel Two', text: 'Beacon seen. Seventy seconds out. Keep that pad clear.' }) }
    if (best === 'board') { this.finish(true); return }
    this.setObjective()
  }

  private stepArea(): void {
    const p = this.player.pos
    for (let i = 0; i < this.level.areas.length; i++) {
      const a = this.level.areas[i]
      if (p.x < a.min.x || p.x > a.max.x || p.y < a.min.y || p.y > a.max.y || p.z < a.min.z || p.z > a.max.z) continue
      if (i === this.area && i <= this.progress && this.time > DT * 2) break
      this.area = i
      if (i > this.progress || this.time <= DT * 2) {
        if (i > this.progress && this.unhurtArea) award(this.score, 'UNTOUCHED', this.events)
        this.unhurtArea = true
        this.progress = Math.max(this.progress, i)
        this.checkpoint = { area: i, clock: this.floodClock, ammo: cloneAmmo(this.arms.ammo), pos: copy(a.entry), yaw: a.entryYaw }
        this.events.push({ t: 'area', id: a.id, name: a.name })
        if (a.id === 'crane' && this.boss.state === 'sleep') {
          this.boss.state = 'wake'; this.boss.t = 0
          this.events.push({ t: 'boss', what: 'wake', pos: copy(this.boss.pos) })
        }
        this.setObjective()
      }
      break
    }
  }

  private stepHold(dt: number): void {
    const h = this.hold
    if (h.landed) return
    h.t += dt
    const waves: [number, EnemyKind[]][] = [
      [1, ['drone', 'drone']], [14, ['guard', 'guard', 'drone']], [30, ['breacher', 'guard', 'drone']], [45, ['guard', 'drone', 'drone']], [57, ['drone', 'drone']],
    ]
    if (h.wave < waves.length && h.t > waves[h.wave][0]) { this.spawnWave('helipad', waves[h.wave][1]); h.wave++ }
    // Rotor wash clears the pad before the skids touch.
    const p = this.player, c = this.level.pad, d = distXZ(p.pos, c)
    if (h.t > HOLD_TIME - 5 && d < 5.4) {
      const k = 34 * dt * (1 - d / 6), n = d > 0.1 ? v3((p.pos.x - c.x) / d, 0, (p.pos.z - c.z) / d) : v3(1, 0, 0)
      p.vel.x += n.x * k; p.vel.z += n.z * k
    }
    if (h.t >= HOLD_TIME && d > 3.4) {
      h.landed = true
      this.world.boxes[this.level.aircraft].active = true
      this.events.push({ t: 'say', who: 'Petrel Two', text: 'Skids down. Get in, get in!' })
      this.setObjective()
    }
  }

  private spawnWave(area: AreaId, kinds: EnemyKind[]): void {
    const D = DIFFICULTY[this.difficulty]
    const pts = this.level.spawns.filter((s) => s.area === area && s.reserve).sort((a, b) => dist(b.pos, this.player.pos) - dist(a.pos, this.player.pos))
    if (!pts.length) return
    kinds.forEach((k, i) => {
      const s = pts[i % Math.min(3, pts.length)]
      const pos = v3(s.pos.x + (this.rng() - 0.5), s.pos.y + (k === 'drone' ? 2.6 + this.rng() : 0), s.pos.z + (this.rng() - 0.5))
      const e = makeEnemy(this.ids++, k, pos, s.yaw, area, D.hp)
      this.enemies.push(e)
      alertEnemy(e, 'called', this.player.pos, this.events)
    })
  }

  private reinforce(by: Enemy): void {
    for (const e of this.enemies) if (e.area === by.area && e !== by) alertEnemy(e, 'called', this.player.pos, this.events)
    this.spawnWave(by.area, ['drone', 'drone'])
  }

  private bossHooks: BossHooks = {
    bolt: (from, dir, dmg, speed) => { this.bolts.push({ id: this.ids++, pos: copy(from), prev: copy(from), vel: mul(dir, speed), dmg, life: 2.5, boss: true }) },
    slam: (at, radius, dmg) => {
      this.events.push({ t: 'boss', what: 'drop', pos: copy(at) }, { t: 'explosion', pos: copy(at), size: 0.6 })
      this.noise(at, 25)
      for (const e of [...this.enemies]) if (dist(e.pos, at) < radius) { this.hurtEnemy(e, 300, v3(0, -1, 0), false, null, e.pos); award(this.score, 'CARGO', this.events) }
      const d = dist(this.player.pos, at)
      if (d < radius) {
        this.hurtPlayer(dmg * (1.1 - d / radius * 0.6), at, 'slam')
        const n = norm(sub(this.player.pos, at))
        this.player.vel = add(this.player.vel, v3(n.x * 6, 4, n.z * 6)); this.player.grounded = false
      }
    },
    wave: (phase) => { this.spawnWave('crane', phase === 1 ? ['drone', 'drone', 'guard'] : ['drone', 'breacher', 'drone']) },
    dead: () => { this.openGate('helistairs'); this.setObjective() },
  }

  private collect(): void {
    const p = this.player
    for (const k of this.pickups) {
      if (k.taken || distXZ(k.pos, p.pos) > 1.05 || Math.abs(k.pos.y - p.pos.y) > 1.6) continue
      let label = ''
      if (k.kind === 'health') {
        if (p.hp >= 100) continue
        p.hp = Math.min(100, p.hp + (k.amount < 1 ? 20 : 45)); label = 'Sealant kit'
      } else if (k.kind === 'ammo') {
        let any = false
        for (const s of SLOTS) {
          if (!this.arms.owned[s]) continue
          const a = this.arms.ammo[s], D = WEAPONS[s]
          const add = Math.ceil(D.reserve * 0.32 * (k.amount < 1 ? 0.6 : 1.4))
          if (a.reserve < D.maxReserve) { a.reserve = Math.min(D.maxReserve, a.reserve + add); any = true }
        }
        if (!any) continue
        label = 'Ammunition'
      } else {
        const w = k.kind as WeaponId
        this.arms.owned[w] = true
        const a = this.arms.ammo[w]
        a.reserve = Math.min(WEAPONS[w].maxReserve, a.reserve + (w === 'flare' ? 3 : 0)); a.mag = WEAPONS[w].mag
        label = WEAPONS[w].name
        if (w !== 'flare') { this.arms.next = w; this.arms.switchT = 0.34; this.arms.reloadT = 0; this.arms.charging = false; this.arms.charge = 0 }
      }
      k.taken = true
      this.events.push({ t: 'pickup', kind: k.kind, label, pos: copy(k.pos) })
    }
  }

  finish(won: boolean): void {
    if (this.finished) return
    this.finished = finalResult(this.score, this.time, this.difficulty, won)
    this.events.push({ t: 'finish', won })
  }

  /** Start later in the rig with sensible gear: used by tests, screenshots and practice. */
  skipTo(id: AreaId): void {
    const i = this.areaIndex(id)
    if (i <= 0) return
    const a = this.level.areas[i]
    this.player = makePlayer(a.entry, a.entryYaw)
    for (let k = 0; k < i; k++) for (const o of this.level.objectives) if (o.area === this.level.areas[k].id) { o.needs.forEach((n) => this.doneInteracts.add(n)); this.openGate(o.opens) }
    if (i > 3) { this.boss.state = 'dead'; this.openGate('helistairs') }
    this.arms.owned.scatter = true
    if (i >= 2) this.arms.owned.arc = true
    this.area = this.progress = i
    this.floodClock = floodTime(a.entry.y - 1.6)
    this.water = floodLevel(this.floodClock)
    this.enemies = this.enemies.filter((e) => this.areaIndex(e.area) >= i)
    this.checkpoint = { area: i, clock: this.floodClock, ammo: cloneAmmo(this.arms.ammo), pos: copy(a.entry), yaw: a.entryYaw }
    if (id === 'crane') { this.boss.state = 'wake'; this.boss.t = 0 }
    this.setObjective()
  }
}

const SOLID_UP = MOVE | SHOT | SIGHT
const cloneAmmo = (a: Record<WeaponId, Ammo>): Record<WeaponId, Ammo> => Object.fromEntries(SLOTS.map((s) => [s, { ...a[s] }])) as Record<WeaponId, Ammo>
const setBox = (b: Box, c: V3, s: V3): void => {
  b.min.x = c.x - s.x / 2; b.min.y = c.y - s.y / 2; b.min.z = c.z - s.z / 2
  b.max.x = c.x + s.x / 2; b.max.y = c.y + s.y / 2; b.max.z = c.z + s.z / 2
}

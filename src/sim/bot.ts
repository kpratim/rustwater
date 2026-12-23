/**
 * A player made of code. It sees only what a player could see and acts only through Input, with limited
 * turning speed, reaction time and aim error, so a run that it finishes is a run a person can finish.
 */
import type { Game, PickupState } from './game.ts'
import { type Input, type WeaponId, idleInput } from './types.ts'
import { type Rng, type V3, add, clamp, dist, distXZ, makeRng, pitchTo, v3, wrapAngle, yawTo } from './math.ts'
import { couplingOpen, couplingPos } from './boss.ts'
import type { Enemy } from './enemies.ts'
import { WEAPONS } from './weapons.ts'
import { SHOT, SIGHT } from './world.ts'

export interface BotSkill {
  /** Seconds from seeing a target to acting on it. */
  react: number
  /** Turning speed in rad/s and aim wobble in radians. */
  turn: number; wobble: number
  /** Break panels and take the alternate routes. */
  shortcuts: boolean
  /** Fraction of the time spent sprinting between fights. */
  hurry: number
  /** Fraction of quiet time spent standing still to look around. */
  pause: number
}
export const AVERAGE: BotSkill = { react: 0.32, turn: 5, wobble: 0.022, shortcuts: false, hurry: 0.55, pause: 0.08 }
/** Someone's first run: walks, looks around, reacts late and misses more. */
export const NEWCOMER: BotSkill = { react: 0.5, turn: 3.6, wobble: 0.04, shortcuts: false, hurry: 0.12, pause: 0.34 }
export const SHARP: BotSkill = { react: 0.2, turn: 9, wobble: 0.009, shortcuts: true, hurry: 1, pause: 0 }

interface Target { key: number; pos: V3; vel: V3; crouch: number; kind: string }

export class Bot {
  private readonly rng: Rng
  private readonly skill: BotSkill
  private path: V3[] = []; private goal: V3 | null = null; private pathT = 0
  private target = -1; private seenT = 0; private strafe = 1; private strafeT = 0
  private stuckT = 0; private last: V3 = v3(); private unstick = 0; private jams = 0; private jamDir = 0; private fireT = 0; private errT = 0; private err = { y: 0, p: 0 }; private spot: V3 | null = null; private spotT = 0; private loot: PickupState | null = null; private lootT = 0; private besideT = 0; private bored = { id: -99, until: 0 }; private besideAt: V3 | null = null
  /** Why the bot is doing what it does: printed by tests on failure. */
  state = ''

  constructor(skill: BotSkill = AVERAGE, seed = 1) { this.skill = skill; this.rng = makeRng(seed) }

  think(g: Game, dt = 1 / 60): Input {
    const i = idleInput(), p = g.player
    if (g.dead > 0) { this.path = []; this.goal = null; this.target = -1; this.state = 'dead'; return i }
    this.errT -= dt; if (this.errT <= 0) { this.errT = 0.25 + this.rng() * 0.3; this.err = { y: (this.rng() - 0.5) * 2 * this.skill.wobble, p: (this.rng() - 0.5) * 2 * this.skill.wobble } }
    this.strafeT -= dt; if (this.strafeT <= 0) { this.strafeT = 0.5 + this.rng() * 0.9; this.strafe = this.rng() < 0.5 ? -1 : 1 }
    this.fireT -= dt; this.pathT -= dt; this.unstick -= dt

    const t = this.pick(g)
    if (t && t.key !== this.target) { this.target = t.key; this.seenT = 0 } else if (!t) this.target = -1
    if (t) this.seenT += dt
    if (t && this.seenT > 9 && t.kind !== 'boss') { this.bored = { id: t.key, until: g.time + 5 }; this.seenT = 0 }
    const fighting = t && this.seenT > this.skill.react ? t : null
    const urgent = g.water > p.pos.y + 0.5
    const goal = this.where(g)

    let look: V3 | null = null
    if (goal) {
      this.follow(g, goal, i, dt)
      const n = this.path[0]
      if (n) look = v3(n.x + (n.x - p.pos.x) * 2, p.pos.y + 1.45 + (n.y - p.pos.y) * 0.8, n.z + (n.z - p.pos.z) * 2)
      this.state = `to ${goal.x.toFixed(1)},${goal.y.toFixed(1)},${goal.z.toFixed(1)}`
    } else { this.path = []; this.state = 'hold' }

    const use = g.level.interacts.find((k) => g.canUse(k.id) && this.wants(g, k.id) && dist(k.pos, g.eye) < (k.id === 'board' ? 4 : 2.2))
    if (use && !(fighting && t && t.kind !== 'boss' && dist(t.pos, p.pos) < 9)) {
      look = use.pos; i.mx = i.mz = 0; i.interact = true; i.sprint = false; this.state = `use ${use.id}`
    } else if (fighting) {
      this.fight(g, fighting, i, urgent)
      look = null
    } else this.tidy(g, i)

    if (look) {
      const e = g.eye
      this.turn(i, p.yaw, p.pitch, yawTo(e, look), clamp(pitchTo(e, look), -0.7, 0.7), dt, 0.7)
    } else if (fighting) this.aimAt(g, fighting, i, dt)
    if (!t && !use && !urgent && this.skill.pause && Math.sin(g.time * 0.9 + Math.sin(g.time * 0.31) * 2) > Math.cos(this.skill.pause * Math.PI)) { i.mx = i.mz = 0; i.sprint = false; i.dyaw = Math.sin(g.time * 1.7) * 0.02 }
    this.dodge(g, i)
    this.unjam(g, i, dt)
    return i
  }

  private wants(g: Game, id: string): boolean {
    const o = g.level.objectives.find((k) => k.needs.includes(id))
    return o ? g.areaIndex(o.area) === g.progress : id === 'board' || !g.hold.on
  }

  /** Nearest visible enemy, preferring whoever is about to shoot or calling for help. */
  private pick(g: Game): Target | null {
    const e = g.eye
    let best: Target | null = null, bs = Infinity
    const aware = (q: Enemy): boolean => q.state !== 'idle' || dist(q.pos, e) < 24
    for (const q of g.enemies) {
      const at = add(q.pos, v3(0, q.kind === 'drone' ? 0 : 1.25 - q.crouchA * 0.45, 0)), d = dist(at, e)
      if (d > 38 || !aware(q)) continue
      const head = q.kind === 'drone' ? at : add(q.pos, v3(0, 1.68 - q.crouchA * 0.6, 0)), body = g.world.clear(e, at, SIGHT | SHOT)
      if (!body && !g.world.clear(e, head, SIGHT | SHOT)) continue
      // Give up on somebody who cannot be hit from here.
      if (this.bored.id === q.id && g.time < this.bored.until) continue
      const s = d - (q.state === 'call' ? 14 : 0) - (q.fire === 'tell' ? 6 : 0) - (q.id === this.target ? 5 : 0)
      if (s < bs) { bs = s; best = { key: q.id, pos: body ? at : head, vel: q.vel, crouch: q.crouchA, kind: q.kind } }
    }
    if (g.area === 3 && (!best || bs > 9)) for (let c = 0; c < 3; c++) {
      if (!couplingOpen(g.boss, c)) continue
      const at = couplingPos(g.boss, c)
      if (dist(at, e) < 45 && g.world.clear(e, at, SIGHT)) return { key: -10 - c, pos: at, vel: v3((g.boss.pos.x - g.boss.prev.x) * 60, 0, (g.boss.pos.z - g.boss.prev.z) * 60), crouch: 0, kind: 'boss' }
    }
    return best
  }

  private where(g: Game): V3 | null {
    const p = g.player, a = g.arms, floor = (v: V3): V3 => v3(v.x, v.y - 1.2, v.z)
    const low = (w: WeaponId): boolean => a.ammo[w].mag + a.ammo[w].reserve < WEAPONS[w].mag * 1.6
    // Detour for a new weapon, or for supplies when short.
    if (g.time < this.lootT) { if (this.loot && !this.loot.taken) return this.loot.pos } else {
    this.lootT = g.time + 0.5
    let near: PickupState | null = null, nd = Infinity
    for (const k of g.pickups) {
      if (k.taken || k.pos.y < g.water - 0.4) continue
      const gun = k.kind === 'scatter' || k.kind === 'arc', d = dist(k.pos, p.pos)
      const reach = gun ? 30 : k.kind === 'health' ? (p.hp < 45 ? 26 : p.hp < 80 ? 9 : 0) : low(a.cur) || low('rivet') ? 26 : 6
      const full = k.kind === 'ammo' && a.ammo.rivet.reserve >= WEAPONS.rivet.maxReserve - 10
      if (full || d > reach || d > nd || Math.abs(k.pos.y - p.pos.y) > (gun ? 4 : 1.5) || g.areaIndex(this.areaAt(g, k.pos)) > g.progress) continue
      const w = this.route(g, k.pos)
      if (!w || length(w) > reach * 1.8) continue
      nd = d; near = k
    }
    this.loot = near
    if (near) return near.pos
    }
    const goal = g.goal()
    if (goal) return floor(goal)
    if (g.cycle) {
      // Dig in near the door that is opening, above the water.
      const b = g.world.boxes[g.level.gates.find((k) => k.id === g.cycle!.id)!.box], c = v3((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2)
      if (dist(c, p.pos) < 7) return null
      if (g.time > this.besideT) { this.besideT = g.time + 2; this.besideAt = this.beside(g, c) }
      return this.besideAt
    }
    if (g.area === 3) return this.firingSpot(g)
    // Holding the pad: circle its edge, clear of the rotor.
    const c = g.level.pad, th = g.time * 0.22
    return v3(c.x + Math.cos(th) * 5.6, c.y, c.z + Math.sin(th) * 5.6)
  }
  private areaAt(g: Game, p: V3): Game['level']['areas'][number]['id'] {
    const a = g.level.areas.find((k) => p.x >= k.min.x && p.x <= k.max.x && p.y >= k.min.y - 0.5 && p.y <= k.max.y && p.z >= k.min.z && p.z <= k.max.z)
    return a?.id ?? g.level.areas[g.area].id
  }

  /** Reachable floor a few metres short of a closed door. */
  private beside(g: Game, c: V3): V3 | null {
    for (let k = 0; k < 16; k++) {
      const q = v3(c.x + Math.cos(k * 0.393) * 4.5, c.y, c.z + Math.sin(k * 0.393) * 4.5), n = g.nav.nearest(q, 1)
      if (n >= 0 && Math.abs(g.nav.y[n] - c.y) < 0.4 && g.nav.path(g.player.pos, g.nav.pos(n), { crouch: true, limit: 20000 })) return g.nav.pos(n)
    }
    return null
  }

  /** Somewhere with a line to an open coupling. */
  private firingSpot(g: Game): V3 | null {
    this.spotT -= 1 / 60
    if (this.spotT > 0) return !this.spot || distXZ(this.spot, g.player.pos) < 1 ? null : this.spot
    this.spotT = 3 + this.rng() * 2; this.spot = null
    const b = g.boss
    for (let n = 0; n < 60; n++) {
      const c = g.nav.coverNodes[Math.floor(this.rng() * g.nav.coverNodes.length)], q = g.nav.pos(c)
      if (Math.abs(q.y - 14) > 0.6 || dist(q, g.player.pos) > 16 || q.y < g.water) continue
      const d = distXZ(q, b.pos)
      if (d < 6 || d > 22) continue
      if ([0, 1, 2].some((k) => couplingOpen(b, k) && g.world.clear(add(q, v3(0, 1.6, 0)), couplingPos(b, k), SIGHT)) && g.nav.path(g.player.pos, q, { limit: 4000 })) { this.spot = q; return q }
    }
    return null
  }

  private route(g: Game, to: V3): V3[] | null {
    const wet = (n: number): number => g.nav.gate[n] >= 0 ? (this.skill.shortcuts ? 1 : 30) : 0
    return g.nav.path(g.player.pos, to, { crouch: true, smash: true, cost: wet })
  }

  private follow(g: Game, goal: V3, i: Input, dt: number): void {
    const p = g.player
    if (!this.goal || dist(goal, this.goal) > 0.8 || this.pathT <= 0) { this.goal = { ...goal }; this.pathT = 2.2; this.path = this.route(g, goal) ?? []; if (this.path.length > 1) this.path.shift() }
    while (this.path.length > 1 && distXZ(this.path[0], p.pos) < 0.42 && Math.abs(this.path[0].y - p.pos.y) < 1.3) this.path.shift()
    // No route from a table top or ledge: head straight there and let unjam sort it out.
    if (!this.path.length && distXZ(goal, p.pos) > 1) this.path = [goal]
    const n = this.path[0]
    if (!n || (this.path.length === 1 && distXZ(n, p.pos) < 0.35)) return
    this.go(g, n, i)
    const far = distXZ(n, p.pos)
    i.sprint = i.mz > 0.6 && far > 1.5 && this.rng() < 2 && (this.skill.hurry >= 1 || Math.sin(g.time * 0.7) < this.skill.hurry * 2 - 1 || g.water > p.pos.y)
    const node = g.nav.nearest(p.pos), ahead = g.nav.nearest(n)
    if ((node >= 0 && g.nav.crouch[node]) || (ahead >= 0 && g.nav.crouch[ahead] && far < 1.6)) { i.crouch = true; i.sprint = false }
    if (p.swimming && n.y > p.pos.y - 0.3) i.jump = true
    // Smash panels that stand in the way.
    const h = g.world.ray(g.eye, v3((n.x - p.pos.x) / (far || 1), 0, (n.z - p.pos.z) / (far || 1)), 1.5)
    if (h && (h.box.kind === 'glass' || h.box.kind === 'breakable') && this.fireT <= 0) { i.melee = true; this.fireT = 0.6 }
    // Wait out a steam jet rather than walk into it.
    g.level.vents.forEach((v, k) => {
      if (!g.ventOn(k)) return
      const near = (q: V3): boolean => { const a = clamp((q.x - v.pos.x) * v.dir.x + (q.y + 1 - v.pos.y) * v.dir.y + (q.z - v.pos.z) * v.dir.z, 0, 2.3); return Math.hypot(q.x - v.pos.x - v.dir.x * a, q.y + 1 - v.pos.y - v.dir.y * a, q.z - v.pos.z - v.dir.z * a) < 1.15 }
      const s = 1.1 / (far || 1), nx = v3(p.pos.x + (n.x - p.pos.x) * s, p.pos.y, p.pos.z + (n.z - p.pos.z) * s)
      if (near(nx) && !near(p.pos)) { i.mx = i.mz = 0; i.sprint = false; this.stuckT = 0 }
    })
    void dt
  }

  /** Movement keys that carry the player toward a point, whatever way it faces. */
  private go(g: Game, to: V3, i: Input): void {
    const p = g.player, dx = to.x - p.pos.x, dz = to.z - p.pos.z, l = Math.hypot(dx, dz) || 1, s = Math.sin(p.yaw), c = Math.cos(p.yaw)
    i.mx = clamp((dx * c - dz * s) / l, -1, 1); i.mz = clamp(-(dx * s + dz * c) / l, -1, 1)
  }

  private turn(i: Input, yaw: number, pitch: number, wy: number, wp: number, dt: number, ease = 1): void {
    const m = this.skill.turn * ease * dt, dy = wrapAngle(wy - yaw), dp = wp - pitch
    i.dyaw = clamp(dy * 0.28, -m, m); i.dpitch = clamp(dp * 0.28, -m, m)
  }

  private aimAt(g: Game, t: Target, i: Input, dt: number): void {
    const e = g.eye, a = g.arms, lead = 0.05, q = add(t.pos, v3(t.vel.x * lead, t.vel.y * lead, t.vel.z * lead))
    const wy = yawTo(e, q) + this.err.y - a.kickY, wp = pitchTo(e, q) + this.err.p - a.kickP
    this.turn(i, g.player.yaw, g.player.pitch, wy, wp, dt)
  }

  private fight(g: Game, t: Target, i: Input, urgent: boolean): void {
    const a = g.arms, p = g.player, d = dist(t.pos, g.eye), have = (w: WeaponId): boolean => a.owned[w] && a.ammo[w].mag + a.ammo[w].reserve > 0
    this.state = `fight ${t.kind} ${d.toFixed(0)} m`
    let want: WeaponId = 'rivet'
    if (t.kind !== 'boss' && d < 7.5 && have('scatter')) want = 'scatter'
    else if ((t.kind === 'boss' || t.kind === 'breacher' || d > 20) && have('arc')) want = 'arc'
    else if (!have('rivet')) want = have('scatter') && d < 14 ? 'scatter' : have('arc') ? 'arc' : 'rivet'
    if (want !== a.cur && a.switchT <= 0 && a.reloadT <= 0) i.slot = WEAPONS[want].slot
    const W = WEAPONS[a.cur], am = a.ammo[a.cur]
    if (am.mag === 0) i.reload = Math.sin(g.time * 30) > 0
    if (d < 2 && t.kind !== 'boss') { i.melee = Math.sin(g.time * 12) > 0 }

    const e = g.eye, off = Math.hypot(wrapAngle(yawTo(e, t.pos) - p.yaw - a.kickY), pitchTo(e, t.pos) - p.pitch - a.kickP)
    const size = Math.atan((t.kind === 'boss' ? 0.5 : t.kind === 'drone' ? 0.36 : 0.3) / d) + (a.cur === 'scatter' ? 0.03 : 0.004)
    i.aim = d > 11 && a.cur !== 'scatter'
    if (W.charge) i.fire = a.charging ? !(a.charge >= 1 && off < size) : off < size * 3 && am.mag > 0
    else if (off < size && this.fireT <= 0 && am.mag > 0) { i.fire = true; this.fireT = W.interval + 0.05 + this.rng() * 0.07 }

    // Keep moving: strafe, back off when crowded, press on when the water forces it.
    if (urgent || (t.kind === 'boss' && (i.mx || i.mz))) { i.sprint = false; return }
    i.sprint = false; i.crouch = false
    i.mx = this.strafe; i.mz = d < 5 ? -0.7 : d > 17 ? 0.6 : 0
    const s = Math.sin(p.yaw), c = Math.cos(p.yaw), mx = i.mx * c - i.mz * s, mz = -i.mx * s - i.mz * c, to = g.nav.nearest(v3(p.pos.x + mx * 1.1, p.pos.y, p.pos.z + mz * 1.1), 1)
    // Never back over an edge.
    if (to < 0 || Math.abs(g.nav.y[to] - p.pos.y) > 0.6) { i.mx = i.mz = 0; this.strafe *= -1 }
  }

  /** Top up between fights. */
  private tidy(g: Game, i: Input): void {
    const a = g.arms, am = a.ammo[a.cur], W = WEAPONS[a.cur]
    if (a.charging) return
    if (am.mag < W.mag * 0.6 && am.reserve > 0 && a.reloadT <= 0) i.reload = Math.sin(g.time * 30) > 0
    else if (am.mag + am.reserve === 0 && a.cur !== 'rivet') i.slot = 0
  }

  private dodge(g: Game, i: Input): void {
    const b = g.boss, p = g.player
    if (g.area !== 3 || b.state !== 'slamTell' || distXZ(b.slamAt, p.pos) > 4.2) return
    let best: V3 | null = null, bd = 0
    for (let k = 0; k < 12; k++) {
      const q = v3(b.slamAt.x + Math.cos(k * 0.524) * 5.2, p.pos.y, b.slamAt.z + Math.sin(k * 0.524) * 5.2), n = g.nav.nearest(q, 1)
      if (n < 0 || Math.abs(g.nav.y[n] - p.pos.y) > 0.4) continue
      const dot = 10 - dist(q, p.pos) + (g.world.clear(g.eye, add(q, v3(0, 1, 0)), SIGHT) ? 5 : 0)
      if (dot > bd) { bd = dot; best = q }
    }
    if (best) { this.go(g, best, i); i.sprint = i.mz > 0.5; this.state = 'dodge' }
  }

  private unjam(g: Game, i: Input, dt: number): void {
    const p = g.player.pos, trying = Math.abs(i.mx) + Math.abs(i.mz) > 0.2
    if (dist(p, this.last) > 2.5) this.jams = 0
    if (!trying || dist(p, this.last) > (this.jams ? 2.5 : 0.5)) { this.stuckT = 0; if (trying || this.unstick <= 0) this.last = { ...p } } else this.stuckT += dt
    if (this.stuckT > 0.8) { this.stuckT = 0; this.jams++; this.unstick = this.jams > 1 ? 0.9 : 0.5; this.pathT = 0; this.strafe *= -1; this.jamDir = this.rng() * 6.28; this.last = { ...p } }
    if (this.unstick <= 0) return
    i.jump = Math.sin(g.time * 20) > 0; i.interact = false
    // First try a sidestep; if that fails, back out in any direction.
    if (this.jams < 2) i.mx = clamp(i.mx + this.strafe * 0.9, -1, 1); else { i.mx = Math.cos(this.jamDir); i.mz = Math.sin(this.jamDir) }
  }
}
const length = (p: V3[]): number => { let l = 0; for (let k = 1; k < p.length; k++) l += dist(p[k - 1], p[k]); return l }

export interface RunLog { won: boolean; time: number; deaths: number; areas: number[]; log: string[] }
/** Plays a whole game as fast as the machine allows. */
export function playThrough(g: Game, bot: Bot, maxSeconds = 1100, trace = false): RunLog {
  const log: string[] = [], areas: number[] = [g.time]
  for (let n = 0; n < maxSeconds * 60 && !g.finished; n++) {
    g.step(bot.think(g))
    for (const e of g.events) {
      if (e.t === 'area') areas[g.areaIndex(e.id)] = g.time
      if (e.t === 'death') log.push(`${g.time.toFixed(0)}s died: ${e.cause} in ${g.level.areas[g.area].id} (${bot.state})`)
      if (trace && (e.t === 'interact' || e.t === 'area' || e.t === 'gate' || e.t === 'boss' || (e.t === 'pickup' && (e.kind === 'arc' || e.kind === 'scatter')))) log.push(`${g.time.toFixed(0)}s ${e.t} ${'id' in e ? e.id : 'what' in e ? e.what : 'kind' in e ? e.kind : ''}`)
    }
    g.events.length = 0
    if (trace && n % 1200 === 0) log.push(`${g.time.toFixed(0)}s hp ${g.player.hp.toFixed(0)} at ${g.player.pos.x.toFixed(1)},${g.player.pos.y.toFixed(1)},${g.player.pos.z.toFixed(1)} water ${g.water.toFixed(1)} ${bot.state} foes ${g.enemies.length}`)
  }
  return { won: !!g.finished?.won, time: g.time, deaths: g.score.deaths, areas, log }
}

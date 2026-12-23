/** What the player feels in their hands: rumble per event, and slower aim over a target. */
import type { Game } from '../sim/game.ts'
import type { GameEvent } from '../sim/types.ts'
import { WEAPONS } from '../sim/weapons.ts'
import { couplingOpen, couplingPos } from '../sim/boss.ts'
import { SIGHT } from '../sim/world.ts'

export interface Rumble { strong: number; weak: number; ms: number }

/** Strongest effect among this tick's events, or null. */
export function rumbleFor(ev: GameEvent[], g: Game): Rumble | null {
  let r: Rumble | null = null
  const add = (strong: number, weak: number, ms: number): void => { if (!r || strong + weak * 0.5 > r.strong + r.weak * 0.5) r = { strong: Math.min(1, strong), weak: Math.min(1, weak), ms } }
  for (const e of ev) {
    if (e.t === 'shot') { const k = WEAPONS[e.weapon].rumble; add(k, k * 0.8, 60 + k * 110) } else if (e.t === 'hurt') add(0.35 + e.dmg / 50, 0.5, 140)
    else if (e.t === 'hit' && e.kill) add(0.3, 0.7, 90)
    else if (e.t === 'melee' && e.hit) add(0.8, 0.4, 110)
    else if (e.t === 'land' && e.speed > 6) add(e.speed / 22, 0.1, 80)
    else if (e.t === 'explosion') { const d = Math.hypot(e.pos.x - g.player.pos.x, e.pos.y - g.player.pos.y, e.pos.z - g.player.pos.z); if (d < 22) add((1 - d / 22) * Math.min(1, 0.4 + e.size * 0.6), 0.6, 320) } else if (e.t === 'boss' && e.what === 'drop') add(1, 0.6, 340)
    else if (e.t === 'charge' && e.on) add(0, 0.35, 420)
    else if (e.t === 'gate') add(0.4, 0.2, 260)
  }
  return r
}

/** 1 normally, down to 0.45 with the crosshair on a visible target. */
export function friction(g: Game): number {
  const o = g.eye, d = g.aimDir
  let best = 1
  const test = (x: number, y: number, z: number, r: number): void => {
    const tx = x - o.x, ty = y - o.y, tz = z - o.z, l = Math.hypot(tx, ty, tz)
    if (l > 45 || l < 0.5) return
    const c = (tx * d.x + ty * d.y + tz * d.z) / l, off = Math.acos(Math.min(1, c)), in0 = Math.atan(r / l) + 0.012
    if (off > in0 * 2.4) return
    const k = off < in0 ? 0.45 : 0.45 + 0.55 * (off - in0) / (in0 * 1.4)
    if (k < best && g.world.clear(o, { x, y, z }, SIGHT)) best = k
  }
  for (const e of g.enemies) test(e.pos.x, e.pos.y + (e.kind === 'drone' ? 0 : 1.2), e.pos.z, e.kind === 'drone' ? 0.45 : 0.6)
  if (g.area === 3) for (let i = 0; i < 3; i++) if (couplingOpen(g.boss, i)) { const p = couplingPos(g.boss, i); test(p.x, p.y, p.z, 0.6) }
  return best
}

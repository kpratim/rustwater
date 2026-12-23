/** Weapon data and the state machine for firing, charging, reloading, switching and melee. Hits are resolved by the game. */
import { type Rng, clamp, damp } from './math.ts'
import type { GameEvent, Input, WeaponId } from './types.ts'

export interface WeaponDef {
  id: WeaponId; name: string; slot: number
  dmg: number; crit: number; pellets: number
  /** Cone half-angle in degrees: standing still, plus added while moving. */
  spread: number; moveSpread: number; aimSpread: number
  interval: number; mag: number; reserve: number; maxReserve: number
  reload: number; reloadEmpty: number; perShell: boolean
  auto: boolean; charge: number
  /** Kick in degrees: up, sideways; how fast it settles. */
  kick: number; kickSide: number; settle: number
  range: number; falloff: number
  /** How far guards hear it, metres. */
  loud: number
  /** Seconds of near-frozen time on hit and on kill. */
  stop: number; stopKill: number
  shake: number; rumble: number
  zoom: number
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rivet: {
    id: 'rivet', name: 'Tack rivet pistol', slot: 0, dmg: 27, crit: 2.1, pellets: 1, spread: 0.25, moveSpread: 0.7, aimSpread: 0.05,
    interval: 0.135, mag: 14, reserve: 84, maxReserve: 140, reload: 1.05, reloadEmpty: 1.4, perShell: false, auto: false, charge: 0,
    kick: 1.5, kickSide: 0.45, settle: 13, range: 90, falloff: 45, loud: 22, stop: 0.018, stopKill: 0.06, shake: 0.16, rumble: 0.35, zoom: 0.8,
  },
  scatter: {
    id: 'scatter', name: 'Bilge Sweeper', slot: 1, dmg: 13, crit: 1.4, pellets: 9, spread: 3.3, moveSpread: 0.6, aimSpread: 2.4,
    interval: 0.82, mag: 6, reserve: 18, maxReserve: 36, reload: 0.46, reloadEmpty: 0.62, perShell: true, auto: false, charge: 0,
    kick: 5.4, kickSide: 1.1, settle: 8, range: 40, falloff: 9, loud: 30, stop: 0.035, stopKill: 0.085, shake: 0.5, rumble: 0.9, zoom: 0.88,
  },
  arc: {
    id: 'arc', name: 'Longshore arc rifle', slot: 2, dmg: 92, crit: 1.6, pellets: 1, spread: 0.05, moveSpread: 0.3, aimSpread: 0,
    interval: 0.55, mag: 5, reserve: 15, maxReserve: 25, reload: 1.75, reloadEmpty: 1.95, perShell: false, auto: false, charge: 0.42,
    kick: 3.6, kickSide: 0.9, settle: 7, range: 120, falloff: 200, loud: 26, stop: 0.045, stopKill: 0.095, shake: 0.42, rumble: 0.8, zoom: 0.62,
  },
  flare: {
    id: 'flare', name: 'Candle flare', slot: 3, dmg: 24, crit: 1, pellets: 0, spread: 0.2, moveSpread: 0.2, aimSpread: 0,
    interval: 0.4, mag: 1, reserve: 6, maxReserve: 10, reload: 0.95, reloadEmpty: 0.95, perShell: false, auto: false, charge: 0,
    kick: 2.8, kickSide: 0.4, settle: 9, range: 0, falloff: 0, loud: 10, stop: 0.02, stopKill: 0.06, shake: 0.2, rumble: 0.4, zoom: 0.9,
  },
}
export const SLOTS: WeaponId[] = ['rivet', 'scatter', 'arc', 'flare']
export const MELEE = { dmg: 60, range: 2.3, time: 0.52, hitAt: 0.14 }

export interface Ammo { mag: number; reserve: number }
export interface Arsenal {
  cur: WeaponId
  owned: Record<WeaponId, boolean>
  ammo: Record<WeaponId, Ammo>
  /** Time until the weapon can fire again. */
  cool: number
  reloadT: number; reloadLen: number; reloadEmpty: boolean
  switchT: number; next: WeaponId | null
  meleeT: number; meleeHit: boolean; meleeHeld: boolean
  charge: number; charging: boolean
  fireHeld: boolean; fireBuf: number; reloadHeld: boolean
  /** View kick in radians, decays back to zero. */
  kickP: number; kickY: number; kickVP: number; kickVY: number
  /** Extra spread from rapid fire, 0..1. */
  heat: number
  aimT: number
}

export const makeArsenal = (): Arsenal => ({
  cur: 'rivet', owned: { rivet: true, scatter: false, arc: false, flare: true },
  ammo: Object.fromEntries(SLOTS.map((s) => [s, { mag: WEAPONS[s].mag, reserve: WEAPONS[s].reserve }])) as Record<WeaponId, Ammo>,
  cool: 0, reloadT: 0, reloadLen: 0, reloadEmpty: false, switchT: 0, next: null, meleeT: 0, meleeHit: false, meleeHeld: false,
  charge: 0, charging: false, fireHeld: false, fireBuf: 0, reloadHeld: false, kickP: 0, kickY: 0, kickVP: 0, kickVY: 0, heat: 0, aimT: 0,
})

export const SWITCH_TIME = 0.34
const DEG = Math.PI / 180

export interface FireOrder { def: WeaponDef; spread: number }

/** Advance the weapon one tick. Returns a fire order when a shot leaves the barrel, and 'melee' when a swing connects. */
export function stepArsenal(a: Arsenal, i: Input, speed: number, air: boolean, dt: number, rng: Rng, ev: GameEvent[]): { shot: FireOrder | null; swing: boolean } {
  const def = WEAPONS[a.cur], am = a.ammo[a.cur]
  const press = i.fire && !a.fireHeld
  const release = !i.fire && a.fireHeld
  a.fireHeld = i.fire
  a.fireBuf = press ? 0.16 : Math.max(0, a.fireBuf - dt)
  const wantReload = i.reload && !a.reloadHeld
  a.reloadHeld = i.reload
  a.cool = Math.max(0, a.cool - dt)
  a.heat = Math.max(0, a.heat - dt * 2.4)
  a.aimT = damp(a.aimT, i.aim && a.reloadT <= 0 && a.switchT <= 0 && a.meleeT <= 0 ? 1 : 0, 16, dt)

  // Recoil: a velocity impulse that springs back.
  a.kickP += a.kickVP * dt; a.kickY += a.kickVY * dt
  a.kickVP = damp(a.kickVP, 0, 26, dt); a.kickVY = damp(a.kickVY, 0, 26, dt)
  a.kickP = damp(a.kickP, 0, def.settle, dt); a.kickY = damp(a.kickY, 0, def.settle, dt)

  let swing = false
  if (a.meleeT > 0) {
    const was = a.meleeT
    a.meleeT = Math.max(0, a.meleeT - dt)
    const at = MELEE.time - MELEE.hitAt
    if (was > at && a.meleeT <= at) swing = true
  }
  if (i.melee && !a.meleeHeld && a.meleeT <= 0 && a.switchT <= 0) {
    a.meleeT = MELEE.time; a.reloadT = 0; a.charging = false; a.charge = 0
  }
  a.meleeHeld = i.melee

  // Switching.
  let want: WeaponId | null = null
  if (i.slot >= 0 && i.slot < 4) want = SLOTS[i.slot]
  else if (i.cycle) {
    let k = SLOTS.indexOf(a.next ?? a.cur)
    for (let n = 0; n < 4; n++) { k = (k + (i.cycle > 0 ? 1 : 3)) % 4; if (a.owned[SLOTS[k]]) break }
    want = SLOTS[k]
  }
  if (want && a.owned[want] && want !== (a.next ?? a.cur)) {
    a.next = want
    if (a.switchT <= 0) a.switchT = SWITCH_TIME
    a.reloadT = 0; a.charging = false; a.charge = 0
  }
  if (a.switchT > 0) {
    const was = a.switchT
    a.switchT = Math.max(0, a.switchT - dt)
    if (a.next && was > SWITCH_TIME / 2 && a.switchT <= SWITCH_TIME / 2) {
      a.cur = a.next; a.next = null; a.cool = 0
      ev.push({ t: 'switch', weapon: a.cur })
    }
    return { shot: null, swing }
  }

  // Reloading. Shell-fed weapons load one at a time and can be interrupted by firing.
  if (a.reloadT > 0) {
    if (def.perShell && a.fireBuf > 0 && am.mag > 0) { a.reloadT = 0; a.cool = 0.12 } else {
      a.reloadT = Math.max(0, a.reloadT - dt)
      if (a.reloadT === 0) {
        const n = def.perShell ? 1 : Math.min(def.mag - am.mag, am.reserve)
        am.mag += n; am.reserve -= n
        if (def.perShell && am.mag < def.mag && am.reserve > 0) {
          ev.push({ t: 'reload', weapon: a.cur, phase: 'shell', empty: false })
          a.reloadT = a.reloadLen = def.reload
        } else ev.push({ t: 'reload', weapon: a.cur, phase: 'end', empty: a.reloadEmpty })
      }
    }
  }
  const startReload = (): void => {
    if (a.reloadT > 0 || am.mag >= def.mag || am.reserve <= 0) return
    a.reloadEmpty = am.mag === 0
    a.reloadT = a.reloadLen = a.reloadEmpty ? def.reloadEmpty : def.reload
    a.charging = false; a.charge = 0
    ev.push({ t: 'reload', weapon: a.cur, phase: 'start', empty: a.reloadEmpty })
  }
  if (wantReload) startReload()

  if (a.reloadT > 0 || a.meleeT > 0) return { shot: null, swing }

  const trigger = def.auto ? i.fire : a.fireBuf > 0
  if (def.charge > 0) {
    if (a.charging) {
      a.charge = clamp(a.charge + dt / def.charge, 0, 1)
      if (a.charge < 1) {
        if (release) { a.charging = false; a.charge = 0; ev.push({ t: 'charge', on: false }) }
        return { shot: null, swing }
      }
      a.charging = false; a.charge = 0
    } else {
      if (trigger && a.cool <= 0) {
        a.fireBuf = 0
        if (am.mag <= 0) { ev.push({ t: 'dry' }); startReload() } else { a.charging = true; ev.push({ t: 'charge', on: true }) }
      }
      return { shot: null, swing }
    }
  } else {
    if (!trigger || a.cool > 0) return { shot: null, swing }
    a.fireBuf = 0
    if (am.mag <= 0) { ev.push({ t: 'dry' }); startReload(); a.cool = 0.2; return { shot: null, swing } }
  }

  am.mag--
  a.cool = def.interval
  const moving = clamp(speed / 7, 0, 1)
  const base = def.spread + (def.aimSpread - def.spread) * a.aimT
  const spread = (base + def.moveSpread * moving * (1 - a.aimT * 0.6) + (air ? 1.2 : 0) + a.heat * 0.7) * DEG
  const soft = 1 - a.aimT * 0.25
  a.kickVP += def.kick * DEG * 26 * soft * (0.9 + rng() * 0.2)
  a.kickVY += def.kickSide * DEG * 26 * soft * (rng() * 2 - 1)
  a.heat = clamp(a.heat + 0.28, 0, 1)
  return { shot: { def, spread }, swing }
}

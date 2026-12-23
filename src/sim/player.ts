/** First-person movement: sprint, crouch, slide, jump with coyote time and buffering, lean, wading and swimming. */
import { type V3, approach, clamp, damp, v3 } from './math.ts'
import type { World } from './world.ts'
import type { GameEvent, Input } from './types.ts'

export const TUNE = {
  walk: 4.9, sprint: 7.6, crouch: 2.5, aim: 3.2, swim: 3.1,
  accel: 52, friction: 44, airAccel: 15,
  jump: 5.9, gravity: 17.5, fallBoost: 1.25,
  coyote: 0.12, buffer: 0.14,
  slideSpeed: 10.4, slideDrag: 7.2, slideMin: 3.4, slideTime: 0.95, slideCooldown: 0.35,
  hw: 0.32, stand: 1.8, low: 1.12, eyeStand: 1.64, eyeCrouch: 0.96, eyeSlide: 0.72, step: 0.42,
  leanDist: 0.52, leanRoll: 0.2,
}

export interface Player {
  pos: V3; vel: V3; yaw: number; pitch: number
  hp: number; breath: number
  grounded: boolean; crouched: boolean; sliding: boolean; swimming: boolean; sprinting: boolean
  slideT: number; slideCd: number; slideDir: V3
  coyote: number; buffer: number; jumpHeld: boolean; crouchHeld: boolean
  /** Eye height above the feet, smoothed. */
  eye: number
  /** Visual lag after stepping up a stair so the view glides. */
  stepLag: number
  lean: number
  stride: number
  height: number
  airT: number
  /** Seconds since last damage; used for slow regeneration. */
  calm: number
  wade: number
  invuln: number
}

export const makePlayer = (pos: V3, yaw: number): Player => ({
  pos: { ...pos }, vel: v3(), yaw, pitch: 0, hp: 100, breath: 1, grounded: true, crouched: false, sliding: false,
  swimming: false, sprinting: false, slideT: 0, slideCd: 0, slideDir: v3(), coyote: 0, buffer: 0, jumpHeld: false, crouchHeld: false,
  eye: TUNE.eyeStand, stepLag: 0, lean: 0, stride: 0, height: TUNE.stand, airT: 0, calm: 9, wade: 0, invuln: 0,
})

export const eyePos = (p: Player): V3 => ({
  x: p.pos.x + Math.cos(p.yaw) * p.lean * TUNE.leanDist,
  y: p.pos.y + p.eye - p.stepLag - Math.abs(p.lean) * 0.07,
  z: p.pos.z - Math.sin(p.yaw) * p.lean * TUNE.leanDist,
})

export function stepPlayer(p: Player, i: Input, w: World, water: number, wind: V3, dt: number, ev: GameEvent[]): void {
  const T = TUNE
  p.yaw += i.dyaw
  p.pitch = clamp(p.pitch + i.dpitch, -1.5, 1.5)
  p.invuln = Math.max(0, p.invuln - dt)
  p.slideCd = Math.max(0, p.slideCd - dt)

  const depth = water - p.pos.y
  p.wade = clamp(depth, 0, 1.3) / 1.3
  const wasSwim = p.swimming
  p.swimming = depth > 1.32
  if (p.swimming && !wasSwim) { ev.push({ t: 'splash', pos: { ...p.pos, y: water }, size: 1 }); p.sliding = false }

  const s = Math.sin(p.yaw), c = Math.cos(p.yaw)
  let wx = c * i.mx - s * i.mz, wz = -s * i.mx - c * i.mz
  const m = Math.hypot(wx, wz)
  if (m > 1) { wx /= m; wz /= m }

  // Jump bookkeeping: remember a press briefly, and allow a jump just after leaving a ledge.
  const pressed = i.jump && !p.jumpHeld
  p.jumpHeld = i.jump
  p.buffer = pressed ? T.buffer : Math.max(0, p.buffer - dt)
  p.coyote = p.grounded ? T.coyote : Math.max(0, p.coyote - dt)

  const crouchPress = i.crouch && !p.crouchHeld
  p.crouchHeld = i.crouch
  const flat = Math.hypot(p.vel.x, p.vel.z)

  if (crouchPress && p.grounded && !p.sliding && flat > 5.4 && p.slideCd <= 0 && p.wade < 0.6) {
    p.sliding = true; p.slideT = 0
    const boost = Math.max(flat, T.slideSpeed * (1 - p.wade * 0.4))
    p.slideDir = v3(p.vel.x / flat, 0, p.vel.z / flat)
    p.vel.x = p.slideDir.x * boost; p.vel.z = p.slideDir.z * boost
    ev.push({ t: 'slide' })
  }

  // Stance, refusing to stand under a low ceiling.
  const wantLow = i.crouch || p.sliding
  if (wantLow) p.crouched = true
  else if (p.crouched && !w.overlap(p.pos.x - T.hw, p.pos.y + 0.05, p.pos.z - T.hw, p.pos.x + T.hw, p.pos.y + T.stand, p.pos.z + T.hw)) p.crouched = false
  p.height = p.crouched ? T.low : T.stand

  p.sprinting = i.sprint && i.mz > 0.4 && !p.crouched && !i.aim && !p.swimming && m > 0.1

  if (p.swimming) {
    const sp = T.swim * (i.sprint ? 1.25 : 1)
    p.vel.x = damp(p.vel.x, wx * sp, 4, dt)
    p.vel.z = damp(p.vel.z, wz * sp, 4, dt)
    // Float so the eyes sit just above the surface; dive with crouch.
    const target = i.crouch ? -2.2 : clamp((water - (p.pos.y + T.eyeStand - 0.12)) * 4, -2, i.jump ? 3.4 : 2.4)
    p.vel.y = damp(p.vel.y, target, 5, dt)
    if (i.jump && depth < 1.75 && (Math.abs(wx) + Math.abs(wz)) > 0.1) {
      // Climb out onto a ledge.
      const tx = p.pos.x + wx * 0.6, tz = p.pos.z + wz * 0.6
      if (w.overlap(tx - 0.2, p.pos.y + 0.2, tz - 0.2, tx + 0.2, p.pos.y + 1.5, tz + 0.2)) p.vel.y = 6.2
    }
  } else {
    if (p.sliding) {
      p.slideT += dt
      const now = Math.hypot(p.vel.x, p.vel.z)
      const sp = Math.max(0, now - T.slideDrag * dt)
      // Steer a little while sliding.
      const nx = p.vel.x / (now || 1) + wx * dt * 1.6, nz = p.vel.z / (now || 1) + wz * dt * 1.6
      const nl = Math.hypot(nx, nz) || 1
      p.vel.x = nx / nl * sp; p.vel.z = nz / nl * sp
      if (sp < T.slideMin || p.slideT > T.slideTime || (!i.crouch && p.slideT > 0.25)) { p.sliding = false; p.slideCd = T.slideCooldown }
    } else {
      const top = (p.crouched ? T.crouch : p.sprinting ? T.sprint : i.aim ? T.aim : T.walk) * (1 - p.wade * 0.42)
      const has = m > 0.05
      const k = p.grounded ? (has ? T.accel : T.friction) : has ? T.airAccel : 1.5
      const tx = wx * top, tz = wz * top
      const dx = tx - p.vel.x, dz = tz - p.vel.z, dl = Math.hypot(dx, dz)
      if (dl > 1e-4) {
        // In the air, keep slide-jump momentum rather than braking to walking speed.
        const keep = !p.grounded && has && flat > top && (p.vel.x * wx + p.vel.z * wz) > 0
        const st = Math.min(dl, (keep ? 3 : k) * dt)
        p.vel.x += dx / dl * st; p.vel.z += dz / dl * st
      }
    }
    if (p.buffer > 0 && p.coyote > 0) {
      if (!(p.crouched && !p.sliding && w.overlap(p.pos.x - T.hw, p.pos.y + 0.1, p.pos.z - T.hw, p.pos.x + T.hw, p.pos.y + T.stand, p.pos.z + T.hw))) {
        p.vel.y = T.jump * (1 - p.wade * 0.25)
        p.grounded = false; p.coyote = 0; p.buffer = 0
        if (p.sliding) { p.sliding = false; p.slideCd = T.slideCooldown }
        ev.push({ t: 'jump' })
      }
    }
    const g = T.gravity * (p.vel.y < 0 ? T.fallBoost : i.jump ? 1 : 1.55)
    p.vel.y = Math.max(-28, p.vel.y - g * dt)
    if (!p.grounded || wind.x || wind.z) { p.vel.x += wind.x * dt; p.vel.z += wind.z * dt }
  }

  const vy = p.vel.y
  const was = p.grounded
  const r = w.move(p.pos, T.hw, p.height, p.vel.x * dt, p.vel.y * dt, p.vel.z * dt, T.step, was && vy <= 0)
  if (r.hitX) p.vel.x = 0
  if (r.hitZ) p.vel.z = 0
  if (r.ceil && p.vel.y > 0) p.vel.y = 0
  p.grounded = r.ground
  if (r.ground) {
    if (!was && p.airT > 0.12) {
      ev.push({ t: 'land', speed: -vy })
      if (water > p.pos.y + 0.05) ev.push({ t: 'splash', pos: { x: p.pos.x, y: water, z: p.pos.z }, size: 0.7 })
    }
    p.vel.y = Math.min(0, p.vel.y); if (p.vel.y < -2) p.vel.y = -2
    p.airT = 0
    if (was && Math.abs(r.stepped) > 0.03 && Math.abs(r.stepped) < 0.6) p.stepLag = clamp(p.stepLag + r.stepped, -0.6, 0.6)
  } else p.airT += dt
  p.stepLag = damp(p.stepLag, 0, 13, dt)

  const eye = p.sliding ? T.eyeSlide : p.crouched ? T.eyeCrouch : T.eyeStand
  p.eye = damp(p.eye, eye, p.sliding ? 16 : 13, dt)

  // Lean, stopped by walls.
  let want = i.lean * (p.sprinting || p.sliding || p.swimming ? 0 : 1)
  if (want) {
    const e = p.pos.y + p.eye, d = { x: c * want, y: 0, z: -s * want }
    const h = w.ray({ x: p.pos.x, y: e, z: p.pos.z }, d, T.leanDist + 0.25, 1)
    if (h) want *= clamp((h.t - 0.25) / T.leanDist, 0, 1)
  }
  p.lean = approach(damp(p.lean, want, 12, dt), want, dt * 0.4)

  // Footsteps, driven by distance so cadence follows speed.
  const sp = Math.hypot(p.vel.x, p.vel.z)
  if (p.grounded && !p.sliding && sp > 0.8) {
    p.stride += sp * dt
    const gap = p.crouched ? 1.5 : p.sprinting ? 2.6 : 2.05
    if (p.stride > gap) {
      p.stride = 0
      const f = w.overlap(p.pos.x - 0.1, p.pos.y - 0.15, p.pos.z - 0.1, p.pos.x + 0.1, p.pos.y, p.pos.z + 0.1)
      ev.push({ t: 'step', speed: sp, mat: f?.mat ?? 'plate', wet: water > p.pos.y + 0.04 })
    }
  }
}

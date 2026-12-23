/** Keyboard, mouse, gamepad and touch, merged into one Input per tick. */
import { type Input, idleInput } from '../sim/types.ts'

export interface InputSettings { sensitivity: number; padSensitivity: number; invertY: boolean; toggleCrouch: boolean; aimAssist: boolean }
export type Device = 'keyboard' | 'gamepad' | 'touch'

/** Radial dead zone with a response curve for fine aim. */
export function stick(x: number, y: number, dead = 0.14, power = 1.7): [number, number] {
  const m = Math.hypot(x, y)
  if (m < dead) return [0, 0]
  const k = Math.min(1, (m - dead) / (0.96 - dead)) ** power / m
  return [x * k, y * k]
}

const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 }

export class InputManager {
  device: Device = 'keyboard'
  settings: InputSettings
  rumbleOn = true
  onPause: () => void = () => {}
  /** Slows pad and touch aim near targets; supplied by the app. */
  friction: () => number = () => 1
  private keys = new Set<string>()
  private mouse = new Set<number>()
  private lookX = 0; private lookY = 0
  private slot = -1; private cycle = 0
  private crouchOn = false; private sprintOn = false
  private padPrev: boolean[] = []; private padLean = 0
  readonly touch = { mx: 0, mz: 0, fire: false, aim: false, jump: false, crouch: false, reload: false, melee: false, interact: false, sprint: false }
  private readonly el: HTMLElement
  enabled = false

  constructor(el: HTMLElement, settings: InputSettings) {
    this.el = el; this.settings = settings
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat) { if (this.enabled) { e.stopImmediatePropagation(); this.onPause() } return }
      if (!this.enabled || (e.target as HTMLElement)?.tagName === 'INPUT') return
      if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'AltLeft'].includes(e.code)) e.preventDefault()
      if (e.repeat) return
      this.device = 'keyboard'
      this.keys.add(e.code)
      const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code)
      if (n >= 0) this.slot = n
      if (e.code === 'KeyP') this.onPause()
      if (this.settings.toggleCrouch && e.code === 'KeyC') this.crouchOn = !this.crouchOn
    })
    addEventListener('keyup', (e) => this.keys.delete(e.code))
    addEventListener('blur', () => this.clear())
    addEventListener('mousemove', (e) => {
      if (!this.enabled || document.pointerLockElement !== this.el) return
      this.device = 'keyboard'
      // Some browsers emit one huge delta after a lock; ignore it.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return
      this.lookX += e.movementX; this.lookY += e.movementY
    })
    addEventListener('mousedown', (e) => { if (this.enabled && document.pointerLockElement === this.el) this.mouse.add(e.button) })
    addEventListener('mouseup', (e) => this.mouse.delete(e.button))
    addEventListener('contextmenu', (e) => { if (this.enabled) e.preventDefault() })
    addEventListener('wheel', (e) => { if (this.enabled && Math.abs(e.deltaY) > 4) this.cycle = Math.sign(e.deltaY) }, { passive: true })
  }

  clear(): void { this.keys.clear(); this.mouse.clear(); this.lookX = this.lookY = 0; this.crouchOn = false; this.sprintOn = false; Object.assign(this.touch, { mx: 0, mz: 0, fire: false, aim: false, jump: false, crouch: false, reload: false, melee: false, interact: false, sprint: false }) }

  addTouchLook(dx: number, dy: number): void { this.lookX += dx * 2.1 * this.friction(); this.lookY += dy * 2.1 * this.friction(); this.device = 'touch' }
  setSlot(n: number): void { this.slot = n }
  cycleWeapon(): void { this.cycle = 1 }

  private pad(): Gamepad | null { for (const p of navigator.getGamepads?.() ?? []) if (p && p.connected && p.mapping === 'standard') return p; return null }

  /** Look change since the last frame, in radians. */
  look(dt: number, zoom: number): { yaw: number; pitch: number } {
    const s = this.settings, k = 0.0022 * s.sensitivity * zoom, inv = s.invertY ? -1 : 1
    let yaw = -this.lookX * k, pitch = -this.lookY * k * inv
    this.lookX = this.lookY = 0
    const p = this.pad()
    if (p && this.enabled) {
      const [x, y] = stick(p.axes[2] ?? 0, p.axes[3] ?? 0)
      if (x || y) {
        this.device = 'gamepad'
        const r = 3.6 * s.padSensitivity * zoom * dt * this.friction()
        yaw -= x * r; pitch -= y * r * 0.72 * inv
      }
    }
    return { yaw, pitch }
  }

  /** Snapshot buttons for one tick. */
  sample(): Input {
    const i = idleInput()
    if (!this.enabled) return i
    const k = this.keys, m = this.mouse, t = this.touch
    i.mx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + t.mx
    i.mz = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) + t.mz
    i.jump = k.has('Space') || t.jump
    i.crouch = (this.settings.toggleCrouch ? this.crouchOn : k.has('KeyC')) || t.crouch
    i.sprint = k.has('ShiftLeft') || k.has('ShiftRight') || t.sprint
    i.fire = m.has(0) || t.fire; i.aim = m.has(2) || t.aim
    i.reload = k.has('KeyR') || t.reload; i.melee = k.has('KeyV') || m.has(1) || t.melee; i.interact = k.has('KeyF') || t.interact
    i.lean = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0)
    i.slot = this.slot; i.cycle = this.cycle
    this.slot = -1; this.cycle = 0

    const p = this.pad()
    if (p) {
      const b = (n: number): boolean => (p.buttons[n]?.value ?? 0) > 0.35
      const hit = (n: number): boolean => b(n) && !this.padPrev[n]
      const [x, y] = stick(p.axes[0] ?? 0, p.axes[1] ?? 0, 0.16, 1.15)
      if (x || y || p.buttons.some((q) => q.pressed)) this.device = 'gamepad'
      i.mx += x; i.mz -= y
      if (hit(PAD.L3)) this.sprintOn = true
      if (Math.hypot(x, y) < 0.5) this.sprintOn = false
      if (hit(PAD.B)) this.crouchOn = !this.crouchOn
      i.sprint ||= this.sprintOn; i.jump ||= b(PAD.A)
      if (!this.settings.toggleCrouch) i.crouch ||= this.crouchOn
      i.fire ||= b(PAD.RT); i.aim ||= b(PAD.LT); i.reload ||= b(PAD.X); i.interact ||= b(PAD.X); i.melee ||= b(PAD.R3)
      if (hit(PAD.Y) || hit(PAD.RIGHT)) i.cycle = 1
      if (hit(PAD.LEFT)) i.cycle = -1
      this.padLean = (b(PAD.RB) ? 1 : 0) - (b(PAD.LB) ? 1 : 0)
      i.lean = i.lean || this.padLean
      if (hit(PAD.START)) this.onPause()
      this.padPrev = p.buttons.map((q) => q.value > 0.35)
    }
    i.mx = Math.max(-1, Math.min(1, i.mx)); i.mz = Math.max(-1, Math.min(1, i.mz))
    return i
  }

  /** Dual-motor rumble; silently does nothing where unsupported. */
  rumble(strong: number, weak: number, ms: number): void {
    if (!this.rumbleOn) return
    if (this.device === 'touch') { if (strong > 0.5) navigator.vibrate?.(Math.min(60, ms)); return }
    if (this.device !== 'gamepad') return
    const p = this.pad() as (Gamepad & { vibrationActuator?: { playEffect(t: string, o: object): Promise<unknown> } }) | null
    p?.vibrationActuator?.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) }).catch(() => {})
  }
}

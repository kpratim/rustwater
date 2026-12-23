/** On-screen controls: a floating stick on the left, drag-to-look on the right, buttons under the right thumb. */
import type { InputManager } from '../input/input.ts'
import { el } from './dom.ts'

type Hold = 'fire' | 'aim' | 'jump' | 'crouch' | 'reload' | 'melee' | 'interact'

export class TouchControls {
  readonly root: HTMLElement
  private readonly pad: HTMLElement; private readonly knob: HTMLElement
  private move = -1; private readonly origin = { x: 0, y: 0 }
  private readonly looks = new Map<number, { x: number; y: number }>()

  constructor(parent: HTMLElement, input: InputManager, onPause: () => void) {
    const r = this.root = el('div', 'tch', parent), T = input.touch
    this.pad = el('div', 'pad', r); this.knob = el('i', '', this.pad); this.pad.style.left = '120px'; this.pad.style.bottom = '56px'
    r.addEventListener('pointerdown', (e) => {
      if (e.target !== r) return
      r.setPointerCapture(e.pointerId); input.device = 'touch'
      if (e.clientX < innerWidth * 0.42 && this.move < 0) {
        this.move = e.pointerId; this.origin.x = e.clientX; this.origin.y = e.clientY
        this.pad.style.left = `${e.clientX}px`; this.pad.style.top = `${e.clientY}px`; this.pad.style.bottom = 'auto'
      } else this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    r.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.move) {
        const dx = e.clientX - this.origin.x, dy = e.clientY - this.origin.y, m = Math.hypot(dx, dy), k = Math.min(1, m / 58) / (m || 1)
        T.mx = Math.abs(dx * k) < 0.12 ? 0 : dx * k; T.mz = Math.abs(dy * k) < 0.12 ? 0 : -dy * k
        // Pushing the stick past its edge sprints.
        T.sprint = m > 74 && -dy > Math.abs(dx)
        this.knob.style.transform = `translate(${dx * k * 44}px,${dy * k * 44}px)`
      } else this.drag(e, input)
    })
    const end = (e: PointerEvent): void => {
      if (e.pointerId === this.move) { this.move = -1; T.mx = T.mz = 0; T.sprint = false; this.knob.style.transform = '' }
      this.looks.delete(e.pointerId)
    }
    r.addEventListener('pointerup', end); r.addEventListener('pointercancel', end)

    const button = (label: string, right: number, bottom: number, key: Hold | null, tap?: () => void, c = ''): void => {
      const b = el('button', c, r, label); b.style.right = `calc(${right}px + env(safe-area-inset-right))`; b.style.bottom = `calc(${bottom}px + env(safe-area-inset-bottom))`
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('on'); input.device = 'touch'
        if (key === 'aim' || key === 'crouch') T[key] = !T[key]; else if (key) T[key] = true
        tap?.(); this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY })
      })
      // Dragging from a button keeps aiming, so firing and tracking work together.
      b.addEventListener('pointermove', (e) => this.drag(e, input))
      const up = (e: PointerEvent): void => { this.looks.delete(e.pointerId); if (key && key !== 'aim' && key !== 'crouch') T[key] = false; b.classList.toggle('on', key === 'aim' || key === 'crouch' ? T[key] : false) }
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up)
    }
    button('Fire', 34, 96, 'fire', undefined, 'fire'); button('Aim', 142, 122, 'aim'); button('Jump', 34, 206, 'jump'); button('Low', 142, 44, 'crouch'); button('Load', 216, 88, 'reload'); button('Hit', 216, 164, 'melee'); button('Use', 142, 200, 'interact')
    button('Next', 60, 20, null, () => input.cycleWeapon()); button('| |', 12, Math.max(280, innerHeight - 74), null, onPause)
  }

  private drag(e: PointerEvent, input: InputManager): void {
    const l = this.looks.get(e.pointerId); if (!l) return
    input.addTouchLook(e.clientX - l.x, e.clientY - l.y); l.x = e.clientX; l.y = e.clientY
  }
}

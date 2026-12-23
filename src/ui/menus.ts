/** Title, difficulty, settings, pause and results screens. Works with mouse, keyboard, gamepad and touch. */
import type { Difficulty } from '../sim/types.ts'
import { DIFFICULTY } from '../sim/types.ts'
import type { Result } from '../sim/score.ts'
import { PAR } from '../sim/score.ts'
import { type Bests, type Settings, clock } from '../app/save.ts'
import { el } from './dom.ts'

export interface MenuHooks {
  play(d: Difficulty): void; resume(): void; restart(): void; quit(): void
  change(): void; sound(k: 'move' | 'ok' | 'back'): void
  bests(): Bests; settings: Settings; backend(): string
}
type Screen = 'load' | 'title' | 'diff' | 'settings' | 'controls' | 'pause' | 'results' | 'none'

const ABOUT: Record<Difficulty, string> = {
  easy: 'Slower water, softer hits, longer warnings before every shot.',
  normal: 'The intended run. The water leaves little time to linger.',
  hard: 'Faster water, more Wardens firing at once, and only three lives.',
}
const CONTROLS: [string, string][] = [
  ['Move', 'W A S D'], ['Look', 'Mouse'], ['Sprint', 'Shift'], ['Jump', 'Space'], ['Crouch, slide at a sprint', 'C'], ['Lean', 'Q, E'], ['Fire', 'Left button'], ['Aim', 'Right button'], ['Reload', 'R'], ['Wrench', 'V'], ['Use', 'F (hold)'], ['Weapons', '1 to 4, wheel'], ['Pause', 'P or Esc'],
]
const PADS: [string, string][] = [['Move, look', 'Sticks'], ['Sprint', 'Press left stick'], ['Jump', 'A'], ['Crouch, slide', 'B'], ['Lean', 'Bumpers'], ['Fire, aim', 'Triggers'], ['Reload, use', 'X'], ['Wrench', 'Press right stick'], ['Weapons', 'Y, D-pad'], ['Pause', 'Start']]

export class Menus {
  screen: Screen = 'none'
  private node: HTMLElement | null = null
  private back: Screen = 'title'
  private readonly parent: HTMLElement; private readonly h: MenuHooks
  private pad: boolean[] = []; private axisT = 0
  private last: { r: Result; beat: { score: boolean; time: boolean } } | null = null
  private bar: HTMLElement | null = null; private barText: HTMLElement | null = null

  constructor(parent: HTMLElement, h: MenuHooks) {
    this.parent = parent; this.h = h
    addEventListener('keydown', (e) => {
      if (this.screen === 'none' || this.screen === 'load') return
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') { e.preventDefault(); this.step(e.code === 'ArrowDown' ? 1 : -1) }
      if (e.code === 'Escape' && !e.repeat) { e.preventDefault(); this.goBack() }
    })
  }

  private open(s: Screen, c = ''): HTMLElement {
    this.node?.remove(); this.screen = s
    const n = this.node = el('div', `scr ${c}`, this.parent)
    n.addEventListener('pointerover', (e) => { if ((e.target as HTMLElement).closest('button')) this.h.sound('move') })
    return n
  }
  close(): void { this.node?.remove(); this.node = null; this.screen = 'none' }
  private item(n: Element, label: string, fn: () => void, back = false): HTMLButtonElement {
    const b = el('button', '', n, label); b.type = 'button'
    b.onclick = () => { this.h.sound(back ? 'back' : 'ok'); fn() }
    return b
  }
  private focus(): void { (this.node?.querySelector('button') as HTMLElement | null)?.focus({ preventScroll: true }) }

  loading(f: number, t: string): void {
    if (this.screen !== 'load') { const n = this.open('load', 'load'); const w = el('div', 'word', n); el('span', '', w, 'Rustwater'); this.barText = el('p', '', n); this.bar = el('i', '', el('div', 'pb', n)) }
    this.bar!.style.width = `${f * 100}%`; this.barText!.textContent = t
  }
  failed(title: string, detail: string): void { const n = this.open('load', 'load err'); el('h2', '', n, title); el('p', '', n, detail) }

  title(): void {
    const n = this.open('title'), w = el('h1', 'word', n); el('span', '', w, 'Rustwater')
    el('p', 'lede', n, 'Calder Nine is going under. The Wardens have orders to leave no witnesses. The last aircraft lands on the helipad, five decks up.')
    this.item(n, 'Start the climb', () => this.difficulty()); this.item(n, 'Settings', () => this.settings('title')); this.item(n, 'Controls', () => this.controls('title'))
    const b = this.h.bests(), rows = (['easy', 'normal', 'hard'] as const).filter((d) => b[d])
    el('p', 'note', n, rows.length ? rows.map((d) => `${DIFFICULTY[d].name}: ${b[d]!.grade}, ${b[d]!.total.toLocaleString()} points, fastest ${clock(b[d]!.time)}`).join('   ·   ') : 'Headphones recommended: every sound is placed in 3D.')
    this.focus()
  }

  difficulty(): void {
    const n = this.open('diff'); el('h2', '', n, 'How rough is the sea?')
    const g = el('div', 'diffs', n), b = this.h.bests()
    for (const d of ['easy', 'normal', 'hard'] as const) {
      const q = this.item(g, '', () => this.h.play(d)); el('b', '', q, DIFFICULTY[d].name); el('span', '', q, ABOUT[d]); el('em', '', q, b[d] ? `Best ${b[d]!.grade} ${clock(b[d]!.time)}` : '')
    }
    this.item(n, 'Back', () => this.title(), true)
    ;(g.children[1] as HTMLElement).focus()
  }

  settings(from: Screen): void {
    this.back = from
    const s = this.h.settings, n = this.open('settings'); el('h2', '', n, 'Settings')
    const grid = el('div', 'sets', n)
    const group = (t: string): HTMLElement => { const d = el('div', '', grid); el('h3', '', d, t); return d }
    const range = (p: HTMLElement, k: keyof Settings, label: string, lo: number, hi: number, step: number, fmt: (v: number) => string): void => {
      const l = el('label', '', p, label), i = el('input', '', l), o = el('output', '', l, fmt(s[k] as number)); i.type = 'range'; i.min = String(lo); i.max = String(hi); i.step = String(step); i.value = String(s[k])
      i.oninput = () => { (s[k] as number) = Number(i.value); o.textContent = fmt(Number(i.value)); this.h.change() }
    }
    const flag = (p: HTMLElement, k: keyof Settings, label: string): void => { const l = el('label', '', p, label), i = el('input', '', l); i.type = 'checkbox'; i.checked = s[k] as boolean; i.onchange = () => { (s[k] as boolean) = i.checked; this.h.change() } }
    const pct = (v: number): string => `${Math.round(v * 100)}%`, x = (v: number): string => v.toFixed(2)
    const a = group('Aim and controls'); range(a, 'sensitivity', 'Mouse and touch sensitivity', 0.2, 3, 0.05, x); range(a, 'padSensitivity', 'Gamepad sensitivity', 0.3, 2.5, 0.05, x); flag(a, 'invertY', 'Invert vertical look'); flag(a, 'toggleCrouch', 'Press to toggle crouch'); flag(a, 'aimAssist', 'Slow aim near targets (gamepad, touch)'); flag(a, 'rumble', 'Controller rumble')
    const g = group('Picture'); range(g, 'fov', 'Field of view', 70, 120, 1, (v) => `${v}°`)
    const l = el('label', '', g, 'Graphics quality'), q = el('select', '', l); for (const k of ['low', 'medium', 'high']) { const o = el('option', '', q, k[0].toUpperCase() + k.slice(1)); o.value = k } q.value = s.quality
    const again = el('p', 'note', g, 'Reload the page to finish changing quality.'); again.style.margin = '0'; again.hidden = true
    q.onchange = () => { s.quality = q.value as Settings['quality']; again.hidden = false; this.h.change() }
    flag(g, 'autoRes', 'Lower resolution to hold 60 FPS'); range(g, 'shake', 'Screen shake', 0, 1, 0.05, pct); range(g, 'bob', 'Weapon sway', 0, 1, 0.05, pct); range(g, 'flash', 'Lightning brightness', 0, 1, 0.05, pct)
    const v = group('Sound'); range(v, 'master', 'Overall', 0, 1, 0.05, pct); range(v, 'effects', 'Weapons and enemies', 0, 1, 0.05, pct); range(v, 'ambience', 'Storm and sea', 0, 1, 0.05, pct); range(v, 'music', 'Music', 0, 1, 0.05, pct)
    this.item(n, 'Back', () => this.goBack(), true).focus()
    el('p', 'note', n, `Renderer: ${this.h.backend()}`)
  }

  controls(from: Screen): void {
    this.back = from
    const n = this.open('controls'); el('h2', '', n, 'Controls')
    for (const [t, list] of [['Keyboard and mouse', CONTROLS], ['Gamepad', PADS]] as const) { el('p', 'note', n, t).style.cssText = 'margin:0 0 8px;color:var(--amber)'; const k = el('div', 'keys', n); for (const [w, b] of list) { const d = el('div', '', k); el('span', '', d, `${w}  `); el('b', '', d, b) } }
    this.item(n, 'Back', () => this.goBack(), true).focus()
  }

  pause(): void {
    const n = this.open('pause'); el('h2', '', n, 'Paused')
    this.item(n, 'Resume', () => this.h.resume()); this.item(n, 'Settings', () => this.settings('pause')); this.item(n, 'Controls', () => this.controls('pause')); this.item(n, 'Restart from the pump room', () => this.h.restart()); this.item(n, 'Quit to title', () => this.h.quit(), true)
    this.focus()
  }

  results(r: Result, beat: { score: boolean; time: boolean }): void {
    this.last = { r, beat }
    const n = this.open('results'); el('h2', '', n, r.won ? 'Off the rig alive' : 'Lost with Calder Nine')
    const b = el('div', 'res', n); el('div', 'gr', b, r.won ? r.grade : '–')
    const t = el('table', '', b), row = (a: string, v: string, p = ''): void => { const q = el('tr', '', t); el('td', '', q, a); el('td', '', q, v); el('td', '', q, p) }
    const pts = (v: number): string => v.toLocaleString()
    row(`Time (par ${clock(PAR)})`, clock(r.time), pts(r.speedPts)); row('Accuracy', `${Math.round(r.accuracy * 100)}%`, pts(r.accuracyPts)); row('Style', `${r.kills} down, ${r.crits} precise`, pts(r.stylePts)); if (r.deaths) row('Deaths', String(r.deaths), `−${pts(r.deaths * 750)}`)
    row('Total', DIFFICULTY[r.difficulty].score === 1 ? '' : `×${DIFFICULTY[r.difficulty].score}`, pts(r.total))
    if (beat.score || beat.time) el('p', 'new', n, beat.score && beat.time ? 'New best score and fastest time' : beat.score ? 'New best score' : 'New fastest time')
    this.item(n, 'Run it again', () => this.h.restart()); this.item(n, 'Back to title', () => this.h.quit(), true); this.focus()
  }

  goBack(): void {
    if (this.screen === 'pause') { this.h.resume(); return }
    if (this.screen === 'diff') { this.h.sound('back'); this.title(); return }
    if (this.screen !== 'settings' && this.screen !== 'controls') return
    this.h.sound('back')
    if (this.back === 'pause') this.pause(); else if (this.back === 'results' && this.last) this.results(this.last.r, this.last.beat); else this.title()
  }

  private step(d: number): void {
    const f = [...this.node?.querySelectorAll<HTMLElement>('button, input, select') ?? []], i = f.indexOf(document.activeElement as HTMLElement)
    f[(i + d + f.length) % f.length]?.focus(); this.h.sound('move')
  }

  /** Gamepad navigation, polled once per frame while a screen is open. */
  poll(dt: number): void {
    const p = [...navigator.getGamepads?.() ?? []].find((q) => q?.connected && q.mapping === 'standard')
    if (!p) return
    const now = p.buttons.map((b) => b.pressed)
    // Track buttons during play too, so the press that opened this screen does not also act on it.
    if (this.screen === 'none' || this.screen === 'load') { this.pad = now; return }
    const hit = (i: number): boolean => now[i] && !this.pad[i], y = p.axes[1] ?? 0, x = p.axes[0] ?? 0
    this.axisT = Math.max(0, this.axisT - dt)
    const v = hit(13) ? 1 : hit(12) ? -1 : Math.abs(y) > 0.6 && this.axisT <= 0 ? Math.sign(y) : 0
    if (v) { this.step(v); this.axisT = 0.2 }
    const a = document.activeElement as HTMLInputElement, h = hit(15) ? 1 : hit(14) ? -1 : Math.abs(x) > 0.6 && this.axisT <= 0 ? Math.sign(x) : 0
    if (h && a?.type === 'range') { if (h > 0) a.stepUp(); else a.stepDown(); a.dispatchEvent(new Event('input')); this.axisT = 0.06 } else if (h && a?.tagName === 'SELECT') { const s = a as unknown as HTMLSelectElement; s.selectedIndex = Math.max(0, Math.min(s.options.length - 1, s.selectedIndex + h)); s.dispatchEvent(new Event('change')); this.axisT = 0.25 }
    if (hit(0)) a?.click()
    if (hit(1) || (hit(9) && this.screen === 'pause')) this.goBack()
    this.pad = now
  }
}

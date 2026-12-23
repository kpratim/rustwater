/** Heads-up display: everything the player needs mid-fight, fed by the simulation and its events. */
import * as THREE from 'three/webgpu'
import type { Game } from '../sim/game.ts'
import { HOLD_TIME } from '../sim/game.ts'
import type { GameEvent, WeaponId } from '../sim/types.ts'
import { SLOTS, WEAPONS } from '../sim/weapons.ts'
import { ENEMY } from '../sim/enemies.ts'
import { DIFFICULTY } from '../sim/types.ts'
import { RANKS, multOf, rankOf } from '../sim/score.ts'
import { couplingOpen } from '../sim/boss.ts'
import type { Device } from '../input/input.ts'
import { clock } from '../app/save.ts'
import { cls, el, show, style, text } from './dom.ts'

const TOP = 22, NS = 'http://www.w3.org/2000/svg'
const NAMES: Record<string, string> = {
  HEADSHOT: 'Headshot', BARREL: 'Barrel', CARGO: 'Dropped load', SLIDE: 'Slide kill', AIRBORNE: 'Airborne', MELEE: 'Wrench', CHAIN: 'Chain arc', SHOCK: 'Live water', BURN: 'Burned', MULTI: 'Multi kill',
  SILENCED: 'Call cut off', UNTOUCHED: 'Untouched area', COUPLING: 'Coupling broken', SHORTCUT: 'Shortcut', KILL: 'Down',
}
interface Arrow { e: HTMLElement; ring: SVGCircleElement; id: number }

export class Hud {
  readonly root: HTMLElement
  settings = { fps: false }
  private readonly cross: HTMLElement; private readonly arms: HTMLElement[]; private readonly mark: HTMLElement; private readonly ring: SVGCircleElement; private readonly ringBox: SVGSVGElement
  private readonly dirs: { e: HTMLElement; t: number; from: { x: number; z: number } }[] = []
  private readonly arrows: Arrow[] = []
  private readonly way: HTMLElement
  private readonly vit: HTMLElement; private readonly hp: HTMLElement; private readonly hpBars: HTMLElement[]; private readonly air: HTMLElement; private readonly airF: HTMLElement
  private readonly ammo: HTMLElement; private readonly mag: HTMLElement; private readonly res: HTMLElement; private readonly nm: HTMLElement; private readonly slots: HTMLElement[]
  private readonly gauge: HTMLElement; private readonly fill: HTMLElement; private readonly me: HTMLElement; private readonly wtxt: HTMLElement; private readonly levels: { e: HTMLElement; y: number }[] = []
  private readonly obj: HTMLElement; private readonly boss: HTMLElement; private readonly bossBars: HTMLElement[]; private readonly big: HTMLElement
  private readonly time: HTMLElement; private readonly rk: HTMLElement; private readonly cb: HTMLElement; private readonly feed: HTMLElement
  private readonly use: HTMLElement; private readonly useK: HTMLElement; private readonly useT: HTMLElement; private readonly hint: HTMLElement; private readonly say: HTMLElement; private readonly card: HTMLElement; private readonly fps: HTMLElement
  private markT = 0; private markLen = 0.2; private sayT = 0; private said: { who: string; text: string }[] = []; private bloomV = 0; private rank = -1; private fpsT = 0; private fpsN = 0
  private readonly v = new THREE.Vector3(); private readonly inv = new THREE.Matrix4()

  constructor(parent: HTMLElement) {
    const r = this.root = el('div', 'hud', parent)
    this.cross = el('div', 'cross', r); this.arms = ['u', 'd', 'l', 'r'].map((k) => el('i', k, this.cross)); el('i', 'c', this.cross)
    this.mark = el('div', 'mark', r); this.mark.innerHTML = [[-1, -1, 45], [1, -1, -45], [-1, 1, -45], [1, 1, 45]].map(([x, y, a]) => `<i style="transform:translate(${x * 11}px,${y * 11}px) rotate(${a}deg)"></i>`).join('')
    this.ringBox = document.createElementNS(NS, 'svg'); this.ringBox.setAttribute('class', 'ring'); this.ringBox.setAttribute('viewBox', '0 0 60 60'); this.ring = document.createElementNS(NS, 'circle'); this.ring.setAttribute('cx', '30'); this.ring.setAttribute('cy', '30'); this.ring.setAttribute('r', '26'); this.ring.setAttribute('pathLength', '100'); this.ringBox.append(this.ring); r.append(this.ringBox)
    const d = el('div', 'dirs', r); for (let i = 0; i < 4; i++) this.dirs.push({ e: el('b', '', d), t: 0, from: { x: 0, z: 0 } })
    for (let i = 0; i < 6; i++) {
      const e = el('div', 'threat', r); e.innerHTML = '<svg viewBox="-17 -17 34 34"><circle r="14" pathLength="100"/><path d="M0-9 8 6 0 2-8 6z"/></svg>'
      this.arrows.push({ e, ring: e.querySelector('circle')!, id: 0 })
    }
    this.way = el('div', 'way', r)
    this.vit = el('div', 'vit', r); this.air = el('div', 'air', this.vit); this.airF = el('i', '', this.air); this.hp = el('span', 'n', this.vit, '100'); const bar = el('span', 'bar', this.vit); this.hpBars = [0, 1, 2, 3].map(() => el('i', '', bar))
    this.ammo = el('div', 'ammo', r); const sl = el('div', 'slots', this.ammo); this.slots = SLOTS.map((_, i) => el('i', '', sl, String(i + 1))); this.mag = el('span', 'n', this.ammo); this.res = el('span', 'rs', this.ammo); this.nm = el('div', 'nm', this.ammo)
    this.gauge = el('div', 'gauge', r); const col = el('div', 'col', this.gauge); this.fill = el('div', 'fill', col)
    for (const [y, n] of [[0, 'Pumps'], [5, 'Quarters'], [9, 'Maze'], [14, 'Crane'], [20, 'Helipad']] as const) { const e = el('div', 'lv', this.gauge); e.style.bottom = `${(y + 1) / (TOP + 1) * 100}%`; el('span', '', e, n); this.levels.push({ e, y }) }
    this.me = el('div', 'me', this.gauge); this.wtxt = el('div', 'txt', this.gauge)
    const top = el('div', 'top', r); this.obj = el('div', '', top); this.big = el('div', 'big', top); this.boss = el('div', 'boss', top); el('div', 'bn', this.boss, 'Halyard'); const bb = el('div', 'bb', this.boss); this.bossBars = [0, 1, 2].map(() => el('i', '', bb))
    const run = el('div', 'run', r); this.time = el('div', 't', run); this.rk = el('div', 'rk', run); const cb = el('div', 'cb', run); this.cb = el('i', '', cb); this.feed = el('div', 'feed', run)
    this.use = el('div', 'use', r); this.useK = el('kbd', '', this.use); this.useT = el('span', '', this.use)
    this.hint = el('div', 'hint', r); this.say = el('div', 'say', r); this.say.setAttribute('role', 'status'); this.card = el('div', 'card', r); this.fps = el('div', 'fps', r)
    show(this.say, false); show(this.big, false); show(this.boss, false); show(this.fps, false)
  }

  reset(): void { this.said = []; this.sayT = 0; show(this.say, false); this.feed.replaceChildren(); this.markT = 0; for (const d of this.dirs) d.t = 0; this.rank = -1; this.card.classList.remove('go') }

  handle(ev: GameEvent[], g: Game): void {
    for (const e of ev) switch (e.t) {
      case 'shot': this.bloomV = Math.min(16, this.bloomV + WEAPONS[e.weapon].kick * 2.6); break
      case 'hit': {
        const kill = this.markT > 0 && this.mark.classList.contains('kill')
        if (kill && !e.kill) break
        this.mark.className = `mark${e.kill ? ' kill' : e.crit ? ' crit' : ''}`; this.markLen = this.markT = e.kill ? 0.42 : 0.2; break
      }
      case 'hurt': if (e.from) { const d = this.dirs.reduce((a, b) => a.t < b.t ? a : b); d.t = 1.2; d.from = { x: e.from.x, z: e.from.z } } break
      case 'style': {
        if (e.tag === 'KILL' && ev.some((k) => k.t === 'style' && k.tag !== 'KILL')) break
        const d = el('div', '', this.feed, NAMES[e.tag]); el('b', '', d, `+${e.pts}`); d.addEventListener('animationend', () => d.remove()); while (this.feed.children.length > 5) this.feed.firstChild!.remove(); break
      }
      case 'area': this.card.textContent = e.name; this.card.classList.remove('go'); void this.card.offsetWidth; this.card.classList.add('go'); break
      case 'say': this.tell(e.who, e.text); break
      case 'enemyCall': if (e.on) this.tell('Warden', 'Requesting backup on this deck!'); else if (e.done) this.tell('Warden', 'Backup is on the way.'); break
      case 'pickup': this.tell('', `${e.label} picked up`); break
      case 'power': this.tell('Rig', `${g.level.circuits[e.circuit].name}: power lost`); break
      case 'gate': if (e.sealed) this.tell('Rig', 'Flood door sealed behind you'); break
      case 'death': this.tell('', e.cause === 'sea' ? 'The sea took you' : e.cause === 'drown' ? 'You drowned' : 'You went down'); break
      case 'boss': if (e.what === 'wake') this.tell('Halyard', 'Unlisted crew on my deck. Clearing it.'); else if (e.what === 'stall') this.tell('', 'Coupling gone. It is stunned: hit it now'); break
    }
  }
  tell(who: string, t: string): void { if (this.said.some((s) => s.text === t)) return; this.said.push({ who, text: t }); if (this.said.length > 3) this.said.splice(1, 1) }

  update(g: Game, dt: number, cam: THREE.PerspectiveCamera, device: Device): void {
    const p = g.player, a = g.arms, d = WEAPONS[a.cur], W = innerWidth, H = innerHeight
    // Crosshair opens with movement, air time and recoil.
    this.bloomV = Math.max(0, this.bloomV - dt * 46)
    const sp = Math.hypot(p.vel.x, p.vel.z), spread = d.spread + d.moveSpread * Math.min(1.4, sp / 5) + (p.grounded ? 0 : 1.2)
    const gap = Math.max(3, Math.tan(spread * Math.PI / 180) / Math.tan(cam.fov * Math.PI / 360) * H / 2 + 3 + this.bloomV)
    ;[[0, -gap - 7], [0, gap], [-gap - 7, 0], [gap, 0]].forEach(([x, y], i) => style(this.arms[i], 'transform', `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`))
    style(this.cross, 'opacity', g.dead > 0 ? '0' : (1 - a.aimT * 0.85).toFixed(2))
    this.markT = Math.max(0, this.markT - dt)
    const mk = this.markT / this.markLen; style(this.mark, 'opacity', Math.min(1, mk * 2.4).toFixed(2)); style(this.mark, 'transform', `scale(${(1 + mk * mk * 0.55).toFixed(3)})`)
    const load = a.reloadT > 0 ? 1 - a.reloadT / a.reloadLen : a.charging ? a.charge : -1
    style(this.ringBox, 'opacity', load < 0 ? '0' : '1'); if (load >= 0) style(this.ring, 'stroke-dasharray', `${(load * 100).toFixed(0)} 100`); style(this.ring, 'stroke', a.charging ? 'var(--sea)' : 'var(--bone)')

    for (const q of this.dirs) {
      q.t = Math.max(0, q.t - dt)
      style(q.e, 'opacity', Math.min(1, q.t * 1.6).toFixed(2))
      if (q.t > 0) { const x = q.from.x - p.pos.x, z = q.from.z - p.pos.z, s = Math.sin(p.yaw), c = Math.cos(p.yaw); style(q.e, 'transform', `rotate(${Math.atan2(x * c - z * s, -(x * s + z * c)).toFixed(2)}rad)`) }
    }
    this.threats(g, cam, W, H)
    this.waypoint(g, cam, W, H)

    const hp = Math.ceil(p.hp); text(this.hp, String(hp)); cls(this.vit, 'low', hp < 35)
    this.hpBars.forEach((b, i) => style(b, '--v', Math.max(0, Math.min(1, p.hp / 25 - i)).toFixed(2)))
    show(this.air, p.breath < 0.995); style(this.airF, 'transform', `scaleX(${p.breath.toFixed(2)})`)
    const am = a.ammo[a.cur]; text(this.mag, String(am.mag)); text(this.res, String(am.reserve)); text(this.nm, d.name); cls(this.ammo, 'low', am.mag <= Math.ceil(d.mag * 0.25))
    SLOTS.forEach((s: WeaponId, i) => { cls(this.slots[i], 'on', a.cur === s); cls(this.slots[i], 'no', !a.owned[s]) })

    const Y = (y: number): number => Math.max(0, Math.min(1, (y + 1) / (TOP + 1)))
    style(this.fill, 'transform', `scaleY(${Y(g.water).toFixed(4)})`); style(this.me, 'bottom', `${(Y(p.pos.y) * 100).toFixed(1)}%`)
    this.levels.forEach((l, i) => { cls(l.e, 'here', i === g.area); cls(l.e, 'gone', g.water > l.y + 1.6) })
    const eta = g.floodIn(p.pos.y + 0.3), over = g.water > p.pos.y + 0.3
    cls(this.gauge, 'soon', over || eta < 30)
    const wt = `${g.water.toFixed(1)} m|${over ? 'Water at your feet' : `Reaches you in ${clock(eta)}`}`
    if (this.wtxt.dataset.v !== wt) { this.wtxt.dataset.v = wt; const [x, y] = wt.split('|'); this.wtxt.replaceChildren(); el('b', '', this.wtxt, x); el('div', '', this.wtxt, y) }

    text(this.obj, g.objective)
    const wait = g.cycle ? g.cycle.t : g.hold.on && !g.hold.landed ? HOLD_TIME - g.hold.t : 0
    show(this.big, wait > 0); if (wait > 0) text(this.big, clock(wait + 0.99))
    const b = g.boss, fight = g.area === 3 && b.state !== 'sleep' && b.state !== 'dead'
    show(this.boss, fight); if (fight) b.couplings.forEach((c, i) => { style(this.bossBars[i], '--v', Math.max(0, c.hp / c.max).toFixed(3)); cls(this.bossBars[i], 'shut', !couplingOpen(b, i)) })

    text(this.time, clock(g.time)); const rk = rankOf(g.score); show(this.rk, g.score.combo > 1); show(this.cb.parentElement!, g.score.combo > 1)
    text(this.rk, `${RANKS[rk]} ×${multOf(g.score)}`); if (rk > this.rank && this.rank >= 0) this.rk.animate([{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' }); this.rank = rk
    style(this.cb, 'transform', `scaleX(${((g.score.combo % 20) / 20 + (g.score.combo >= 100 ? 1 : 0)).toFixed(2)})`)

    const u = g.useId ? g.level.interacts.find((k) => k.id === g.useId)! : null
    show(this.use, !!u); if (u) { text(this.useK, device === 'gamepad' ? 'X' : 'F'); text(this.useT, u.label); style(this.useK, '--h', `${(g.useT / u.hold * 100).toFixed(0)}%`) }
    const touch = device === 'touch', R = device === 'gamepad' ? 'X' : 'R'
    const h = a.reloadT > 0 ? '' : am.mag === 0 && am.reserve === 0 ? 'No ammunition: switch weapon' : am.mag <= Math.ceil(d.mag * 0.25) && am.reserve > 0 && a.cur !== 'flare' ? (touch ? 'Reload' : `${R} to reload`) : g.lit < 0.32 && a.owned.flare && a.ammo.flare.mag + a.ammo.flare.reserve > 0 && !g.flares.length && g.dead <= 0 ? (touch ? 'Too dark: use a flare' : device === 'gamepad' ? 'Too dark: switch to flares' : 'Too dark: 4 for flares') : ''
    text(this.hint, h)

    this.sayT -= dt
    if (this.sayT <= 0) { const s = this.said.shift(); show(this.say, !!s); if (s) { this.say.replaceChildren(); if (s.who) el('b', '', this.say, s.who); this.say.append(s.text); this.sayT = Math.max(1.7, s.text.length * 0.052) } else this.sayT = 0 }
    if (this.settings.fps) { this.fpsN++; this.fpsT += dt; if (this.fpsT > 0.5) { text(this.fps, `${Math.round(this.fpsN / this.fpsT)} fps`); this.fpsN = this.fpsT = 0 } }
    show(this.fps, this.settings.fps)
  }

  /** Screen position, clamped to an ellipse when off screen. */
  private place(x: number, y: number, z: number, cam: THREE.PerspectiveCamera, W: number, H: number): { x: number; y: number; off: boolean; a: number } {
    const v = this.v.set(x, y, z).applyMatrix4(this.inv.copy(cam.matrixWorld).invert()), behind = v.z > -0.05
    const vx = v.x, vy = v.y; v.applyMatrix4(cam.projectionMatrix)
    if (!behind && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.9) return { x: (v.x * 0.5 + 0.5) * W, y: (0.5 - v.y * 0.5) * H, off: false, a: 0 }
    const a = Math.atan2(vy, vx), R = Math.min(W, H) * 0.33
    return { x: W / 2 + Math.cos(a) * R * 1.25, y: H / 2 - Math.sin(a) * R, off: true, a: Math.PI / 2 - a }
  }

  /** Marks everyone about to fire: the ring closes as the shot nears, wherever they stand. */
  private threats(g: Game, cam: THREE.PerspectiveCamera, W: number, H: number): void {
    const D = DIFFICULTY[g.difficulty], list: { x: number; y: number; z: number; k: number }[] = []
    if (g.dead <= 0) {
      for (const e of g.enemies) if (e.fire === 'tell' || e.fire === 'burst') list.push({ x: e.pos.x, y: e.pos.y + (e.kind === 'drone' ? 0.75 : 2.25), z: e.pos.z, k: e.fire === 'burst' ? 1 : 1 - Math.max(0, e.fireT) / (ENEMY[e.kind].tell * D.tell) })
      const b = g.boss; if (g.area === 3 && (b.state === 'tell' || b.state === 'burst')) list.push({ x: b.pos.x, y: b.pos.y + 1.8, z: b.pos.z, k: b.state === 'burst' ? 1 : Math.min(1, b.t / (0.95 * D.tell)) })
    }
    this.arrows.forEach((q, i) => {
      const t = list[i]
      style(q.e, 'opacity', t ? '1' : '0')
      if (!t) return
      const s = this.place(t.x, t.y, t.z, cam, W, H)
      style(q.e, 'transform', `translate(${s.x.toFixed(0)}px,${s.y.toFixed(0)}px) rotate(${s.off ? s.a.toFixed(2) : 3.14}rad) scale(${(s.off ? 1.25 : 0.9 + t.k * 0.25).toFixed(2)})`)
      style(q.ring, 'stroke-dasharray', `${(t.k * 100).toFixed(0)} 100`)
    })
  }

  private waypoint(g: Game, cam: THREE.PerspectiveCamera, W: number, H: number): void {
    const t = g.dead > 0 ? null : g.goal()
    show(this.way, !!t); if (!t) return
    const s = this.place(t.x, t.y + 0.4, t.z, cam, W, H), d = Math.hypot(t.x - cam.position.x, t.y - cam.position.y, t.z - cam.position.z)
    style(this.way, 'transform', `translate(${s.x.toFixed(0)}px,${s.y.toFixed(0)}px)`); style(this.way, 'opacity', d < 3 ? '0.25' : '0.9'); text(this.way, `${d.toFixed(0)} m`)
  }
}

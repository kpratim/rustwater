/** Tiny helpers so HUD code only touches the DOM when a value changes. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', parent?: Element | null, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  parent?.append(e)
  return e
}
const memo = new WeakMap<object, Record<string, unknown>>()
const same = (o: object, k: string, v: unknown): boolean => {
  let m = memo.get(o); if (!m) memo.set(o, m = {})
  if (m[k] === v) return true
  m[k] = v; return false
}
export const text = (e: Element, v: string): void => { if (!same(e, 't', v)) e.textContent = v }
export const style = (e: HTMLElement | SVGElement, k: string, v: string): void => { if (!same(e, `s${k}`, v)) e.style.setProperty(k, v) }
export const cls = (e: Element, k: string, on: boolean): void => { if (!same(e, `c${k}`, on)) e.classList.toggle(k, on) }
export const show = (e: HTMLElement, on: boolean): void => { if (!same(e, 'h', on)) e.hidden = !on }

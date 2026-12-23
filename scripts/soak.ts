/** The bot plays one whole game in real time in Chrome; logs frame times, sound levels and errors per area. Usage: node scripts/soak.ts [url] */
import puppeteer from 'puppeteer-core'
const url = process.argv[2] ?? 'http://localhost:4173/?bot'
const b = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--window-size=1920,1080'], defaultViewport: { width: 1920, height: 1080 },
})
const p = await b.newPage(), errors = new Set<string>()
p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') errors.add(m.text().slice(0, 300)) })
p.on('pageerror', (e) => errors.add(String(e).slice(0, 300)))
await p.goto(url); await p.waitForFunction('window.__rw?.ready', { timeout: 60000 })
await p.evaluate(`(() => {
  const S = window.__soak = { area: {}, peak: 0 }, a = __rw.audio, an = a.ctx.createAnalyser(), buf = new Float32Array(an.fftSize); a.out.master.connect(an)
  let last = performance.now(), n = 0
  const tick = (t) => {
    const g = __rw.game, d = t - last; last = t
    const k = S.area[g.area] ??= { f: [], rms: 0, n: 0, peak: 0, voices: 0, low: 1, heap: 0 }
    if (n++ > 60 && d > 0) k.f.push(d)
    an.getFloatTimeDomainData(buf); let e = 0; for (const v of buf) { e += v * v; k.peak = Math.max(k.peak, Math.abs(v)) }
    k.rms += Math.sqrt(e / buf.length); k.n++; k.voices = Math.max(k.voices, a.voices); k.low = Math.min(k.low, __rw.view.scaler.scale); k.heap = Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})()`)
const t0 = Date.now()
while (Date.now() - t0 < 14 * 60000) {
  await new Promise((q) => setTimeout(q, 5000))
  if (await p.evaluate('__rw.menus.screen === "results"')) break
}
console.log(await p.evaluate(`JSON.stringify({ state: __rw.state, screen: __rw.menus.screen, result: __rw.game.finished, saved: localStorage.getItem('rustwater.bests.v1'),
  areas: Object.fromEntries(Object.entries(__soak.area).map(([k, v]) => { const s = v.f.sort((a, b) => a - b), q = (x) => +s[Math.floor(s.length * x)].toFixed(1); return [k, { frames: s.length, median: q(.5), p95: q(.95), p99: q(.99), over20: +(s.filter((x) => x > 20).length / s.length * 100).toFixed(2) + '%', worst: +s.at(-1).toFixed(0), rms: +(v.rms / v.n).toFixed(3), peak: +v.peak.toFixed(2), voices: v.voices, lowestScale: v.low, heapMB: v.heap }] })) }, null, 1)`))
console.log('errors:', [...errors])
await p.screenshot({ path: 'shots/soak.png' })
await Promise.race([b.close(), new Promise((q) => setTimeout(q, 3000))]); b.process()?.kill('SIGKILL'); process.exit(0)

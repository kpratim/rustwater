/**
 * Drives the game in an installed Chrome and saves screenshots.
 * Usage: node scripts/shot.ts <url-query> <name> "<js to run>" [settle-ms] [more triples...]
 */
import puppeteer from 'puppeteer-core'
import { mkdirSync, readFileSync } from 'node:fs'

const base = process.env.URL ?? 'http://localhost:5173/', size = (process.env.SIZE ?? '1280x720').split('x').map(Number)
const [query, ...rest] = process.argv.slice(2)
mkdirSync('shots', { recursive: true })
const b = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', `--window-size=${size[0]},${size[1]}`],
  defaultViewport: { width: size[0], height: size[1], deviceScaleFactor: Number(process.env.DPR ?? 1) },
})
try {
  const p = await b.newPage()
  const seen = new Set<string>()
  p.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warn') && !seen.has(t)) { seen.add(t); console.log(`[${m.type()}] ${t.slice(0, 900)}`) } })
  p.on('pageerror', (e) => console.log('[pageerror]', String((e as Error).stack ?? e).slice(0, 1200)))
  const t0 = Date.now()
  await p.goto(base + query, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction('window.__rw && window.__rw.ready', { timeout: 45000 })
  console.log(`ready in ${Date.now() - t0} ms, backend ${await p.evaluate('__rw.view.backend')}`)
  await p.evaluate(readFileSync(new URL('./bench.js', import.meta.url), 'utf8'))
  for (let i = 0; i < rest.length; i += 3) {
    const r = await p.evaluate(`(async()=>{${rest[i + 1]}})()`)
    if (r !== undefined) console.log(rest[i], JSON.stringify(r))
    await new Promise((q) => setTimeout(q, Number(rest[i + 2] ?? 500)))
    if (rest[i] !== '-') await p.screenshot({ path: `shots/${rest[i]}.png` })
  }
} finally {
  // Chrome occasionally never confirms its own exit.
  await Promise.race([b.close(), new Promise((q) => setTimeout(q, 3000))])
  b.process()?.kill("SIGKILL")
}
process.exit(0)

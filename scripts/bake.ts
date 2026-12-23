/** Precomputes lighting into public/bake.bin. Skips itself when the level has not changed. */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { buildLevel } from '../src/sim/level.ts'
import { World } from '../src/sim/world.ts'
import { LM_H, LM_W, VOL, buildCharts, levelHash } from '../src/bake/charts.ts'
import { bakeDirect, bakeGather, bakeVolume, chartMap, dilateVolume } from '../src/bake/trace.ts'

const level = buildLevel(), world = new World(level.boxes)
const charts = buildCharts(world)
const volBytes = VOL.nx * VOL.ny * VOL.nz * 4

if (isMainThread) {
  const file = fileURLToPath(new URL('../public/bake.bin', import.meta.url))
  const hash = levelHash(world, level.lights)
  const stored = existsSync(file) ? gunzipSync(readFileSync(file)).readUInt32LE(0) : -1
  if (stored === hash && !process.argv.includes('--force')) {
    console.log('Lighting is up to date.')
  } else {
    const t0 = performance.now()
    const n = Math.max(1, Math.min(6, availableParallelism() - 2))
    const direct = new SharedArrayBuffer(LM_W * LM_H * 8), lm = new SharedArrayBuffer(LM_W * LM_H * 4), vol = new SharedArrayBuffer(volBytes)
    const next = new SharedArrayBuffer(12)
    const workers = Array.from({ length: n }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { direct, lm, vol, next } }))
    const phase = (p: number): Promise<unknown> => Promise.all(workers.map((w) => new Promise((ok, no) => { w.once('message', ok); w.once('error', no); w.postMessage(p) })))
    await phase(0); await phase(1); await phase(2)
    await Promise.all(workers.map((w) => w.terminate()))
    const v = new Uint8Array(vol).slice()
    dilateVolume(v)
    const out = new Uint8Array(4 + LM_W * LM_H * 4 + volBytes)
    new Uint32Array(out.buffer, 0, 1)[0] = hash
    out.set(new Uint8Array(lm), 4); out.set(v, 4 + LM_W * LM_H * 4)
    mkdirSync(fileURLToPath(new URL('../public', import.meta.url)), { recursive: true })
    writeFileSync(file, gzipSync(out))
    const used = charts.reduce((s, c) => s + c.tw * c.th, 0) / (LM_W * LM_H)
    console.log(`Baked ${charts.length} faces, ${Math.round(used * 100)}% of atlas, ${n} threads, ${((performance.now() - t0) / 1000).toFixed(1)} s`)
  }
} else {
  const d = workerData as { direct: SharedArrayBuffer; lm: SharedArrayBuffer; vol: SharedArrayBuffer; next: SharedArrayBuffer }
  const dir = new Float32Array(d.direct), lm = new Uint8Array(d.lm), vol = new Uint8Array(d.vol), next = new Int32Array(d.next)
  const map = chartMap(charts)
  parentPort!.on('message', (p: number) => {
    const total = p === 2 ? VOL.nz : charts.length, grain = p === 2 ? 2 : 4
    for (;;) {
      const a = Atomics.add(next, p, grain)
      if (a >= total) break
      const b = Math.min(total, a + grain)
      if (p === 0) bakeDirect(world, level.lights, charts, a, b, dir)
      else if (p === 1) bakeGather(world, charts, map, dir, a, b, lm, 40)
      else bakeVolume(world, level.lights, map, dir, a, b, vol, 28)
    }
    parentPort!.postMessage('done')
  })
}

// Injected by shot.ts callers: real GPU time per frame, not limited by vsync.
window.__bench = async (n = 40) => {
  const { view, loop } = __rw, r = view.renderer
  r.setAnimationLoop(null)
  view.autoScale = false
  const dev = r.backend.device, gl = r.backend.gl
  const done = async () => { if (dev) await dev.queue.onSubmittedWorkDone(); else { gl.finish(); const b = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b) } }
  const cpu = [], tot = []
  for (let i = 0; i < n + 6; i++) {
    const nf = (r._nodes ?? r.nodes).nodeFrame; nf.update(); r.info.frame = nf.frameId; if (r.info.autoReset) r.info.reset()
    const t = performance.now(); loop.frame(1 / 60); const c = performance.now(); await done(); const e = performance.now()
    if (i >= 6) { cpu.push(c - t); tot.push(e - t) }
    await new Promise((q) => setTimeout(q, 0))
  }
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1]
  const s = r.info.render
  return { cpu: +med(cpu).toFixed(1), total: +med(tot).toFixed(1), p95: +tot[Math.floor(tot.length * 0.95)].toFixed(1), calls: s.drawCalls, tris: s.triangles, size: [r.domElement.width, r.domElement.height] }
}
// Manual stepping for frame-exact screenshots: stops the clock, applies input, advances n frames.
window.__step = (n, input = {}, dt = 1 / 60) => {
  const { view, loop, dbg } = __rw, r = view.renderer
  r.setAnimationLoop(null)
  dbg.override = input
  for (let i = 0; i < n; i++) { const nf = r._nodes.nodeFrame; nf.update(); r.info.frame = nf.frameId; loop.frame(dt) }
  dbg.override = {}
}
window.__aim = (x, y, z) => { const g = __rw.game, e = g.eye; g.player.yaw = Math.atan2(-(x - e.x), -(z - e.z)); g.player.pitch = Math.atan2(y - e.y, Math.hypot(x - e.x, z - e.z)) }

// Lets the bot play without drawing until `stop(game)` is true, then draws a second so effects settle.
window.__bot = async (stop, max = 600) => {
  const { loop, view, dbg } = __rw, g = __rw.game
  view.renderer.setAnimationLoop(null)
  let n = 0
  while (n < max * 60 && !g.finished && !stop(g)) { g.step(dbg.bot.think(g)); g.events.length = 0; if (++n % 3000 === 0) await new Promise((q) => setTimeout(q, 0)) }
  __play(40)
  return { t: +g.time.toFixed(0), area: g.area, hp: +g.player.hp.toFixed(0), state: dbg.bot.state, water: +g.water.toFixed(1), foes: g.enemies.length }
}
window.__play = (n) => { const { view, loop } = __rw, r = view.renderer; for (let i = 0; i < n; i++) { const nf = r._nodes.nodeFrame; nf.update(); r.info.frame = nf.frameId; loop.frame(1 / 60) } }

// Sustained throughput: ms per frame with the GPU kept busy, so clock speed settles. Best of three runs.
window.__rate = async (n = 60, warm = 90) => {
  const { view, loop } = __rw, r = view.renderer, dev = r.backend.device, gl = r.backend.gl
  r.setAnimationLoop(null); view.autoScale = false
  const done = async () => { if (dev) await dev.queue.onSubmittedWorkDone(); else { const b = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b) } }
  let cpu = 0
  const go = async (k) => { cpu = 0; const t = performance.now(); let last = null; for (let i = 0; i < k; i++) { const nf = r._nodes.nodeFrame; nf.update(); r.info.frame = nf.frameId; const c = performance.now(); loop.frame(1 / 60); cpu += performance.now() - c; if (last) await last; last = done() } await last; return (performance.now() - t) / k }
  await go(warm)
  const v = []; for (let i = 0; i < 3; i++) v.push(await go(n))
  return { ms: +Math.min(...v).toFixed(1), worst: +Math.max(...v).toFixed(1), cpu: +(cpu / n).toFixed(1), size: [r.domElement.width, r.domElement.height] }
}

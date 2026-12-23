/** Plays a few seconds with real key, mouse, simulated gamepad and touch events in Chrome. Usage: node scripts/inputs.ts [url] */
import puppeteer, { type Page } from 'puppeteer-core'
const base = process.argv[2] ?? 'http://localhost:5173/'
const b = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--mute-audio'], defaultViewport: { width: 1280, height: 720 },
})
let bad = 0
const check = (name: string, ok: unknown, extra: unknown = ''): void => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', name, extra) }
const wait = (ms: number): Promise<void> => new Promise((q) => setTimeout(q, ms))
const open = async (q: string, touch = false): Promise<Page> => {
  const p = await b.newPage(); p.on('pageerror', (e) => check('no page error', false, String(e)))
  if (touch) await p.setViewport({ width: 844, height: 390, hasTouch: true, isMobile: true })
  await p.goto(base + q); await p.waitForFunction('window.__rw?.ready', { timeout: 60000 }); return p
}
type S = { state: string; screen: string; x: number; y: number; z: number; yaw: number; pitch: number; shots: number; cur: string; crouch: number; lock: boolean; device: string; audio: string }
const get = (p: Page): Promise<S> => p.evaluate(`(()=>{const g=__rw.game,q=g.player;return {state:__rw.state,screen:__rw.menus.screen,x:q.pos.x,y:q.pos.y,z:q.pos.z,yaw:q.yaw,pitch:q.pitch,shots:g.score.shots,cur:g.arms.cur,crouch:q.height,lock:!!document.pointerLockElement,device:__rw.input.device,audio:__rw.audio.ctx?.state}})()`) as Promise<S>
const calm = (p: Page): Promise<unknown> => p.evaluate('__rw.game.enemies.length=0; __rw.game.player.invuln=1e9')
try {
  let p = await open('')
  await p.keyboard.press('Enter'); await wait(200); check('keyboard opens difficulty', (await get(p)).screen === 'diff')
  await p.keyboard.press('Enter'); await wait(400); await calm(p)
  let a = await get(p); check('game starts with pointer lock and sound', a.state === 'play' && a.lock && a.audio === 'running', a)
  await p.keyboard.down('KeyW'); await wait(700); await p.keyboard.up('KeyW'); let c = await get(p); check('W walks forward', c.x - a.x > 1.5, (c.x - a.x).toFixed(2))
  await p.mouse.move(640, 360); await p.mouse.move(740, 330, { steps: 5 }); await wait(100); a = await get(p); check('mouse turns and looks up', a.yaw < c.yaw - 0.05 && a.pitch > c.pitch + 0.01, [a.yaw - c.yaw, a.pitch - c.pitch])
  await p.mouse.down(); await wait(60); await p.mouse.up(); await wait(100); check('click fires once', (await get(p)).shots === a.shots + 1)
  await p.keyboard.down('Space'); await wait(150); c = await get(p); await p.keyboard.up('Space'); check('Space jumps', c.y > a.y + 0.2, (c.y - a.y).toFixed(2)); await wait(700)
  await p.keyboard.down('KeyC'); await wait(350); check('C crouches', (await get(p)).crouch < 1.4); await p.keyboard.up('KeyC')
  await p.keyboard.press('KeyP'); await wait(300); c = await get(p); check('P pauses and stays paused', c.screen === 'pause' && c.state === 'paused' && !c.lock, c.screen)
  await p.keyboard.press('Escape'); await wait(1500); check('Escape resumes', (await get(p)).state === 'play')
  await p.evaluate('document.exitPointerLock()'); await wait(300); check('losing pointer lock pauses', (await get(p)).screen === 'pause')

  await p.evaluate(`(()=>{const q=window.__pad={connected:true,mapping:'standard',index:0,axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0})),rumbles:[],vibrationActuator:{playEffect:(t,o)=>{q.rumbles.push(o);return Promise.resolve()}}};navigator.getGamepads=()=>[q]; window.__btn=(n,v)=>{q.buttons[n]={pressed:!!v,value:v?1:0}}})()`)
  await p.evaluate('__btn(0,1)'); await wait(150); await p.evaluate('__btn(0,0)'); await wait(700); a = await get(p); check('pad A resumes', a.state === 'play')
  await p.evaluate('__pad.axes[1]=-1; __pad.axes[2]=0.8'); await wait(500); c = await get(p); await p.evaluate('__pad.axes=[0,0,0,0]')
  check('sticks move and turn', Math.hypot(c.x - a.x, c.z - a.z) > 0.8 && c.yaw < a.yaw - 0.3 && c.device === 'gamepad', c.device)
  a = await get(p); await p.evaluate('__btn(7,1)'); await wait(120); await p.evaluate('__btn(7,0)'); await wait(100); check('trigger fires and rumbles', (await get(p)).shots === a.shots + 1 && await p.evaluate('__pad.rumbles.length>0'))
  await p.evaluate('__btn(9,1)'); await wait(400); check('Start pauses, even held', (await get(p)).screen === 'pause'); await p.evaluate('__btn(9,0)'); await wait(100)
  await p.evaluate('__btn(9,1)'); await wait(200); await p.evaluate('__btn(9,0)'); await wait(300); check('Start resumes', (await get(p)).state === 'play')
  await p.close()

  p = await open('', true)
  const tap = async (sel: string, n = 0): Promise<void> => { const r = await (await p.$$(sel))[n].boundingBox(); await p.touchscreen.tap(r!.x + 30, r!.y + r!.height / 2); await wait(300) }
  await tap('.scr button'); await p.screenshot({ path: 'shots/touch1.png' }); await tap('.diffs button', 1); await wait(300); await calm(p); await p.screenshot({ path: 'shots/touch2.png' })
  a = await get(p); check('touch start', a.state === 'play' && a.device === 'touch' && !a.lock, a.device)
  const t = await p.touchscreen.touchStart(120, 280); await t.move(120, 225); await wait(700); c = await get(p)
  const u = await p.touchscreen.touchStart(500, 60); await u.move(560, 60); await wait(100); const d = await get(p)
  check('stick walks', c.x - a.x > 1.2, (c.x - a.x).toFixed(2)); check('second finger aims while walking', d.yaw < c.yaw - 0.05 && d.x > c.x, d.yaw - c.yaw)
  await u.end(); await t.end(); await wait(150); a = await get(p); await wait(400); c = await get(p); check('lifting stops', Math.abs(c.x - a.x) < 0.3)
  const box = await (await p.$('.tch .fire'))!.boundingBox(); await p.touchscreen.tap(box!.x + 40, box!.y + 40); await wait(200); check('fire button fires', (await get(p)).shots > c.shots)
} finally { await Promise.race([b.close(), wait(3000)]); b.process()?.kill('SIGKILL') }
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0)

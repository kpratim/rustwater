import { Game, type GameOptions, makeStage } from '../src/sim/game.ts'
import { type GameEvent, type Input, idleInput } from '../src/sim/types.ts'
import { pitchTo, wrapAngle, yawTo, type V3 } from '../src/sim/math.ts'

const stage = makeStage()
export const newGame = (o: Partial<GameOptions> = {}): Game => new Game({ difficulty: 'normal', seed: 7, stage, ...o })
/** Run n ticks with a fixed input and return everything that happened. */
export function run(g: Game, n: number, i: Partial<Input> = {}): GameEvent[] {
  const out: GameEvent[] = []
  for (let k = 0; k < n; k++) { g.step({ ...idleInput(), ...i }); out.push(...g.events.splice(0)) }
  return out
}
export function lookAt(g: Game, p: V3): void {
  g.player.yaw += wrapAngle(yawTo(g.eye, p) - g.player.yaw)
  g.player.pitch = pitchTo(g.eye, p)
}
export const of = <T extends GameEvent['t']>(ev: GameEvent[], t: T): Extract<GameEvent, { t: T }>[] => ev.filter((e) => e.t === t) as Extract<GameEvent, { t: T }>[]

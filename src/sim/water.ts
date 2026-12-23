/** Flood timetable. Heights are metres above the pump room floor at normal difficulty. */
import { lerp } from './math.ts'

export const FLOOD: [number, number][] = [
  [0, 0.14], [45, 0.6], [85, 1.3], [140, 2.4], [200, 4.3], [250, 5.4], [330, 7.4], [400, 9.35], [470, 11.2], [550, 13.7], [630, 15.2], [720, 19], [800, 21.6], [900, 24],
]
export function floodLevel(t: number): number {
  for (let i = 1; i < FLOOD.length; i++) {
    if (t <= FLOOD[i][0]) return lerp(FLOOD[i - 1][1], FLOOD[i][1], (t - FLOOD[i - 1][0]) / (FLOOD[i][0] - FLOOD[i - 1][0]))
  }
  return FLOOD[FLOOD.length - 1][1]
}
/** Flood clock at which the water reaches a height. */
export function floodTime(y: number): number {
  for (let i = 1; i < FLOOD.length; i++) {
    if (y <= FLOOD[i][1]) return lerp(FLOOD[i - 1][0], FLOOD[i][0], Math.max(0, (y - FLOOD[i - 1][1]) / (FLOOD[i][1] - FLOOD[i - 1][1])))
  }
  return FLOOD[FLOOD.length - 1][0]
}

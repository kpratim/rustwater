/**
 * The rig "Calder Nine". Five areas spiral upward: pump room (0 m), crew quarters (5 m),
 * pipe maze (9 m), crane deck (14 m) and helipad (20 m). +X is east, +Z is north.
 */
import type { V3 } from './math.ts'
import { v3 } from './math.ts'
import type { Box } from './world.ts'
import { Builder, type Circuit, type Light, type Prop } from './build.ts'
import type { EnemyKind } from './types.ts'

export type AreaId = 'pump' | 'crew' | 'maze' | 'crane' | 'helipad'
export interface Area { id: AreaId; name: string; min: V3; max: V3; entry: V3; entryYaw: number; /** Where the reflection cube is captured. */ probe: V3 }
export interface Spawn { kind: EnemyKind; pos: V3; yaw: number; area: AreaId; patrol?: V3; /** Entry point for reinforcements, empty at the start. */ reserve?: boolean }
export interface Barrel { pos: V3; prop: number; box: number }
export interface Gate { box: number; id: string; /** Seals when the water passes this height. */ sealWater: number; open: boolean; /** Main-line gates only seal once the player is past them. */ main: boolean; area: number; sealed: boolean; startOpen?: boolean; /** Seconds the door grinds before it opens, and who comes to stop you. */ cycle?: number; guards?: ('drone' | 'guard' | 'breacher')[] }
export interface Interact { id: string; pos: V3; hold: number; label: string; prop: number }
export interface Pickup { kind: 'health' | 'scatter' | 'arc' | 'flare' | 'ammo'; pos: V3 }
export interface CargoDef { anchor: V3; length: number; size: V3; amp: number; axis: 'x' | 'z'; tint: number }
/** Straight overhead pipe, visual only. */
export interface Run { circuit: number; axis: 'x' | 'z'; a: number; b: number; y: number; k: number; r: number; i: number }
export interface Objective { area: AreaId; needs: string[]; opens: string; text: string; done: string }
export interface Vent { pos: V3; dir: V3; period: number; phase: number }

export interface Level {
  boxes: Box[]
  props: Prop[]
  lights: Light[]
  circuits: Circuit[]
  areas: Area[]
  spawns: Spawn[]
  barrels: Barrel[]
  gates: Gate[]
  interacts: Interact[]
  pickups: Pickup[]
  cargo: CargoDef[]
  vents: Vent[]
  objectives: Objective[]
  runs: Run[]
  start: V3
  startYaw: number
  pad: V3
  /** Volumes that count as being aboard. Swimming anywhere else means the storm has you. */
  hulls: { min: V3; max: V3 }[]
  /** Collider for the landed aircraft, inactive until then. */
  aircraft: number
  /** Burning gas flare on the horizon side of the rig. */
  torch: V3
}

const EAST = -Math.PI / 2, WEST = Math.PI / 2, NORTH = Math.PI

type Barrels = (x: number, y: number, z: number) => void
type Crates = (x: number, y: number, z: number, s?: number, h?: number, tint?: number) => void
interface Kit { b: Builder; L: Level; barrel: Barrels; crate: Crates }

export function buildLevel(): Level {
  const b = new Builder()
  const L: Level = {
    boxes: b.boxes, props: b.props, lights: b.lights,
    circuits: [
      { name: 'Pump room', main: [1.0, 0.80, 0.52], emerg: [1.0, 0.13, 0.05], failWater: 1.5, ambient: 0.03 },
      { name: 'Crew quarters', main: [0.92, 0.95, 0.86], emerg: [1.0, 0.13, 0.05], failWater: 4.7, ambient: 0.03 },
      { name: 'Pipe maze', main: [0.80, 0.95, 0.56], emerg: [1.0, 0.16, 0.05], failWater: 8.1, ambient: 0.075 },
      { name: 'Crane deck', main: [0.78, 0.90, 1.08], emerg: [1.0, 0.18, 0.06], failWater: 14.3, ambient: 0.03 },
      { name: 'Helipad', main: [1.0, 0.86, 0.62], emerg: [1.0, 0.14, 0.05], failWater: 20.4, ambient: 0.03 },
    ],
    areas: [], spawns: [], barrels: [], gates: [], interacts: [], pickups: [], cargo: [], vents: [], objectives: [], runs: [], hulls: [],
    start: v3(-6.2, 0, 12), startYaw: EAST, pad: v3(15, 20, 5), aircraft: -1, torch: v3(44, 32.4, 6),
  }
  const barrel: Barrels = (x, y, z) => {
    const p = b.prop('barrel', x, y, z, 0.62, 0.95, 0.62)
    L.barrels.push({ pos: v3(x, y, z), prop: b.props.length - 1, box: p.ref })
  }
  const crate: Crates = (x, y, z, s = 1.1, h = s, tint = 0xffffff) => { b.prop('crate', x, y, z, s, h, s, { tint }) }
  const k: Kit = { b, L, barrel, crate }

  pumpRoom(b, L, barrel, crate)
  passages(k)
  crewQuarters(k)
  pipeMaze(k)
  craneDeck(k)
  helipad(k)
  return L
}

const use = (k: Kit, id: string, kind: 'valve' | 'fob' | 'console', x: number, y: number, z: number, yaw: number, hold: number, label: string): void => {
  const big = kind === 'console'
  k.b.prop(kind, x, y, z, big ? 0.8 : 0.6, big ? 1.1 : 0.6, big ? 1.6 : 0.3, { yaw, solid: big ? undefined : 0, tint: big ? 0x6b7a4a : 0xffffff })
  k.L.interacts.push({ id, pos: v3(x, y + (big ? 1.05 : 0), z), hold, label, prop: k.b.props.length - 1 })
}
const spawn = (k: Kit, area: AreaId, kind: EnemyKind, x: number, y: number, z: number, yaw: number, patrol?: V3): void => { k.L.spawns.push({ kind, pos: v3(x, y, z), yaw, area, patrol }) }
const reserve = (k: Kit, area: AreaId, x: number, y: number, z: number): void => { k.L.spawns.push({ kind: 'guard', pos: v3(x, y, z), yaw: 0, area, reserve: true }) }
const loot = (k: Kit, kind: Pickup['kind'], x: number, y: number, z: number): void => { k.L.pickups.push({ kind, pos: v3(x, y, z) }) }
const hull = (k: Kit, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => { k.L.hulls.push({ min: v3(x0, y0, z0), max: v3(x1, y1, z1) }) }

/** Handrails down both sides of a stair. */
const stringers = (b: Builder, axis: 'x' | 'z', dir: 1 | -1, start: number, s0: number, s1: number, y0: number, y1: number): void => {
  b.stairRail(axis, dir, start, s0 - 0.04, y0, y1); b.stairRail(axis, dir, start, s1 + 0.04, y0, y1)
}

/** The bulkhead corridor and the drain crawlway: two ways out of the pump room. */
function passages(k: Kit): void {
  const { b, L } = k
  b.circuit = 1
  // Main corridor.
  b.slab({ x0: 30, z0: 12.5, x1: 34.2, z1: 15.5 }, 3.5, 0.4, 'tread')
  b.stairs('x', 1, 34.2, 12.8, 15.2, 3.5, 5)
  b.slab({ x0: 36.3, z0: 12.5, x1: 38, z1: 15.5 }, 5, 0.4, 'tread')
  b.wall('x', 12.65, 30, 38, 3.1, 7.6, 'plate'); b.wall('x', 15.35, 30, 38, 3.1, 7.6, 'plate')
  b.slab({ x0: 30, z0: 12.5, x1: 38, z1: 15.5 }, 7.9, 0.3, 'ceiling')
  b.light('tube', 34, 7.2, 14, 3.4, 9, 'x'); b.light('emergency', 31, 6.7, 12.9, 3.5, 8)
  L.runs.push({ circuit: 1, axis: 'x', a: 30, b: 38, y: 7.2, k: 13.1, r: 0.12, i: 2 }, { circuit: 1, axis: 'x', a: 30, b: 38, y: 7.3, k: 15.0, r: 0.08, i: 3 })
  loot(k, 'ammo', 33, 3.5, 14.8)

  // Drain crawlway, then a stair shaft up into the showers.
  b.circuit = 0
  b.slab({ x0: 30, z0: 1.9, x1: 38, z1: 3.7 }, 0, 0.4, 'tread')
  b.slab({ x0: 30, z0: 1.7, x1: 38, z1: 3.9 }, 1.6, 0.3, 'ceiling')
  b.wall('x', 1.85, 30, 38, 0, 1.3, 'plate'); b.wall('x', 3.75, 30, 38, 0, 1.3, 'plate')
  b.light('emergency', 35.5, 1.1, 2.1, 1.4, 6)
  b.slab({ x0: 38, z0: 0.9, x1: 45.9, z1: 4.1 }, 0, 0.4, 'tread')
  b.wall('x', 1.05, 38, 45.9, 0, 4.6, 'plate'); b.wall('x', 3.95, 38, 45.9, 0, 4.6, 'plate')
  b.wall('z', 38, 0.9, 4.1, 0, 4.6, 'plate', [{ a: 2, b: 3.6, y0: 0, y1: 1.3 }])
  b.wall('z', 45.75, 0.9, 4.1, 0, 4.5, 'plate')
  b.stairs('x', 1, 38.6, 1.2, 3.8, 0, 5)
  b.light('bulkhead', 39.2, 3.6, 1.35, 2.6, 8)
  loot(k, 'flare', 34, 0, 2.8)
  hull(k, -9, -3, -1, 31, 7.6, 25); hull(k, 29, -3, 0, 46.5, 8, 16)
}

function crewQuarters(k: Kit): void {
  const { b, L, crate, barrel } = k
  b.circuit = 1
  const F = 5, C = 8.4
  b.slab({ x0: 38, z0: 0, x1: 72, z1: 26 }, F, 0.4, 'tile', [{ x0: 41.5, z0: 1.2, x1: 45.6, z1: 3.8 }])
  b.slab({ x0: 38, z0: 0, x1: 72, z1: 15.5 }, C + 0.3, 0.3, 'ceiling')
  b.slab({ x0: 38, z0: 15.5, x1: 59, z1: 26 }, C + 0.3, 0.3, 'ceiling')
  b.slab({ x0: 59, z0: 15.35, x1: 72, z1: 26 }, 12.3, 0.3, 'ceiling')
  const y0 = F - 0.4
  // Shell.
  b.wall('z', 38, 0, 26, y0, C, 'paint', [{ a: 12.8, b: 15.2, y0: F, y1: 7.4 }])
  b.wall('x', 0, 38, 72, y0, C, 'paint', [{ a: 50.5, b: 56.5, y0: 6.5, y1: 7.5 }, { a: 61.5, b: 69.5, y0: 6.2, y1: 7.6 }])
  b.wall('z', 72, 0, 15.5, y0, C, 'paint', [{ a: 4, b: 7, y0: F, y1: 7.4 }, { a: 13, b: 15, y0: 6.1, y1: 7.5 }])
  b.wall('z', 72, 15.5, 26, y0, 12, 'paint')
  b.wall('x', 26, 38, 59, y0, C, 'paint')
  // Corridor walls.
  b.wall('x', 12.5, 38, 72, F, C, 'paint', [{ a: 43, b: 44.8, y0: F, y1: 7.3 }, { a: 52.4, b: 54.2, y0: F, y1: 7.3 }, { a: 61.5, b: 63.5, y0: F, y1: 7.3 }, { a: 65, b: 70.4, y0: 6, y1: 7.5 }])
  b.wall('x', 15.5, 38, 59, F, C, 'paint', [{ a: 41, b: 42.8, y0: F, y1: 7.3 }, { a: 45, b: 48.6, y0: 6, y1: 7.5 }, { a: 52, b: 53.6, y0: F, y1: 7.3 }, { a: 54.8, b: 58, y0: 6, y1: 7.5 }])
  b.wall('x', 15.5, 59, 72, F, 12, 'paint', [{ a: 64, b: 66.4, y0: F, y1: 7.4 }])
  // Partitions.
  b.wall('z', 48, 0, 12.5, F, C, 'paint', [{ a: 7.6, b: 9.4, y0: F, y1: 7.3 }])
  b.wall('z', 59, 0, 12.5, F, C, 'paint', [{ a: 3, b: 4.8, y0: F, y1: 7.3 }])
  b.wall('z', 50, 15.5, 26, F, C, 'paint', [{ a: 21, b: 22.8, y0: F, y1: 7.3 }])
  b.wall('z', 59, 15.5, 26, F, 12, 'paint')
  for (const [ax, c, a, z, l, h] of [
    ['x', 0, 50.5, 56.5, 6.5, 7.5], ['x', 0, 61.5, 69.5, 6.2, 7.6], ['z', 72, 4, 7, F, 7.4], ['z', 72, 13, 15, 6.1, 7.5],
    ['x', 12.5, 65, 70.4, 6, 7.5], ['x', 15.5, 45, 48.6, 6, 7.5], ['x', 15.5, 54.8, 58, 6, 7.5],
  ] as const) b.panel(ax, c, { a, b: z, y0: l, y1: h }, 'glass')

  // Showers: the shaft comes up here.
  b.rail('x', 1.2, 41.5, 45.6, F); b.rail('x', 3.8, 41.5, 45.6, F); b.rail('z', 41.5, 1.2, 3.8, F)
  b.box(38.2, F, 6.2, 41.6, F + 2, 6.36, 'tile'); for (let i = 0; i < 4; i++) b.prop('shower', 38.75 + i * 0.95, F, 5.7, 0.9, 2.2, 0.9, { yaw: Math.PI, solid: 0 })
  b.prop('locker', 47.5, F, 3.6, 0.6, 2, 3); b.prop('bench', 45, F, 7.6, 2.4, 0.5, 0.5); b.prop('locker', 40.6, F, 11.8, 0.6, 2, 3.5, { yaw: Math.PI / 2 })
  // Bunks.
  for (const [x, z] of [[49.2, 1.6], [51.8, 1.6], [57.6, 1.6], [57.6, 7.6], [57.6, 10.6]]) b.prop('bunk', x, F, z, 1.1, 1.95, 2.1)
  b.prop('locker', 48.6, F, 4.9, 0.6, 2, 2); b.prop('table', 53.6, F, 6.2, 1.8, 0.78, 1); crate(50, F, 11.4, 0.9, 0.7)
  // Mess.
  b.prop('table', 63.2, F, 4, 2.4, 0.78, 1.1); b.prop('table', 67.6, F, 4, 2.4, 0.78, 1.1); b.prop('table', 65.4, F, 8.4, 2.4, 0.78, 1.1)
  b.prop('stove', 65.5, F, 0.6, 3, 0.95, 0.8); b.prop('crate', 60.2, F, 9.6, 1, 1.9, 1.6, { tint: 0x9aa6a4 }); b.prop('heater', 69.4, F, 0.35, 2, 0.6, 0.12, { solid: 0 })
  barrel(70.9, F, 9.6)
  // Rec room.
  b.prop('sofa', 44, F, 23.8, 2.6, 0.95, 1, { yaw: Math.PI }); b.prop('sofa', 40, F, 19.4, 2.4, 0.95, 1, { yaw: Math.PI / 2 }); b.prop('table', 44, F, 20.4, 2, 0.75, 1.2)
  b.prop('locker', 49.6, F, 18.2, 0.5, 2, 2.4); crate(47.6, F, 25, 1)
  // Supervisor's office.
  b.prop('table', 55.6, F, 23.4, 2.6, 0.78, 1.2); b.prop('console', 51.2, F, 24.8, 0.8, 1.15, 1.8, { yaw: Math.PI / 2, tint: 0x4d6b70 }); b.prop('locker', 58.5, F, 18.6, 0.6, 2, 3); crate(51.2, F, 17, 0.9, 1.1)
  use(k, 'fob', 'fob', 55.6, F + 0.8, 23.2, 0.4, 0.25, 'Take the master fob')
  loot(k, 'arc', 57.2, F, 25)

  // Stair lobby, two storeys.
  const top = b.stairs('z', 1, 17, 64, 66.4, F, 9)
  stringers(b, 'z', 1, 17, 64, 66.4, F, 9)
  b.slab({ x0: 61.5, z0: top, x1: 69, z1: 25.85 }, 9, 0.25, 'grate')
  b.rail('x', top, 61.5, 64, 9); b.rail('x', top, 66.4, 69, 9); b.rail('z', 61.5, top, 25.8, 9); b.rail('z', 69, top, 25.8, 9)
  for (const x of [61.7, 68.8]) b.box(x - 0.1, F, top + 0.1, x + 0.1, 8.75, top + 0.3, 'dark')
  crate(60.3, F, 17, 1.2); crate(70.6, F, 19, 1.3); crate(70.7, F, 20.5, 1.1, 0.9); barrel(69.6, F, 24.8); barrel(60.2, F, 24.6)

  // Corridor clutter for cover.
  crate(46.6, F, 13.2, 0.9, 1.05); crate(56.4, F, 14.9, 0.9, 1.05); b.prop('locker', 60.2, F, 13, 1.4, 1.1, 0.6, { tint: 0x6b3d2a }); b.prop('bench', 49.4, F, 15.1, 1.8, 0.5, 0.45)

  for (const [x, z, p, ax] of [[41.5, 14, 2.6, 'x'], [48, 14, 2.6, 'x'], [55, 14, 2.6, 'x'], [62, 14, 2.4, 'x'], [69, 14, 2.4, 'x'], [43.5, 9, 3.4, 'x'], [53.6, 5, 3.6, 'z'], [65.4, 4, 4.6, 'x'], [65.4, 9.5, 3, 'x'], [44, 20.4, 4, 'z'], [54.6, 21, 4, 'z']] as const) b.light('tube', x, C - 0.25, z, p, 9, ax)
  b.light('tube', 61.6, 11.4, 20, 5, 12, 'z'); b.light('tube', 69.4, 11.4, 20, 5, 12, 'z'); b.light('bulkhead', 65.2, 8.1, 15.8, 2.4, 7)
  for (const [x, y, z] of [[45, 7.9, 12.75], [57, 7.9, 15.25], [71.6, 7.9, 12.8], [44, 7.9, 0.4], [58.6, 7.6, 1], [59.4, 7.8, 11], [38.4, 7.8, 22], [54.5, 7.8, 25.6], [59.4, 10.8, 21], [65.2, 11.8, 25.6]]) b.light('emergency', x, y, z, 3.4, 9)
  for (const [z, r, y, i] of [[12.95, 0.11, 8.1, 2], [13.3, 0.07, 8.18, 3], [15.1, 0.09, 8.12, 4]] as const) L.runs.push({ circuit: 1, axis: 'x', a: 38.2, b: 71.8, y, k: z, r, i })
  L.runs.push({ circuit: 1, axis: 'z', a: 0.2, b: 12.3, y: 8.05, k: 47.6, r: 0.12, i: 0 }, { circuit: 1, axis: 'x', a: 59.2, b: 71.8, y: 11.4, k: 16.1, r: 0.18, i: 1 }, { circuit: 1, axis: 'z', a: 15.8, b: 25.8, y: 7.4, k: 59.5, r: 0.14, i: 4 })

  // Outside: storm walkway from the mess up to the maze's east hatch.
  b.circuit = 2
  b.slab({ x0: 72.15, z0: 2, x1: 75.2, z1: 16 }, F, 0.25, 'grate')
  const w = b.stairs('z', 1, 16, 72.6, 74.8, F, 9)
  stringers(b, 'z', 1, 16, 72.6, 74.8, F, 9)
  b.slab({ x0: 72.15, z0: w, x1: 75.2, z1: 33.5 }, 9, 0.25, 'grate')
  b.rail('z', 75.1, 2, 16, F); b.rail('x', 2.1, 72.2, 75.1, F); b.rail('z', 75.1, w, 33.4, 9); b.rail('x', 33.4, 72.2, 75.1, 9); b.rail('z', 72.3, w, 26, 9)
  for (const z of [3, 9, 15.6, 22.2, 28, 33]) b.box(74.9, z < 16 ? 4 : 8, z - 0.1, 75.1, z < 16 ? 4.8 : 8.8, z + 0.1, 'dark')
  crate(73, F, 11.5, 1); loot(k, 'health', 74.4, F, 3); loot(k, 'flare', 74.2, 9, 32.4)
  b.light('bulkhead', 72.4, 7.9, 9.5, 2.6, 9); b.light('bulkhead', 72.4, 11.8, 28, 3, 10); b.light('emergency', 72.4, 11.6, 24, 3, 9)

  const d = b.panel('x', 15.5, { a: 64, b: 66.4, y0: F, y1: 7.4 }, 'door', 0.2)
  L.gates.push({ box: d.id, id: 'lobby', sealWater: 8, open: false, main: true, area: 1, sealed: false, cycle: 24, guards: ['guard', 'drone', 'guard', 'drone'] })
  L.areas.push({ id: 'crew', name: 'Crew quarters', min: v3(30.2, -1, -1), max: v3(75.6, 8.9, 26), entry: v3(37.2, 5, 14), entryYaw: EAST, probe: v3(52, 6.7, 14) })
  L.objectives.push({ area: 'pump', needs: ['v1', 'v2'], opens: 'bulkhead', text: 'Turn {n} pressure valves to open the bulkhead', done: 'Take the catwalk through the bulkhead' })
  L.objectives.push({ area: 'crew', needs: ['fob'], opens: 'lobby', text: 'Find the master fob in the office, or break out through the mess', done: 'Unlock the stair lobby and climb' })
  spawn(k, 'crew', 'guard', 50.5, F, 14, WEST, v3(43, F, 14)); spawn(k, 'crew', 'guard', 45.4, F, 22, 0, v3(41.6, F, 17.4))
  spawn(k, 'crew', 'guard', 54.6, F, 9.6, WEST); spawn(k, 'crew', 'breacher', 66, F, 6.4, WEST); spawn(k, 'crew', 'guard', 55.2, F, 20, 0, v3(52.6, F, 18.4))
  spawn(k, 'crew', 'drone', 69.6, 7, 14, WEST, v3(60.5, 7, 14)); spawn(k, 'crew', 'guard', 67.4, 9, 24.4, 0); spawn(k, 'crew', 'drone', 62, 8.6, 20, 0)
  reserve(k, 'crew', 70.6, F, 13.6); reserve(k, 'crew', 39.4, F, 24.6); reserve(k, 'crew', 70.4, F, 11)
  loot(k, 'health', 46.8, F, 11.6); loot(k, 'ammo', 50.6, F, 5.2); loot(k, 'health', 61, F, 1.6); loot(k, 'ammo', 70.8, F, 1.4); loot(k, 'ammo', 60, F, 20.4)
  hull(k, 37, 3.5, -0.2, 72.3, 12.6, 26.2); hull(k, 72, 4.8, 1.5, 75.4, 12.6, 34)
}

const MAZE = [
  '..o.#......#....',
  '.##.#.##.#.#..#.',
  '.......o.#......',
  '##.###.#.##.#.##',
  '.....#....o.#...',
  '.###.#.##.#...#.',
  '.#...o..#.###.#.',
  '.#.##.#....#..#.',
  '...#..##.#.#.##.',
  '##.#.....#.o....',
  '...###.###.###.#',
  '.#.o....#....#..',
  '........o.##....',
  '.##.##.#....#.#.',
  '.#...#.###.##.#.',
  '...#......o.....',
]

function pipeMaze(k: Kit): void {
  const { b, L, barrel } = k
  b.circuit = 2
  const F = 9, C = 13.5, X = 40, Z = 26
  b.slab({ x0: X, z0: Z, x1: 72, z1: 58 }, F, 0.4, 'tread')
  b.slab({ x0: X, z0: Z, x1: 72, z1: 58 }, C + 0.3, 0.3, 'ceiling')
  b.wall('x', Z, 38, 59, C - 4.8, C, 'plate'); b.wall('x', Z, 59, 72, 4.6, C, 'plate', [{ a: 64, b: 66.4, y0: F, y1: 11.4 }])
  b.wall('x', 58, X, 72, F - 0.4, C, 'plate')
  b.wall('z', X, Z, 58, F - 0.4, C, 'plate', [{ a: 30.1, b: 31.9, y0: F, y1: 11.3 }, { a: 50, b: 52, y0: F, y1: 11.4 }])
  b.wall('z', 72, Z, 58, F - 0.4, C, 'plate', [{ a: 30, b: 32, y0: F, y1: 11.4 }])
  MAZE.forEach((row, r) => [...row].forEach((c, i) => {
    const x = X + i * 2 + 1, z = Z + r * 2 + 1
    if (c === '#') b.prop('pipebank', x, F, z, 1.9, C - F, 1.9)
    else if (c === 'o') b.prop('lowpipes', x, F, z, 1.9, 1.05, 1)
  }))
  const cell = (c: number, r: number): V3 => v3(X + c * 2 + 1, F, Z + r * 2 + 1)
  // Lamps sit at junctions, so corners stay dark enough to want a flare.
  for (const [c, r, p] of [[12, 0, 3.4], [6, 2, 3], [13, 4, 3.2], [2, 4, 2.8], [9, 4, 2.6], [4, 7, 2.4], [9, 7, 3], [12, 9, 3], [5, 9, 2.6], [1, 12, 3.4], [6, 12, 3], [11, 13, 2.8], [15, 13, 3], [8, 15, 2.8], [15, 1, 2.8], [10, 6, 2.8], [0, 6, 2.8], [15, 8, 2.8], [2, 9, 2.6], [3, 14, 2.8]] as const) { const q = cell(c, r); b.light('tube', q.x, C - 0.35, q.z, p * 3, 14, r % 2 ? 'x' : 'z') }
  for (const [c, r] of [[14, 2], [3, 2], [7, 4], [0, 8], [10, 8], [13, 11], [6, 13], [1, 15], [0, 12], [15, 15], [12, 6]] as const) { const q = cell(c, r); b.light('emergency', q.x, 12.4, q.z, 4.4, 9) }
  for (const [z, r, y, i] of [[29, 0.2, 12.9, 0], [33, 0.14, 13.1, 1], [37, 0.24, 12.9, 2], [41, 0.12, 13.1, 3], [45, 0.2, 12.9, 4], [49, 0.16, 13.0, 0], [53, 0.22, 12.9, 1], [56.4, 0.12, 13.1, 2]] as const) L.runs.push({ circuit: 2, axis: 'x', a: 40.2, b: 71.8, y, k: z, r, i })
  for (const [x, r, y, i] of [[43, 0.12, 12.5, 3], [49, 0.16, 12.55, 4], [57, 0.12, 12.5, 0], [63, 0.18, 12.5, 2], [69, 0.12, 12.55, 1]] as const) L.runs.push({ circuit: 2, axis: 'z', a: 26.2, b: 57.8, y, k: x, r, i })

  use(k, 'm1', 'valve', 71.75, F + 1.25, 57, -Math.PI / 2, 1.1, 'Open the east relief valve')
  use(k, 'm2', 'valve', 40.25, F + 1.25, 43, Math.PI / 2, 1.1, 'Open the west relief valve')
  // West service exit: a shortcut through live steam.
  for (const [x, ph] of [[42.6, 0], [46.8, 1.1], [51, 2.3]] as const) L.vents.push({ pos: v3(x, F + 1.1, 30.05), dir: v3(0, 0, 1), period: 3.4, phase: ph })
  L.vents.push({ pos: v3(56.95, F + 1.0, 43), dir: v3(1, 0, 0), period: 4.2, phase: 0.7 }, { pos: v3(52.4, F + 1.1, 52.9), dir: v3(0, 0, -1), period: 3.8, phase: 1.6 })
  const at = (kind: Pickup['kind'], c: number, r: number): void => { const q = cell(c, r); loot(k, kind, q.x, q.y, q.z) }
  at('ammo', 15, 0); at('health', 9, 5); at('flare', 6, 4); at('ammo', 2, 6); at('ammo', 14, 11); at('health', 0, 15); at('ammo', 9, 13); at('flare', 12, 8)
  for (const [c, r] of [[8, 2], [11, 6 - 2], [4, 9], [14, 9], [8, 13], [2, 12]] as const) { const q = cell(c, r); barrel(q.x + 0.55, F, q.z + 0.55) }

  const g = b.panel('z', X, { a: 50, b: 52, y0: F, y1: 11.4 }, 'door', 0.2)
  L.gates.push({ box: g.id, id: 'mazegate', sealWater: 12.4, open: false, main: true, area: 2, sealed: false, cycle: 26, guards: ['breacher', 'drone', 'guard', 'drone'] })
  const s = b.panel('z', X, { a: 30.1, b: 31.9, y0: F, y1: 11.3 }, 'breakable')
  L.gates.push({ box: s.id, id: 'steamway', sealWater: 11.6, open: false, main: false, area: 2, sealed: false })
  const e = b.panel('z', 72, { a: 30, b: 32, y0: F, y1: 11.4 }, 'door', 0.2)
  L.gates.push({ box: e.id, id: 'hatch', sealWater: 7.6, open: true, main: false, area: 1, sealed: false, startOpen: true })
  L.areas.push({ id: 'maze', name: 'Pipe maze', min: v3(39.9, 8.8, 26), max: v3(75.6, 13.6, 58), entry: v3(65.2, 9, 27.2), entryYaw: NORTH, probe: v3(59, 10.8, 41) })
  L.objectives.push({ area: 'maze', needs: ['m1', 'm2'], opens: 'mazegate', text: 'Open {n} relief valves to unlock the west gate', done: 'Leave by the west gate' })
  const foe = (kind: EnemyKind, c: number, r: number, pc?: number, pr?: number): void => {
    const q = cell(c, r), up = kind === 'drone' ? 1.9 : 0, p = pc === undefined ? undefined : cell(pc, pr!)
    if (p) p.y += up
    spawn(k, 'maze', kind, q.x, q.y + up, q.z, (c * 1.7 + r) % 6, p)
  }
  foe('drone', 8, 4, 8, 2); foe('guard', 13, 6, 13, 4); foe('guard', 2, 5 - 1, 4, 4); foe('drone', 5, 9, 8, 9); foe('guard', 13, 9, 12, 9); foe('breacher', 5, 12, 2, 12); foe('guard', 10, 13, 8, 13); foe('drone', 13, 15, 9, 15); foe('guard', 1, 10, 0, 10)
  reserve(k, 'maze', 41, F, 57); reserve(k, 'maze', 71, F, 27); reserve(k, 'maze', 41, F, 27)
  hull(k, 39.7, 8, 25.8, 72.3, 14, 58.3)

  // Rig silhouette above the roof.
  b.prop('mast', 57, C + 0.3, 42, 7, 24, 7); b.prop('mast', 44, 8.7, 6, 2.4, 23, 2.4); b.prop('mast', 67, 12.3, 20, 1.6, 12, 1.6)
  b.prop('fueltank', 66, C + 0.3, 50, 7, 3, 3); b.box(44, C + 0.3, 50, 48, C + 2.2, 55, 'container', { tint: 0x7a8a90 }); b.box(62, C + 0.3, 29, 69, C + 1.6, 34, 'plate')
  for (const [x, z] of [[42, 30], [70, 30], [42, 56], [70, 56], [56, 56], [42, 3], [70, 3], [70, 23]]) b.box(x - 0.8, -6, z - 0.8, x + 0.8, z < 26 ? 4.6 : 8.6, z + 0.8, 'dark')

  // Stairhouses up to the crane deck.
  b.circuit = 3
  for (const [z0, z1] of [[30, 32], [50, 52]]) {
    b.stairs('x', -1, X - 0.15, z0, z1, F, 14)
    b.wall('x', z0 - 0.12, 33, X - 0.15, F - 0.3, 16.6, 'plate', [], 0.2); b.wall('x', z1 + 0.12, 33, X - 0.15, F - 0.3, 16.6, 'plate', [], 0.2)
    b.wall('z', X, z0 - 0.2, z1 + 0.2, C + 0.3, 16.6, 'plate')
    b.slab({ x0: 32.7, z0: z0 - 0.3, x1: X + 0.15, z1: z1 + 0.3 }, 16.8, 0.2, 'ceiling')
    b.light('bulkhead', 36.4, 16.3, z0 + 0.25, 2.8, 8); b.light('emergency', 34, 16.2, z1 - 0.25, 2.4, 7)
    hull(k, 32, 8, z0 - 0.3, 40.3, 17, z1 + 0.3)
  }
}

function craneDeck(k: Kit): void {
  const { b, L, barrel, crate } = k
  b.circuit = 3
  const F = 14
  b.slab({ x0: 0, z0: 28, x1: 33, z1: 66 }, F, 0.6, 'deck')
  for (const x of [4, 11, 22, 29]) b.box(x - 0.25, F - 1.5, 28, x + 0.25, F - 0.6, 66, 'dark')
  for (const [x, z] of [[3, 31], [30, 31], [3, 63], [30, 63]]) b.box(x - 1, -6, z - 1, x + 1, F - 0.6, z + 1, 'dark')
  b.rail('z', 0.1, 28, 66, F); b.rail('x', 65.9, 0.1, 32.9, F); b.rail('z', 32.9, 28, 29.8, F); b.rail('z', 32.9, 32.2, 49.8, F); b.rail('z', 32.9, 52.2, 66, F)
  b.rail('x', 28.1, 0.1, 12, F); b.rail('x', 28.1, 19, 32.9, F)
  // Gantry that carries the hanging loads, clear of the crane's sweep.
  for (const x of [10, 23]) {
    b.box(x - 0.3, 27, 28.3, x + 0.3, 27.8, 65.7, 'dark')
    for (const z of [28.7, 65.3]) b.box(x - 0.3, F, z - 0.3, x + 0.3, 27, z + 0.3, 'hazard')
  }
  b.box(10, 27.1, 46.7, 23, 27.7, 47.3, 'dark')
  const box = (x: number, z: number, along: 'x' | 'z', tint: number, y = F, l = 6): void => { b.prop('container', x, y, z, along === 'x' ? l : 2.4, 2.5, along === 'x' ? 2.4 : l, { tint }) }
  box(5.2, 35, 'x', 0x8c3a22); box(27, 36.2, 'x', 0x2f5a6b); box(16.5, 39.6, 'x', 0x9a7a2a); box(5, 45, 'z', 0x3f6a4a); box(28.6, 46, 'z', 0x8c3a22)
  box(4.4, 57, 'z', 0x2f5a6b); box(28.4, 58.4, 'z', 0x6b6f70); box(12.6, 50.8, 'x', 0x8c3a22, F, 4.6); box(21.4, 54.6, 'x', 0x3f6a4a, F, 4.6)
  box(5.2, 35, 'x', 0x6b6f70, F + 2.5, 5.4); box(28.6, 46, 'z', 0x9a7a2a, F + 2.5, 5.4)
  crate(12, F, 43.6, 1.2); crate(13.3, F, 43.9, 1.1, 0.9); crate(20.6, F, 46.2, 1.3); crate(9.4, F, 57.4, 1.2); crate(22, F, 33, 1.2); crate(11, F, 32.6, 1.3); crate(19.8, F, 60, 1.2)
  b.prop('fueltank', 30.4, F, 40.8, 2, 2.1, 4.2)
  for (const z of [33, 41, 50, 62]) b.prop('bollard', 0.9, F, z, 0.5, 0.8, 0.5)
  barrel(12.4, F, 41.8); barrel(24, F, 43); barrel(24.7, F, 43.4); barrel(8, F, 49.6); barrel(25, F, 52); barrel(17.4, F, 34.8); barrel(18, F, 57); barrel(8.4, F, 61.2)
  L.cargo.push(
    { anchor: v3(10, 27, 40), length: 10.8, size: v3(2.6, 1.9, 2.2), amp: 0.3, axis: 'z', tint: 0x9a7a2a },
    { anchor: v3(23, 27, 49), length: 10.7, size: v3(2.4, 1.9, 2.4), amp: 0.32, axis: 'x', tint: 0x8c3a22 },
    { anchor: v3(16.5, 27.1, 47), length: 10.6, size: v3(2.2, 1.8, 2.6), amp: 0.4, axis: 'x', tint: 0x2f5a6b },
  )
  for (const [x, z] of [[1, 29.2], [32, 48.4], [1, 52], [32, 64.8]]) { b.box(x - 0.1, F, z - 0.1, x + 0.1, 20.6, z + 0.1, 'dark'); b.light('flood', x, 20.4, z, 30, 26) }
  b.light('flood', 10, 26.8, 34, 26, 20); b.light('flood', 23, 26.8, 60, 26, 20)
  for (const [x, z] of [[0.4, 40], [32.6, 38], [32.6, 56], [10, 28.4], [23, 28.4]]) b.light('beacon', x, F + 1.35, z, 3.4, 11)

  // Gatehouse at the foot of the helipad stairs.
  b.wall('x', 28, 12, 19, F, 18.3, 'plate', [{ a: 14, b: 17, y0: F, y1: 17.4 }]); b.light('bulkhead', 15.5, 17.85, 28.35, 3, 9)
  const g = b.panel('x', 28, { a: 14, b: 17, y0: F, y1: 17.4 }, 'door', 0.2)
  L.gates.push({ box: g.id, id: 'helistairs', sealWater: 16.6, open: false, main: true, area: 3, sealed: false })
  L.areas.push({ id: 'crane', name: 'Crane deck', min: v3(-2, 13.5, 27), max: v3(33.2, 30, 68), entry: v3(31.6, 14, 51), entryYaw: WEST, probe: v3(16.5, 16.5, 45) })
  spawn(k, 'crane', 'guard', 20, F, 42.8, EAST); spawn(k, 'crane', 'guard', 9, F, 53, EAST, v3(15, F, 56)); spawn(k, 'crane', 'drone', 14, 17, 36, NORTH, v3(24, 17, 38)); spawn(k, 'crane', 'breacher', 8, F, 39.6, EAST); spawn(k, 'crane', 'guard', 25.6, F, 32, NORTH)
  reserve(k, 'crane', 2.4, F, 30.4); reserve(k, 'crane', 30.8, F, 29.6); reserve(k, 'crane', 2, F, 64.2); reserve(k, 'crane', 30.8, F, 64.4)
  loot(k, 'health', 30.8, F, 54.4); loot(k, 'ammo', 31.4, F, 43.6 + 1.6); loot(k, 'health', 2, F, 48.8); loot(k, 'ammo', 1.8, F, 38.4); loot(k, 'ammo', 13, F, 62); loot(k, 'health', 22, F, 30); loot(k, 'flare', 24, F, 63); loot(k, 'ammo', 19.6, F, 36.8)
  hull(k, -0.2, 13.2, 27.8, 33.2, 40, 66.2)
}

function helipad(k: Kit): void {
  const { b, L, crate } = k
  b.circuit = 4
  const F = 20
  b.stairs('z', -1, 28, 14, 17, 14, F)
  stringers(b, 'z', -1, 28, 14, 17, 14, F)
  b.slab({ x0: 2, z0: -8, x1: 28, z1: 19.6 }, F, 0.6, 'pad')
  for (const z of [-5, 5, 16]) b.box(2, F - 1.5, z - 0.25, 28, F - 0.6, z + 0.25, 'dark')
  for (const [x, z] of [[5, 5], [25, 5], [5, 16], [25, 16]]) b.box(x - 0.5, 7.4, z - 0.5, x + 0.5, F - 1.5, z + 0.5, 'dark')
  b.rail('z', 2.1, -8, 19.6, F); b.rail('z', 27.9, -8, 19.6, F); b.rail('x', -7.9, 2.1, 27.9, F); b.rail('x', 19.5, 2.1, 13.9, F); b.rail('x', 19.5, 17.1, 27.9, F)
  crate(6, F, 14.6, 1.3, 1.1); crate(7.3, F, 15.2, 1.1, 0.9); crate(24, F, 15.4, 1.3, 1.1); crate(5, F, -3.6, 1.3, 1.1); crate(5.2, F, -2.2, 1.1, 0.9); crate(25, F, -4.4, 1.3, 1.1); crate(4.4, F, 5.4, 1.2, 1.1); crate(25.8, F, 5, 1.2, 1.1); crate(14.6, F, -6.2, 1.3, 1.1); crate(15.9, F, -6.4, 1.1, 0.9)
  b.prop('fueltank', 25.4, F, 10, 1.7, 1.6, 3.4); k.barrel(9.6, F, 17.4); k.barrel(21.4, F, -5.8); k.barrel(4, F, 9.6)
  use(k, 'beacon', 'console', 20.6, F, 16.6, Math.PI / 2, 1.2, 'Light the landing beacon')
  L.interacts.push({ id: 'board', pos: v3(15, F + 1.5, 5), hold: 0.7, label: 'Board Petrel Two', prop: -1 })
  L.aircraft = b.box(13.4, F, 3, 16.6, F + 3, 7.6, 'dark', { kind: 'prop', hidden: true }).id
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; b.light('pad', 15 + Math.cos(a) * 9.4, F + 0.12, 5 + Math.sin(a) * 9.4, 1.5, 6) }
  for (const [x, z] of [[2.6, -7.4], [27.4, -7.4], [2.6, 19], [27.4, 19]]) { b.box(x - 0.08, F, z - 0.08, x + 0.08, F + 4.4, z + 0.08, 'dark'); b.light('flood', x, F + 4.3, z, 15, 20); b.light('beacon', x, F + 4.75, z, 3, 12) }
  b.light('bulkhead', 13.7, 17.4, 24, 2.4, 8)
  L.areas.push({ id: 'helipad', name: 'Helipad', min: v3(1, 19.4, -9), max: v3(29, 36, 21), entry: v3(15.5, 20, 18.4), entryYaw: 0, probe: v3(15, 22.4, 5) })
  spawn(k, 'helipad', 'guard', 8, F, 2, NORTH, v3(8, F, 10)); spawn(k, 'helipad', 'guard', 22, F, 0, NORTH, v3(20, F, 9)); spawn(k, 'helipad', 'drone', 15, 22.6, 3, NORTH, v3(9, 22.6, 6))
  reserve(k, 'helipad', 3.6, F, -6.6); reserve(k, 'helipad', 26.6, F, -6.8); reserve(k, 'helipad', 3.4, F, 17.8); reserve(k, 'helipad', 26.4, F, 17.6)
  loot(k, 'health', 12, F, 17.8); loot(k, 'ammo', 18.4, F, 18.2); loot(k, 'ammo', 3.4, F, 7.4); loot(k, 'health', 26.6, F, 7); loot(k, 'ammo', 26.6, F, -2.2); loot(k, 'health', 3.4, F, -5)
  hull(k, 1.8, 13.2, -8.2, 28.2, 40, 28.2)
}

function pumpRoom(b: Builder, L: Level, barrel: Barrels, crate: Crates): void {
  b.circuit = 0
  // Wet lock: the starting closet.
  b.slab({ x0: -8, z0: 9, x1: 0, z1: 15 }, 0, 0.4, 'tread')
  b.slab({ x0: -8, z0: 9, x1: 0, z1: 15 }, 3.5, 0.3, 'ceiling')
  b.wall('x', 9, -8, 0, 0, 3.2, 'plate')
  b.wall('x', 15, -8, 0, 0, 3.2, 'plate')
  b.wall('z', -8, 9, 15, 0, 3.2, 'plate')
  b.light('tube', -4, 3.05, 12, 3.2, 8, 'x')
  b.prop('locker', -7.4, 0, 10.2, 0.6, 2, 1.6)
  b.prop('bench', -4, 0, 14.4, 2.4, 0.5, 0.5)

  // Main hall.
  b.slab({ x0: 0, z0: 0, x1: 30, z1: 24 }, 0, 0.4, 'tread')
  b.slab({ x0: 0, z0: 0, x1: 30, z1: 24 }, 7.4, 0.4, 'ceiling')
  b.wall('z', 0, 0, 24, 0, 7, 'plate', [{ a: 10.8, b: 13.2, y0: 0, y1: 2.5 }])
  b.wall('z', 30, 0, 24, 0, 7, 'plate', [{ a: 2, b: 3.6, y0: 0, y1: 1.3 }, { a: 12.8, b: 15.2, y0: 3.5, y1: 5.9 }])
  b.wall('x', 0, 0, 30, 0, 7, 'plate')
  b.wall('x', 24, 0, 30, 0, 7, 'plate')
  for (const x of [6, 12, 18, 24]) for (const z of [0.35, 23.65]) b.box(x - 0.2, 0, z - 0.22, x + 0.2, 7, z + 0.22, 'dark')
  for (const x of [6, 12, 18, 24]) b.box(x - 0.18, 6.45, 0.2, x + 0.18, 7, 23.8, 'dark')

  for (const [x, z] of [[7, 6], [7, 17.6], [15.5, 6], [15.5, 17.6]]) {
    b.box(x - 1.7, 0, z - 1.7, x + 1.7, 0.45, z + 1.7, 'hazard')
    b.prop('pump', x, 0.45, z, 2.5, 3, 2.5)
  }
  crate(11.2, 0, 11.4, 1.2); crate(11.3, 0, 12.7, 1.1, 1.0); crate(19.6, 0, 9.6, 1.2); crate(20.8, 0, 9.9, 1.1, 0.9)
  crate(20.2, 0, 15, 1.2); crate(25.6, 0, 6.6, 1.3); crate(25.5, 1.3, 6.6, 0.9)
  b.prop('console', 24.2, 0, 11.6, 0.9, 1.15, 2.8, { tint: 0x5d7a72 })
  barrel(12.4, 0, 8.6); barrel(19, 0, 19.4); barrel(22.2, 0, 4.2); barrel(22.9, 0, 4.7); barrel(27, 0, 12.4)

  // Catwalk along the north and east walls.
  const top = b.stairs('x', 1, 14, 21.7, 23.4, 0, 3.5)
  b.box(top, 3.3, 21.7, 29.85, 3.5, 23.85, 'grate')
  b.box(27.6, 3.3, 8, 29.85, 3.5, 21.7, 'grate')
  b.rail('x', 21.7, top, 27.6, 3.5)
  b.rail('z', 27.6, 8, 21.7, 3.5)
  b.rail('x', 8, 27.6, 29.85, 3.5)
  for (const [x, z] of [[21, 21.8], [27.7, 21.8], [27.7, 15], [27.7, 8.1]]) b.box(x - 0.1, 0, z - 0.1, x + 0.1, 3.3, z + 0.1, 'dark')

  for (const [x, z, p] of [[4, 8.5, 5], [11, 16, 9], [18.5, 7, 9], [25.5, 17, 7]] as const) b.light('tube', x, 5.6, z, p, 14, 'x')
  b.light('tube', 28.6, 3.1, 11, 3, 7, 'z')
  b.light('emergency', 0.35, 3.2, 12, 5, 11, 'z'); b.light('emergency', 29.6, 6.5, 14, 6, 12, 'z')
  b.light('emergency', 15, 3.4, 0.35, 4, 9); b.light('emergency', 11, 3.4, 23.6, 4, 9)

  const d = b.panel('z', 30, { a: 12.8, b: 15.2, y0: 3.5, y1: 5.9 }, 'door', 0.2)
  L.gates.push({ box: d.id, id: 'bulkhead', sealWater: 4.4, open: false, main: true, area: 0, sealed: false, cycle: 22, guards: ['drone', 'guard', 'drone'] })
  const g = b.panel('z', 30, { a: 2, b: 3.6, y0: 0, y1: 1.3 }, 'breakable')
  L.gates.push({ box: g.id, id: 'drain', sealWater: 1.25, open: false, main: false, area: 0, sealed: false })

  L.areas.push({ id: 'pump', name: 'Pump room', min: v3(-8, -1, 0), max: v3(30, 7.4, 24), entry: v3(-6.2, 0, 12), entryYaw: EAST, probe: v3(12.6, 2.6, 13.6) })
  const k: Kit = { b, L, barrel, crate }
  use(k, 'v1', 'valve', 9.6, 1.25, 0.32, 0, 1.1, 'Turn the south pressure valve')
  use(k, 'v2', 'valve', 14, 1.25, 23.68, Math.PI, 1.1, 'Turn the north pressure valve')
  spawn(k, 'pump', 'drone', 20, 2.4, 12, WEST, v3(12, 2.4, 14))
  spawn(k, 'pump', 'guard', 22.4, 0, 14.6, WEST, v3(22.4, 0, 20)); spawn(k, 'pump', 'drone', 24, 3, 4, WEST, v3(14, 3, 3)); spawn(k, 'pump', 'guard', 28.6, 3.5, 17, WEST, v3(28.6, 3.5, 21))
  reserve(k, 'pump', 28.8, 3.5, 13.6); reserve(k, 'pump', 28.4, 0, 21)
  loot(k, 'scatter', 28.6, 3.5, 10); loot(k, 'health', 12.6, 0, 2); loot(k, 'ammo', 24, 0, 21); loot(k, 'ammo', 26.8, 0, 1.6)
  const run = (axis: 'x' | 'z', a: number, bb: number, y: number, k: number, r: number, i: number): void => { L.runs.push({ circuit: 0, axis, a, b: bb, y, k, r, i }) }
  run('x', 0.2, 29.8, 5.9, 2.2, 0.24, 0); run('x', 0.2, 29.8, 5.95, 2.9, 0.14, 3); run('x', 0.2, 29.8, 6.1, 12.4, 0.3, 2); run('x', 0.2, 29.8, 6.0, 11.6, 0.12, 1)
  run('x', 0.2, 13, 5.2, 23.2, 0.17, 4); run('z', 0.3, 23.7, 5.55, 2.6, 0.2, 1); run('z', 0.3, 21.5, 5.6, 21.8, 0.16, 0); run('x', 0.2, 29.8, 1.1, 0.42, 0.13, 1); run('x', 0.2, 29.8, 1.5, 0.4, 0.09, 3)
}

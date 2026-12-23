import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { levelHash } from '../src/bake/charts.ts'
import { newGame } from './helpers.ts'

it('baked lighting belongs to the current level (run "npm run bake" if this fails)', () => {
  expect(existsSync('public/bake.bin')).toBe(true)
  const raw = gunzipSync(readFileSync('public/bake.bin')), g = newGame()
  expect(new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + 4))[0]).toBe(levelHash(g.world, g.level.lights))
})

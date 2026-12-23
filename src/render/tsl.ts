/** Loosely typed access to TSL. Node graphs are built once at start-up, so static types add noise without safety here. */
import * as T from 'three/tsl'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any
export const tsl = T as unknown as Record<string, N>

/** Keeps frame time near 60 FPS by trading resolution. */
export class ResolutionScaler {
  scale = 1; private slow = 0; private fast = 0; private hold = 0; private ceiling = 1
  readonly min = 0.5
  /** Feed one frame time in ms; returns true when the scale changed. */
  push(ms: number): boolean {
    if (ms > 100) return false // Tab switches and loading hitches say nothing about GPU load.
    this.hold -= ms
    if (ms > 18.4) { this.slow += ms; this.fast = Math.max(0, this.fast - ms * 2) } else { this.fast += ms; this.slow = Math.max(0, this.slow - ms * 0.6) }
    if (this.hold > 0) return false
    if (this.slow > 380 && this.scale > this.min) {
      this.ceiling = this.scale - 0.05
      this.scale = Math.max(this.min, this.scale - (ms > 26 ? 0.16 : 0.08)); this.slow = 0; this.fast = 0; this.hold = 700
      return true
    }
    if (this.fast > 5000 && this.scale < Math.min(1, this.ceiling)) {
      this.scale = Math.min(1, this.scale + 0.05); this.fast = 0; this.slow = 0; this.hold = 1200
      return true
    }
    // Forget an old ceiling now and then, in case the load has dropped for good.
    if (this.fast > 24000) { this.ceiling = 1; this.fast = 4000 }
    return false
  }
}

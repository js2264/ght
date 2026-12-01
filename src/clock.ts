/**
 * The one clock every relative time on screen is measured against.
 *
 * Real time, except where a picture has to come out the same twice: the
 * gallery and the tests open the demo with `?now=<ISO>&still`, which fixes the
 * clock and stops the demo's simulation, so *3 min ago* is three minutes ago
 * in every screenshot (scripts/ui-gallery.mjs).
 */

let fixed: number | null = null

/** Milliseconds since the epoch, on the app's clock. */
export function now(): number {
  return fixed ?? Date.now()
}

/** Fix the clock at an instant, or let it run again with `null`. */
export function fixClock(at: number | null): void {
  fixed = at
}

export function isClockFixed(): boolean {
  return fixed !== null
}

export function nowIso(): string {
  return new Date(now()).toISOString()
}

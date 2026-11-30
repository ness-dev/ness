// Pure pieces of the worktree drawer (components/Drawer.tsx): its width,
// how a drag maps to progress and where a release settles. The 'worklet'
// ones run on the UI thread inside the pan gesture's callbacks; they're
// plain functions to tests.

/** Touches must start this close to the left edge to open the drawer, so
 *  horizontal scrolls in the terminal, viewers and tables never do. */
export const EDGE_WIDTH = 20
/** Horizontal travel before the pan claims the touch (the edge zone's taps,
 *  e.g. on the ☰, still land). */
export const ACTIVE_OFFSET = 10
/** Vertical travel that hands the touch back (the picker's scroll, a
 *  vertical scroll that happens to start at the edge). */
export const FAIL_OFFSET_Y = 15
/** pt/s: a release faster than this goes the way it was flicked, wherever
 *  the drawer is. Slower releases settle on the nearer side. */
export const FLICK_VELOCITY = 500

export function drawerWidth(screenWidth: number): number {
  return Math.round(Math.min(screenWidth * 0.85, 360))
}

/** Progress (0 closed … 1 open) for a drag of `translationX` that started
 *  at `start`, clamped. */
export function dragProgress(start: number, translationX: number, width: number): number {
  'worklet'
  if (width <= 0) return start
  return Math.min(1, Math.max(0, start + translationX / width))
}

/** Where a released drag settles: true = open. */
export function settlesOpen(progress: number, velocityX: number): boolean {
  'worklet'
  if (Math.abs(velocityX) >= FLICK_VELOCITY) return velocityX > 0
  return progress >= 0.5
}

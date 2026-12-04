// Where the picker scrolls when the drawer opens: to the active worktree,
// if it isn't already in view. Pure, so the picker only measures and calls
// this once per open (components/WorktreePicker.tsx).

/** How much of the active block (its row plus a nested tab or two) must be
 *  on screen to count as "in view". */
export const OPEN_PEEK = 140

export interface OpenScrollInput {
  /** The active block's top and height, in the list's content coordinates. */
  rowTop: number
  rowHeight: number
  viewportHeight: number
  contentHeight: number
  /** Where the list is scrolled now (0 on a fresh open). */
  scrollY?: number
}

/** The offset to jump to, or null when the active block is already in view.
 *  The block lands about a third of the way down, so its project header
 *  and neighbours above stay visible for context — less when it's tall, so
 *  its row and first tabs still fit. Clamped to the scrollable range. */
export function openScrollTarget({ rowTop, rowHeight, viewportHeight, contentHeight, scrollY = 0 }: OpenScrollInput): number | null {
  if (viewportHeight <= 0) return null
  const peek = Math.min(rowHeight, OPEN_PEEK, viewportHeight)
  const top = rowTop - scrollY
  if (top >= 0 && top + peek <= viewportHeight) return null
  const above = Math.max(0, Math.min(viewportHeight / 3, viewportHeight - peek))
  const max = Math.max(0, contentHeight - viewportHeight)
  return Math.round(Math.min(max, Math.max(0, rowTop - above)))
}

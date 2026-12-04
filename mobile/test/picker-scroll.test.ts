import { describe, expect, it } from 'vitest'
import { OPEN_PEEK, openScrollTarget } from '../src/picker-scroll'

const viewport = 600
const content = 2000

describe('openScrollTarget', () => {
  it("doesn't scroll when the active block is already in view", () => {
    expect(openScrollTarget({ rowTop: 100, rowHeight: 200, viewportHeight: viewport, contentHeight: content })).toBeNull()
  })
  it('only the row and its first tabs need to fit: a tall block near the bottom still counts as in view', () => {
    expect(openScrollTarget({ rowTop: viewport - OPEN_PEEK, rowHeight: 400, viewportHeight: viewport, contentHeight: content })).toBeNull()
  })
  it('scrolls a block below the fold to about a third of the way down', () => {
    expect(openScrollTarget({ rowTop: 1200, rowHeight: 100, viewportHeight: viewport, contentHeight: content })).toBe(1000)
  })
  it('scrolls a block cut off at the bottom', () => {
    expect(openScrollTarget({ rowTop: 550, rowHeight: 100, viewportHeight: viewport, contentHeight: content })).toBe(350)
  })
  it('clamps to the end of the list, so the jump never overscrolls', () => {
    expect(openScrollTarget({ rowTop: 1900, rowHeight: 100, viewportHeight: viewport, contentHeight: content })).toBe(content - viewport)
  })
  it('scrolls up to a block above the current offset, and clamps at the top', () => {
    expect(openScrollTarget({ rowTop: 100, rowHeight: 100, viewportHeight: viewport, contentHeight: content, scrollY: 500 })).toBe(0)
  })
  it('keeps less context above a tall block, so its row and first tabs still fit', () => {
    expect(openScrollTarget({ rowTop: 1200, rowHeight: 600, viewportHeight: 300, contentHeight: content })).toBe(1100)
  })
  it('does nothing before the list has a height', () => {
    expect(openScrollTarget({ rowTop: 1200, rowHeight: 100, viewportHeight: 0, contentHeight: content })).toBeNull()
  })
})

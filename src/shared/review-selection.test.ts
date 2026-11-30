import { describe, it, expect } from 'vitest'
import { BRANCH_COMMITS_CAP, isReviewSelectionStale } from './review-selection'

const commits = (...hashes: string[]) => hashes.map((hash) => ({ hash }))

describe('isReviewSelectionStale', () => {
  it('is false for a whole-branch selection', () => {
    expect(isReviewSelectionStale(commits('a'), undefined, undefined)).toBe(false)
  })

  it('is false when both bounds are on the branch', () => {
    expect(isReviewSelectionStale(commits('c', 'b', 'a'), 'a', 'b')).toBe(false)
  })

  it('is true when a bound is missing from the branch', () => {
    expect(isReviewSelectionStale(commits('c', 'b'), 'a', 'a')).toBe(true)
    expect(isReviewSelectionStale(commits('c', 'b'), 'b', 'gone')).toBe(true)
  })

  it('is false for an empty list, which a failed fetch also returns', () => {
    expect(isReviewSelectionStale([], 'a', 'a')).toBe(false)
  })

  it('is false when the list may be truncated at the cap', () => {
    const full = Array.from({ length: BRANCH_COMMITS_CAP }, (_, i) => ({ hash: `h${i}` }))
    expect(isReviewSelectionStale(full, 'older', 'older')).toBe(false)
  })
})

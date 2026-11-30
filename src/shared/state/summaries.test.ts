import { describe, expect, it } from 'vitest'
import { initialSummaries, summariesReducer, type WorktreeSummary } from './summaries'

const summary = (markdown: string): WorktreeSummary => ({
  markdown,
  authorTabId: 'tab-1',
  createdAt: 1,
  updatedAt: 1
})

describe('summariesReducer', () => {
  it('summaries/written stores and replaces a worktree summary', () => {
    const one = summariesReducer(initialSummaries, {
      type: 'summaries/written',
      payload: { worktreePath: '/wt', summary: summary('first') }
    })
    expect(one.byPath['/wt'].markdown).toBe('first')
    const two = summariesReducer(one, {
      type: 'summaries/written',
      payload: { worktreePath: '/wt', summary: summary('second') }
    })
    expect(two.byPath['/wt'].markdown).toBe('second')
  })

  it('summaries/deleted removes the entry and is a no-op when absent', () => {
    const state = summariesReducer(initialSummaries, {
      type: 'summaries/written',
      payload: { worktreePath: '/wt', summary: summary('x') }
    })
    const removed = summariesReducer(state, {
      type: 'summaries/deleted',
      payload: { worktreePath: '/wt' }
    })
    expect(removed.byPath).toEqual({})
    expect(summariesReducer(removed, { type: 'summaries/deleted', payload: { worktreePath: '/wt' } })).toBe(
      removed
    )
  })
})

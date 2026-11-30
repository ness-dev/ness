/** An agent's own account of a finished piece of work: what it built, why,
 *  and screenshots of the result. Written with the write_summary MCP tool
 *  once the work is done, CI is green and the reviewer approved, and shown
 *  in the worktree's Summary tab so the user can catch up without reading
 *  the chat. One per worktree; writing again replaces it. */
export interface WorktreeSummary {
  markdown: string
  /** Tab that wrote it. */
  authorTabId: string
  /** The tab's name when it wrote it, kept in case the tab is closed. */
  authorLabel?: string
  /** HEAD when it was written, so the tab can say when commits landed
   *  after it. Absent when git couldn't be read. */
  headSha?: string
  createdAt: number
  updatedAt: number
}

export interface SummariesState {
  /** Keyed by worktree path. Absent ⇒ no summary. */
  byPath: Record<string, WorktreeSummary>
}

export type SummariesEvent =
  | { type: 'summaries/written'; payload: { worktreePath: string; summary: WorktreeSummary } }
  | { type: 'summaries/deleted'; payload: { worktreePath: string } }

export const initialSummaries: SummariesState = { byPath: {} }

export function summariesReducer(state: SummariesState, event: SummariesEvent): SummariesState {
  switch (event.type) {
    case 'summaries/written': {
      const { worktreePath, summary } = event.payload
      return { ...state, byPath: { ...state.byPath, [worktreePath]: summary } }
    }
    case 'summaries/deleted': {
      const { worktreePath } = event.payload
      if (!(worktreePath in state.byPath)) return state
      const byPath = { ...state.byPath }
      delete byPath[worktreePath]
      return { ...state, byPath }
    }
    default:
      return state
  }
}

// What tapping a row in the worktree picker (the drawer) does. Only picking
// a leaf — a tab, or a tab-less worktree's "Open" row — navigates and
// closes the drawer; project and worktree rows expand and collapse in
// place.
//
// Projects: the picker keeps its own "focus" (the worktree whose project
// is expanded), fed to the shared applyProjectAccordion in place of the
// real selection, so the focused project expands while the others
// collapse (unless pinned open). Tapping a collapsed project moves focus
// there; tapping an expanded one folds it, on top of the accordion
// (applyFolds), which also lets a pinned-open project be folded for now.
//
// Worktrees: a tap toggles the row's nested tabs. Rows start from the
// desktop's 'selected' rule (picker-tabs.ts showsNestedTabs), and a tap
// records an override for that row.
//
// Per-client UI state: kept in the picker's useState, never a slice, and
// reset each time the drawer opens.
import type { WorktreeListModel } from '../../src/renderer/worktree-list-model'

/** The bits of a WorktreeRepoSectionModel this logic reads. */
export interface ProjectSectionLike {
  scope: string
  unified: boolean
  collapsed: boolean
}

export type ProjectTap =
  | { kind: 'expand'; path: string; scope: string }
  | { kind: 'collapse'; scope: string }
  /** The merged "All repos" list never collapses: its project rows are
   *  plain rows, so a tap toggles their tabs like any worktree's. */
  | { kind: 'worktree'; path: string }

export function projectTap(section: ProjectSectionLike, homePath: string): ProjectTap {
  if (section.unified) return { kind: 'worktree', path: homePath }
  if (section.collapsed) return { kind: 'expand', path: homePath, scope: section.scope }
  return { kind: 'collapse', scope: section.scope }
}

/** Projects folded by a tap: the given model with those sections
 *  collapsed. Returns the model itself when nothing changes. */
export function applyFolds(model: WorktreeListModel, folded: Readonly<Record<string, boolean>>): WorktreeListModel {
  let changed = false
  const sections = model.sections.map((s) => {
    if (s.unified || s.collapsed || !folded[s.scope]) return s
    changed = true
    return { ...s, collapsed: true }
  })
  return changed ? { ...model, sections } : model
}

export interface RowA11y {
  expanded: boolean | undefined
  hint: string
}

// Hints describe the result, not the gesture (VoiceOver users may be on
// Switch Control or Voice Control).
export function projectRowA11y(section: ProjectSectionLike, tabsShown: boolean): RowA11y {
  if (section.unified) return worktreeRowA11y(tabsShown)
  if (section.collapsed) return { expanded: false, hint: 'Shows its worktrees' }
  return { expanded: true, hint: 'Hides its worktrees' }
}

export function worktreeRowA11y(tabsShown: boolean): RowA11y {
  return tabsShown ? { expanded: true, hint: 'Hides its tabs' } : { expanded: false, hint: 'Shows its tabs' }
}

/** The picker's per-open state a title tap resets. */
export interface PickerOverviewState {
  view: 'projects' | 'inbox'
  focusPath: string | null
  folded: Readonly<Record<string, boolean>>
  tabOverrides: Readonly<Record<string, boolean>>
}

/** Where the title tap lands: the project list, focused on the active
 *  worktree, nothing folded or toggled by a tap. Not the open state:
 *  opening restores the last view, which can be the inbox.
 *  Pinned-open projects and the user's saved collapse state live in
 *  useCollapse, not here, so they survive the reset. */
export function overviewState(activeWorktreeId: string | null): PickerOverviewState {
  return { view: 'projects', focusPath: activeWorktreeId, folded: {}, tabOverrides: {} }
}

/** Already showing the overview, so a title tap only needs to scroll. */
export function isOverview(state: PickerOverviewState, activeWorktreeId: string | null): boolean {
  return (
    state.view === 'projects' &&
    state.focusPath === activeWorktreeId &&
    Object.keys(state.folded).length === 0 &&
    Object.keys(state.tabOverrides).length === 0
  )
}

// Tabs nested under worktree rows in the picker. The rows mirror the desktop's WorktreeTabRows: every
// tab, file and diff ones included, in worktreeTabEntries order. Pure, so
// it's unit-tested without React Native.
import type { TerminalTab } from '../../src/shared/state/terminals'
import type { WorktreeTabEntry } from '../../src/renderer/worktree-tab-entries'
import { homeShowsTabs, type WorktreeListModel, type WorktreeRowModel } from '../../src/renderer/worktree-list-model'

/** Which rows list their tabs. By default the desktop's 'selected' mode
 *  (WorktreeList.tsx showTabsFor): the active worktree, plus the main of
 *  the project you're in and of every pinned-open project. The picker's
 *  model is built around its focus, so after a tap on another project
 *  "the project you're in" is that one, and its main's tabs are one tap
 *  away. A tap on a row (picker-selection.ts) records an override here,
 *  revealing or hiding that row's tabs. */
export function showsNestedTabs(
  model: WorktreeListModel,
  row: WorktreeRowModel,
  activeWorktreeId: string | null,
  overrides: Readonly<Record<string, boolean>> = {}
): boolean {
  if (row.deleting) return false
  const override = overrides[row.path]
  if (override !== undefined) return override
  return row.path === activeWorktreeId || homeShowsTabs(model, row)
}

/** Tabs shown per worktree before a "N more" row. A phone screen holds
 *  ~12 rows; past this the list stops being a list of worktrees. */
export const NESTED_TAB_LIMIT = 5

/** The first `limit` tabs, swapping the last visible slot for the selected
 *  tab when it would otherwise be hidden, so the current tab is never
 *  folded away. */
export function visibleTabEntries(
  entries: readonly WorktreeTabEntry[],
  activeTabId: string | null,
  limit = NESTED_TAB_LIMIT
): { shown: WorktreeTabEntry[]; hidden: number } {
  // A single overflow row costs as much as the tab it would hide.
  if (entries.length <= limit + 1) return { shown: [...entries], hidden: 0 }
  const shown = entries.slice(0, limit)
  const activeIdx = activeTabId ? entries.findIndex((e) => e.tab.id === activeTabId) : -1
  if (activeIdx >= limit) shown[limit - 1] = entries[activeIdx]
  return { shown, hidden: entries.length - limit }
}

/** VoiceOver label for a nested tab row: kind (the icon says it visually),
 *  title and status — the status mark's label (renderer/tab-indicators.ts),
 *  else what the row doesn't mark, as the desktop sidebar doesn't: an
 *  exited chat, or a slept tab (only an italic, dimmed label). A title that
 *  only repeats the kind ("Shell") isn't read twice; a trailing ellipsis
 *  ("Working...") isn't read at all. */
export function nestedTabA11yLabel(
  tab: Pick<TerminalTab, 'type' | 'mode'>,
  title: string,
  statusLabel: string | null,
  exited = false
): string {
  const kind = tabKindLabel(tab)
  const name = title === kind ? title : `${kind}: ${title}`
  const status = statusLabel?.replace(/\.+$/, '') ?? (exited ? 'Exited' : tab.mode === 'asleep' ? 'Asleep' : null)
  return status ? `${name}, ${status}` : name
}

/** What kind of tab, for VoiceOver (the icon says it visually). */
export function tabKindLabel(tab: Pick<TerminalTab, 'type'>): string {
  switch (tab.type) {
    case 'json-claude':
      return 'Chat'
    case 'agent':
      return 'Terminal agent'
    case 'shell':
      return 'Shell'
    case 'diff':
      return 'Diff'
    case 'file':
      return 'File'
    case 'browser':
      return 'Browser'
    case 'review':
      return 'Review'
    default:
      return 'Tab'
  }
}

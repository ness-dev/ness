import { memo, useMemo } from 'react'
import { FileText, GitCompare, Globe, Loader2, Smartphone, SquareTerminal } from 'lucide-react'
import type { TerminalTab } from '../../shared/state/terminals'
import { worktreeTabEntries } from '../worktree-tab-entries'
import { useAppStateFor, useShellActivity, useTerminalStatus } from '../store'
import { tabKindIconSpec, tabStatusSpec, type TabKindIconName } from '../tab-indicators'
import { middleClickToClose } from '../middle-click'
import { AgentIcon } from './AgentIcon'
import { ReviewStatusIcon } from './ReviewStatusIcon'

interface WorktreeTabRowsProps {
  worktreePath: string
  /** Backend that owns this worktree. The sidebar renders above every
   *  BackendScope, so a scope-resolved read here resolves to the ACTIVE
   *  backend and finds no pane tree for a worktree hosted on a remote —
   *  which is why remote rows showed no nested tabs at all. */
  backendId: string | null
  /** Focused tab when this is the active worktree, else null — only the
   *  active worktree highlights a child row. */
  activeTabId: string | null
  onSelectTab: (worktreePath: string, paneId: string, tabId: string) => void
  /** Middle-click closes a row. Like the tab strip's ×, the last remaining
   *  tab can't be closed. */
  onCloseTab?: (worktreePath: string, tabId: string) => void
}

/** A worktree's tabs as indented child rows under its sidebar row. Reads its
 *  own pane tree so other worktrees' tab churn doesn't re-render it. */
export const WorktreeTabRows = memo(function WorktreeTabRows({
  worktreePath,
  backendId,
  activeTabId,
  onSelectTab,
  onCloseTab
}: WorktreeTabRowsProps): JSX.Element | null {
  const tree = useAppStateFor(backendId, (st) => st.terminals.panes[worktreePath] ?? null)
  const entries = useMemo(() => worktreeTabEntries(tree), [tree])
  if (entries.length === 0) return null
  // Same rule as the tab strip's × (`pane.tabs.length > 1 || paneCount > 1`):
  // equivalent because a committed pane tree never holds an empty leaf.
  const closable = !!onCloseTab && entries.length > 1
  return (
    <div className="pb-1">
      {entries.map(({ paneId, tab }) => (
        <TabRow
          key={tab.id}
          worktreePath={worktreePath}
          tab={tab}
          isActive={tab.id === activeTabId}
          onClick={() => onSelectTab(worktreePath, paneId, tab.id)}
          onClose={closable ? () => onCloseTab(worktreePath, tab.id) : undefined}
        />
      ))}
    </div>
  )
})

function TabRow({
  worktreePath,
  tab,
  isActive,
  onClick,
  onClose
}: {
  worktreePath: string
  tab: TerminalTab
  isActive: boolean
  onClick: () => void
  onClose?: () => void
}): JSX.Element {
  const asleep = tab.mode === 'asleep'
  return (
    <div
      onClick={onClick}
      {...middleClickToClose(onClose)}
      className={`pl-9 pr-3 py-1 flex items-center gap-1.5 text-xs cursor-pointer transition-colors ${
        isActive ? 'bg-surface-hover/60 text-fg-bright' : 'text-muted hover:bg-surface-hover/40 hover:text-fg'
      }`}
    >
      <TabKindIcon tab={tab} worktreePath={worktreePath} />
      <TabStatus tab={tab} />
      <span className={`truncate ${asleep ? 'italic text-dim' : ''}`}>{tab.customLabel ?? tab.label}</span>
    </div>
  )
}

// Shared with the mobile picker (tab-indicators.ts). Class strings stay
// literal so Tailwind's scanner sees them.
const KIND_ICONS: Record<TabKindIconName, typeof FileText> = {
  SquareTerminal,
  Globe,
  GitCompare,
  FileText,
  Smartphone
}
const SPINNER_COLOR = { success: 'text-success', 'fg-bright': 'text-fg-bright' } as const
const DOT_COLOR = { warning: 'bg-warning', danger: 'bg-danger' } as const

function TabKindIcon({ tab, worktreePath }: { tab: TerminalTab; worktreePath: string }): JSX.Element {
  const cls = 'icon-xs shrink-0'
  const spec = tabKindIconSpec(tab.type)
  switch (spec.kind) {
    case 'agent':
      return <AgentIcon kind={tab.agentKind ?? 'claude'} className={cls} />
    case 'review':
      return <ReviewStatusIcon worktreePath={worktreePath} className={cls} />
    case 'lucide': {
      const Icon = KIND_ICONS[spec.icon]
      return <Icon className={cls} />
    }
  }
}

function TabStatus({ tab }: { tab: TerminalTab }): JSX.Element | null {
  const status = useTerminalStatus(tab.id)
  const shellActivity = useShellActivity(tab.id)
  const spec = tabStatusSpec(tab.type, status, shellActivity)
  if (!spec) return null
  if (spec.shape === 'spinner') {
    return <Loader2 className={`icon-2xs shrink-0 animate-spin ${SPINNER_COLOR[spec.color]}`} aria-label={spec.label} />
  }
  return (
    <span
      className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_COLOR[spec.color]}${spec.pulse ? ' animate-pulse' : ''}`}
      title={spec.label}
    />
  )
}

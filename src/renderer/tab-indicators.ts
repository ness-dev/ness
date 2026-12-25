// What a tab draws in the sidebar's nested tab rows: its kind icon, its
// status mark, and (for a Review tab) the review's status icon. The desktop
// sidebar (components/WorktreeTabRows.tsx, ReviewStatusIcon.tsx) and the
// mobile app's worktree picker and tab strip both render from these, so
// the two can't drift apart. Pure data — lucide icon names and theme
// colour tokens, no DOM — so the mobile bundle can import it (see the
// mobile client guard in CLAUDE.md). Each side maps names to its own lucide
// package and tokens to its own styling.
import type { PtyStatus, TerminalTab } from '../shared/state/terminals'
import type { ReviewStatus } from '../shared/review-status'
import { REVIEW_VERDICT_LABELS } from '../shared/review-format'
import { STATUS_LABELS } from './worktree-row-style'

/** Theme colour tokens (`text-<token>` / `bg-<token>` on desktop). An icon
 *  with no token inherits its row's text colour. */
export type IndicatorColor = 'success' | 'warning' | 'danger' | 'accent' | 'info' | 'fg-bright'

export type TabKindIconName = 'SquareTerminal' | 'Globe' | 'GitCompare' | 'FileText' | 'Smartphone'

export type TabKindIconSpec =
  /** AgentIcon for the tab's agentKind (chat and terminal agent tabs). */
  | { kind: 'agent' }
  /** The worktree's review status icon (reviewIconSpec, showing `none`). */
  | { kind: 'review' }
  | { kind: 'lucide'; icon: TabKindIconName }

export function tabKindIconSpec(type: TerminalTab['type']): TabKindIconSpec {
  switch (type) {
    case 'agent':
    case 'json-claude':
      return { kind: 'agent' }
    case 'shell':
      return { kind: 'lucide', icon: 'SquareTerminal' }
    case 'browser':
      return { kind: 'lucide', icon: 'Globe' }
    case 'simulator':
      return { kind: 'lucide', icon: 'Smartphone' }
    case 'diff':
      return { kind: 'lucide', icon: 'GitCompare' }
    case 'file':
      return { kind: 'lucide', icon: 'FileText' }
    case 'review':
      return { kind: 'review' }
  }
}

export type TabStatusSpec =
  /** Loader2, spinning. Desktop size icon-2xs. */
  | { shape: 'spinner'; color: 'success' | 'fg-bright'; label: string }
  /** A 6px dot. */
  | { shape: 'dot'; color: 'warning' | 'danger'; pulse: boolean; label: string }

/** The mark after a tab's kind icon. A shell shows only whether a command
 *  is running; agent and chat tabs show their status while working,
 *  waiting or needing approval. Nothing otherwise: asleep tabs say so with
 *  an italic, dimmed label, and an exited chat has no mark. */
export function tabStatusSpec(
  type: TerminalTab['type'],
  status: PtyStatus | undefined,
  shell: { active: boolean; processName?: string } | null | undefined
): TabStatusSpec | null {
  if (type === 'shell') {
    if (!shell?.active) return null
    return { shape: 'spinner', color: 'fg-bright', label: `Running: ${shell.processName || '?'}` }
  }
  switch (status) {
    case 'processing':
      return { shape: 'spinner', color: 'success', label: STATUS_LABELS.processing }
    case 'waiting':
      return { shape: 'dot', color: 'warning', pulse: false, label: STATUS_LABELS.waiting }
    case 'needs-approval':
      return { shape: 'dot', color: 'danger', pulse: true, label: STATUS_LABELS['needs-approval'] }
    default:
      return null
  }
}

export type ReviewIconName = 'Loader2' | 'ListChecks' | 'CircleCheck' | 'CircleAlert' | 'MessageSquare'

export interface ReviewIconSpec {
  icon: ReviewIconName
  /** null: the row's text colour. */
  color: IndicatorColor | null
  spin?: boolean
  pulse?: boolean
  /** At 60% opacity (a requested review whose reviewer idles). */
  faded?: boolean
  /** Tooltip / VoiceOver label; ends in "· not sent" when `unsent`. */
  label: string
  /** A warning dot on the icon's corner: a review not delivered yet. */
  unsent: boolean
}

/** A worktree's latest agent review as an icon: in progress (the reviewer
 *  tab's live status decides which), or the verdict it came back with.
 *  `none` is null unless `showNone`, for a Review tab, which still wants
 *  its kind icon. */
export function reviewIconSpec(
  status: Pick<ReviewStatus, 'kind' | 'unsent'>,
  reviewerStatus: PtyStatus | undefined,
  showNone = false
): ReviewIconSpec | null {
  let spec: Omit<ReviewIconSpec, 'unsent'>
  switch (status.kind) {
    case 'none':
      if (!showNone) return null
      return { icon: 'ListChecks', color: null, label: 'No agent review', unsent: false }
    case 'reviewing':
      // A reviewer that has gone idle without submitting has stalled; a
      // spinner there would never stop.
      if (reviewerStatus === 'processing') spec = { icon: 'Loader2', color: 'accent', spin: true, label: 'Agent review in progress' }
      else if (reviewerStatus === 'needs-approval') spec = { icon: 'ListChecks', color: 'danger', pulse: true, label: 'Agent review waiting for approval' }
      else spec = { icon: 'ListChecks', color: 'accent', faded: true, label: 'Agent review requested, reviewer idle' }
      break
    case 'approve':
      spec = { icon: 'CircleCheck', color: 'success', label: REVIEW_VERDICT_LABELS.approve }
      break
    case 'changes-requested':
      spec = { icon: 'CircleAlert', color: 'warning', label: REVIEW_VERDICT_LABELS['changes-requested'] }
      break
    case 'comment':
      spec = { icon: 'MessageSquare', color: 'info', label: REVIEW_VERDICT_LABELS.comment }
      break
  }
  return { ...spec, label: status.unsent ? `${spec.label} · not sent` : spec.label, unsent: status.unsent }
}

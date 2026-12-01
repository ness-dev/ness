import { CircleAlert, CircleCheck, ListChecks, Loader2, MessageSquare } from 'lucide-react'
import { useLatestAgentReviewStatus, useTerminalStatus } from '../store'
import { reviewIconSpec, type IndicatorColor, type ReviewIconName } from '../tab-indicators'

const ICONS: Record<ReviewIconName, typeof ListChecks> = { Loader2, ListChecks, CircleCheck, CircleAlert, MessageSquare }
// Literal, so Tailwind's scanner sees them.
const TEXT_COLOR: Record<IndicatorColor, string> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  accent: 'text-accent',
  info: 'text-info',
  'fg-bright': 'text-fg-bright'
}

/** Icon for a Review tab that reflects the worktree's latest agent review:
 *  in progress, or the verdict it came back with. A dot marks a review
 *  that hasn't been delivered yet. The mapping is tab-indicators.ts
 *  reviewIconSpec, shared with the mobile app. */
export function ReviewStatusIcon({
  worktreePath,
  className,
  hideWhenNone
}: {
  worktreePath: string
  className: string
  /** Render nothing when there's no agent review, for the tab strip,
   *  where tabs carry no kind icon. */
  hideWhenNone?: boolean
}): JSX.Element | null {
  const { kind, unsent, reviewerTabId } = useLatestAgentReviewStatus(worktreePath)
  const reviewerStatus = useTerminalStatus(reviewerTabId ?? '')
  const spec = reviewIconSpec({ kind, unsent }, reviewerStatus, !hideWhenNone)
  if (!spec) return null
  // No review: the plain kind icon, in the row's colour.
  if (kind === 'none') return <ListChecks className={className} />
  const Icon = ICONS[spec.icon]
  const cls = [
    className,
    spec.spin && 'animate-spin',
    spec.color && TEXT_COLOR[spec.color],
    spec.pulse && 'animate-pulse',
    spec.faded && 'opacity-60'
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <span className="relative inline-flex shrink-0" title={spec.label} aria-label={spec.label}>
      <Icon className={cls} />
      {spec.unsent && (
        <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-warning" />
      )}
    </span>
  )
}

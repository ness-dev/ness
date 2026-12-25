// A tab's kind icon, by the desktop sidebar's mapping (renderer/
// tab-indicators.ts tabKindIconSpec, shared with WorktreeTabRows), drawn in
// the row's text colour as the desktop's currentColor icons are. Used by
// the picker's nested tab rows and the tab strip. A review tab's icon is
// its review's live status (review/ReviewStatusIcon).
import { FileText, GitCompare, Globe, Smartphone, SquareTerminal } from 'lucide-react-native'
import type { TerminalTab } from '../../../src/shared/state/terminals'
import { tabKindIconSpec, type TabKindIconName } from '../../../src/renderer/tab-indicators'
import type { NessClient } from '../ness'
import { ReviewStatusIcon } from '../review/ReviewStatusIcon'
import { AgentIcon } from './AgentIcon'

const KIND_ICONS: Record<TabKindIconName, typeof FileText> = {
  SquareTerminal,
  Globe,
  GitCompare,
  FileText,
  Smartphone
}

export function TabKindIcon({
  tab,
  client,
  worktreePath,
  color,
  size = 12
}: {
  tab: Pick<TerminalTab, 'type' | 'agentKind'>
  client: NessClient
  worktreePath: string
  /** The row's text colour (desktop: currentColor). */
  color: string
  size?: number
}) {
  const spec = tabKindIconSpec(tab.type)
  switch (spec.kind) {
    case 'agent':
      return <AgentIcon kind={tab.agentKind ?? 'claude'} size={size} />
    case 'review':
      return <ReviewStatusIcon client={client} worktreePath={worktreePath} size={size} color={color} showNone />
    case 'lucide': {
      const Icon = KIND_ICONS[spec.icon]
      return <Icon color={color} size={size} />
    }
  }
}

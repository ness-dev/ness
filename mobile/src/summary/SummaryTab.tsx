// The worktree's Summary tab: the agent's write_summary markdown, with its
// screenshots (local image paths load through the same attachment-read
// request chat images use).
import { ScrollView, Text } from 'react-native'
import { useNess, type NessClient } from '../ness'
import { c, fs } from '../theme'
import { Empty } from '../components/Empty'
import { Markdown } from '../components/Markdown'

export function SummaryTab({ client, worktreePath }: { client: NessClient; worktreePath: string }) {
  const summary = useNess(client, (s) => s.summaries.byPath[worktreePath] ?? null)
  if (!summary) {
    return <Empty message="No summary yet. The agent writes one here when its work is done, CI is green and the review approved." />
  }
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Text style={{ color: c.dim, fontSize: fs.xs }}>
        Written by {summary.authorLabel ?? 'Agent'} · {new Date(summary.updatedAt).toLocaleString()}
      </Text>
      <Markdown text={summary.markdown} size={fs.sm} />
    </ScrollView>
  )
}

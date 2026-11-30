import { useEffect, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FileText, GitCommitHorizontal } from 'lucide-react'
import { useBackend } from '../backend'
import { useWorktreeSummary } from '../store'
import { rehypeHighlightShared } from '../rehype-highlight-shared'
import { remarkMermaid } from '../remark-mermaid'
import { MarkdownPre } from './MermaidDiagram'
import { MarkdownImage, chatUrlTransform } from './MarkdownImage'
import { useTabLabels } from './ReviewSubmissions'

const REMARK_PLUGINS = [remarkGfm, remarkMermaid]
const REHYPE_PLUGINS = [rehypeHighlightShared]

const COMPONENTS: Components = {
  pre: MarkdownPre,
  img: MarkdownImage,
  a: ({ href, children }) =>
    href && /^(https?:|mailto:)/i.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <span className="text-fg-bright">{children}</span>
    )
}

function formatWhen(ms: number): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === new Date().toDateString()) return `today, ${time}`
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`
}

/** Commits on the branch newer than `sha`, or null when `sha` isn't on it
 *  (rebased away, or the list hasn't loaded). */
function useCommitsSince(worktreePath: string, sha: string | undefined): number | null {
  const backend = useBackend()
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    if (!sha) {
      setCount(null)
      return
    }
    let cancelled = false
    backend
      .getBranchCommits(worktreePath)
      .then((commits) => {
        if (cancelled) return
        const i = commits.findIndex((c) => c.hash.startsWith(sha) || sha.startsWith(c.hash))
        setCount(i < 0 ? null : i)
      })
      .catch(() => {
        if (!cancelled) setCount(null)
      })
    return () => {
      cancelled = true
    }
  }, [backend, worktreePath, sha])
  return count
}

/** The agent's write-up of a finished worktree: what it built, why, and
 *  screenshots. Written with the write_summary MCP tool. */
export function SummaryView({ worktreePath }: { worktreePath: string }): JSX.Element {
  const summary = useWorktreeSummary(worktreePath)
  const tabLabels = useTabLabels(worktreePath)
  const since = useCommitsSince(worktreePath, summary?.headSha)

  if (!summary) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 text-faint text-sm">
        <FileText className="icon-xl" />
        <div className="text-fg">No summary yet</div>
        <div className="text-xs max-w-sm text-center">
          When the agent here finishes — CI green and the review approved — it writes what it
          built, why, and screenshots here.
        </div>
      </div>
    )
  }

  const author = tabLabels.get(summary.authorTabId) ?? summary.authorLabel ?? 'Agent'
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-8 py-6">
        <div className="flex items-center gap-2 mb-5 text-xs text-faint">
          <FileText className="icon-xs" />
          <span>
            Written by <span className="text-fg">{author}</span> ·{' '}
            {summary.updatedAt !== summary.createdAt ? 'updated ' : ''}
            {formatWhen(summary.updatedAt)}
          </span>
          {summary.headSha && (
            <span className="font-mono">at {summary.headSha.slice(0, 7)}</span>
          )}
          {since !== null && since > 0 && (
            <span className="inline-flex items-center gap-1 text-warning">
              <GitCommitHorizontal className="icon-xs" />
              {since} {since === 1 ? 'commit' : 'commits'} since
            </span>
          )}
        </div>
        <div className="markdown text-fg text-sm">
          <ReactMarkdown
            remarkPlugins={REMARK_PLUGINS}
            rehypePlugins={REHYPE_PLUGINS}
            components={COMPONENTS}
            urlTransform={chatUrlTransform}
          >
            {summary.markdown}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  )
}

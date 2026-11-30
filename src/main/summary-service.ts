import { createHash } from 'crypto'
import { copyFile, mkdir, readFile, rm, stat } from 'fs/promises'
import { extname, join } from 'path'
import type { Store } from './store'
import type { WorktreeSummary } from '../shared/state/summaries'
import { resolveLocalImageSrc } from '../shared/chat-image-src'
import { agentAuthor } from './review-service'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024

// `![alt](src)` or `![alt](src "title")`. Good enough for what agents
// write; an exotic src just isn't copied and renders as written.
const IMAGE_RE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g

function worktreeKey(worktreePath: string): string {
  return createHash('sha1').update(worktreePath).digest('hex').slice(0, 16)
}

export function summaryImagesDir(dataDir: string, worktreePath: string): string {
  return join(dataDir, 'summary-images', worktreeKey(worktreePath))
}

/** Copy every local image the markdown embeds into `dir` and point the
 *  markdown at the copies. Screenshots usually live in the OS temp dir,
 *  which is cleaned out from under a summary meant to be read days later.
 *  Copies are content-addressed, so rewriting a summary with the same
 *  screenshot doesn't duplicate it. Images that can't be read are left
 *  pointing at the original. */
export async function persistSummaryImages(markdown: string, dir: string): Promise<string> {
  const replacements = new Map<string, string>()
  for (const match of markdown.matchAll(IMAGE_RE)) {
    const src = match[1]
    if (replacements.has(src) || src.startsWith(dir)) continue
    const local = resolveLocalImageSrc(src)
    if (!local) continue
    try {
      const info = await stat(local.path)
      if (!info.isFile() || info.size > MAX_IMAGE_BYTES) continue
      const hash = createHash('sha1').update(await readFile(local.path)).digest('hex').slice(0, 16)
      const dest = join(dir, `${hash}${extname(local.path).toLowerCase()}`)
      await mkdir(dir, { recursive: true })
      await copyFile(local.path, dest)
      const hashAt = src.lastIndexOf('#')
      const fragment = local.size && hashAt > 0 ? src.slice(hashAt) : ''
      replacements.set(src, dest + fragment)
    } catch {
      // Missing or unreadable: leave the reference as the agent wrote it.
    }
  }
  if (replacements.size === 0) return markdown
  return markdown.replace(IMAGE_RE, (whole, src: string) => {
    const to = replacements.get(src)
    return to ? whole.replace(src, to) : whole
  })
}

export async function writeSummary(
  store: Store,
  deps: { dataDir: string; headSha: (worktreePath: string) => Promise<string | null> },
  worktreePath: string,
  callerTabId: string,
  markdown: string
): Promise<WorktreeSummary> {
  const body = await persistSummaryImages(markdown, summaryImagesDir(deps.dataDir, worktreePath))
  const state = store.getSnapshot().state
  const author = agentAuthor(state, worktreePath, callerTabId)
  const previous = state.summaries.byPath[worktreePath]
  const now = Date.now()
  const summary: WorktreeSummary = {
    markdown: body,
    authorTabId: callerTabId,
    ...(author.kind === 'agent' && author.label ? { authorLabel: author.label } : {}),
    ...(await deps.headSha(worktreePath).then((sha) => (sha ? { headSha: sha } : {}))),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now
  }
  store.dispatch({ type: 'summaries/written', payload: { worktreePath, summary } })
  return summary
}

export async function removeSummaryImages(dataDir: string, worktreePath: string): Promise<void> {
  await rm(summaryImagesDir(dataDir, worktreePath), { recursive: true, force: true })
}

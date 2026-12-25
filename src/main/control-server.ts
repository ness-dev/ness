import { createServer, IncomingMessage, ServerResponse } from 'http'
import { SIMULATOR_BUTTONS, type SimulatorButton } from '../shared/simulator'
import { randomBytes, randomUUID } from 'crypto'
import { normalizeTabLabel, type AgentKind } from '../shared/state/terminals'
import { addWorktree, listWorktrees, defaultWorktreeDir, WorktreeInfo } from './worktree'
import { normalizeAlias } from '../shared/state/aliases'
import { isValidBranchName, sanitizeBranchInput } from '../shared/branch-name'
import { agentDisplayName, supportsConversationFork } from '../shared/agent-registry'
import type { GroupKey } from '../shared/worktree-sort'
import { normalizeViewport, type BrowserViewport } from '../shared/browser-viewport'
import type { PRStatus } from '../shared/state/prs'
import type { ChatDeliveryResult, TabDeliveryResult } from './chat-delivery'
import { describeTabDeliveryFailure } from './chat-delivery'
import type { ChatTabInfo } from '../shared/agent-tabs'
import type {
  ReviewComment,
  ReviewCommentStatus,
  ReviewSide,
  ReviewVerdict
} from '../shared/state/reviews'
import type { SubmitReviewResult } from './review-service'
import type { NotifyMode } from '../shared/state/subscriptions'
import type { Subscriber } from '../shared/subscribers'
import type { FanOutResult, SubscribeResult, UnsubscribeResult } from './worktree-subscriptions'
import type { CaptureResult } from './browser-manager-types'
import type { TabEvalResult } from './browser-eval'
import { wrapAutomatedMessage } from '../shared/state/json-claude'
import { writeResultImage } from './json-claude-attachments'
import { log } from './debug'
import { isAbsolute, join } from 'path'
import { statSync } from 'fs'
import type { AddRepoResult } from '../shared/repo-pick'
import { parseChatMention } from '../shared/chat-mention'
import {
  validateProjectName,
  type CreateNewProjectOpts,
  type CreateNewProjectResult,
  type GitignorePreset
} from './repo-create'

export interface BrowserTabSummary {
  id: string
  url: string
  title: string
  /** Emulated viewport, when the tab isn't rendering at its pane size. */
  viewport?: BrowserViewport | null
}

export interface SimulatorTabSummary {
  id: string
  udid: string | null
  deviceName: string | null
  status: string
}

/** iOS Simulator tabs (SimulatorManager). Touch coordinates are normalized
 *  0..1; the routes convert from screenshot pixels. */
export interface SimulatorQueries {
  isAvailable: () => boolean
  listTabsForWorktree: (wtPath: string) => SimulatorTabSummary[]
  getTabWorktree: (tabId: string) => string | null
  captureFrame: (tabId: string) => Promise<{ data: Buffer; width: number; height: number } | null>
  touch: (tabId: string, phase: 'down' | 'move' | 'up', x: number, y: number) => boolean
  button: (tabId: string, button: SimulatorButton) => boolean
}

export interface BrowserQueries {
  listTabsForWorktree: (worktreePath: string) => BrowserTabSummary[]
  getTabWorktree: (tabId: string) => string | null
  getTabUrl: (tabId: string) => string | null
  getTabConsoleLogs: (
    tabId: string
  ) => Array<{ ts: number; level: string; message: string }>
  screenshotTab: (
    tabId: string,
    opts?: { format?: 'jpeg' | 'png'; quality?: number }
  ) => Promise<CaptureResult | null>
  getTabDom: (tabId: string) => Promise<string | null>
  getTabClickables: (tabId: string) => Promise<unknown | null>
  evalTab: (
    tabId: string,
    code: string,
    opts: { awaitPromise: boolean; timeoutMs?: number }
  ) => Promise<TabEvalResult | null>
  navigateTab: (tabId: string, url: string) => void
  backTab: (tabId: string) => void
  forwardTab: (tabId: string) => void
  reloadTab: (tabId: string) => void
  createTab: (worktreePath: string, url: string) => { id: string; url: string }
  clickTab: (
    tabId: string,
    x: number,
    y: number,
    options?: { button?: 'left' | 'right' | 'middle'; clickCount?: number }
  ) => void
  typeTab: (tabId: string, text: string, key?: string) => void
  scrollTab: (tabId: string, deltaX: number, deltaY: number) => Promise<void>
  showCursor: (tabId: string, x: number, y: number) => Promise<void>
  setTabViewport: (
    tabId: string,
    viewport: BrowserViewport | null,
    opts?: { reload?: boolean }
  ) => Promise<void>
}

export interface ShellTabSummary {
  id: string
  label: string
  command?: string
  cwd?: string
  alive: boolean
}

export interface ReadShellOutputOptions {
  lines: number
  /** Case-insensitive regex. When set, keep only matching lines (plus any
   * requested context) from the output before applying the `lines` cap. */
  match?: string
  /** Lines of context to include before/after each match. Ignored when `match`
   * is not set. */
  context?: number
}

export interface ShellQueries {
  listShellsForWorktree: (worktreePath: string) => ShellTabSummary[]
  getShellWorktree: (shellId: string) => string | null
  readShellOutput: (
    shellId: string,
    opts: ReadShellOutputOptions
  ) => { output: string; matchCount?: number; error?: string }
  createShell: (
    worktreePath: string,
    opts: { command?: string; cwd?: string; label?: string }
  ) => { id: string; label: string }
  killShell: (shellId: string) => void
}

/** The sidebar's own grouping, exposed to agents. `list_worktrees`
 * otherwise returns raw git facts, which read as "every worktree is equally
 * live" — a merged branch and one whose PR is failing CI look identical. */
export interface WorktreeStatusInfo {
  alias?: string
  status: GroupKey
  statusLabel: string
  pr?: {
    number: number
    state: PRStatus['state']
    title: string
    checks: PRStatus['checksOverall']
    reviewDecision: PRStatus['reviewDecision']
    hasConflict: boolean | null
  }
}

export interface MessagingQueries {
  /** Whether the worktree-messaging setting is on. Re-read per
   * request so a toggle takes effect without restarting the bridge. */
  isEnabled: () => boolean
  /** Resolve a caller-supplied handle — absolute path, branch name, or
   * alias — to a known worktree path. */
  resolveTarget: (query: string) => { path: string } | { error: string }
  /** Resolve an `@chat:<repo>/<branch>#<tab>` mention to one Chat tab. */
  resolveChat: (query: string) => { path: string; tabId: string } | { error: string }
  /** Human label for a worktree: its alias when set, else its branch. Names
   * the sender in the delivered message. */
  describe: (worktreePath: string) => string
  /** Route a message into a worktree's agent chat, waking a slept tab if
   * that's what delivery takes. */
  send: (worktreePath: string, message: string) => ChatDeliveryResult
  /** Deliver into one named agent tab of a worktree. */
  sendToTab: (worktreePath: string, tabId: string, message: string) => TabDeliveryResult
}

/** Worktree subscriptions. Every subscriber identity is the caller's own
 *  tab — an agent can't subscribe, or report progress, on another's behalf. */
export interface SubscriptionQueries {
  subscribe: (
    caller: { worktreePath: string; tabId: string },
    targetPath: string,
    opts: { note?: string; mode?: NotifyMode }
  ) => SubscribeResult
  unsubscribe: (callerTabId: string, targetPath: string) => UnsubscribeResult
  /** What the caller follows, and who follows the caller's worktree. */
  list: (caller: { worktreePath: string; tabId: string }) => {
    following: Subscriber[]
    followers: Subscriber[]
  }
  reportProgress: (
    caller: { worktreePath: string; tabId: string },
    message: string,
    urgent: boolean
  ) => FanOutResult
  /** Record that the caller's tab created `worktreePath`, which is what
   *  makes it implicitly follow the new worktree. */
  recordOrigin: (worktreePath: string, creator: { worktreePath: string; tabId: string }) => void
}

/** Review viewer comments + submissions for the caller's own worktree.
 *  Every author identity is derived from the caller's terminal id. */
export interface ReviewQueries {
  list: (
    worktreePath: string,
    filter: { status?: ReviewCommentStatus; file?: string }
  ) => Promise<ReviewComment[]>
  addComment: (
    worktreePath: string,
    callerTabId: string,
    input: { filePath: string; line: number; side: ReviewSide; body: string }
  ) => Promise<ReviewComment | { error: string }>
  reply: (
    worktreePath: string,
    callerTabId: string,
    commentId: string,
    body: string
  ) => { comment: ReviewComment } | { error: string }
  setResolved: (
    worktreePath: string,
    callerTabId: string,
    commentId: string,
    resolved: boolean
  ) => { comment: ReviewComment } | { error: string }
  submit: (
    worktreePath: string,
    callerTabId: string,
    input: { verdict: ReviewVerdict; summary: string; briefing?: string; targetTabId?: string }
  ) => SubmitReviewResult | Promise<SubmitReviewResult>
  /** Open a reviewer Chat tab for the caller and hand it the request. */
  request: (
    worktreePath: string,
    callerTabId: string,
    context: string
  ) => { ok: true; reviewerTabId: string; reused: boolean } | { ok: false; error: string }
}

/** Scope derived from the caller's terminal id on every request. The
 * source of truth — env vars injected into the MCP bridge can go stale
 * (teleport sessions, deleted worktrees), so each tool call re-resolves. */
export interface CallerScope {
  terminalId: string
  worktreePath: string
  repoRoot: string
  isMain: boolean
  /** True when the caller's transcript is rendered as markdown (a Chat
   *  tab). Terminal tabs are an xterm, so affordances that only exist in
   *  the rendered transcript — embedding a screenshot in a reply — must
   *  not be advertised to them. */
  rendersMarkdown: boolean
}

export interface BrowserPerms {
  enabled: boolean
  mode: 'view' | 'full'
}

export interface ControlServerDeps {
  getRepoRoots: () => string[]
  /** Register an existing repo in the sidebar. Host wires this to the same
   *  `addRepoAtPath` the `repo:addAtPath` IPC handler uses. */
  addRepo: (path: string) => Promise<AddRepoResult>
  /** Create a new git repo on disk and register it. Host wires this to the
   *  same `createAndRegisterProject` the New Project screen uses. */
  createProject: (opts: CreateNewProjectOpts) => Promise<CreateNewProjectResult>
  getWorktreeBase: () => 'remote' | 'local'
  /** Default prompt used when an MCP `create_worktree` call provides
   * `prNumber` but no explicit `initialPrompt`. Resolved per-request so
   * Settings edits take effect mid-session. */
  getPrReviewPrompt: () => string
  broadcast: (channel: string, ...args: unknown[]) => void
  runWorktreeSetup: (ctx: { repoRoot: string; worktreePath: string; branch: string }) => Promise<void>
  /** Drive the full PR-creation FSM (fetch PR metadata, fetch refs/pull/<n>/head,
   * create the worktree, run setup, fire panes init + PR poller refresh) and
   * return the new worktree's path + branch. Host wires this to
   * `worktreesFSM.runPendingPR` plus a renderer focus broadcast. */
  runPendingPRWorktree: (params: {
    id: string
    repoRoot: string
    prNumber: number
    initialPrompt?: string
    agentKind?: AgentKind
    model?: string
  }) => Promise<{ ok: true; path: string; branch: string } | { ok: false; error: string }>
  /** Returns the caller's current scope, or null if the terminal is not
   * associated with any known worktree (e.g. the worktree was deleted). */
  resolveCallerScope: (terminalId: string) => CallerScope | null
  /** Which agent the caller's conversation can be forked as, or null when
   * it has nothing to fork. For Chat tabs the terminal id IS the session
   * id; for terminal tabs it isn't, so this is how `forkConversation` gets
   * rejected before the worktree is created. */
  forkableConversationKind: (sessionId: string, worktreePath: string) => AgentKind | null
  /** Whether conversation forking is enabled in settings. Re-read per request
   * so a toggle takes effect without restarting the bridge. */
  getConversationForkEnabled: () => boolean
  /** Current browser-tool permissions. Re-read on every request so user
   * toggles take effect mid-session without restarting the bridge. */
  getBrowserPerms: () => BrowserPerms
  /** Alias + PR-derived sidebar grouping for one worktree. */
  getWorktreeStatus: (worktree: WorktreeInfo) => WorktreeStatusInfo
  browser: BrowserQueries
  /** Absent in tests and hosts that never offer Simulator tabs. */
  simulator?: SimulatorQueries
  shell: ShellQueries
  messaging: MessagingQueries
  subscriptions: SubscriptionQueries
  /** Branch, PR, commits and uncommitted files of one worktree. */
  getWorktreeDetail: (worktreePath: string) => Promise<Record<string, unknown>>
  reviews: ReviewQueries
  /** Chat tabs of a worktree, most recently active first — the only tabs
   *  reviews and tab messages can be delivered to. */
  listChatTabs: (worktreePath: string) => ChatTabInfo[]
  /** Trim + 80-char clamp + dispatch. Matches the aliases:set IPC handler.
   * Empty-after-trim routes to clearAlias — never stores an empty alias. */
  setAlias: (worktreePath: string, alias: string) => void
  clearAlias: (worktreePath: string) => void
  /** Whether agents may name their own tab. Re-read per request so the
   * toggle takes effect without restarting the bridge. */
  getAgentTabNamingEnabled: () => boolean
  /** Whether agents may call request_review. Re-read per request. */
  getAgentReviewsEnabled: () => boolean
  /** Rename one tab in the pane tree. Returns false when the rename was
   *  refused — for `source: 'agent'`, that means the user had already
   *  named the tab themselves. */
  renameTab: (
    worktreePath: string,
    tabId: string,
    label: string,
    source: 'user' | 'agent'
  ) => boolean
  /** Rename the branch a worktree has checked out, then resync the worktree
   *  list so the sidebar picks the new name up. The directory keeps its
   *  original name — see `renameWorktreeBranch`. */
  renameBranch: (
    worktreePath: string,
    newBranch: string
  ) => Promise<
    | { ok: true; oldBranch: string; branch: string; renamed: boolean }
    | { ok: false; error: string }
  >
}

/** Same default the New Project screen starts on. */
const GITIGNORE_PRESETS: readonly GitignorePreset[] = ['macos', 'node', 'python', 'none']

const FULL_CONTROL_BROWSER_PATHS = new Set([
  '/browser/click',
  '/browser/type',
  '/browser/scroll',
  '/browser/cursor',
  // Arbitrary script with the tab's cookies and origin — at least as
  // powerful as click/type, so View Only must not reach it.
  '/browser/eval'
])

let serverInfo: { port: number; token: string } | null = null

export function getControlServerInfo(): { port: number; token: string } | null {
  return serverInfo
}

export function startControlServer(deps: ControlServerDeps): Promise<void> {
  return new Promise((resolve, reject) => {
    const token = randomBytes(32).toString('hex')

    const server = createServer((req, res) => {
      handleRequest(req, res, token, deps).catch((err) => {
        log('control', 'handler threw', err instanceof Error ? err.message : String(err))
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }))
        }
      })
    })

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        serverInfo = { port: addr.port, token }
        log('control', `listening on 127.0.0.1:${addr.port}`)
        resolve()
      } else {
        reject(new Error('failed to bind control server'))
      }
    })
    server.on('error', (err) => {
      log('control', 'server error', err.message)
    })
  })
}

function resolveScope(
  req: IncomingMessage,
  deps: ControlServerDeps
): { scope: CallerScope | null; terminalId: string } {
  const terminalId = String(req.headers['x-harness-terminal-id'] || '')
  if (!terminalId) return { scope: null, terminalId: '' }
  return { scope: deps.resolveCallerScope(terminalId), terminalId }
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  token: string,
  deps: ControlServerDeps
): Promise<void> {
  const auth = req.headers.authorization
  if (auth !== 'Bearer ' + token) {
    res.writeHead(401)
    res.end('unauthorized')
    return
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const path = url.pathname

  if (req.method === 'GET' && path === '/health') {
    return sendJson(res, 200, { ok: true })
  }

  // list_repos is workspace-wide for every caller — read-only metadata that
  // helps agents understand the overall harness state.
  if (req.method === 'GET' && path === '/repos') {
    return sendJson(res, 200, { repoRoots: deps.getRepoRoots() })
  }

  // add_repo / create_project are workspace-wide like create_worktree: a
  // chat asked to "make me an app" has to be able to stand up the repo the
  // rest of the work happens in. Paths must be absolute so nothing resolves
  // against the main process's cwd.
  if (req.method === 'POST' && path === '/repos') {
    const body = await readJson(req)
    const picked = typeof body.path === 'string' ? body.path.trim() : ''
    if (!picked) return sendJson(res, 400, { error: 'path is required' })
    if (!isAbsolute(picked)) {
      return sendJson(res, 400, { error: 'path must be absolute' })
    }
    const before = new Set(deps.getRepoRoots())
    const result = await deps.addRepo(picked)
    if (result.kind === 'added') {
      return sendJson(res, 200, {
        repoRoot: result.repoRoot,
        alreadyOpen: before.has(result.repoRoot)
      })
    }
    if (result.kind === 'walked-up') {
      return sendJson(res, 400, {
        error:
          `${result.picked} is not a repo root — it is inside the git repo at ` +
          `${result.resolved}. Pass that root if it's the repo you meant.`,
        resolved: result.resolved
      })
    }
    if (result.kind === 'not-a-repo') {
      return sendJson(res, 400, {
        error: `${result.picked} is not a git repository. Use create_project to start a new one.`
      })
    }
    return sendJson(res, 400, { error: 'repo was not added' })
  }

  if (req.method === 'POST' && path === '/projects') {
    const body = await readJson(req)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const nameError = validateProjectName(name)
    if (nameError) return sendJson(res, 400, { error: nameError })
    const parentDir = typeof body.parentDir === 'string' ? body.parentDir.trim() : ''
    if (!parentDir) return sendJson(res, 400, { error: 'parentDir is required' })
    if (!isAbsolute(parentDir)) {
      return sendJson(res, 400, { error: 'parentDir must be absolute' })
    }
    // createNewProject would mkdir -p the whole chain; for an agent a missing
    // parent is far more likely a typo than an intent.
    let parentIsDir = false
    try { parentIsDir = statSync(parentDir).isDirectory() } catch {}
    if (!parentIsDir) {
      return sendJson(res, 400, { error: `parentDir ${parentDir} does not exist or is not a directory` })
    }
    if (body.includeReadme !== undefined && typeof body.includeReadme !== 'boolean') {
      return sendJson(res, 400, { error: 'includeReadme must be a boolean' })
    }
    const gitignorePreset = (
      body.gitignorePreset === undefined ? 'macos' : body.gitignorePreset
    ) as GitignorePreset
    if (!GITIGNORE_PRESETS.includes(gitignorePreset)) {
      return sendJson(res, 400, {
        error: `gitignorePreset must be one of ${GITIGNORE_PRESETS.join(', ')}`
      })
    }
    const result = await deps.createProject({
      parentDir,
      name,
      includeReadme: body.includeReadme !== false,
      gitignorePreset
    })
    if ('error' in result) {
      if (result.code === 'exists') {
        return sendJson(res, 409, { error: `${join(parentDir, name)} already exists` })
      }
      return sendJson(res, result.code === 'invalid' ? 400 : 500, { error: result.error })
    }
    return sendJson(res, 200, { repoRoot: result.path })
  }

  // Worktree management tools are workspace-wide for every caller — a
  // feature-worktree session might spin off a new worktree for a related
  // idea, and listing siblings across repos is useful context. Runtime
  // tools (browser, future dev-servers) are the ones that need per-worktree
  // scoping, since those resources physically live inside a single worktree.
  if (req.method === 'GET' && path === '/worktrees') {
    const repoRoot = url.searchParams.get('repoRoot')
    const roots = repoRoot ? [repoRoot] : deps.getRepoRoots()
    const all: Array<WorktreeInfo & WorktreeStatusInfo> = []
    for (const r of roots) {
      try {
        for (const wt of await listWorktrees(r)) {
          all.push({ ...wt, ...deps.getWorktreeStatus(wt) })
        }
      } catch (e) {
        log('control', `list worktrees failed for ${r}`, e instanceof Error ? e.message : e)
      }
    }
    return sendJson(res, 200, all)
  }

  if (req.method === 'POST' && path === '/worktrees') {
    const body = await readJson(req)
    let repoRoot = typeof body.repoRoot === 'string' ? body.repoRoot : undefined
    if (!repoRoot) {
      // Prefer the caller's repo when we can infer it — a feature-worktree
      // agent "make a sibling worktree for idea X" reads most naturally
      // without having to pass repoRoot.
      const { scope } = resolveScope(req, deps)
      if (scope) {
        repoRoot = scope.repoRoot
      } else {
        const roots = deps.getRepoRoots()
        if (roots.length === 1) {
          repoRoot = roots[0]
        } else if (roots.length === 0) {
          return sendJson(res, 400, { error: 'no repos open in Ness' })
        } else {
          return sendJson(res, 400, {
            error: 'repoRoot required when multiple repos are open',
            repoRoots: roots
          })
        }
      }
    }

    const rawPrNumber = body.prNumber
    let prNumber: number | undefined
    if (rawPrNumber !== undefined && rawPrNumber !== null && rawPrNumber !== '') {
      const n = typeof rawPrNumber === 'number' ? rawPrNumber : Number(rawPrNumber)
      if (!Number.isInteger(n) || n <= 0) {
        return sendJson(res, 400, { error: 'prNumber must be a positive integer' })
      }
      prNumber = n
    }

    const branchName = String(body.branchName || '').trim()
    const rawInitialPrompt =
      typeof body.initialPrompt === 'string' ? body.initialPrompt : undefined
    const aliasInput = typeof body.alias === 'string' ? body.alias : undefined

    // Every prompt arriving here was written by an agent, so it gets the same
    // sentinel a worktree-to-worktree message does. Creation from the Ness
    // UI goes through IPC, not this route, and stays unwrapped — that one
    // really was typed by the human.
    const { scope: kickoffSender, terminalId: kickoffTerminal } = resolveScope(req, deps)
    // A Chat tab that creates a worktree follows it implicitly (see
    // shared/subscribers.ts), so the new agent is told who's listening.
    const creator =
      kickoffSender &&
      deps.messaging.isEnabled() &&
      deps.listChatTabs(kickoffSender.worktreePath).some((t) => t.id === kickoffTerminal)
        ? { worktreePath: kickoffSender.worktreePath, tabId: kickoffTerminal }
        : null
    const creatorName = kickoffSender ? deps.messaging.describe(kickoffSender.worktreePath) : undefined
    const kickoffBody =
      rawInitialPrompt && creator
        ? `${rawInitialPrompt}\n\n${followedByCreatorNote(creatorName ?? 'the agent that created it')}`
        : rawInitialPrompt
    const initialPrompt = kickoffBody
      ? wrapAutomatedMessage('worktree-kickoff', kickoffBody, { from: creatorName })
      : kickoffBody

    const rawAgent = typeof body.agentKind === 'string' ? body.agentKind.trim().toLowerCase() : ''
    let agentKind: AgentKind | undefined
    if (rawAgent) {
      if (rawAgent !== 'claude' && rawAgent !== 'codex' && rawAgent !== 'cursor') {
        return sendJson(res, 400, { error: 'agentKind must be "claude", "codex", or "cursor"' })
      }
      agentKind = rawAgent
    }
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined
    const baseBranch = typeof body.baseBranch === 'string' ? body.baseBranch : undefined

    // Forking is always self-scoped: the caller's own conversation, resolved
    // from its terminal id. Asking an agent to name a session id doesn't work
    // — it can't reliably observe its own, and a cross-worktree lookup would
    // need a session→worktree index for a use case nobody has asked for.
    let forkSource: { sessionId: string; worktreePath: string } | undefined
    if (body.forkConversation === true) {
      if (!deps.getConversationForkEnabled()) {
        return sendJson(res, 400, {
          error:
            'conversation forking is disabled in Ness settings. Retry without forkConversation and describe the task in initialPrompt instead.'
        })
      }
      if (agentKind !== undefined && !supportsConversationFork(agentKind)) {
        return sendJson(res, 400, {
          error: `forkConversation is not supported for ${agentDisplayName(agentKind)} worktrees. Retry without forkConversation and describe the task in initialPrompt instead.`
        })
      }
      if (prNumber !== undefined) {
        return sendJson(res, 400, {
          error:
            'forkConversation cannot be combined with prNumber — a PR review worktree starts from the PR author\'s work, not from your conversation'
        })
      }
      const { scope, terminalId } = resolveScope(req, deps)
      const sourceKind = scope ? deps.forkableConversationKind(terminalId, scope.worktreePath) : null
      if (!scope || !sourceKind) {
        return sendJson(res, 400, {
          error:
            'forkConversation is only available from a Ness Chat tab that already has conversation history. Retry without forkConversation and describe the task in initialPrompt instead.'
        })
      }
      if (agentKind !== undefined && agentKind !== sourceKind) {
        return sendJson(res, 400, {
          error: `forkConversation continues your own ${agentDisplayName(sourceKind)} conversation, so the new worktree must run ${agentDisplayName(sourceKind)} too. Omit agentKind, or retry without forkConversation.`
        })
      }
      forkSource = { sessionId: terminalId, worktreePath: scope.worktreePath }
      // Pin rather than leave undefined: an omitted agentKind falls back to
      // the user's default agent, which might not be the one that owns
      // the conversation.
      agentKind = sourceKind
    }

    if (prNumber !== undefined) {
      if (branchName) {
        log('control', `prNumber=${prNumber} provided — ignoring branchName=${branchName}`)
      }
      // No explicit prompt → fall back to the configured review-prompt default,
      // which the human wrote in Settings and so stays unwrapped. Empty-string
      // prompts ('') are honored as "no prompt" so callers can opt out
      // explicitly.
      const promptForPR =
        rawInitialPrompt === undefined ? deps.getPrReviewPrompt() : initialPrompt
      const result = await deps.runPendingPRWorktree({
        id: randomUUID(),
        repoRoot,
        prNumber,
        initialPrompt: promptForPR || undefined,
        agentKind,
        model
      })
      if (!result.ok) {
        const status = /couldn't fetch pr|not found|404/i.test(result.error) ? 422 : 502
        return sendJson(res, status, { error: result.error })
      }
      if (aliasInput !== undefined) {
        deps.setAlias(result.path, aliasInput)
      }
      if (creator) deps.subscriptions.recordOrigin(result.path, creator)
      return sendJson(res, 200, { path: result.path, branch: result.branch })
    }

    if (!branchName) {
      return sendJson(res, 400, { error: 'branchName or prNumber required' })
    }
    const wtDir = defaultWorktreeDir(repoRoot)
    const mode = deps.getWorktreeBase()
    const created = await addWorktree(repoRoot, wtDir, branchName, {
      baseBranch,
      fetchRemote: !baseBranch && mode === 'remote'
    })
    // runWorktreeSetup runs its synchronous symlink step before the first
    // await, so the broadcast below can fire immediately and the Claude tab
    // spawned by ensureInitialized still sees shared settings.
    deps.runWorktreeSetup({ repoRoot, worktreePath: created.path, branch: created.branch })
      .catch((err) => log('control', `setup script failed: ${err instanceof Error ? err.message : String(err)}`))
    if (aliasInput !== undefined) {
      deps.setAlias(created.path, aliasInput)
    }
    if (creator) deps.subscriptions.recordOrigin(created.path, creator)
    deps.broadcast('worktrees:externalCreate', {
      repoRoot,
      worktree: created,
      initialPrompt,
      agentKind,
      model,
      forkSource,
      baseRef: baseBranch
    })
    return sendJson(res, 200, created)
  }

  // rename_worktree — the git-level counterpart to /aliases. Renames the
  // branch and/or sets the display alias in one call, because the auto-naming
  // flow (a worktree created from just a kickoff prompt) always wants both.
  if (req.method === 'POST' && path === '/worktrees/rename') {
    const body = await readJson(req)
    let worktreePath =
      typeof body.worktreePath === 'string' ? body.worktreePath.trim() : ''
    if (!worktreePath) {
      const { scope } = resolveScope(req, deps)
      if (scope) worktreePath = scope.worktreePath
    }
    if (!worktreePath) {
      return sendJson(res, 400, {
        error: 'worktreePath required when caller is not scoped to a worktree'
      })
    }

    const requestedBranch =
      typeof body.branchName === 'string' ? body.branchName.trim() : ''
    const aliasInput = typeof body.alias === 'string' ? body.alias : undefined
    if (!requestedBranch && aliasInput === undefined) {
      return sendJson(res, 400, { error: 'branchName or alias required' })
    }

    let branch: string | undefined
    let oldBranch: string | undefined
    let renamed = false
    if (requestedBranch) {
      // Reject rather than silently sanitize: an agent that asked for
      // `fix/the thing` should learn what it actually gets, not discover a
      // differently-named branch three commits later.
      if (
        sanitizeBranchInput(requestedBranch) !== requestedBranch ||
        !isValidBranchName(requestedBranch)
      ) {
        return sendJson(res, 400, {
          error: `"${requestedBranch}" is not a valid git branch name — use kebab-case with no spaces (slashes are fine)`
        })
      }
      const result = await deps.renameBranch(worktreePath, requestedBranch)
      if (!result.ok) return sendJson(res, 409, { error: result.error })
      branch = result.branch
      oldBranch = result.oldBranch
      renamed = result.renamed
    }

    let alias: string | undefined
    if (aliasInput !== undefined) {
      deps.setAlias(worktreePath, aliasInput)
      alias = normalizeAlias(aliasInput) ?? ''
    }
    return sendJson(res, 200, { worktreePath, branch, oldBranch, renamed, alias })
  }

  if ((req.method === 'POST' || req.method === 'DELETE') && path === '/aliases') {
    const body = await readJson(req)
    let worktreePath =
      typeof body.worktreePath === 'string' ? body.worktreePath : undefined
    if (!worktreePath) {
      // Default to caller's current worktree — matches how create_worktree
      // resolves repoRoot from scope, so an agent inside a worktree can
      // alias itself without knowing its own absolute path.
      const { scope } = resolveScope(req, deps)
      if (scope) worktreePath = scope.worktreePath
    }
    if (!worktreePath) {
      return sendJson(res, 400, {
        error: 'worktreePath required when caller is not scoped to a worktree'
      })
    }
    if (req.method === 'DELETE') {
      deps.clearAlias(worktreePath)
      return sendJson(res, 200, { worktreePath, cleared: true })
    }
    const submitted = typeof body.alias === 'string' ? body.alias : ''
    const stored = normalizeAlias(submitted)
    deps.setAlias(worktreePath, submitted)
    // Surface silent clamping so the agent can decide whether to re-prompt
    // the user. `clamped: true` when the caller's input differed from what
    // actually got stored (whitespace normalization or length cap).
    const clamped = submitted !== (stored ?? '')
    return sendJson(res, 200, {
      worktreePath,
      alias: stored ?? '',
      cleared: stored === null,
      clamped
    })
  }

  // set_tab_name — an agent naming its OWN tab. Deliberately takes no
  // tabId or worktreePath: the caller's scope IS the target, so there's
  // no way to rename someone else's tab. A name the user typed wins
  // permanently, which the reducer enforces and this reports back.
  if (req.method === 'POST' && path === '/tab-name') {
    if (!deps.getAgentTabNamingEnabled()) {
      return sendJson(res, 403, {
        error:
          'agent tab naming is disabled in Ness settings (Settings → Agents → General → Agent tab naming)'
      })
    }
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, {
        error: 'caller terminal is not associated with a worktree'
      })
    }
    const body = await readJson(req)
    const submitted = typeof body.name === 'string' ? body.name : ''
    const stored = normalizeTabLabel(submitted)
    if (!stored) {
      return sendJson(res, 400, { error: 'name required' })
    }
    const applied = deps.renameTab(scope.worktreePath, scope.terminalId, stored, 'agent')
    return sendJson(res, 200, {
      name: stored,
      applied,
      clamped: applied && submitted.trim() !== stored,
      ...(applied ? {} : { reason: 'user-set' })
    })
  }

  if (path.startsWith('/simulator/')) {
    return handleSimulatorRoute(req, res, url, path, deps)
  }

  // Browser MCP endpoints. Every call is scoped to the caller's worktree
  // regardless of whether the caller is main or a feature worktree —
  // runtime things (tabs, dev servers) live physically inside one worktree
  // and shouldn't be reachable across boundaries.
  if (path.startsWith('/browser/')) {
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, {
        error: 'caller terminal is not associated with a worktree'
      })
    }
    const perms = deps.getBrowserPerms()
    if (!perms.enabled) {
      return sendJson(res, 403, {
        error: 'browser tools are disabled in Ness settings'
      })
    }
    if (perms.mode === 'view' && FULL_CONTROL_BROWSER_PATHS.has(path)) {
      return sendJson(res, 403, {
        error:
          'browser tools are set to View Only in Ness settings — click/type/scroll/cursor/eval are unavailable'
      })
    }
    const callerWorktree = scope.worktreePath

    const assertSameWorktree = (tabId: string): string | null => {
      const wt = deps.browser.getTabWorktree(tabId)
      if (!wt) return 'tab not found'
      if (wt !== callerWorktree) {
        return (
          `cross-worktree access denied: this session is scoped to worktree ${callerWorktree}. ` +
          `Use list_browser_tabs() to see accessible tabs.`
        )
      }
      return null
    }

    if (req.method === 'GET' && path === '/browser/tabs') {
      return sendJson(res, 200, {
        tabs: deps.browser.listTabsForWorktree(callerWorktree)
      })
    }
    if (req.method === 'POST' && path === '/browser/tabs') {
      const body = await readJson(req)
      const url = typeof body.url === 'string' ? body.url : ''
      const created = deps.browser.createTab(callerWorktree, url)
      return sendJson(res, 200, created)
    }

    // Write endpoints read tabId from the JSON body; read endpoints take it
    // as a query param so they can stay GET.
    const body = req.method === 'POST' ? await readJson(req) : {}
    const tabId = String(
      (body.tabId as string | undefined) ?? url.searchParams.get('tabId') ?? ''
    )
    if (!tabId) {
      return sendJson(res, 400, { error: 'tabId required' })
    }
    const bad = assertSameWorktree(tabId)
    if (bad) return sendJson(res, 403, { error: bad })

    if (req.method === 'GET' && path === '/browser/url') {
      return sendJson(res, 200, { url: deps.browser.getTabUrl(tabId) })
    }
    if (req.method === 'GET' && path === '/browser/console') {
      return sendJson(res, 200, { logs: deps.browser.getTabConsoleLogs(tabId) })
    }
    if (req.method === 'GET' && path === '/browser/screenshot') {
      const fmtParam = url.searchParams.get('format')
      const format: 'jpeg' | 'png' = fmtParam === 'png' ? 'png' : 'jpeg'
      const qParam = url.searchParams.get('quality')
      const quality = qParam ? parseInt(qParam, 10) : undefined
      const result = await deps.browser.screenshotTab(tabId, { format, quality })
      // An empty image used to come back as HTTP 200 with `data: ''`, which
      // the bridge reported as a bare "screenshot failed" and nothing logged.
      if (!result?.data) {
        return sendJson(res, 500, {
          error: result?.error ?? 'capture failed: tab is no longer available'
        })
      }
      const mimeType = result.format === 'png' ? 'image/png' : 'image/jpeg'
      // Spill the capture to disk and hand the path back, so the agent can
      // embed the screenshot in its reply (`![](path)`) to show the user
      // what it just verified. The write is content-hash keyed, so this is
      // the same file the chat transcript's tool-result extractor derives
      // from the image block — one copy, not two.
      let path: string | undefined
      try {
        path = writeResultImage(result.data, mimeType)
      } catch (err) {
        log('browser', `screenshot spill-to-disk failed: ${String(err)}`)
      }
      return sendJson(res, 200, {
        data: result.data,
        format: result.format,
        mimeType,
        path,
        // Kept for older MCP bridge versions. New bridges read `data`+`format`.
        pngBase64: result.format === 'png' ? result.data : undefined
      })
    }
    if (req.method === 'GET' && path === '/browser/dom') {
      const dom = await deps.browser.getTabDom(tabId)
      return sendJson(res, dom != null ? 200 : 500, {
        html: dom,
        error: dom != null ? undefined : 'dom read failed'
      })
    }
    if (req.method === 'GET' && path === '/browser/clickables') {
      const data = await deps.browser.getTabClickables(tabId)
      return sendJson(res, data != null ? 200 : 500, {
        snapshot: data,
        error: data != null ? undefined : 'clickables read failed'
      })
    }
    if (req.method === 'POST' && path === '/browser/eval') {
      const code = typeof body.expression === 'string' ? body.expression : ''
      if (!code.trim()) return sendJson(res, 400, { error: 'expression required' })
      try {
        const result = await deps.browser.evalTab(tabId, code, {
          awaitPromise: body.awaitPromise !== false,
          timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined
        })
        if (!result) {
          return sendJson(res, 500, { error: 'eval failed: tab is no longer available' })
        }
        // A throw inside the page is the agent's answer, not a server fault.
        return sendJson(res, 200, result)
      } catch (err) {
        return sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }
    if (req.method === 'POST' && path === '/browser/navigate') {
      const nextUrl = String(body.url || '').trim()
      if (!nextUrl) return sendJson(res, 400, { error: 'url required' })
      deps.browser.navigateTab(tabId, nextUrl)
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/back') {
      deps.browser.backTab(tabId)
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/forward') {
      deps.browser.forwardTab(tabId)
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/reload') {
      deps.browser.reloadTab(tabId)
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/viewport') {
      // `viewport: null` (or omitted) clears the emulation and goes back to
      // rendering at the pane's size.
      const reload = body.reload === true
      if (body.viewport == null) {
        await deps.browser.setTabViewport(tabId, null, { reload })
        return sendJson(res, 200, { ok: true, viewport: null })
      }
      const parsed = normalizeViewport(body.viewport)
      if (!parsed.viewport) {
        return sendJson(res, 400, { error: parsed.error ?? 'invalid viewport' })
      }
      try {
        await deps.browser.setTabViewport(tabId, parsed.viewport, { reload })
      } catch (err) {
        return sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err)
        })
      }
      return sendJson(res, 200, { ok: true, viewport: parsed.viewport })
    }
    if (req.method === 'POST' && path === '/browser/click') {
      const x = Number(body.x)
      const y = Number(body.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return sendJson(res, 400, { error: 'x and y (numbers) required' })
      }
      const button = body.button === 'right' || body.button === 'middle' ? body.button : 'left'
      const rawCount = Number(body.clickCount)
      const clickCount = Number.isFinite(rawCount)
        ? Math.max(1, Math.min(3, Math.floor(rawCount)))
        : 1
      deps.browser.clickTab(tabId, x, y, { button, clickCount })
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/type') {
      const text = typeof body.text === 'string' ? body.text : ''
      const key = typeof body.key === 'string' ? body.key : undefined
      if (!text && !key) {
        return sendJson(res, 400, { error: 'text or key required' })
      }
      deps.browser.typeTab(tabId, text, key)
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/scroll') {
      const dx = Number(body.deltaX) || 0
      const dy = Number(body.deltaY) || 0
      await deps.browser.scrollTab(tabId, dx, dy)
      return sendJson(res, 200, { ok: true })
    }
    if (req.method === 'POST' && path === '/browser/cursor') {
      const x = Number(body.x)
      const y = Number(body.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return sendJson(res, 400, { error: 'x and y (numbers) required' })
      }
      await deps.browser.showCursor(tabId, x, y)
      return sendJson(res, 200, { ok: true })
    }

    res.writeHead(404)
    res.end('browser endpoint not found')
    return
  }

  // Shell MCP endpoints. Same worktree-scoping model as /browser/*: agents
  // can spawn shells, read their output, and kill them, but only within
  // their own worktree. Reading another worktree's logs is explicitly
  // denied.
  if (path.startsWith('/shells')) {
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, {
        error: 'caller terminal is not associated with a worktree'
      })
    }
    const callerWorktree = scope.worktreePath

    const assertSameWorktree = (shellId: string): string | null => {
      const wt = deps.shell.getShellWorktree(shellId)
      if (!wt) return 'shell not found'
      if (wt !== callerWorktree) {
        return (
          `cross-worktree access denied: this session is scoped to worktree ${callerWorktree}. ` +
          `Use list_shells() to see accessible shells.`
        )
      }
      return null
    }

    if (req.method === 'GET' && path === '/shells') {
      return sendJson(res, 200, {
        shells: deps.shell.listShellsForWorktree(callerWorktree)
      })
    }
    if (req.method === 'POST' && path === '/shells') {
      const body = await readJson(req)
      const command = typeof body.command === 'string' ? body.command.trim() : ''
      const cwd = typeof body.cwd === 'string' ? body.cwd.trim() : ''
      const label = typeof body.label === 'string' ? body.label.trim() : ''
      const created = deps.shell.createShell(callerWorktree, {
        command: command || undefined,
        cwd: cwd || undefined,
        label: label || undefined
      })
      return sendJson(res, 200, created)
    }

    // Remaining routes take a shell_id from body (POST) or query (GET).
    const body = req.method === 'POST' ? await readJson(req) : {}
    const shellId = String(
      (body.shellId as string | undefined) ?? url.searchParams.get('shellId') ?? ''
    )
    if (!shellId) {
      return sendJson(res, 400, { error: 'shellId required' })
    }
    const bad = assertSameWorktree(shellId)
    if (bad) return sendJson(res, 403, { error: bad })

    if (req.method === 'GET' && path === '/shells/output') {
      const linesParam = url.searchParams.get('lines')
      const lines = linesParam
        ? Math.max(1, Math.min(5000, parseInt(linesParam, 10) || 200))
        : 200
      const match = url.searchParams.get('match') || undefined
      const contextParam = url.searchParams.get('context')
      const context = contextParam
        ? Math.max(0, Math.min(20, parseInt(contextParam, 10) || 0))
        : 0
      const result = deps.shell.readShellOutput(shellId, { lines, match, context })
      if (result.error) return sendJson(res, 400, { error: result.error })
      return sendJson(res, 200, result)
    }
    if (req.method === 'POST' && path === '/shells/kill') {
      deps.shell.killShell(shellId)
      return sendJson(res, 200, { ok: true })
    }

    res.writeHead(404)
    res.end('shell endpoint not found')
    return
  }

  // Chat tabs in a worktree — the ids send_message's `tab` and
  // submit_review's `tab` take. Defaults to the caller's own worktree.
  if (req.method === 'GET' && path === '/tabs') {
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, { error: 'caller terminal is not associated with a worktree' })
    }
    const query = url.searchParams.get('worktree')?.trim()
    let worktreePath = scope.worktreePath
    if (query) {
      const resolved = deps.messaging.resolveTarget(query)
      if ('error' in resolved) return sendJson(res, 404, { error: resolved.error })
      worktreePath = resolved.path
    }
    const tabs = deps.listChatTabs(worktreePath).map((t) => ({
      ...t,
      ...(t.id === terminalId ? { self: true } : {})
    }))
    return sendJson(res, 200, { worktreePath, tabs })
  }

  // Review viewer tools. Scoped to the caller's own worktree: the reviewer
  // works in the same checkout as the author, and a comment's author is
  // always the calling tab — never something the body can claim.
  if (path.startsWith('/reviews/')) {
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, { error: 'caller terminal is not associated with a worktree' })
    }
    const wt = scope.worktreePath

    if (req.method === 'GET' && path === '/reviews/comments') {
      const rawStatus = url.searchParams.get('status') || undefined
      if (
        rawStatus !== undefined &&
        rawStatus !== 'open' &&
        rawStatus !== 'resolved' &&
        rawStatus !== 'outdated'
      ) {
        return sendJson(res, 400, { error: 'status must be "open", "resolved", or "outdated"' })
      }
      const file = url.searchParams.get('file')?.trim() || undefined
      const comments = await deps.reviews.list(wt, { status: rawStatus, file })
      return sendJson(res, 200, {
        comments: comments.map((c) => toAgentComment(c, terminalId))
      })
    }

    const body = req.method === 'POST' ? await readJson(req) : {}

    if (req.method === 'POST' && path === '/reviews/comments') {
      const file = typeof body.file === 'string' ? body.file.trim().replace(/^\.\//, '') : ''
      const line = typeof body.line === 'number' ? body.line : Number(body.line)
      const side = body.side === undefined || body.side === null ? 'new' : body.side
      const text = typeof body.body === 'string' ? body.body : ''
      if (!file) return sendJson(res, 400, { error: 'file required' })
      if (!Number.isInteger(line) || line < 1) {
        return sendJson(res, 400, { error: 'line must be a positive integer' })
      }
      if (side !== 'new' && side !== 'old') {
        return sendJson(res, 400, { error: 'side must be "new" or "old"' })
      }
      if (!text.trim()) return sendJson(res, 400, { error: 'body required' })
      const result = await deps.reviews.addComment(wt, terminalId, {
        filePath: file,
        line,
        side,
        body: text
      })
      if ('error' in result) return sendJson(res, 422, { error: result.error })
      return sendJson(res, 200, { comment: toAgentComment(result, terminalId) })
    }

    if (req.method === 'POST' && path === '/reviews/replies') {
      const commentId = typeof body.commentId === 'string' ? body.commentId : ''
      const text = typeof body.body === 'string' ? body.body : ''
      if (!commentId) return sendJson(res, 400, { error: 'commentId required' })
      if (!text.trim()) return sendJson(res, 400, { error: 'body required' })
      const result = deps.reviews.reply(wt, terminalId, commentId, text)
      if ('error' in result) return sendJson(res, 404, { error: result.error })
      return sendJson(res, 200, { comment: toAgentComment(result.comment, terminalId) })
    }

    if (req.method === 'POST' && path === '/reviews/resolve') {
      const commentId = typeof body.commentId === 'string' ? body.commentId : ''
      if (!commentId) return sendJson(res, 400, { error: 'commentId required' })
      const resolved = body.resolved !== false
      const result = deps.reviews.setResolved(wt, terminalId, commentId, resolved)
      if ('error' in result) return sendJson(res, 404, { error: result.error })
      return sendJson(res, 200, { comment: toAgentComment(result.comment, terminalId) })
    }

    if (req.method === 'POST' && path === '/reviews/request') {
      if (!deps.getAgentReviewsEnabled()) {
        return sendJson(res, 403, {
          error: 'agent reviews are disabled in Ness settings (Settings → Agent tools → Agent reviews)'
        })
      }
      const context = typeof body.context === 'string' ? body.context.trim() : ''
      if (!context) return sendJson(res, 400, { error: 'context required' })
      const result = deps.reviews.request(wt, terminalId, context)
      if (!result.ok) return sendJson(res, 409, { error: result.error })
      return sendJson(res, 200, {
        reviewerTabId: result.reviewerTabId,
        reused: result.reused
      })
    }

    if (req.method === 'POST' && path === '/reviews/submit') {
      const verdict = body.verdict
      if (verdict !== 'approve' && verdict !== 'changes-requested' && verdict !== 'comment') {
        return sendJson(res, 400, {
          error: 'verdict must be "approve", "changes-requested", or "comment"'
        })
      }
      const summary = typeof body.summary === 'string' ? body.summary : ''
      const briefing = typeof body.briefing === 'string' ? body.briefing : undefined
      const tab = typeof body.tab === 'string' && body.tab.trim() ? body.tab.trim() : undefined
      const result = await deps.reviews.submit(wt, terminalId, {
        verdict,
        summary,
        briefing,
        targetTabId: tab
      })
      if ('error' in result) return sendJson(res, 400, { error: result.error })
      const { submission, delivery } = result
      return sendJson(res, 200, {
        id: submission.id,
        verdict: submission.verdict,
        commentCount: submission.commentIds.length,
        state: submission.state,
        targetTabId: submission.targetTabId ?? null,
        delivery
      })
    }

    res.writeHead(404)
    res.end('review endpoint not found')
    return
  }

  // send_message — deliver a message into another worktree's agent chat.
  // Unlike the browser/shell tools this deliberately crosses the worktree
  // boundary; that's the entire feature. What does NOT cross is sender
  // identity: `from` comes from the caller's resolved scope, never from the
  // body, so an agent can't claim to be someone else.
  if (req.method === 'POST' && path === '/messages') {
    if (!deps.messaging.isEnabled()) {
      return sendJson(res, 403, {
        error:
          'worktree messaging is disabled in Ness settings (Settings → Agent tools → Worktree messaging)'
      })
    }
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, {
        error: 'caller terminal is not associated with a worktree'
      })
    }
    const body = await readJson(req)
    let target = typeof body.worktree === 'string' ? body.worktree.trim() : ''
    let tab = typeof body.tab === 'string' ? body.tab.trim() : ''
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!target && !tab) return sendJson(res, 400, { error: 'worktree or tab required' })
    if (!message) return sendJson(res, 400, { error: 'message required' })

    // A composer chat mention names worktree and tab at once. Agents put it
    // in whichever field seems closest, so accept it in either — and one
    // in `tab` wins over whatever `worktree` says, since it is the more
    // specific of the two.
    const chatToken = [tab, target].find((v) => parseChatMention(v) !== null)
    let targetPath = scope.worktreePath
    if (chatToken) {
      const resolved = deps.messaging.resolveChat(chatToken)
      if ('error' in resolved) return sendJson(res, 404, { error: resolved.error })
      // A plain `tab` id alongside a token in `worktree` is a second,
      // explicit recipient. Delivering to either one would mean ignoring
      // something the caller asked for.
      if (tab && tab !== chatToken && tab !== resolved.tabId) {
        return sendJson(res, 400, {
          error: `\`tab\` "${tab}" disagrees with the chat mention "${chatToken}" — pass only one of them`
        })
      }
      targetPath = resolved.path
      tab = resolved.tabId
      target = ''
    }

    // A tab id names exactly one recipient, so with `tab` set the worktree
    // defaults to the caller's own and only messaging yourself is refused.
    if (target) {
      const resolved = deps.messaging.resolveTarget(target)
      if ('error' in resolved) return sendJson(res, 404, { error: resolved.error })
      targetPath = resolved.path
    }
    if (!tab && targetPath === scope.worktreePath) {
      return sendJson(res, 400, {
        error: 'cannot send a message to your own worktree — pass `tab` to reach another tab in it'
      })
    }
    if (tab === terminalId) {
      return sendJson(res, 400, { error: 'cannot send a message to your own tab' })
    }
    if (tab && !deps.listChatTabs(targetPath).some((t) => t.id === tab)) {
      return sendJson(res, 404, {
        error: `no Chat tab "${tab}" in ${targetPath} — only Chat tabs can receive messages; call list_tabs to see them`
      })
    }

    const worktreeName = deps.messaging.describe(scope.worktreePath)
    const senderTab = deps.listChatTabs(scope.worktreePath).find((t) => t.id === terminalId)
    const from = tab && senderTab ? `${worktreeName} · ${senderTab.label}` : worktreeName
    const wrapped = wrapAutomatedMessage('worktree-message', message, { from })

    if (tab) {
      const result = deps.messaging.sendToTab(targetPath, tab, wrapped)
      if (!result.ok) {
        return sendJson(res, 409, {
          error: `${describeTabDeliveryFailure(result.reason)} — the message was not sent`
        })
      }
      log('control', `message ${terminalId} -> ${targetPath}#${tab} (woke=${result.woke})`)
      return sendJson(res, 200, {
        delivered: true,
        worktreePath: targetPath,
        tab,
        from,
        woke: result.woke
      })
    }

    const result = deps.messaging.send(targetPath, wrapped)
    if (!result.ok) {
      // Nothing is queued for later — say so plainly so the caller can decide
      // whether to retry, open a chat tab, or just tell the user.
      const error =
        result.reason === 'no-chat-tab'
          ? `worktree ${targetPath} has no agent chat tab to deliver to — the message was not sent`
          : `failed to wake the agent chat in ${targetPath} — the message was not sent`
      return sendJson(res, 409, { error })
    }
    log('control', `message ${scope.worktreePath} -> ${targetPath} (woke=${result.woke})`)
    return sendJson(res, 200, {
      delivered: true,
      worktreePath: targetPath,
      from,
      woke: result.woke
    })
  }

  // get_worktree_status — read-only, workspace-wide like list_worktrees.
  if (req.method === 'GET' && path === '/worktree-status') {
    const query = url.searchParams.get('worktree')?.trim()
    let worktreePath: string | undefined
    if (query) {
      const resolved = deps.messaging.resolveTarget(query)
      if ('error' in resolved) return sendJson(res, 404, { error: resolved.error })
      worktreePath = resolved.path
    } else {
      worktreePath = resolveScope(req, deps).scope?.worktreePath
    }
    if (!worktreePath) {
      return sendJson(res, 400, { error: 'worktree required when caller is not scoped to a worktree' })
    }
    return sendJson(res, 200, await deps.getWorktreeDetail(worktreePath))
  }

  // Subscriptions + progress reports. Gated with send_message, since both
  // put messages into another agent's chat.
  if (path === '/subscriptions' || path === '/progress') {
    if (!deps.messaging.isEnabled()) {
      return sendJson(res, 403, {
        error:
          'worktree messaging is disabled in Ness settings (Settings → Agent tools → Worktree messaging)'
      })
    }
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    if (!scope) {
      return sendJson(res, 404, { error: 'caller terminal is not associated with a worktree' })
    }
    const caller = { worktreePath: scope.worktreePath, tabId: terminalId }

    if (req.method === 'GET' && path === '/subscriptions') {
      const { following, followers } = deps.subscriptions.list(caller)
      const view = (s: Subscriber, side: 'target' | 'subscriber'): Record<string, unknown> => ({
        worktree: deps.messaging.describe(side === 'target' ? s.targetPath : s.subscriberPath),
        worktreePath: side === 'target' ? s.targetPath : s.subscriberPath,
        ...(side === 'subscriber' ? { tab: s.subscriberTabId } : {}),
        kind: s.kind,
        ...(s.reason ? { reason: s.reason } : {}),
        mode: s.mode,
        ...(s.note ? { note: s.note } : {}),
        since: s.since
      })
      return sendJson(res, 200, {
        following: following.map((s) => view(s, 'target')),
        followers: followers.map((s) => view(s, 'subscriber'))
      })
    }

    const body = await readJson(req)

    if (req.method === 'POST' && path === '/progress') {
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      if (!message) return sendJson(res, 400, { error: 'message required' })
      const result = deps.subscriptions.reportProgress(caller, message, body.urgent === true)
      log(
        'control',
        `progress ${scope.worktreePath} -> delivered=${result.delivered.length} failed=${result.failed.length}`
      )
      return sendJson(res, 200, result)
    }

    const target = typeof body.worktree === 'string' ? body.worktree.trim() : ''
    if (!target) return sendJson(res, 400, { error: 'worktree required' })
    const resolved = deps.messaging.resolveTarget(target)
    if ('error' in resolved) return sendJson(res, 404, { error: resolved.error })
    if (resolved.path === scope.worktreePath) {
      return sendJson(res, 400, { error: 'cannot subscribe to your own worktree' })
    }

    if (req.method === 'POST') {
      // Updates have to land in the caller's chat, and only Chat tabs can
      // receive them.
      if (!deps.listChatTabs(scope.worktreePath).some((t) => t.id === terminalId)) {
        return sendJson(res, 400, {
          error: 'only a Chat tab can subscribe — terminal tabs cannot receive updates'
        })
      }
      const rawMode = body.mode
      if (rawMode !== undefined && rawMode !== 'interrupt' && rawMode !== 'silent') {
        return sendJson(res, 400, { error: 'mode must be "interrupt" or "silent"' })
      }
      const note = typeof body.note === 'string' ? body.note : undefined
      const result = deps.subscriptions.subscribe(caller, resolved.path, {
        note,
        mode: rawMode
      })
      return sendJson(res, 200, {
        worktreePath: resolved.path,
        worktree: deps.messaging.describe(resolved.path),
        ...result
      })
    }

    if (req.method === 'DELETE') {
      const outcome = deps.subscriptions.unsubscribe(terminalId, resolved.path)
      if (outcome === 'not-subscribed') {
        return sendJson(res, 404, { error: `you are not subscribed to ${target}` })
      }
      if (outcome === 'implicit') {
        return sendJson(res, 409, {
          error:
            'that subscription is implicit — Ness derives it because you created this worktree, and it lasts as long as the worktree does. To get its updates quietly instead, call subscribe_to_worktree with mode "silent".'
        })
      }
      return sendJson(res, 200, { worktreePath: resolved.path, removed: true })
    }
  }

  // /scope — returns the caller's current scope. The MCP bridge calls this
  // once at startup so it can adapt tool descriptions (e.g. signalling
  // "create_worktree defaults to this repo" for feature callers) and filter
  // out browser tools when the user has them disabled or restricted.
  if (req.method === 'GET' && path === '/scope') {
    const { scope, terminalId } = resolveScope(req, deps)
    if (!terminalId) {
      return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
    }
    return sendJson(res, 200, {
      scope,
      browser: deps.getBrowserPerms(),
      conversationFork: { enabled: deps.getConversationForkEnabled() },
      messaging: { enabled: deps.messaging.isEnabled() },
      tabNaming: { enabled: deps.getAgentTabNamingEnabled() },
      reviews: { enabled: deps.getAgentReviewsEnabled() },
      simulator: { available: deps.simulator?.isAvailable() ?? false }
    })
  }

  res.writeHead(404)
  res.end('not found')
}

/** Appended to the kickoff brief of a worktree a Chat tab created. */
export function followedByCreatorNote(creatorName: string): string {
  return (
    `Ness: ${creatorName} created this worktree and follows it — it is told about this ` +
    'branch\'s PR, CI and review status automatically. Call `report_progress` with a short update ' +
    'at real milestones, when you are blocked or need a decision (pass `urgent: true`), and when ' +
    'you finish.'
  )
}

/** A comment as the review MCP tools return it: flat, with authors named
 *  and the caller's own comments and replies flagged. */
function toAgentComment(c: ReviewComment, callerTabId: string): Record<string, unknown> {
  const who = (a: ReviewComment['author']): Record<string, unknown> =>
    a.kind === 'human'
      ? { author: 'User' }
      : {
          author: a.label || 'Agent',
          authorTab: a.tabId,
          ...(a.tabId === callerTabId ? { mine: true } : {})
        }
  return {
    id: c.id,
    file: c.filePath,
    line: c.line,
    side: c.side,
    status: c.status,
    ...who(c.author),
    body: c.body,
    ...(c.replies?.length
      ? { replies: c.replies.map((r) => ({ id: r.id, ...who(r.author), body: r.body })) }
      : {})
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** iOS Simulator MCP endpoints. Scoped to the caller's worktree like the
 *  browser ones. Tap/swipe coordinates are pixels in the most recent
 *  sim_screenshot, so an agent can pass what it sees straight through. */
async function handleSimulatorRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  path: string,
  deps: ControlServerDeps
): Promise<void> {
  const { scope, terminalId } = resolveScope(req, deps)
  if (!terminalId) {
    return sendJson(res, 400, { error: 'X-Harness-Terminal-Id header required' })
  }
  if (!scope) {
    return sendJson(res, 404, { error: 'caller terminal is not associated with a worktree' })
  }
  const sim = deps.simulator
  if (!sim || !sim.isAvailable()) {
    return sendJson(res, 404, {
      error: 'iOS Simulator is not available on this machine (needs macOS with Xcode)'
    })
  }
  const callerWorktree = scope.worktreePath
  if (req.method === 'GET' && path === '/simulator/tabs') {
    return sendJson(res, 200, { tabs: sim.listTabsForWorktree(callerWorktree) })
  }

  const body = req.method === 'POST' ? await readJson(req) : {}
  const tabId = String((body.tabId as string | undefined) ?? url.searchParams.get('tabId') ?? '')
  if (!tabId) return sendJson(res, 400, { error: 'tabId required' })
  const wt = sim.getTabWorktree(tabId)
  if (!wt) return sendJson(res, 404, { error: 'simulator tab not found' })
  if (wt !== callerWorktree) {
    return sendJson(res, 403, {
      error: `cross-worktree access denied: this session is scoped to worktree ${callerWorktree}. Use list_simulator_tabs() to see accessible tabs.`
    })
  }

  // Every route needs a live helper, and tap/swipe need the frame size to
  // map screenshot pixels back to the screen.
  const frame = await sim.captureFrame(tabId)
  if (!frame) {
    return sendJson(res, 500, {
      error:
        'no picture from the simulator: the tab may have no device chosen, the device may not be booted, or the helper failed (see the tab for details)'
    })
  }
  const norm = (x: unknown, y: unknown): { x: number; y: number } | null => {
    const nx = Number(x)
    const ny = Number(y)
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null
    return {
      x: Math.min(1, Math.max(0, nx / frame.width)),
      y: Math.min(1, Math.max(0, ny / frame.height))
    }
  }

  if (req.method === 'GET' && path === '/simulator/screenshot') {
    const data = frame.data.toString('base64')
    let imagePath: string | undefined
    try {
      imagePath = writeResultImage(data, 'image/jpeg')
    } catch (err) {
      log('simulator', `screenshot spill-to-disk failed: ${String(err)}`)
    }
    return sendJson(res, 200, {
      data,
      mimeType: 'image/jpeg',
      width: frame.width,
      height: frame.height,
      path: imagePath
    })
  }
  if (req.method === 'POST' && path === '/simulator/tap') {
    const p = norm(body.x, body.y)
    if (!p) return sendJson(res, 400, { error: 'x and y must be numbers' })
    sim.touch(tabId, 'down', p.x, p.y)
    await sleep(60)
    sim.touch(tabId, 'up', p.x, p.y)
    return sendJson(res, 200, { ok: true })
  }
  if (req.method === 'POST' && path === '/simulator/swipe') {
    const from = norm(body.fromX, body.fromY)
    const to = norm(body.toX, body.toY)
    if (!from || !to) return sendJson(res, 400, { error: 'fromX, fromY, toX, toY must be numbers' })
    const duration = Math.min(5000, Math.max(50, Number(body.durationMs) || 300))
    // One move per >=20ms: ness-sim spaces HID events at least that far
    // apart, so a faster cadence would back up and stretch the gesture.
    const steps = Math.max(2, Math.floor(duration / 20))
    sim.touch(tabId, 'down', from.x, from.y)
    for (let i = 1; i <= steps; i++) {
      await sleep(duration / steps)
      const t = i / steps
      sim.touch(tabId, 'move', from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)
    }
    sim.touch(tabId, 'up', to.x, to.y)
    return sendJson(res, 200, { ok: true })
  }
  if (req.method === 'POST' && path === '/simulator/button') {
    const button = body.button as SimulatorButton
    if (!SIMULATOR_BUTTONS.includes(button)) {
      return sendJson(res, 400, { error: `button must be one of ${SIMULATOR_BUTTONS.join(', ')}` })
    }
    sim.button(tabId, button)
    return sendJson(res, 200, { ok: true })
  }
  return sendJson(res, 404, { error: 'not found' })
}

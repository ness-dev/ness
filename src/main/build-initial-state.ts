import type { AppState } from '../shared/state'
import { initialPRs } from '../shared/state/prs'
import { sanitizeTour } from '../shared/state/onboarding'
import { initialHooks } from '../shared/state/hooks'
import { initialWorktrees } from '../shared/state/worktrees'
import { initialTerminals } from '../shared/state/terminals'
import { initialUpdater } from '../shared/state/updater'
import { initialRepoConfigs } from '../shared/state/repo-configs'
import { initialCosts } from '../shared/state/costs'
import { initialContextWindow } from '../shared/state/context-window'
import { initialBrowser } from '../shared/state/browser'
import {
  initialJsonClaude,
  isJsonClaudePermissionMode
} from '../shared/state/json-claude'
import { initialSnooze } from '../shared/state/snooze'
import { initialCiNotify } from '../shared/state/ci-notify'
import { initialPinned } from '../shared/state/pinned'
import { initialAnnouncements } from '../shared/state/announcements'
import { initialScratchpad } from '../shared/state/scratchpad'
import { initialLoch } from '../shared/state/loch'
import { initialSshBootstrap } from '../shared/state/ssh-bootstrap'
import { initialAssignedPRs } from '../shared/state/assigned-prs'
import { initialConfigHealth, type ConfigLoadError } from '../shared/state/config-health'
import { initialAliases } from '../shared/state/aliases'
import { initialPermissions } from '../shared/state/permissions'
import { initialSubscriptions, type WorktreeSubscription } from '../shared/state/subscriptions'
import { initialOrigins, type WorktreeOrigin } from '../shared/state/origins'
import { initialNotifications } from '../shared/state/notifications'
import {
  initialReviews,
  type ReviewAuthor,
  type ReviewComment,
  type ReviewRequest,
  type ReviewSubmission,
  type ReviewsState,
  type WorktreeReview
} from '../shared/state/reviews'
import { initialSummaries, type WorktreeSummary } from '../shared/state/summaries'
import { ruleKey, type StoredPermissionRule } from '../shared/permission-match'
import {
  initialSettings,
  nessieColorById,
  DEFAULT_LIGHT_THEME,
  DEFAULT_DARK_THEME,
  DEFAULT_PR_REVIEW_PROMPT,
  DEFAULT_JSON_MODE_TRANSCRIPT_WINDOW,
  MAX_JSON_MODE_TRANSCRIPT_WINDOW,
  DEFAULT_SIDEBAR_DETAILS,
  BOTTOM_ICON_KEYS,
  resolveBottomIconOrder,
  type PreventSleepMode,
  DEFAULT_REVIEW_PROMPT,
  type BottomIconKey
} from '../shared/state/settings'
import {
  DEFAULT_CLAUDE_COMMAND,
  DEFAULT_TERMINAL_FONT_FAMILY,
  DEFAULT_TERMINAL_FONT_SIZE,
  DEFAULT_WORKTREE_BASE,
  DEFAULT_MERGE_STRATEGY,
  DEFAULT_SIDEBAR_DENSITY,
  DEFAULT_SIDEBAR_TABS_EXPANSION,
  DEFAULT_HARNESS_SYSTEM_PROMPT,
  DEFAULT_HARNESS_SYSTEM_PROMPT_MAIN,
  type Config
} from './persistence'
import { DEFAULT_EDITOR_ID } from './editor'

/** Drop malformed entries and duplicate rules from the persisted
 *  allowlist. `config.json` is user-editable and a bad entry here would
 *  either over-allow (a rule with no toolName matches via `*` semantics
 *  we don't want to infer) or crash the matcher. */
function sanitizePermissionRules(raw: unknown[]): StoredPermissionRule[] {
  const seen = new Set<string>()
  const out: StoredPermissionRule[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (typeof e.toolName !== 'string' || !e.toolName) continue
    const ruleContent =
      typeof e.ruleContent === 'string' && e.ruleContent ? e.ruleContent : undefined
    const key = ruleKey({ toolName: e.toolName, ruleContent })
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: typeof e.id === 'string' && e.id ? e.id : key,
      toolName: e.toolName,
      ...(ruleContent ? { ruleContent } : {}),
      grantedAt: typeof e.grantedAt === 'number' ? e.grantedAt : 0,
      ...(typeof e.grantedFrom === 'string' && e.grantedFrom
        ? { grantedFrom: e.grantedFrom }
        : {})
    })
  }
  return out
}

/** Flatten the nested `repoRoot → worktreePath → text` shape on disk
 *  into the flat `worktreePath → text` map the slice carries in memory.
 *  Two repos shouldn't have overlapping worktree paths in practice; if
 *  they ever do, last-write-wins on iteration order. */
function flattenScratchpadNotes(
  nested: Record<string, Record<string, string>> | undefined
): Record<string, string> {
  if (!nested) return {}
  const out: Record<string, string> = {}
  for (const byPath of Object.values(nested)) {
    if (!byPath) continue
    for (const [worktreePath, text] of Object.entries(byPath)) {
      if (typeof text === 'string' && text !== '') out[worktreePath] = text
    }
  }
  return out
}

function isStoredSubscription(s: unknown): s is WorktreeSubscription {
  if (!s || typeof s !== 'object') return false
  const o = s as Record<string, unknown>
  return (
    typeof o.id === 'string' &&
    typeof o.subscriberPath === 'string' &&
    typeof o.subscriberTabId === 'string' &&
    typeof o.targetPath === 'string' &&
    typeof o.createdAt === 'number' &&
    (o.note === undefined || typeof o.note === 'string') &&
    (o.mode === undefined || o.mode === 'interrupt' || o.mode === 'silent')
  )
}

function sanitizeOrigins(raw: unknown): Record<string, WorktreeOrigin> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, WorktreeOrigin> = {}
  for (const [path, o] of Object.entries(raw as Record<string, unknown>)) {
    if (!o || typeof o !== 'object') continue
    const r = o as Record<string, unknown>
    if (
      typeof r.creatorPath === 'string' &&
      typeof r.creatorTabId === 'string' &&
      typeof r.createdAt === 'number'
    ) {
      out[path] = { creatorPath: r.creatorPath, creatorTabId: r.creatorTabId, createdAt: r.createdAt }
    }
  }
  return out
}

function isReviewAuthor(a: unknown): a is ReviewAuthor {
  if (!a || typeof a !== 'object') return false
  const o = a as Record<string, unknown>
  return o.kind === 'human' || (o.kind === 'agent' && typeof o.tabId === 'string')
}

/** `config.json` is user-editable; drop entries that would crash the
 *  Review viewer rather than fail the whole boot. Optional fields added
 *  later (resolvedBy, headSha) are stripped when malformed rather than
 *  dropping the whole record. */
function sanitizeReviews(raw: unknown): ReviewsState['byPath'] {
  if (!raw || typeof raw !== 'object') return {}
  const out: ReviewsState['byPath'] = {}
  for (const [path, entry] of Object.entries(raw as Record<string, unknown>)) {
    const comments = (entry as { comments?: unknown } | null)?.comments
    const rawSubmissions = (entry as { submissions?: unknown } | null)?.submissions
    const rawRequests = (entry as { requests?: unknown } | null)?.requests
    if (!Array.isArray(comments)) continue
    const submissions: ReviewSubmission[] = Array.isArray(rawSubmissions)
      ? rawSubmissions
          .filter(
            (s) =>
              s &&
              typeof s === 'object' &&
              typeof s.id === 'string' &&
              typeof s.summary === 'string' &&
              Array.isArray(s.commentIds) &&
              (s.state === 'draft' || s.state === 'sent' || s.state === 'failed') &&
              (s.verdict === 'approve' || s.verdict === 'changes-requested' || s.verdict === 'comment')
          )
          .map((s: ReviewSubmission) => {
            const next = { ...s }
            if (next.headSha !== undefined && typeof next.headSha !== 'string') delete next.headSha
            if (next.briefing !== undefined && typeof next.briefing !== 'string') delete next.briefing
            return next
          })
      : []
    const requests: ReviewRequest[] = Array.isArray(rawRequests)
      ? rawRequests.filter(
          (r) =>
            r &&
            typeof r === 'object' &&
            typeof r.id === 'string' &&
            typeof r.context === 'string' &&
            typeof r.createdAt === 'number' &&
            isReviewAuthor(r.requester) &&
            isReviewAuthor(r.reviewer) &&
            (r.source === 'agent' || r.source === 'ci-green' || r.source === 'user')
        )
      : []
    const valid: ReviewComment[] = comments
      .filter(
        (c) =>
          c &&
          typeof c === 'object' &&
          typeof c.id === 'string' &&
          typeof c.filePath === 'string' &&
          typeof c.line === 'number' &&
          c.anchor &&
          typeof c.anchor.snippet === 'string'
      )
      .map((c: ReviewComment) => {
        const resolved = c.status === 'resolved'
        const keepBy = resolved && isReviewAuthor(c.resolvedBy)
        const keepAt = resolved && typeof c.resolvedAt === 'number'
        if (keepBy === (c.resolvedBy !== undefined) && keepAt === (c.resolvedAt !== undefined)) {
          return c
        }
        const { resolvedBy, resolvedAt, ...rest } = c
        return {
          ...rest,
          ...(keepBy ? { resolvedBy } : {}),
          ...(keepAt ? { resolvedAt } : {})
        }
      })
    if (valid.length === 0 && submissions.length === 0 && requests.length === 0) continue
    const review: WorktreeReview = { comments: valid }
    if (submissions.length > 0) review.submissions = submissions
    if (requests.length > 0) review.requests = requests
    out[path] = review
  }
  return out
}

const PREVENT_SLEEP_MODES: PreventSleepMode[] = ['off', 'while-agents-running', 'always']

export function buildInitialAppState(
  config: Config,
  opts: { hasGithubToken: boolean; configLoadError?: ConfigLoadError | null }
): AppState {
  return {
    prs: initialPRs,
    configHealth: { ...initialConfigHealth, loadError: opts.configLoadError ?? null },
    onboarding: { tour: sanitizeTour(config.onboarding?.tour) },
    hooks: initialHooks,
    worktrees: { ...initialWorktrees, repoRoots: config.repoRoots || [] },
    terminals: initialTerminals,
    updater: initialUpdater,
    repoConfigs: initialRepoConfigs,
    costs: config.costs ? { ...initialCosts, ...config.costs } : initialCosts,
    // Not persisted — occupancy is recomputed from the transcript on the
    // first turn boundary after a client opens the panel.
    contextWindow: initialContextWindow,
    browser: initialBrowser,
    jsonClaude: initialJsonClaude,
    snooze: config.snooze ? { byPath: { ...config.snooze } } : initialSnooze,
    ciNotify: config.ciNotify ? { byPath: { ...config.ciNotify } } : initialCiNotify,
    pinned: config.pinned ? { byPath: { ...config.pinned } } : initialPinned,
    announcements: initialAnnouncements,
    scratchpad: { byWorktreePath: flattenScratchpadNotes(config.scratchpadNotes) },
    // Probed after boot (needs the login-shell PATH merge) — see index.ts.
    loch: initialLoch,
    sshBootstrap: initialSshBootstrap,
    assignedPRs: initialAssignedPRs,
    aliases: config.aliases
      ? { byPath: { ...config.aliases } }
      : initialAliases,
    permissions: {
      rules: config.permissionRules
        ? sanitizePermissionRules(config.permissionRules)
        : initialPermissions.rules,
      approvedSetupCommands: sanitizeApprovedSetupCommands(config.approvedSetupCommands)
    },
    reviews: config.reviews ? { byPath: sanitizeReviews(config.reviews) } : initialReviews,
    summaries: config.summaries ? { byPath: sanitizeSummaries(config.summaries) } : initialSummaries,
    subscriptions: Array.isArray(config.worktreeSubscriptions)
      ? { list: config.worktreeSubscriptions.filter(isStoredSubscription) }
      : initialSubscriptions,
    origins: config.worktreeOrigins
      ? { byPath: sanitizeOrigins(config.worktreeOrigins) }
      : initialOrigins,
    notifications: initialNotifications,
    settings: {
      ...initialSettings,
      themeMode:
        config.themeMode === 'light' || config.themeMode === 'dark'
          ? config.themeMode
          : 'system',
      themeLight: config.themeLight || DEFAULT_LIGHT_THEME,
      themeDark: config.themeDark || DEFAULT_DARK_THEME,
      hotkeys: config.hotkeys || null,
      defaultAgent: config.defaultAgent || 'claude',
      claudeCommand: config.claudeCommand || DEFAULT_CLAUDE_COMMAND,
      codexCommand: config.codexCommand || 'codex',
      cursorCommand: config.cursorCommand || 'agent',
      worktreeScripts: {
        setup: config.worktreeSetupCommand || '',
        teardown: config.worktreeTeardownCommand || ''
      },
      claudeEnvVars: config.claudeEnvVars || {},
      codexEnvVars: config.codexEnvVars || {},
      cursorEnvVars: config.cursorEnvVars || {},
      harnessMcpEnabled: config.harnessMcpEnabled !== false,
      promptSuggestionsEnabled: config.promptSuggestionsEnabled === true,
      nameClaudeSessions: config.nameClaudeSessions ?? false,
      terminalFontFamily: config.terminalFontFamily || DEFAULT_TERMINAL_FONT_FAMILY,
      terminalFontSize: config.terminalFontSize || DEFAULT_TERMINAL_FONT_SIZE,
      editor: config.editor || DEFAULT_EDITOR_ID,
      repoEditors: config.repoEditors || {},
      worktreeEditors: config.worktreeEditors || {},
      worktreeBase: config.worktreeBase || DEFAULT_WORKTREE_BASE,
      mergeStrategy: config.mergeStrategy || DEFAULT_MERGE_STRATEGY,
      sidebarDensity: config.sidebarDensity || DEFAULT_SIDEBAR_DENSITY,
      sidebarTabsExpansion: config.sidebarTabsExpansion || DEFAULT_SIDEBAR_TABS_EXPANSION,
      sidebarDetails: {
        compact: { ...DEFAULT_SIDEBAR_DETAILS.compact, ...(config.sidebarDetails?.compact || {}) },
        comfy: { ...DEFAULT_SIDEBAR_DETAILS.comfy, ...(config.sidebarDetails?.comfy || {}) }
      },
      claudeModel: config.claudeModel || null,
      codexModel: config.codexModel || null,
      cursorModel: config.cursorModel || null,
      hasGithubToken: opts.hasGithubToken,
      autoUpdateEnabled: config.autoUpdateEnabled !== false,
      warnBeforeQuitting: config.warnBeforeQuitting !== false,
      openPrInBrowserTab: config.openPrInBrowserTab === true,
      terminalPlainClickOpensInApp: config.terminalPlainClickOpensInApp === true,
      newWorktreeAdvancedOpen: config.newWorktreeAdvancedOpen === true,
      starterTasksDismissed: config.starterTasksDismissed === true,
      harnessSystemPromptEnabled: config.harnessSystemPromptEnabled !== false,
      harnessSystemPrompt: config.harnessSystemPrompt || DEFAULT_HARNESS_SYSTEM_PROMPT,
      harnessSystemPromptMain: config.harnessSystemPromptMain || DEFAULT_HARNESS_SYSTEM_PROMPT_MAIN,
      claudeTuiFullscreen: config.claudeTuiFullscreen !== false,
      wsTransportEnabled: config.wsTransportEnabled === true,
      wsTransportPort: config.wsTransportPort ?? 37291,
      wsTransportHost: config.wsTransportHost ?? '127.0.0.1',
      browserToolsEnabled: config.browserToolsEnabled !== false,
      browserToolsMode: config.browserToolsMode === 'view' ? 'view' : 'full',
      conversationForkEnabled: config.conversationForkEnabled !== false,
      worktreeMessagingEnabled: config.worktreeMessagingEnabled !== false,
      lochBlameEnabled: config.lochBlameEnabled !== false,
      lochRecordingRepos: Array.isArray(config.lochRecordingRepos) ? config.lochRecordingRepos : [],
      lochPromptDismissedRepos: Array.isArray(config.lochPromptDismissedRepos)
        ? config.lochPromptDismissedRepos
        : [],
      lochRecordNewRepos: typeof config.lochRecordNewRepos === 'boolean' ? config.lochRecordNewRepos : null,
      agentTabNamingEnabled: config.agentTabNamingEnabled !== false,
      defaultClaudeTabType: config.defaultClaudeTabType === 'json' ? 'json' : 'xterm',
      chatPromotionDismissed: config.chatPromotionDismissed === true,
      autoApprovePermissions: config.autoApprovePermissions !== false,
      autoApproveSteerInstructions: config.autoApproveSteerInstructions || '',
      useSystemClaudeForJsonMode: config.useSystemClaudeForJsonMode === true,
      jsonModeChatDensity: config.jsonModeChatDensity === 'comfy' ? 'comfy' : 'compact',
      jsonModeChatWidth: config.jsonModeChatWidth === 'reading' ? 'reading' : 'full',
      subagentsColumnDefault:
        config.subagentsColumnDefault === 'collapsed' ? 'collapsed' : 'expanded',
      uiScale:
        config.uiScale === 'x-small' ||
        config.uiScale === 'medium' ||
        config.uiScale === 'large' ||
        config.uiScale === 'x-large'
          ? config.uiScale
          : 'small',
      nessieColor: nessieColorById(config.nessieColor ?? '').id,
      jsonModeSendOnEnter: config.jsonModeSendOnEnter === true,
      autoScrollToBottom: config.autoScrollToBottom !== false,
      collapseFinishedTurns: config.collapseFinishedTurns !== false,
      jsonModeDefaultPermissionMode: isJsonClaudePermissionMode(
        config.jsonModeDefaultPermissionMode
      )
        ? config.jsonModeDefaultPermissionMode
        : 'acceptEdits',
      jsonModeTranscriptWindow:
        typeof config.jsonModeTranscriptWindow === 'number' &&
        Number.isFinite(config.jsonModeTranscriptWindow) &&
        config.jsonModeTranscriptWindow >= 0
          ? Math.min(
              MAX_JSON_MODE_TRANSCRIPT_WINDOW,
              Math.floor(config.jsonModeTranscriptWindow)
            )
          : DEFAULT_JSON_MODE_TRANSCRIPT_WINDOW,
      autoSleepMinutes:
        typeof config.autoSleepMinutes === 'number' &&
        Number.isFinite(config.autoSleepMinutes) &&
        config.autoSleepMinutes >= 0
          ? Math.floor(config.autoSleepMinutes)
          : 30,
      snoozeDefaultDays: Math.max(1, Math.floor(config.snoozeDefaultDays ?? 7)),
      notifyChatOnCiFailure: config.notifyChatOnCiFailure === true,
      expandedDiagnosticLoggingEnabled: config.expandedDiagnosticLoggingEnabled === true,
      prReviewPrompt: config.prReviewPrompt || DEFAULT_PR_REVIEW_PROMPT,
      dismissedAnnouncementIds: Array.isArray(config.dismissedAnnouncementIds)
        ? config.dismissedAnnouncementIds.filter((x): x is string => typeof x === 'string')
        : [],
      announcementsMuted: config.announcementsMuted === true,
      firstLaunchAt:
        typeof config.firstLaunchAt === 'number' && Number.isFinite(config.firstLaunchAt)
          ? config.firstLaunchAt
          : 0,
      showAssignedPRs: config.showAssignedPRs === true,
      preventSleepMode: PREVENT_SLEEP_MODES.includes(config.preventSleepMode as PreventSleepMode)
        ? (config.preventSleepMode as PreventSleepMode)
        : 'off',
      agentReviewDelivery: config.agentReviewDelivery === 'auto' ? 'auto' : 'draft',
      agentReviewsEnabled: config.agentReviewsEnabled === true,
      autoReviewOnGreenCi: config.autoReviewOnGreenCi === true,
      reviewAgent:
        config.reviewAgent === 'claude' ||
        config.reviewAgent === 'codex' ||
        config.reviewAgent === 'cursor'
          ? config.reviewAgent
          : 'inherit',
      reviewModel: config.reviewModel || '',
      reviewPrompt: config.reviewPrompt || DEFAULT_REVIEW_PROMPT,
      // The temporary "+1h" timer never survives a relaunch — always seed null.
      preventSleepUntil: null,
      hiddenBottomIcons: sanitizeHiddenBottomIcons(config.hiddenBottomIcons),
      bottomIconOrder: resolveBottomIconOrder(
        sanitizeBottomIconOrder(config.bottomIconOrder)
      ),
      sidebarProjectOrder: sanitizeProjectOrder(config.sidebarProjectOrder)
    }
  }
}

function sanitizeHiddenBottomIcons(
  input: unknown
): Partial<Record<BottomIconKey, boolean>> {
  if (!input || typeof input !== 'object') return {}
  const out: Partial<Record<BottomIconKey, boolean>> = {}
  for (const key of BOTTOM_ICON_KEYS) {
    const val = (input as Record<string, unknown>)[key]
    if (val === true) out[key] = true
  }
  return out
}

export function sanitizeProjectOrder(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  for (const k of input) if (typeof k === 'string' && k) seen.add(k)
  return [...seen]
}

function sanitizeBottomIconOrder(input: unknown): BottomIconKey[] {
  if (!Array.isArray(input)) return []
  const out: BottomIconKey[] = []
  for (const k of input) {
    if (typeof k === 'string' && (BOTTOM_ICON_KEYS as readonly string[]).includes(k)) {
      out.push(k as BottomIconKey)
    }
  }
  return out
}

/** Drops anything that isn't a non-empty string command keyed by an
 *  absolute repo path, so a hand-edited config can't widen the gate. */
export function sanitizeApprovedSetupCommands(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [root, cmd] of Object.entries(raw as Record<string, unknown>)) {
    if (root.startsWith('/') && typeof cmd === 'string' && cmd.trim()) out[root] = cmd
  }
  return out
}

/** Drop summaries a hand-edited or older config left malformed. */
export function sanitizeSummaries(raw: unknown): Record<string, WorktreeSummary> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, WorktreeSummary> = {}
  for (const [path, s] of Object.entries(raw as Record<string, Partial<WorktreeSummary>>)) {
    if (
      !s ||
      typeof s !== 'object' ||
      typeof s.markdown !== 'string' ||
      typeof s.authorTabId !== 'string' ||
      typeof s.createdAt !== 'number' ||
      typeof s.updatedAt !== 'number'
    ) {
      continue
    }
    out[path] = {
      markdown: s.markdown,
      authorTabId: s.authorTabId,
      ...(typeof s.authorLabel === 'string' ? { authorLabel: s.authorLabel } : {}),
      ...(typeof s.headSha === 'string' ? { headSha: s.headSha } : {}),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt
    }
  }
  return out
}

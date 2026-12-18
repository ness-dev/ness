import { describe, it, expect } from 'vitest'
import {
  CLIENT_OWNED_CONFIG_CHANNELS,
  CLIENT_OWNED_SETTING_KEYS,
  DEFAULT_NESSIE_COLOR,
  mergeClientOwnedSettings,
  NESSIE_COLORS,
  initialSettings,
  DEFAULT_REVIEW_PROMPT,
  nessieColorById,
  settingsReducer,
  type SettingsEvent,
  type SettingsState
} from './settings'

function apply(state: SettingsState, event: SettingsEvent): SettingsState {
  return settingsReducer(state, event)
}

describe('settingsReducer', () => {
  it('themeModeChanged sets the mode', () => {
    expect(initialSettings.themeMode).toBe('system')
    const dark = apply(initialSettings, { type: 'settings/themeModeChanged', payload: 'dark' })
    expect(dark.themeMode).toBe('dark')
    const light = apply(dark, { type: 'settings/themeModeChanged', payload: 'light' })
    expect(light.themeMode).toBe('light')
    const sys = apply(light, { type: 'settings/themeModeChanged', payload: 'system' })
    expect(sys.themeMode).toBe('system')
  })

  it('themeLightChanged sets the light theme id', () => {
    expect(initialSettings.themeLight).toBe('light')
    const next = apply(initialSettings, {
      type: 'settings/themeLightChanged',
      payload: 'solarized-light'
    })
    expect(next.themeLight).toBe('solarized-light')
    const changed = apply(next, {
      type: 'settings/themeLightChanged',
      payload: 'custom-light'
    })
    expect(changed.themeLight).toBe('custom-light')
  })

  it('themeDarkChanged sets the dark theme id', () => {
    expect(initialSettings.themeDark).toBe('dark')
    const next = apply(initialSettings, { type: 'settings/themeDarkChanged', payload: 'dracula' })
    expect(next.themeDark).toBe('dracula')
  })

  it('customThemesChanged replaces the array', () => {
    expect(initialSettings.customThemes).toEqual([])
    const next = apply(initialSettings, {
      type: 'settings/customThemesChanged',
      payload: [
        { id: 'midnight', name: 'Midnight', mode: 'dark', colors: { app: '#000' } }
      ]
    })
    expect(next.customThemes).toHaveLength(1)
    expect(next.customThemes[0].id).toBe('midnight')
    const cleared = apply(next, { type: 'settings/customThemesChanged', payload: [] })
    expect(cleared.customThemes).toEqual([])
  })

  it('hotkeysChanged replaces the map (including null)', () => {
    const s1 = apply(initialSettings, {
      type: 'settings/hotkeysChanged',
      payload: { 'switch-worktree': 'Cmd+Shift+T' }
    })
    expect(s1.hotkeys).toEqual({ 'switch-worktree': 'Cmd+Shift+T' })
    const s2 = apply(s1, { type: 'settings/hotkeysChanged', payload: null })
    expect(s2.hotkeys).toBeNull()
  })

  it('claudeCommandChanged sets the command string', () => {
    const next = apply(initialSettings, {
      type: 'settings/claudeCommandChanged',
      payload: 'claude --verbose'
    })
    expect(next.claudeCommand).toBe('claude --verbose')
  })

  it('worktreeScriptsChanged replaces both setup and teardown', () => {
    const next = apply(initialSettings, {
      type: 'settings/worktreeScriptsChanged',
      payload: { setup: 'pnpm i', teardown: 'echo bye' }
    })
    expect(next.worktreeScripts).toEqual({ setup: 'pnpm i', teardown: 'echo bye' })
  })

  it('claudeEnvVarsChanged replaces the full map', () => {
    const next = apply(initialSettings, {
      type: 'settings/claudeEnvVarsChanged',
      payload: { FOO: 'bar', BAZ: 'qux' }
    })
    expect(next.claudeEnvVars).toEqual({ FOO: 'bar', BAZ: 'qux' })
  })

  it('expandedDiagnosticLoggingEnabledChanged toggles the flag', () => {
    expect(initialSettings.expandedDiagnosticLoggingEnabled).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/expandedDiagnosticLoggingEnabledChanged',
      payload: true
    })
    expect(on.expandedDiagnosticLoggingEnabled).toBe(true)
    const off = apply(on, {
      type: 'settings/expandedDiagnosticLoggingEnabledChanged',
      payload: false
    })
    expect(off.expandedDiagnosticLoggingEnabled).toBe(false)
  })

  it('prReviewPromptChanged overrides the default review prompt', () => {
    expect(initialSettings.prReviewPrompt.length).toBeGreaterThan(0)
    const next = apply(initialSettings, {
      type: 'settings/prReviewPromptChanged',
      payload: 'Focus on security issues only.'
    })
    expect(next.prReviewPrompt).toBe('Focus on security issues only.')
  })

  it('autoUpdateEnabledChanged toggles auto-update flag', () => {
    expect(initialSettings.autoUpdateEnabled).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/autoUpdateEnabledChanged',
      payload: false
    })
    expect(off.autoUpdateEnabled).toBe(false)
    const on = apply(off, { type: 'settings/autoUpdateEnabledChanged', payload: true })
    expect(on.autoUpdateEnabled).toBe(true)
  })

  it('warnBeforeQuittingChanged toggles the warn-before-quitting flag', () => {
    expect(initialSettings.warnBeforeQuitting).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/warnBeforeQuittingChanged',
      payload: false
    })
    expect(off.warnBeforeQuitting).toBe(false)
    const on = apply(off, { type: 'settings/warnBeforeQuittingChanged', payload: true })
    expect(on.warnBeforeQuitting).toBe(true)
  })

  it('openPrInBrowserTabChanged toggles the in-app PR browser flag', () => {
    expect(initialSettings.openPrInBrowserTab).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/openPrInBrowserTabChanged',
      payload: true
    })
    expect(on.openPrInBrowserTab).toBe(true)
    const off = apply(on, { type: 'settings/openPrInBrowserTabChanged', payload: false })
    expect(off.openPrInBrowserTab).toBe(false)
  })

  it('terminalPlainClickOpensInAppChanged toggles the link-modifier swap', () => {
    expect(initialSettings.terminalPlainClickOpensInApp).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/terminalPlainClickOpensInAppChanged',
      payload: true
    })
    expect(on.terminalPlainClickOpensInApp).toBe(true)
    const off = apply(on, {
      type: 'settings/terminalPlainClickOpensInAppChanged',
      payload: false
    })
    expect(off.terminalPlainClickOpensInApp).toBe(false)
  })

  it('newWorktreeAdvancedOpenChanged remembers the disclosure state', () => {
    expect(initialSettings.newWorktreeAdvancedOpen).toBe(false)
    const open = apply(initialSettings, {
      type: 'settings/newWorktreeAdvancedOpenChanged',
      payload: true
    })
    expect(open.newWorktreeAdvancedOpen).toBe(true)
    const closed = apply(open, {
      type: 'settings/newWorktreeAdvancedOpenChanged',
      payload: false
    })
    expect(closed.newWorktreeAdvancedOpen).toBe(false)
  })

  it('starterTasksDismissedChanged hides the starter cards for good', () => {
    expect(initialSettings.starterTasksDismissed).toBe(false)
    const dismissed = apply(initialSettings, {
      type: 'settings/starterTasksDismissedChanged',
      payload: true
    })
    expect(dismissed.starterTasksDismissed).toBe(true)
  })

  it('harnessMcpEnabledChanged toggles mcp flag', () => {
    const off = apply(initialSettings, {
      type: 'settings/harnessMcpEnabledChanged',
      payload: false
    })
    expect(off.harnessMcpEnabled).toBe(false)
    const on = apply(off, { type: 'settings/harnessMcpEnabledChanged', payload: true })
    expect(on.harnessMcpEnabled).toBe(true)
  })

  it('promptSuggestionsEnabledChanged toggles the flag', () => {
    expect(initialSettings.promptSuggestionsEnabled).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/promptSuggestionsEnabledChanged',
      payload: true
    })
    expect(on.promptSuggestionsEnabled).toBe(true)
    const off = apply(on, { type: 'settings/promptSuggestionsEnabledChanged', payload: false })
    expect(off.promptSuggestionsEnabled).toBe(false)
  })

  it('nameClaudeSessionsChanged toggles flag', () => {
    const next = apply(initialSettings, {
      type: 'settings/nameClaudeSessionsChanged',
      payload: true
    })
    expect(next.nameClaudeSessions).toBe(true)
  })

  it('terminalFontFamilyChanged sets font family', () => {
    const next = apply(initialSettings, {
      type: 'settings/terminalFontFamilyChanged',
      payload: 'JetBrains Mono'
    })
    expect(next.terminalFontFamily).toBe('JetBrains Mono')
  })

  it('terminalFontSizeChanged sets font size', () => {
    const next = apply(initialSettings, {
      type: 'settings/terminalFontSizeChanged',
      payload: 16
    })
    expect(next.terminalFontSize).toBe(16)
  })

  it('editorChanged sets editor id', () => {
    const next = apply(initialSettings, { type: 'settings/editorChanged', payload: 'zed' })
    expect(next.editor).toBe('zed')
  })

  it('repoEditorChanged sets and clears a per-repo override', () => {
    const set = apply(initialSettings, {
      type: 'settings/repoEditorChanged',
      payload: { key: '/repo', editorId: 'idea' }
    })
    expect(set.repoEditors).toEqual({ '/repo': 'idea' })
    const cleared = apply(set, {
      type: 'settings/repoEditorChanged',
      payload: { key: '/repo', editorId: null }
    })
    expect(cleared.repoEditors).toEqual({})
  })

  it('repoEditorChanged leaves other repos untouched', () => {
    const one = apply(initialSettings, {
      type: 'settings/repoEditorChanged',
      payload: { key: '/a', editorId: 'idea' }
    })
    const two = apply(one, {
      type: 'settings/repoEditorChanged',
      payload: { key: '/b', editorId: 'zed' }
    })
    expect(two.repoEditors).toEqual({ '/a': 'idea', '/b': 'zed' })
  })

  it('repoEditorChanged preserves reference identity when clearing an absent key', () => {
    const next = apply(initialSettings, {
      type: 'settings/repoEditorChanged',
      payload: { key: '/nope', editorId: null }
    })
    expect(next).toBe(initialSettings)
  })

  it('worktreeEditorChanged sets and clears a per-worktree override', () => {
    const set = apply(initialSettings, {
      type: 'settings/worktreeEditorChanged',
      payload: { key: '/repo/wt', editorId: 'pycharm' }
    })
    expect(set.worktreeEditors).toEqual({ '/repo/wt': 'pycharm' })
    const cleared = apply(set, {
      type: 'settings/worktreeEditorChanged',
      payload: { key: '/repo/wt', editorId: null }
    })
    expect(cleared.worktreeEditors).toEqual({})
  })

  it('worktreeEditorChanged preserves reference identity on a no-op set', () => {
    const set = apply(initialSettings, {
      type: 'settings/worktreeEditorChanged',
      payload: { key: '/repo/wt', editorId: 'pycharm' }
    })
    const again = apply(set, {
      type: 'settings/worktreeEditorChanged',
      payload: { key: '/repo/wt', editorId: 'pycharm' }
    })
    expect(again).toBe(set)
  })

  it('worktreeBaseChanged sets base mode', () => {
    const next = apply(initialSettings, {
      type: 'settings/worktreeBaseChanged',
      payload: 'local'
    })
    expect(next.worktreeBase).toBe('local')
  })

  it('mergeStrategyChanged sets strategy', () => {
    const next = apply(initialSettings, {
      type: 'settings/mergeStrategyChanged',
      payload: 'fast-forward'
    })
    expect(next.mergeStrategy).toBe('fast-forward')
  })

  it('sidebarDensityChanged toggles between comfy and compact', () => {
    expect(initialSettings.sidebarDensity).toBe('comfy')
    const compact = apply(initialSettings, {
      type: 'settings/sidebarDensityChanged',
      payload: 'compact'
    })
    expect(compact.sidebarDensity).toBe('compact')
    const comfy = apply(compact, {
      type: 'settings/sidebarDensityChanged',
      payload: 'comfy'
    })
    expect(comfy.sidebarDensity).toBe('comfy')
  })

  it('sidebarProjectRowsChanged toggles between full and compact', () => {
    expect(initialSettings.sidebarProjectRows).toBe('full')
    const compact = settingsReducer(initialSettings, {
      type: 'settings/sidebarProjectRowsChanged',
      payload: 'compact'
    })
    expect(compact.sidebarProjectRows).toBe('compact')
    const full = settingsReducer(compact, {
      type: 'settings/sidebarProjectRowsChanged',
      payload: 'full'
    })
    expect(full.sidebarProjectRows).toBe('full')
  })

  it('sidebarTabsExpansionChanged sets which rows list their tabs', () => {
    expect(initialSettings.sidebarTabsExpansion).toBe('selected')
    const all = apply(initialSettings, {
      type: 'settings/sidebarTabsExpansionChanged',
      payload: 'all'
    })
    expect(all.sidebarTabsExpansion).toBe('all')
    const never = apply(all, {
      type: 'settings/sidebarTabsExpansionChanged',
      payload: 'never'
    })
    expect(never.sidebarTabsExpansion).toBe('never')
  })

  it('sidebarDetailsChanged replaces the whole per-mode prefs object', () => {
    // Comfy defaults: everything on.
    expect(initialSettings.sidebarDetails.comfy.diff).toBe(true)
    expect(initialSettings.sidebarDetails.comfy.assignee).toBe(true)
    // Compact defaults: only repoLabel + prNumber + assignee.
    expect(initialSettings.sidebarDetails.compact.branch).toBe(false)
    expect(initialSettings.sidebarDetails.compact.age).toBe(false)
    expect(initialSettings.sidebarDetails.compact.diff).toBe(false)
    expect(initialSettings.sidebarDetails.compact.milestone).toBe(false)
    expect(initialSettings.sidebarDetails.compact.repoLabel).toBe(true)
    expect(initialSettings.sidebarDetails.compact.prNumber).toBe(true)
    expect(initialSettings.sidebarDetails.compact.assignee).toBe(true)

    const next = apply(initialSettings, {
      type: 'settings/sidebarDetailsChanged',
      payload: {
        compact: {
          repoLabel: true,
          branch: true,
          age: false,
          diff: false,
          milestone: false,
          prNumber: true,
          assignee: true
        },
        comfy: {
          repoLabel: true,
          branch: true,
          age: true,
          diff: false,
          milestone: false,
          prNumber: true,
          assignee: false
        }
      }
    })
    expect(next.sidebarDetails.compact.branch).toBe(true)
    expect(next.sidebarDetails.comfy.diff).toBe(false)
    expect(next.sidebarDetails.comfy.assignee).toBe(false)
  })


  it('hasGithubTokenChanged flips the presence flag', () => {
    const hasIt = apply(initialSettings, {
      type: 'settings/hasGithubTokenChanged',
      payload: true
    })
    expect(hasIt.hasGithubToken).toBe(true)
    const gone = apply(hasIt, { type: 'settings/hasGithubTokenChanged', payload: false })
    expect(gone.hasGithubToken).toBe(false)
  })

  it('harnessStarredChanged tracks star state', () => {
    const yes = apply(initialSettings, { type: 'settings/harnessStarredChanged', payload: true })
    expect(yes.harnessStarred).toBe(true)
    const no = apply(yes, { type: 'settings/harnessStarredChanged', payload: false })
    expect(no.harnessStarred).toBe(false)
    const unknown = apply(no, { type: 'settings/harnessStarredChanged', payload: null })
    expect(unknown.harnessStarred).toBeNull()
  })

  it('githubAuthSourceChanged updates the source', () => {
    const gh = apply(initialSettings, {
      type: 'settings/githubAuthSourceChanged',
      payload: 'gh-cli'
    })
    expect(gh.githubAuthSource).toBe('gh-cli')
    const pat = apply(gh, { type: 'settings/githubAuthSourceChanged', payload: 'pat' })
    expect(pat.githubAuthSource).toBe('pat')
    const none = apply(pat, { type: 'settings/githubAuthSourceChanged', payload: null })
    expect(none.githubAuthSource).toBeNull()
  })

  it('claudeModelChanged sets the model', () => {
    const next = apply(initialSettings, {
      type: 'settings/claudeModelChanged',
      payload: 'claude-opus-4-7'
    })
    expect(next.claudeModel).toBe('claude-opus-4-7')
  })

  it('claudeModelChanged clears with null', () => {
    const withModel = apply(initialSettings, {
      type: 'settings/claudeModelChanged',
      payload: 'claude-opus-4-7'
    })
    const cleared = apply(withModel, {
      type: 'settings/claudeModelChanged',
      payload: null
    })
    expect(cleared.claudeModel).toBeNull()
  })

  it('codexModelChanged sets the model', () => {
    const next = apply(initialSettings, {
      type: 'settings/codexModelChanged',
      payload: 'o3'
    })
    expect(next.codexModel).toBe('o3')
  })

  it('codexModelChanged clears with null', () => {
    const withModel = apply(initialSettings, {
      type: 'settings/codexModelChanged',
      payload: 'o3'
    })
    const cleared = apply(withModel, {
      type: 'settings/codexModelChanged',
      payload: null
    })
    expect(cleared.codexModel).toBeNull()
  })

  it('cursorCommandChanged sets the command string', () => {
    const next = apply(initialSettings, {
      type: 'settings/cursorCommandChanged',
      payload: 'agent --force'
    })
    expect(next.cursorCommand).toBe('agent --force')
  })

  it('cursorEnvVarsChanged replaces the full map', () => {
    const next = apply(initialSettings, {
      type: 'settings/cursorEnvVarsChanged',
      payload: { CURSOR_API_KEY: 'secret' }
    })
    expect(next.cursorEnvVars).toEqual({ CURSOR_API_KEY: 'secret' })
  })

  it('cursorModelChanged sets the model', () => {
    const next = apply(initialSettings, {
      type: 'settings/cursorModelChanged',
      payload: 'composer-2.5'
    })
    expect(next.cursorModel).toBe('composer-2.5')
  })

  it('cursorModelChanged clears with null', () => {
    const withModel = apply(initialSettings, {
      type: 'settings/cursorModelChanged',
      payload: 'composer-2.5'
    })
    const cleared = apply(withModel, {
      type: 'settings/cursorModelChanged',
      payload: null
    })
    expect(cleared.cursorModel).toBeNull()
  })

  it('harnessSystemPromptEnabledChanged toggles flag', () => {
    const off = apply(initialSettings, {
      type: 'settings/harnessSystemPromptEnabledChanged',
      payload: false
    })
    expect(off.harnessSystemPromptEnabled).toBe(false)
    const on = apply(off, {
      type: 'settings/harnessSystemPromptEnabledChanged',
      payload: true
    })
    expect(on.harnessSystemPromptEnabled).toBe(true)
  })

  it('harnessSystemPromptChanged sets the prompt', () => {
    const next = apply(initialSettings, {
      type: 'settings/harnessSystemPromptChanged',
      payload: 'custom prompt'
    })
    expect(next.harnessSystemPrompt).toBe('custom prompt')
  })

  it('harnessSystemPromptMainChanged sets the main prompt', () => {
    const next = apply(initialSettings, {
      type: 'settings/harnessSystemPromptMainChanged',
      payload: 'main only text'
    })
    expect(next.harnessSystemPromptMain).toBe('main only text')
  })

  it('claudeTuiFullscreenChanged toggles flag', () => {
    expect(initialSettings.claudeTuiFullscreen).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/claudeTuiFullscreenChanged',
      payload: false
    })
    expect(off.claudeTuiFullscreen).toBe(false)
    const on = apply(off, { type: 'settings/claudeTuiFullscreenChanged', payload: true })
    expect(on.claudeTuiFullscreen).toBe(true)
  })

  it('wsTransportEnabledChanged toggles flag', () => {
    expect(initialSettings.wsTransportEnabled).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/wsTransportEnabledChanged',
      payload: true
    })
    expect(on.wsTransportEnabled).toBe(true)
    const off = apply(on, { type: 'settings/wsTransportEnabledChanged', payload: false })
    expect(off.wsTransportEnabled).toBe(false)
  })

  it('wsTransportPortChanged sets the port', () => {
    const next = apply(initialSettings, {
      type: 'settings/wsTransportPortChanged',
      payload: 55555
    })
    expect(next.wsTransportPort).toBe(55555)
  })

  it('wsTransportHostChanged sets the bind host', () => {
    expect(initialSettings.wsTransportHost).toBe('127.0.0.1')
    const lan = apply(initialSettings, {
      type: 'settings/wsTransportHostChanged',
      payload: '0.0.0.0'
    })
    expect(lan.wsTransportHost).toBe('0.0.0.0')
    const back = apply(lan, {
      type: 'settings/wsTransportHostChanged',
      payload: '127.0.0.1'
    })
    expect(back.wsTransportHost).toBe('127.0.0.1')
  })

  it('browserToolsEnabledChanged toggles flag', () => {
    expect(initialSettings.browserToolsEnabled).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/browserToolsEnabledChanged',
      payload: false
    })
    expect(off.browserToolsEnabled).toBe(false)
    const on = apply(off, { type: 'settings/browserToolsEnabledChanged', payload: true })
    expect(on.browserToolsEnabled).toBe(true)
  })

  it('conversationForkEnabledChanged toggles flag', () => {
    expect(initialSettings.conversationForkEnabled).toBe(true)
    const on = apply(initialSettings, {
      type: 'settings/conversationForkEnabledChanged',
      payload: true
    })
    expect(on.conversationForkEnabled).toBe(true)
    const off = apply(on, { type: 'settings/conversationForkEnabledChanged', payload: false })
    expect(off.conversationForkEnabled).toBe(false)
  })

  it('worktreeMessagingEnabledChanged toggles flag, defaulting on', () => {
    expect(initialSettings.worktreeMessagingEnabled).toBe(true)
    const on = apply(initialSettings, {
      type: 'settings/worktreeMessagingEnabledChanged',
      payload: true
    })
    expect(on.worktreeMessagingEnabled).toBe(true)
    const off = apply(on, {
      type: 'settings/worktreeMessagingEnabledChanged',
      payload: false
    })
    expect(off.worktreeMessagingEnabled).toBe(false)
  })

  it('copyEditingEnabledChanged toggles flag, defaulting off', () => {
    expect(initialSettings.copyEditingEnabled).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/copyEditingEnabledChanged',
      payload: true
    })
    expect(on.copyEditingEnabled).toBe(true)
    const off = apply(on, {
      type: 'settings/copyEditingEnabledChanged',
      payload: false
    })
    expect(off.copyEditingEnabled).toBe(false)
  })

  it('lochBlameEnabledChanged toggles flag, defaulting ON', () => {
    expect(initialSettings.lochBlameEnabled).toBe(true)
    const off = apply(initialSettings, { type: 'settings/lochBlameEnabledChanged', payload: false })
    expect(off.lochBlameEnabled).toBe(false)
    const on = apply(off, { type: 'settings/lochBlameEnabledChanged', payload: true })
    expect(on.lochBlameEnabled).toBe(true)
  })

  it('lochRecordingReposChanged replaces the opted-in repo list, defaulting empty', () => {
    expect(initialSettings.lochRecordingRepos).toEqual([])
    const on = apply(initialSettings, {
      type: 'settings/lochRecordingReposChanged',
      payload: ['/repo/a']
    })
    expect(on.lochRecordingRepos).toEqual(['/repo/a'])
    const off = apply(on, { type: 'settings/lochRecordingReposChanged', payload: [] })
    expect(off.lochRecordingRepos).toEqual([])
  })

  it('lochPromptDismissedReposChanged replaces the dismissed list, defaulting empty', () => {
    expect(initialSettings.lochPromptDismissedRepos).toEqual([])
    const next = apply(initialSettings, {
      type: 'settings/lochPromptDismissedReposChanged',
      payload: ['/repo/a']
    })
    expect(next.lochPromptDismissedRepos).toEqual(['/repo/a'])
  })

  it('lochRecordNewReposChanged sets the standing answer, defaulting to unanswered', () => {
    expect(initialSettings.lochRecordNewRepos).toBeNull()
    const yes = apply(initialSettings, { type: 'settings/lochRecordNewReposChanged', payload: true })
    expect(yes.lochRecordNewRepos).toBe(true)
    const no = apply(yes, { type: 'settings/lochRecordNewReposChanged', payload: false })
    expect(no.lochRecordNewRepos).toBe(false)
  })

  it('agentTabNamingEnabledChanged toggles flag, defaulting ON', () => {
    expect(initialSettings.agentTabNamingEnabled).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/agentTabNamingEnabledChanged',
      payload: false
    })
    expect(off.agentTabNamingEnabled).toBe(false)
    const on = apply(off, {
      type: 'settings/agentTabNamingEnabledChanged',
      payload: true
    })
    expect(on.agentTabNamingEnabled).toBe(true)
  })

  it('browserToolsModeChanged switches between view and full', () => {
    expect(initialSettings.browserToolsMode).toBe('full')
    const view = apply(initialSettings, {
      type: 'settings/browserToolsModeChanged',
      payload: 'view'
    })
    expect(view.browserToolsMode).toBe('view')
    const full = apply(view, { type: 'settings/browserToolsModeChanged', payload: 'full' })
    expect(full.browserToolsMode).toBe('full')
  })

  it('chatPromotionDismissedChanged toggles the flag', () => {
    expect(initialSettings.chatPromotionDismissed).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/chatPromotionDismissedChanged',
      payload: true
    })
    expect(on.chatPromotionDismissed).toBe(true)
    const off = apply(on, {
      type: 'settings/chatPromotionDismissedChanged',
      payload: false
    })
    expect(off.chatPromotionDismissed).toBe(false)
  })

  it('defaultClaudeTabTypeChanged switches between xterm and json', () => {
    expect(initialSettings.defaultClaudeTabType).toBe('xterm')
    const json = apply(initialSettings, {
      type: 'settings/defaultClaudeTabTypeChanged',
      payload: 'json'
    })
    expect(json.defaultClaudeTabType).toBe('json')
    const xterm = apply(json, {
      type: 'settings/defaultClaudeTabTypeChanged',
      payload: 'xterm'
    })
    expect(xterm.defaultClaudeTabType).toBe('xterm')
  })

  it('autoApprovePermissionsChanged toggles the flag, defaulting on', () => {
    expect(initialSettings.autoApprovePermissions).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/autoApprovePermissionsChanged',
      payload: false
    })
    expect(off.autoApprovePermissions).toBe(false)
    const on = apply(off, {
      type: 'settings/autoApprovePermissionsChanged',
      payload: true
    })
    expect(on.autoApprovePermissions).toBe(true)
  })

  it('autoApproveSteerInstructionsChanged sets the steer text', () => {
    expect(initialSettings.autoApproveSteerInstructions).toBe('')
    const next = apply(initialSettings, {
      type: 'settings/autoApproveSteerInstructionsChanged',
      payload: 'approve npm install for this project'
    })
    expect(next.autoApproveSteerInstructions).toBe(
      'approve npm install for this project'
    )
    const cleared = apply(next, {
      type: 'settings/autoApproveSteerInstructionsChanged',
      payload: ''
    })
    expect(cleared.autoApproveSteerInstructions).toBe('')
  })

  it('jsonModeChatDensityChanged switches between compact and comfy', () => {
    expect(initialSettings.jsonModeChatDensity).toBe('compact')
    const comfy = apply(initialSettings, {
      type: 'settings/jsonModeChatDensityChanged',
      payload: 'comfy'
    })
    expect(comfy.jsonModeChatDensity).toBe('comfy')
    const compact = apply(comfy, {
      type: 'settings/jsonModeChatDensityChanged',
      payload: 'compact'
    })
    expect(compact.jsonModeChatDensity).toBe('compact')
  })

  it('subagentsColumnDefaultChanged switches between expanded and collapsed', () => {
    expect(initialSettings.subagentsColumnDefault).toBe('expanded')
    const collapsed = apply(initialSettings, {
      type: 'settings/subagentsColumnDefaultChanged',
      payload: 'collapsed'
    })
    expect(collapsed.subagentsColumnDefault).toBe('collapsed')
    const expanded = apply(collapsed, {
      type: 'settings/subagentsColumnDefaultChanged',
      payload: 'expanded'
    })
    expect(expanded.subagentsColumnDefault).toBe('expanded')
  })

  it('uiScaleChanged walks through every step', () => {
    expect(initialSettings.uiScale).toBe('small')
    const medium = apply(initialSettings, {
      type: 'settings/uiScaleChanged',
      payload: 'medium'
    })
    expect(medium.uiScale).toBe('medium')
    const large = apply(medium, {
      type: 'settings/uiScaleChanged',
      payload: 'large'
    })
    expect(large.uiScale).toBe('large')
    const xl = apply(large, {
      type: 'settings/uiScaleChanged',
      payload: 'x-large'
    })
    expect(xl.uiScale).toBe('x-large')
    const back = apply(xl, {
      type: 'settings/uiScaleChanged',
      payload: 'small'
    })
    expect(back.uiScale).toBe('small')
  })

  it('nessieColorChanged swaps the brand colour preset', () => {
    expect(initialSettings.nessieColor).toBe(DEFAULT_NESSIE_COLOR)
    const legacy = apply(initialSettings, {
      type: 'settings/nessieColorChanged',
      payload: 'legacy'
    })
    expect(legacy.nessieColor).toBe('legacy')
    const back = apply(legacy, {
      type: 'settings/nessieColorChanged',
      payload: DEFAULT_NESSIE_COLOR
    })
    expect(back.nessieColor).toBe(DEFAULT_NESSIE_COLOR)
  })

  it('nessieColorById falls back to the default for an unknown id', () => {
    // Guards the upgrade path: a preset dropped in a later release must not
    // leave a user with no brand colour at all.
    expect(nessieColorById('no-such-preset').id).toBe(DEFAULT_NESSIE_COLOR)
    expect(nessieColorById('legacy').id).toBe('legacy')
  })

  it('every Nessie preset supplies a paintable gradient and flow', () => {
    // The gradient classes always paint background-image, so a preset with a
    // bare hex here would silently render nothing.
    for (const c of NESSIE_COLORS) {
      expect(c.gradient).toContain('gradient(')
      expect(c.flow).toContain('gradient(')
    }
  })

  it('jsonModeSendOnEnterChanged toggles the send-on-enter flag', () => {
    expect(initialSettings.jsonModeSendOnEnter).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/jsonModeSendOnEnterChanged',
      payload: true
    })
    expect(on.jsonModeSendOnEnter).toBe(true)
    const off = apply(on, {
      type: 'settings/jsonModeSendOnEnterChanged',
      payload: false
    })
    expect(off.jsonModeSendOnEnter).toBe(false)
  })

  it('autoScrollToBottomChanged toggles the auto-scroll flag', () => {
    expect(initialSettings.autoScrollToBottom).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/autoScrollToBottomChanged',
      payload: false
    })
    expect(off.autoScrollToBottom).toBe(false)
    const on = apply(off, {
      type: 'settings/autoScrollToBottomChanged',
      payload: true
    })
    expect(on.autoScrollToBottom).toBe(true)
  })

  it('collapseFinishedTurnsChanged toggles turn collapsing', () => {
    expect(initialSettings.collapseFinishedTurns).toBe(true)
    const off = apply(initialSettings, {
      type: 'settings/collapseFinishedTurnsChanged',
      payload: false
    })
    expect(off.collapseFinishedTurns).toBe(false)
    const on = apply(off, {
      type: 'settings/collapseFinishedTurnsChanged',
      payload: true
    })
    expect(on.collapseFinishedTurns).toBe(true)
  })

  it('jsonModeChatWidthChanged switches between reading and full width', () => {
    expect(initialSettings.jsonModeChatWidth).toBe('full')
    const reading = apply(initialSettings, {
      type: 'settings/jsonModeChatWidthChanged',
      payload: 'reading'
    })
    expect(reading.jsonModeChatWidth).toBe('reading')
    const full = apply(reading, {
      type: 'settings/jsonModeChatWidthChanged',
      payload: 'full'
    })
    expect(full.jsonModeChatWidth).toBe('full')
  })

  it('jsonModeDefaultPermissionModeChanged sets the default and preserves other settings', () => {
    expect(initialSettings.jsonModeDefaultPermissionMode).toBe('acceptEdits')
    const start: SettingsState = {
      ...initialSettings,
      claudeCommand: 'pre-existing'
    }
    const planned = apply(start, {
      type: 'settings/jsonModeDefaultPermissionModeChanged',
      payload: 'plan'
    })
    expect(planned.jsonModeDefaultPermissionMode).toBe('plan')
    expect(planned.claudeCommand).toBe('pre-existing')
    const back = apply(planned, {
      type: 'settings/jsonModeDefaultPermissionModeChanged',
      payload: 'default'
    })
    expect(back.jsonModeDefaultPermissionMode).toBe('default')
    const auto = apply(back, {
      type: 'settings/jsonModeDefaultPermissionModeChanged',
      payload: 'auto'
    })
    expect(auto.jsonModeDefaultPermissionMode).toBe('auto')
  })

  it('useSystemClaudeForJsonModeChanged toggles the diagnostic flag', () => {
    expect(initialSettings.useSystemClaudeForJsonMode).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/useSystemClaudeForJsonModeChanged',
      payload: true
    })
    expect(on.useSystemClaudeForJsonMode).toBe(true)
    const off = apply(on, {
      type: 'settings/useSystemClaudeForJsonModeChanged',
      payload: false
    })
    expect(off.useSystemClaudeForJsonMode).toBe(false)
  })

  it('jsonModeTranscriptWindowChanged sets the window size', () => {
    expect(initialSettings.jsonModeTranscriptWindow).toBe(150)
    const next = apply(initialSettings, {
      type: 'settings/jsonModeTranscriptWindowChanged',
      payload: 500
    })
    expect(next.jsonModeTranscriptWindow).toBe(500)
    const unlimited = apply(next, {
      type: 'settings/jsonModeTranscriptWindowChanged',
      payload: 0
    })
    expect(unlimited.jsonModeTranscriptWindow).toBe(0)
  })

  it('autoSleepMinutesChanged sets the threshold', () => {
    const next = apply(initialSettings, {
      type: 'settings/autoSleepMinutesChanged',
      payload: 15
    })
    expect(next.autoSleepMinutes).toBe(15)
    const off = apply(next, { type: 'settings/autoSleepMinutesChanged', payload: 0 })
    expect(off.autoSleepMinutes).toBe(0)
  })

  it('snoozeDefaultDaysChanged sets the default duration', () => {
    expect(initialSettings.snoozeDefaultDays).toBe(7)
    const next = apply(initialSettings, {
      type: 'settings/snoozeDefaultDaysChanged',
      payload: 3
    })
    expect(next.snoozeDefaultDays).toBe(3)
  })

  it('notifyChatOnCiFailureChanged toggles the global default', () => {
    expect(initialSettings.notifyChatOnCiFailure).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/notifyChatOnCiFailureChanged',
      payload: true
    })
    expect(on.notifyChatOnCiFailure).toBe(true)
    const off = apply(on, {
      type: 'settings/notifyChatOnCiFailureChanged',
      payload: false
    })
    expect(off.notifyChatOnCiFailure).toBe(false)
  })

  it('announcementDismissed appends the id and dedups', () => {
    expect(initialSettings.dismissedAnnouncementIds).toEqual([])
    const once = apply(initialSettings, {
      type: 'settings/announcementDismissed',
      payload: 'release-1.2'
    })
    expect(once.dismissedAnnouncementIds).toEqual(['release-1.2'])
    const twice = apply(once, {
      type: 'settings/announcementDismissed',
      payload: 'release-1.2'
    })
    expect(twice.dismissedAnnouncementIds).toEqual(['release-1.2'])
    expect(twice).toBe(once)
    const second = apply(twice, {
      type: 'settings/announcementDismissed',
      payload: 'hn-front-page'
    })
    expect(second.dismissedAnnouncementIds).toEqual(['release-1.2', 'hn-front-page'])
  })

  it('announcementsMutedChanged toggles the mute flag', () => {
    expect(initialSettings.announcementsMuted).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/announcementsMutedChanged',
      payload: true
    })
    expect(on.announcementsMuted).toBe(true)
    const off = apply(on, {
      type: 'settings/announcementsMutedChanged',
      payload: false
    })
    expect(off.announcementsMuted).toBe(false)
  })

  it('showAssignedPRsChanged toggles the flag', () => {
    expect(initialSettings.showAssignedPRs).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/showAssignedPRsChanged',
      payload: true
    })
    expect(on.showAssignedPRs).toBe(true)
    const off = apply(on, { type: 'settings/showAssignedPRsChanged', payload: false })
    expect(off.showAssignedPRs).toBe(false)
  })

  it('preventSleepModeChanged walks through every mode', () => {
    expect(initialSettings.preventSleepMode).toBe('off')
    const auto = apply(initialSettings, {
      type: 'settings/preventSleepModeChanged',
      payload: 'while-agents-running'
    })
    expect(auto.preventSleepMode).toBe('while-agents-running')
    const always = apply(auto, { type: 'settings/preventSleepModeChanged', payload: 'always' })
    expect(always.preventSleepMode).toBe('always')
    const off = apply(always, { type: 'settings/preventSleepModeChanged', payload: 'off' })
    expect(off.preventSleepMode).toBe('off')
  })

  it('agentReviewDeliveryChanged switches modes and keeps identity on a no-op', () => {
    expect(initialSettings.agentReviewDelivery).toBe('draft')
    const auto = apply(initialSettings, {
      type: 'settings/agentReviewDeliveryChanged',
      payload: 'auto'
    })
    expect(auto.agentReviewDelivery).toBe('auto')
    expect(
      apply(auto, { type: 'settings/agentReviewDeliveryChanged', payload: 'auto' })
    ).toBe(auto)
  })

  it('agentReviewsEnabledChanged toggles, defaulting off, and keeps identity on a no-op', () => {
    expect(initialSettings.agentReviewsEnabled).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/agentReviewsEnabledChanged',
      payload: true
    })
    expect(on.agentReviewsEnabled).toBe(true)
    expect(apply(on, { type: 'settings/agentReviewsEnabledChanged', payload: true })).toBe(on)
  })

  it('autoReviewOnGreenCiChanged toggles and keeps identity on a no-op', () => {
    expect(initialSettings.autoReviewOnGreenCi).toBe(false)
    const on = apply(initialSettings, {
      type: 'settings/autoReviewOnGreenCiChanged',
      payload: true
    })
    expect(on.autoReviewOnGreenCi).toBe(true)
    expect(apply(on, { type: 'settings/autoReviewOnGreenCiChanged', payload: true })).toBe(on)
  })

  it('review agent, model and prompt round-trip and keep identity on a no-op', () => {
    expect(initialSettings.reviewAgent).toBe('inherit')
    expect(initialSettings.reviewModel).toBe('')
    expect(initialSettings.reviewPrompt).toBe(DEFAULT_REVIEW_PROMPT)
    const agent = apply(initialSettings, { type: 'settings/reviewAgentChanged', payload: 'codex' })
    expect(agent.reviewAgent).toBe('codex')
    expect(apply(agent, { type: 'settings/reviewAgentChanged', payload: 'codex' })).toBe(agent)
    const model = apply(agent, { type: 'settings/reviewModelChanged', payload: 'opus' })
    expect(model.reviewModel).toBe('opus')
    expect(apply(model, { type: 'settings/reviewModelChanged', payload: 'opus' })).toBe(model)
    const prompt = apply(model, { type: 'settings/reviewPromptChanged', payload: 'be harsh' })
    expect(prompt.reviewPrompt).toBe('be harsh')
    expect(apply(prompt, { type: 'settings/reviewPromptChanged', payload: 'be harsh' })).toBe(prompt)
  })

  it('preventSleepUntilChanged arms and clears the timer deadline', () => {
    expect(initialSettings.preventSleepUntil).toBeNull()
    const armed = apply(initialSettings, {
      type: 'settings/preventSleepUntilChanged',
      payload: 1_700_000_000_000
    })
    expect(armed.preventSleepUntil).toBe(1_700_000_000_000)
    const cleared = apply(armed, {
      type: 'settings/preventSleepUntilChanged',
      payload: null
    })
    expect(cleared.preventSleepUntil).toBeNull()
  })

  it('hiddenBottomIconsChanged replaces the whole hidden map', () => {
    expect(initialSettings.hiddenBottomIcons).toEqual({})
    const hidden = apply(initialSettings, {
      type: 'settings/hiddenBottomIconsChanged',
      payload: { activity: true, myWeek: true }
    })
    expect(hidden.hiddenBottomIcons).toEqual({ activity: true, myWeek: true })
    const cleared = apply(hidden, {
      type: 'settings/hiddenBottomIconsChanged',
      payload: {}
    })
    expect(cleared.hiddenBottomIcons).toEqual({})
  })

  it('bottomIconOrderChanged replaces the render order', () => {
    const reordered = apply(initialSettings, {
      type: 'settings/bottomIconOrderChanged',
      payload: ['settings', 'activity', 'newProject']
    })
    expect(reordered.bottomIconOrder).toEqual(['settings', 'activity', 'newProject'])
  })

  it('sidebarProjectOrderChanged replaces the project order', () => {
    const next = apply(initialSettings, {
      type: 'settings/sidebarProjectOrderChanged',
      payload: ['/repos/b', 'repo:remote:github.com/org/a']
    })
    expect(next.sidebarProjectOrder).toEqual(['/repos/b', 'repo:remote:github.com/org/a'])
  })

  it('returns a new object reference (no mutation)', () => {
    const next = apply(initialSettings, { type: 'settings/themeDarkChanged', payload: 'dracula' })
    expect(next).not.toBe(initialSettings)
    expect(initialSettings.themeDark).not.toBe('dracula')
  })

  it('leaves unrelated fields untouched', () => {
    const start: SettingsState = {
      ...initialSettings,
      claudeCommand: 'pre-existing',
      nameClaudeSessions: true
    }
    const next = apply(start, { type: 'settings/themeDarkChanged', payload: 'nord' })
    expect(next.claudeCommand).toBe('pre-existing')
    expect(next.nameClaudeSessions).toBe(true)
  })
})

describe('mergeClientOwnedSettings', () => {
  it('takes client-owned fields from the client and the rest from the backend', () => {
    const client: SettingsState = {
      ...initialSettings,
      themeDark: 'dracula',
      uiScale: 'large',
      claudeCommand: 'local-claude'
    }
    const backend: SettingsState = {
      ...initialSettings,
      themeDark: 'nord',
      uiScale: 'small',
      claudeCommand: 'remote-claude'
    }
    const merged = mergeClientOwnedSettings(client, backend)
    // Appearance follows the client looking at the workspace…
    expect(merged.themeDark).toBe('dracula')
    expect(merged.uiScale).toBe('large')
    // …while operational config stays with the box doing the work.
    expect(merged.claudeCommand).toBe('remote-claude')
  })

  it('returns the backend object itself when client and backend are the same', () => {
    // The single-backend case, and the web client — where the registry's
    // "local" entry IS the only backend. Reference identity matters: the
    // renderer's getSnapshot must not allocate for an unchanged read.
    const merged = mergeClientOwnedSettings(initialSettings, initialSettings)
    expect(merged).toBe(initialSettings)
  })

  it('mutates neither input', () => {
    const client: SettingsState = { ...initialSettings, themeDark: 'dracula' }
    const backend: SettingsState = { ...initialSettings, themeDark: 'nord' }
    mergeClientOwnedSettings(client, backend)
    expect(client.themeDark).toBe('dracula')
    expect(backend.themeDark).toBe('nord')
  })

  it('copies every declared client-owned key', () => {
    // Guards the merge loop against a key being added to the list but
    // skipped by the copy (e.g. if the loop were ever narrowed).
    const backend = initialSettings
    const client: SettingsState = { ...initialSettings }
    for (const key of CLIENT_OWNED_SETTING_KEYS) {
      ;(client as unknown as Record<string, unknown>)[key] = `sentinel-${key}`
    }
    const merged = mergeClientOwnedSettings(client, backend)
    for (const key of CLIENT_OWNED_SETTING_KEYS) {
      expect(merged[key]).toBe(`sentinel-${key}`)
    }
  })

  it('keeps operational, backend-derived and transport settings workspace-owned', () => {
    // These are the categories deliberately excluded from the list. If one
    // ever moves, that's a decision to make on purpose — with a push-down
    // to each backend for the operational ones — not a drive-by edit.
    const workspaceOwned: (keyof SettingsState)[] = [
      'claudeCommand',
      'worktreeScripts',
      'claudeEnvVars',
      'worktreeBase',
      'editor',
      'autoSleepMinutes',
      'showAssignedPRs',
      'notifyChatOnCiFailure',
      'preventSleepMode',
      'claudeTuiFullscreen',
      'hasGithubToken',
      'viewerLogin',
      'wsTransportPort'
    ]
    for (const key of workspaceOwned) {
      expect(CLIENT_OWNED_SETTING_KEYS).not.toContain(key)
    }
  })
})

describe('CLIENT_OWNED_CONFIG_CHANNELS', () => {
  it('has a channel for every client-owned setting that the UI can change', () => {
    // A field read from the client's store whose setter still goes to the
    // active backend renders a control that visibly does nothing. Derived
    // from the key list so adding a setting surfaces the missing channel
    // here rather than as a dead toggle in Settings.
    const noSetterChannel = new Set<string>([
      // Populated by reloadCustomThemes / getAvailableThemes rather than a setter.
      'customThemes'
    ])
    for (const key of CLIENT_OWNED_SETTING_KEYS) {
      if (noSetterChannel.has(key)) continue
      const channel = `config:set${key[0].toUpperCase()}${key.slice(1)}`
      expect(
        CLIENT_OWNED_CONFIG_CHANNELS.has(channel),
        `${key} is client-owned but ${channel} is not routed to the client`
      ).toBe(true)
    }
  })

  it('does not route another backend-owned config channel to the client', () => {
    for (const channel of [
      'config:setClaudeCommand',
      'config:setWorktreeScripts',
      'config:setWsTransportPort',
      'config:rotateWsToken',
      'config:readRawConfig',
      'config:getAvailableEditors'
    ]) {
      expect(CLIENT_OWNED_CONFIG_CHANNELS.has(channel)).toBe(false)
    }
  })
})

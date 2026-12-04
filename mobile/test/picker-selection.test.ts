import { describe, expect, it } from 'vitest'
import { applyProjectAccordion, buildWorktreeListBase } from '../../src/renderer/worktree-list-model'
import type { Worktree } from '../../src/shared/state/worktrees'
import { applyFolds, isOverview, overviewState, projectRowA11y, projectTap, worktreeRowA11y } from '../src/picker-selection'

describe('projectTap', () => {
  it('expands a collapsed project, focusing its main', () => {
    expect(projectTap({ scope: 'a', unified: false, collapsed: true }, '/r/a')).toEqual({ kind: 'expand', path: '/r/a', scope: 'a' })
  })
  it('folds an expanded project — never opens main', () => {
    expect(projectTap({ scope: 'a', unified: false, collapsed: false }, '/r/a')).toEqual({ kind: 'collapse', scope: 'a' })
  })
  it('in the unified list, a project row is a plain row: it toggles its tabs', () => {
    expect(projectTap({ scope: 'u', unified: true, collapsed: false }, '/r/a')).toEqual({ kind: 'worktree', path: '/r/a' })
  })
})

describe('row accessibility', () => {
  it('a collapsed project reads collapsed, and its hint says it shows its worktrees', () => {
    expect(projectRowA11y({ scope: 'a', unified: false, collapsed: true }, false)).toEqual({ expanded: false, hint: 'Shows its worktrees' })
  })
  it('an expanded project reads expanded, and its hint says it hides them', () => {
    expect(projectRowA11y({ scope: 'a', unified: false, collapsed: false }, true)).toEqual({ expanded: true, hint: 'Hides its worktrees' })
  })
  it('a unified-list project reads like a worktree row', () => {
    expect(projectRowA11y({ scope: 'u', unified: true, collapsed: false }, false)).toEqual({ expanded: false, hint: 'Shows its tabs' })
  })
  it('a worktree row says whether its tabs are listed', () => {
    expect(worktreeRowA11y(false)).toEqual({ expanded: false, hint: 'Shows its tabs' })
    expect(worktreeRowA11y(true)).toEqual({ expanded: true, hint: 'Hides its tabs' })
  })
})

// The whole flow through the shared accordion: two repos, the picker
// opened on repo a's feature branch.
function wt(repoRoot: string, path: string, isMain: boolean): Worktree {
  return { path, branch: isMain ? 'main' : path.split('/').pop()!, head: 'x', isMain, repoRoot, createdAt: 1 } as Worktree
}

describe('picker focus through applyProjectAccordion', () => {
  const worktrees = [wt('/r/a', '/r/a', true), wt('/r/a', '/r/a-wt/feat', false), wt('/r/b', '/r/b', true), wt('/r/b', '/r/b-wt/fix', false)]
  const base = buildWorktreeListBase({
    worktrees,
    repoRoots: ['/r/a', '/r/b'],
    repoBackendId: {},
    repoRemotes: {},
    pendingWorktrees: [],
    pendingDeletions: [],
    tabsByWorktree: {},
    statuses: {},
    pendingTools: {},
    shellActivity: {},
    prStatuses: {},
    mergedPaths: {},
    snoozeByPath: {},
    pinnedPaths: {},
    aliases: {},
    viewerLogin: null,
    assignedPRsByRepo: {},
    unifiedRepos: false,
    isGroupCollapsed: () => false,
    assignOrdinals: false
  } as Parameters<typeof buildWorktreeListBase>[0])
  const byRepo = (m: ReturnType<typeof applyProjectAccordion>, root: string) => m.sections.find((s) => s.homes[0]?.worktree.repoRoot === root)!

  it('starts with the current project expanded; a tap on another expands it, a second folds it', () => {
    let focus = '/r/a-wt/feat'
    let folded: Record<string, boolean> = {}
    const model = () => applyFolds(applyProjectAccordion(base, focus, {}), folded)
    expect(byRepo(model(), '/r/a').collapsed).toBe(false)
    expect(byRepo(model(), '/r/b').collapsed).toBe(true)

    const first = projectTap(byRepo(model(), '/r/b'), '/r/b')
    expect(first.kind).toBe('expand')
    if (first.kind !== 'expand') return
    focus = first.path
    expect(byRepo(model(), '/r/b').collapsed).toBe(false)
    expect(byRepo(model(), '/r/a').collapsed).toBe(true)

    const second = projectTap(byRepo(model(), '/r/b'), '/r/b')
    expect(second).toEqual({ kind: 'collapse', scope: byRepo(model(), '/r/b').scope })
    if (second.kind !== 'collapse') return
    folded = { [second.scope]: true }
    expect(byRepo(model(), '/r/b').collapsed).toBe(true)

    // And a third expands it again.
    const third = projectTap(byRepo(model(), '/r/b'), '/r/b')
    expect(third.kind).toBe('expand')
    if (third.kind !== 'expand') return
    folded = { [third.scope]: false }
    expect(byRepo(model(), '/r/b').collapsed).toBe(false)
  })

  it('a pinned-open project can be folded for now', () => {
    const scope = byRepo(applyProjectAccordion(base, null, {}), '/r/b').scope
    const pinned = applyProjectAccordion(base, '/r/a-wt/feat', { [scope]: true })
    expect(byRepo(pinned, '/r/b').collapsed).toBe(false)
    expect(projectTap(byRepo(pinned, '/r/b'), '/r/b')).toEqual({ kind: 'collapse', scope })
    expect(byRepo(applyFolds(pinned, { [scope]: true }), '/r/b').collapsed).toBe(true)
  })

  it('with no focus nothing collapses, so a tap on any project folds it', () => {
    const m = applyProjectAccordion(base, null, {})
    for (const root of ['/r/a', '/r/b']) expect(projectTap(byRepo(m, root), root).kind).toBe('collapse')
  })

  it('applyFolds keeps the model when nothing is folded', () => {
    const m = applyProjectAccordion(base, '/r/a-wt/feat', {})
    expect(applyFolds(m, {})).toBe(m)
    expect(applyFolds(m, { [byRepo(m, '/r/a').scope]: false })).toBe(m)
  })
})

describe('title tap: back to the overview', () => {
  it('the overview is the project list focused on the active worktree, nothing folded or toggled', () => {
    expect(overviewState('/r/a')).toEqual({ view: 'projects', focusPath: '/r/a', folded: {}, tabOverrides: {} })
    expect(isOverview(overviewState('/r/a'), '/r/a')).toBe(true)
    expect(isOverview(overviewState(null), null)).toBe(true)
  })
  it('the inbox is not the overview', () => {
    expect(isOverview({ ...overviewState('/r/a'), view: 'inbox' }, '/r/a')).toBe(false)
  })
  it('focus moved to another project is not the overview', () => {
    expect(isOverview({ ...overviewState('/r/a'), focusPath: '/r/b' }, '/r/a')).toBe(false)
  })
  it('a fold or tab toggle from a tap is not the overview', () => {
    expect(isOverview({ ...overviewState('/r/a'), folded: { a: true } }, '/r/a')).toBe(false)
    expect(isOverview({ ...overviewState('/r/a'), tabOverrides: { '/r/a': false } }, '/r/a')).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import type { PtyStatus, TerminalTab } from '../../src/shared/state/terminals'
import { FLICK_VELOCITY, dragProgress, drawerWidth, othersNeedApproval, settlesOpen } from '../src/drawer-model'

describe('drawerWidth', () => {
  it('is 85% of a phone screen', () => {
    expect(drawerWidth(390)).toBe(332)
  })
  it('caps at 360pt on wide screens', () => {
    expect(drawerWidth(430)).toBe(360)
    expect(drawerWidth(1024)).toBe(360)
  })
})

describe('dragProgress', () => {
  it('follows the finger from closed', () => {
    expect(dragProgress(0, 100, 400)).toBe(0.25)
  })
  it('follows the finger back from open', () => {
    expect(dragProgress(1, -100, 400)).toBe(0.75)
  })
  it('clamps past either end', () => {
    expect(dragProgress(0, 900, 400)).toBe(1)
    expect(dragProgress(1, -900, 400)).toBe(0)
    expect(dragProgress(0, -50, 400)).toBe(0)
  })
})

describe('settlesOpen', () => {
  it('a slow release settles on the nearer side', () => {
    expect(settlesOpen(0.6, 0)).toBe(true)
    expect(settlesOpen(0.4, 0)).toBe(false)
    expect(settlesOpen(0.6, -(FLICK_VELOCITY - 1))).toBe(true)
  })
  it('a flick goes the way it was thrown, wherever the drawer is', () => {
    expect(settlesOpen(0.1, FLICK_VELOCITY)).toBe(true)
    expect(settlesOpen(0.9, -FLICK_VELOCITY)).toBe(false)
  })
})

describe('othersNeedApproval', () => {
  const tab = (id: string) => ({ id, type: 'json-claude', label: id }) as TerminalTab
  const tabs = { '/a': [tab('a1'), tab('a2')], '/b': [tab('b1')] }
  it('is set by any tab of another worktree needing approval', () => {
    const statuses: Record<string, PtyStatus> = { a1: 'processing', b1: 'needs-approval' }
    expect(othersNeedApproval(tabs, statuses, '/a')).toBe(true)
  })
  it('ignores the worktree on screen', () => {
    const statuses: Record<string, PtyStatus> = { a2: 'needs-approval', b1: 'waiting' }
    expect(othersNeedApproval(tabs, statuses, '/a')).toBe(false)
  })
  it('counts every worktree with none on screen', () => {
    expect(othersNeedApproval(tabs, { a2: 'needs-approval' }, null)).toBe(true)
  })
})

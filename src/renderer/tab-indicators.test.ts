import { describe, expect, it } from 'vitest'
import type { PtyStatus, TerminalTab } from '../shared/state/terminals'
import { reviewIconSpec, tabKindIconSpec, tabStatusSpec } from './tab-indicators'

const TYPES: TerminalTab['type'][] = ['agent', 'json-claude', 'shell', 'review', 'file', 'diff', 'browser']
const STATUSES: (PtyStatus | undefined)[] = [undefined, 'idle', 'processing', 'waiting', 'needs-approval']

describe('tabKindIconSpec', () => {
  it('maps every tab type to the sidebar icon', () => {
    expect(Object.fromEntries(TYPES.map((t) => [t, tabKindIconSpec(t)]))).toEqual({
      agent: { kind: 'agent' },
      'json-claude': { kind: 'agent' },
      shell: { kind: 'lucide', icon: 'SquareTerminal' },
      review: { kind: 'review' },
      file: { kind: 'lucide', icon: 'FileText' },
      diff: { kind: 'lucide', icon: 'GitCompare' },
      browser: { kind: 'lucide', icon: 'Globe' }
    })
  })
})

describe('tabStatusSpec', () => {
  it('agent and chat tabs: spinner while working, dots while waiting or needing approval, nothing when idle', () => {
    for (const type of ['agent', 'json-claude'] as const) {
      expect(tabStatusSpec(type, 'processing', null)).toEqual({ shape: 'spinner', color: 'success', label: 'Working...' })
      expect(tabStatusSpec(type, 'waiting', null)).toEqual({ shape: 'dot', color: 'warning', pulse: false, label: 'Waiting for input' })
      expect(tabStatusSpec(type, 'needs-approval', null)).toEqual({ shape: 'dot', color: 'danger', pulse: true, label: 'Needs approval' })
      expect(tabStatusSpec(type, 'idle', null)).toBeNull()
      expect(tabStatusSpec(type, undefined, null)).toBeNull()
    }
  })

  it('shells show only a running command, whatever their PTY status', () => {
    for (const status of STATUSES) {
      expect(tabStatusSpec('shell', status, { active: true, processName: 'npm' })).toEqual({ shape: 'spinner', color: 'fg-bright', label: 'Running: npm' })
      expect(tabStatusSpec('shell', status, { active: false })).toBeNull()
      expect(tabStatusSpec('shell', status, null)).toBeNull()
    }
    expect(tabStatusSpec('shell', undefined, { active: true })).toMatchObject({ label: 'Running: ?' })
  })

  it('an asleep or exited (idle) shell or chat draws no mark — no error-style icon', () => {
    // Asleep and exited tabs report no PTY status (or idle); the row conveys
    // asleep with an italic label alone.
    expect(tabStatusSpec('shell', undefined, { active: false })).toBeNull()
    expect(tabStatusSpec('shell', 'idle', null)).toBeNull()
    expect(tabStatusSpec('json-claude', 'idle', null)).toBeNull()
    expect(tabStatusSpec('json-claude', undefined, null)).toBeNull()
  })

  it('file, diff, browser and review tabs have no PTY, so no mark (and shell activity never applies)', () => {
    for (const type of ['file', 'diff', 'browser', 'review'] as const) {
      expect(tabStatusSpec(type, undefined, { active: true })).toBeNull()
      expect(tabStatusSpec(type, 'idle', { active: true })).toBeNull()
    }
  })
})

describe('reviewIconSpec', () => {
  it('maps each verdict', () => {
    expect(reviewIconSpec({ kind: 'approve', unsent: false }, undefined)).toEqual({ icon: 'CircleCheck', color: 'success', label: 'Approved', unsent: false })
    expect(reviewIconSpec({ kind: 'changes-requested', unsent: true }, undefined)).toEqual({
      icon: 'CircleAlert',
      color: 'warning',
      label: 'Changes requested · not sent',
      unsent: true
    })
    expect(reviewIconSpec({ kind: 'comment', unsent: false }, undefined)).toMatchObject({ icon: 'MessageSquare', color: 'info' })
  })

  it('follows the reviewer while a review is in progress', () => {
    expect(reviewIconSpec({ kind: 'reviewing', unsent: false }, 'processing')).toMatchObject({ icon: 'Loader2', color: 'accent', spin: true })
    expect(reviewIconSpec({ kind: 'reviewing', unsent: false }, 'needs-approval')).toMatchObject({ icon: 'ListChecks', color: 'danger', pulse: true })
    // An idle reviewer has stalled: no spinner that would never stop.
    for (const s of [undefined, 'idle', 'waiting'] as const) {
      expect(reviewIconSpec({ kind: 'reviewing', unsent: false }, s)).toMatchObject({ icon: 'ListChecks', color: 'accent', faded: true })
    }
  })

  it('no review: nothing, or for a Review tab the plain kind icon in the row colour', () => {
    expect(reviewIconSpec({ kind: 'none', unsent: false }, undefined)).toBeNull()
    expect(reviewIconSpec({ kind: 'none', unsent: false }, undefined, true)).toEqual({ icon: 'ListChecks', color: null, label: 'No agent review', unsent: false })
  })
})

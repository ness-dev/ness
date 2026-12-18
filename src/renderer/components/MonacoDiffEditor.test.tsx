// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type * as Monaco from 'monaco-editor'

// monaco-setup pulls in Vite `?worker` imports that vitest can't resolve.
vi.mock('../monaco-setup', () => ({ detectMonacoLanguage: () => 'plaintext' }))
vi.mock('./ReportIssueScreen', () => ({ openReportIssueFor: vi.fn() }))
const logError = vi.fn()
vi.mock('../backend', () => ({ getBackend: () => ({ logError }) }))

// The minimum jsdom is missing for a real Monaco diff editor to construct.
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
;(document as unknown as Record<string, unknown>).queryCommandSupported ??= () => false
const win = window as unknown as Record<string, unknown>
win.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {}
})
win.CSS ??= { escape: (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c}`) }
win.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
  return new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 7 }) : k === 'canvas' ? this : () => {}),
    set: (t, k, v) => ((t[k] = v), true)
  })
} as unknown as typeof HTMLCanvasElement.prototype.getContext

let monaco: typeof Monaco
let MonacoDiffEditor: typeof import('./MonacoDiffEditor').MonacoDiffEditor
let ErrorBoundary: typeof import('./ErrorBoundary').ErrorBoundary

// Transforming all of monaco-editor takes seconds alone, and well past the
// default hook timeout when the full suite is competing for CPU.
beforeAll(async () => {
  monaco = await import('monaco-editor')
  MonacoDiffEditor = (await import('./MonacoDiffEditor')).MonacoDiffEditor
  ErrorBoundary = (await import('./ErrorBoundary')).ErrorBoundary
}, 60_000)

let host: HTMLDivElement
let root: Root
const consoleErrors: string[] = []

beforeEach(() => {
  logError.mockClear()
  consoleErrors.length = 0
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    consoleErrors.push(args.map((a) => (a instanceof Error ? `${a.stack}` : String(a))).join(' '))
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  monaco?.editor.getModels().forEach((m) => m.dispose())
  vi.restoreAllMocks()
})

// What production logged on Dec 14 and Dec 17: Monaco's DisposableStore
// aggregates the failures of both sides' CodeEditorWidgets.
function disposeFailure(): AggregateError {
  return new AggregateError(
    [new Error('original side failed to dispose'), new Error('modified side failed to dispose')],
    'Encountered errors while disposing of store'
  )
}

// Runs Monaco's real dispose, then fails the way production did.
function failOnDispose(editor: Monaco.editor.IStandaloneDiffEditor): void {
  const realDispose = editor.dispose.bind(editor)
  editor.dispose = () => {
    realDispose()
    throw disposeFailure()
  }
}

// Stands in for the per-worktree WorkspaceView: its own boundary, plus the
// Review pane's boundary, both inside the subtree a worktree delete removes.
function Workspace({ children }: { children: ReactNode }): JSX.Element {
  return (
    <ErrorBoundary label="workspace">
      <ErrorBoundary label="pane:review">{children}</ErrorBoundary>
    </ErrorBoundary>
  )
}

function App({ workspaceOpen, children }: { workspaceOpen: boolean; children: ReactNode }): JSX.Element {
  return (
    <ErrorBoundary label="app:root" showReload>
      <div data-testid="app-alive">sidebar</div>
      {workspaceOpen && <Workspace>{children}</Workspace>}
    </ErrorBoundary>
  )
}

const caughtBy = (): string[] => logError.mock.calls.map((c) => c[0] as string)
const appAlive = (): boolean => host.querySelector('[data-testid="app-alive"]') !== null

describe('teardown throws inside a deleted worktree', () => {
  // Characterization of React, not of our code: this is why a bulk delete
  // turned a pane-sized failure into a whole-window crash.
  it('skip the deleted subtree’s own boundaries and land on the nearest mounted one', () => {
    function ThrowsOnCleanup(): null {
      useEffect(() => () => {
        throw disposeFailure()
      }, [])
      return null
    }
    act(() => root.render(<App workspaceOpen><ThrowsOnCleanup /></App>))
    act(() => root.render(<App workspaceOpen={false}><ThrowsOnCleanup /></App>))

    expect(caughtBy()).toEqual(['app:root'])
    expect(appAlive()).toBe(false)
  })

  it('keeps the app up when the review diff editor fails to dispose', () => {
    const diff = (
      <MonacoDiffEditor original={'a\nb\nc\n'} modified={'a\nx\nc\n'} onEditorMount={failOnDispose} />
    )
    act(() => root.render(<App workspaceOpen>{diff}</App>))
    expect(host.querySelector('.monaco-diff-editor')).not.toBeNull()

    act(() => root.render(<App workspaceOpen={false}>{diff}</App>))

    expect(caughtBy()).toEqual([])
    expect(appAlive()).toBe(true)
  })
})

describe('MonacoDiffEditor teardown', () => {
  it('still disposes both models when the editor fails to dispose', () => {
    act(() =>
      root.render(<MonacoDiffEditor original={'a\n'} modified={'b\n'} onEditorMount={failOnDispose} />)
    )
    expect(monaco.editor.getModels()).toHaveLength(2)

    act(() => root.render(<div />))

    expect(monaco.editor.getModels()).toHaveLength(0)
  })

  it('logs every inner error of the aggregate, with its stack', () => {
    act(() =>
      root.render(<MonacoDiffEditor original={'a\n'} modified={'b\n'} onEditorMount={failOnDispose} />)
    )
    act(() => root.render(<div />))

    const logged = consoleErrors.join('\n')
    expect(logged).toContain('original side failed to dispose')
    expect(logged).toContain('modified side failed to dispose')
    expect(logged).toMatch(/modified side failed to dispose\n\s+at /)
  })
})

describe('ErrorBoundary reporting', () => {
  it('includes each AggregateError entry and its stack in what it logs', () => {
    function Throws(): null {
      throw disposeFailure()
    }
    act(() => root.render(<ErrorBoundary label="pane:review"><Throws /></ErrorBoundary>))

    expect(logError).toHaveBeenCalledTimes(1)
    const [label, error] = logError.mock.calls[0] as [string, { stack: string }]
    expect(label).toBe('pane:review')
    expect(error.stack).toContain('Encountered errors while disposing of store')
    expect(error.stack).toMatch(/original side failed to dispose\n\s+at /)
    expect(error.stack).toMatch(/modified side failed to dispose\n\s+at /)
  })
})

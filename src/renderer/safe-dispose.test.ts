import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeDispose } from './safe-dispose'

afterEach(() => vi.restoreAllMocks())

describe('safeDispose', () => {
  it('disposes every item even when an earlier one throws, and never throws itself', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const editor = {
      dispose: vi.fn(() => {
        throw new AggregateError([new Error('original side'), new Error('modified side')], 'store')
      })
    }
    const model = { dispose: vi.fn(() => { throw new Error('model listener') }) }
    const other = { dispose: vi.fn() }

    expect(() => safeDispose('Host', editor, model, null, other)).not.toThrow()

    expect(other.dispose).toHaveBeenCalledOnce()
    const text = logged.mock.calls.map((c) => String(c[0])).join('\n')
    expect(text).toContain('[Host] failed to dispose')
    expect(text).toContain('original side')
    expect(text).toContain('modified side')
    expect(text).toContain('model listener')
  })
})

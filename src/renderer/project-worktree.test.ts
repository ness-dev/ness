import { describe, expect, it } from 'vitest'
import { parseLastWorktreeMap, pickProjectWorktree } from './project-worktree'

describe('pickProjectWorktree', () => {
  const worktreePaths = ['/a', '/a-wt/one', '/b']

  it('opens the remembered worktree when coming from another project', () => {
    expect(
      pickProjectWorktree({ homePath: '/a', remembered: '/a-wt/one', activeInProject: false, worktreePaths })
    ).toBe('/a-wt/one')
  })

  it('opens main on a click inside the current project', () => {
    expect(
      pickProjectWorktree({ homePath: '/a', remembered: '/a-wt/one', activeInProject: true, worktreePaths })
    ).toBe('/a')
  })

  it('opens main when the remembered worktree is gone', () => {
    expect(
      pickProjectWorktree({ homePath: '/a', remembered: '/a-wt/deleted', activeInProject: false, worktreePaths })
    ).toBe('/a')
  })

  it('opens main when nothing is remembered', () => {
    expect(
      pickProjectWorktree({ homePath: '/a', remembered: undefined, activeInProject: false, worktreePaths })
    ).toBe('/a')
  })
})

describe('parseLastWorktreeMap', () => {
  it('reads a stored map', () => {
    expect(parseLastWorktreeMap('{"/a":"/a-wt/one"}')).toEqual({ '/a': '/a-wt/one' })
  })

  it('is empty for nothing stored', () => {
    expect(parseLastWorktreeMap(null)).toEqual({})
  })

  it('is empty for broken JSON or another shape', () => {
    expect(parseLastWorktreeMap('{')).toEqual({})
    expect(parseLastWorktreeMap('["/a"]')).toEqual({})
  })

  it('drops entries that are not strings', () => {
    expect(parseLastWorktreeMap('{"/a":"/a-wt/one","/b":3}')).toEqual({ '/a': '/a-wt/one' })
  })
})

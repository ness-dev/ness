import { describe, expect, it } from 'vitest'
import { FLICK_VELOCITY, dragProgress, drawerWidth, settlesOpen } from '../src/drawer-model'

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

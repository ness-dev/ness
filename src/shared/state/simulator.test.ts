import { describe, it, expect } from 'vitest'
import { initialSimulator, simulatorReducer, type SimulatorState } from './simulator'

describe('simulatorReducer', () => {
  it('availabilityChanged flips the flag and is a no-op when unchanged', () => {
    const on = simulatorReducer(initialSimulator, { type: 'simulator/availabilityChanged', payload: true })
    expect(on.available).toBe(true)
    expect(simulatorReducer(on, { type: 'simulator/availabilityChanged', payload: true })).toBe(on)
  })

  it('tabStateChanged replaces the tab state and keeps identity for identical states', () => {
    let state: SimulatorState = initialSimulator
    state = simulatorReducer(state, {
      type: 'simulator/tabStateChanged',
      payload: { tabId: 's1', state: { status: 'starting' } }
    })
    expect(state.byTab.s1).toEqual({ status: 'starting' })

    state = simulatorReducer(state, {
      type: 'simulator/tabStateChanged',
      payload: {
        tabId: 's1',
        state: { status: 'streaming', deviceName: 'iPhone', displayWidth: 1206, displayHeight: 2622 }
      }
    })
    expect(state.byTab.s1.status).toBe('streaming')
    expect(state.byTab.s1.deviceName).toBe('iPhone')

    const again = simulatorReducer(state, {
      type: 'simulator/tabStateChanged',
      payload: {
        tabId: 's1',
        state: { status: 'streaming', deviceName: 'iPhone', displayWidth: 1206, displayHeight: 2622 }
      }
    })
    expect(again).toBe(state)
  })

  it('tabRemoved drops the entry and is a no-op for unknown tabs', () => {
    const withTab = simulatorReducer(initialSimulator, {
      type: 'simulator/tabStateChanged',
      payload: { tabId: 's1', state: { status: 'idle' } }
    })
    const removed = simulatorReducer(withTab, { type: 'simulator/tabRemoved', payload: 's1' })
    expect(removed.byTab).toEqual({})
    expect(simulatorReducer(removed, { type: 'simulator/tabRemoved', payload: 's1' })).toBe(removed)
  })
})

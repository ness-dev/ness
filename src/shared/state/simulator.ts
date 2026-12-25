// iOS Simulator tabs. The pane tree owns which device a tab shows
// (`TerminalTab.simulatorUdid`); this slice holds what every viewer needs
// to render the tab's chrome: whether this backend can run simulators at
// all, and each tab's stream status. Frames themselves are NOT state, they
// ride the `simulator:frame` signal (see "High-frequency streams" in
// CLAUDE.md).

export type SimulatorStreamStatus = 'idle' | 'starting' | 'streaming' | 'error'

export interface SimulatorTabState {
  status: SimulatorStreamStatus
  deviceName?: string
  /** Device framebuffer size in pixels, from the helper's ready event. */
  displayWidth?: number
  displayHeight?: number
  error?: string
}

export interface SimulatorState {
  /** True when this backend is a Mac with Xcode's CoreSimulator and the
   *  bundled helper. Probed once at boot; the renderer hides the "new
   *  Simulator tab" affordance otherwise. */
  available: boolean
  byTab: Record<string, SimulatorTabState>
}

export type SimulatorEvent =
  | { type: 'simulator/availabilityChanged'; payload: boolean }
  | {
      type: 'simulator/tabStateChanged'
      payload: { tabId: string; state: SimulatorTabState }
    }
  | { type: 'simulator/tabRemoved'; payload: string }

export const initialSimulator: SimulatorState = {
  available: false,
  byTab: {}
}

function sameTabState(a: SimulatorTabState | undefined, b: SimulatorTabState): boolean {
  return (
    !!a &&
    a.status === b.status &&
    a.deviceName === b.deviceName &&
    a.displayWidth === b.displayWidth &&
    a.displayHeight === b.displayHeight &&
    a.error === b.error
  )
}

export function simulatorReducer(state: SimulatorState, event: SimulatorEvent): SimulatorState {
  switch (event.type) {
    case 'simulator/availabilityChanged': {
      if (state.available === event.payload) return state
      return { ...state, available: event.payload }
    }
    case 'simulator/tabStateChanged': {
      const { tabId, state: next } = event.payload
      if (sameTabState(state.byTab[tabId], next)) return state
      return { ...state, byTab: { ...state.byTab, [tabId]: next } }
    }
    case 'simulator/tabRemoved': {
      const tabId = event.payload
      if (!(tabId in state.byTab)) return state
      const { [tabId]: _dropped, ...rest } = state.byTab
      void _dropped
      return { ...state, byTab: rest }
    }
    default: {
      const _exhaustive: never = event
      void _exhaustive
      return state
    }
  }
}

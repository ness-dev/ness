// Types shared by the main-process SimulatorManager and its clients.

export interface SimulatorDevice {
  udid: string
  name: string
  /** simctl's state string: 'Booted', 'Shutdown', 'Booting', … */
  state: string
  /** Human-readable runtime, e.g. "iOS 27.0". */
  runtime: string
  deviceTypeIdentifier?: string
}

export type SimulatorTouchPhase = 'down' | 'move' | 'up'

export type SimulatorButton = 'home' | 'lock' | 'volumeUp' | 'volumeDown' | 'siri'

export const SIMULATOR_BUTTONS: readonly SimulatorButton[] = [
  'home',
  'lock',
  'volumeUp',
  'volumeDown',
  'siri'
]

import { describe, it, expect } from 'vitest'
import { HelperRecordParser, SimulatorManager, parseSimctlDevices } from './simulator-manager'
import type { StateEvent } from '../shared/state'

function record(type: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(5)
  header[0] = type.charCodeAt(0)
  header.writeUInt32BE(payload.length, 1)
  return Buffer.concat([header, payload])
}

function frame(width: number, height: number, jpeg: Buffer): Buffer {
  const dims = Buffer.alloc(8)
  dims.writeUInt32BE(width, 0)
  dims.writeUInt32BE(height, 4)
  return record('F', Buffer.concat([dims, jpeg]))
}

describe('HelperRecordParser', () => {
  it('parses frames and JSON events, even when split across chunks', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    const stream = Buffer.concat([
      record('J', Buffer.from(JSON.stringify({ event: 'ready', name: 'iPhone' }))),
      frame(460, 1000, jpeg)
    ])
    const parser = new HelperRecordParser()
    const out = [
      ...parser.push(stream.subarray(0, 3)),
      ...parser.push(stream.subarray(3, 20)),
      ...parser.push(stream.subarray(20))
    ]
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({ type: 'event', event: { event: 'ready', name: 'iPhone' } })
    expect(out[1].type).toBe('frame')
    if (out[1].type === 'frame') {
      expect(out[1].frame.width).toBe(460)
      expect(out[1].frame.height).toBe(1000)
      expect(out[1].frame.data.equals(jpeg)).toBe(true)
    }
  })

  it('skips malformed JSON without wedging the stream', () => {
    const parser = new HelperRecordParser()
    const out = parser.push(
      Buffer.concat([record('J', Buffer.from('{not json')), record('J', Buffer.from('{"event":"log"}'))])
    )
    expect(out).toEqual([{ type: 'event', event: { event: 'log' } }])
  })
})

describe('parseSimctlDevices', () => {
  it('keeps available iOS devices and puts booted ones first', () => {
    const json = JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-26-0': [
          { udid: 'A', name: 'iPhone 17', state: 'Shutdown', isAvailable: true }
        ],
        'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [
          { udid: 'B', name: 'iPhone 18 Pro', state: 'Shutdown', isAvailable: true },
          { udid: 'C', name: 'iPhone 18', state: 'Booted', isAvailable: true },
          { udid: 'D', name: 'Broken', state: 'Shutdown', isAvailable: false }
        ],
        'com.apple.CoreSimulator.SimRuntime.watchOS-26-0': [
          { udid: 'W', name: 'Watch', state: 'Booted', isAvailable: true }
        ]
      }
    })
    const devices = parseSimctlDevices(json)
    expect(devices.map((d) => d.udid)).toEqual(['C', 'B', 'A'])
    expect(devices[0].runtime).toBe('iOS 27.0')
  })
})

describe('SimulatorManager', () => {
  function makeManager(): { manager: SimulatorManager; events: StateEvent[] } {
    const events: StateEvent[] = []
    const manager = new SimulatorManager({
      helperPath: '/nonexistent/ness-sim',
      dispatch: (e) => events.push(e),
      sendSignal: () => undefined,
      log: () => undefined
    })
    return { manager, events }
  }

  it('keeps a subscription that arrives before the tab is reconciled', () => {
    const { manager, events } = makeManager()
    manager.subscribe('client-1', 'sim-1')
    expect(events).toEqual([])
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    // Not available on this host (never probed), so starting reports an
    // error; what matters is that the early subscriber triggered a start.
    const last = events[events.length - 1]
    expect(last).toMatchObject({
      type: 'simulator/tabStateChanged',
      payload: { tabId: 'sim-1', state: { status: 'error' } }
    })
  })

  it('drops tab state when the tab leaves the pane tree', () => {
    const { manager, events } = makeManager()
    manager.reconcile(new Map([['sim-1', undefined]]))
    manager.reconcile(new Map())
    expect(events[events.length - 1]).toEqual({ type: 'simulator/tabRemoved', payload: 'sim-1' })
  })
})

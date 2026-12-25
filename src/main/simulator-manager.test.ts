import { describe, it, expect, vi, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import type { ChildProcessWithoutNullStreams } from 'child_process'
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


/** A stand-in for the ness-sim process: the test writes helper records to
 *  its stdout and reads the JSON commands the manager writes to stdin. */
class FakeHelper extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  commands: Array<Record<string, unknown>> = []
  constructor(public args: string[]) {
    super()
    this.stdin.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) this.commands.push(JSON.parse(line))
    })
    this.stdin.on('finish', () => this.exit(0))
  }
  get udid(): string {
    return this.args[this.args.indexOf('--udid') + 1]
  }
  sendFrame(jpeg = Buffer.from([1, 2, 3])): void {
    this.stdout.write(frame(460, 1000, jpeg))
  }
  sendEvent(event: Record<string, unknown>): void {
    this.stdout.write(record('J', Buffer.from(JSON.stringify(event))))
  }
  exit(code: number): void {
    if (this.exitCode !== null) return
    this.exitCode = code
    this.emit('exit', code, null)
  }
  kill(): boolean {
    this.exit(137)
    return true
  }
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r))

function setup() {
  const events: StateEvent[] = []
  const sent: Array<{ to: string[]; name: string; args: unknown[] }> = []
  const helpers: FakeHelper[] = []
  const simctlCalls: string[][] = []
  const manager = new SimulatorManager({
    helperPath: '/fake/ness-sim',
    dispatch: (e) => events.push(e),
    sendSignalTo: (to, name, ...args) => sent.push({ to: [...to], name, args }),
    log: () => undefined,
    spawnHelper: (_path, args) => {
      const h = new FakeHelper(args)
      helpers.push(h)
      return h as unknown as ChildProcessWithoutNullStreams
    },
    runSimctl: async (args) => {
      simctlCalls.push(args)
      return ''
    },
    checkAvailable: async () => true
  })
  const lastState = (tabId: string) =>
    [...events]
      .reverse()
      .find((e) => e.type === 'simulator/tabStateChanged' && e.payload.tabId === tabId) as
      | Extract<StateEvent, { type: 'simulator/tabStateChanged' }>
      | undefined
  return { manager, events, sent, helpers, simctlCalls, lastState }
}

describe('SimulatorManager', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps a subscription that arrives before the tab is reconciled', async () => {
    const { manager, helpers } = setup()
    await manager.probeAvailability()
    manager.subscribe('client-1', 'sim-1')
    expect(helpers).toHaveLength(0)
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    expect(helpers.map((h) => h.udid)).toEqual(['UDID-1'])
  })

  it('sends frames only to subscribers, and the current frame to a late joiner alone', async () => {
    const { manager, sent, helpers, lastState } = setup()
    await manager.probeAvailability()
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    manager.subscribe('a', 'sim-1')
    helpers[0].sendEvent({ event: 'ready', name: 'iPhone', displayWidth: 1206, displayHeight: 2622 })
    helpers[0].sendFrame()
    await flush()
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toEqual(['a'])
    expect(sent[0].name).toBe('simulator:frame')
    expect(lastState('sim-1')?.payload.state).toMatchObject({ status: 'streaming', deviceName: 'iPhone' })

    manager.subscribe('b', 'sim-1')
    expect(sent).toHaveLength(2)
    expect(sent[1].to).toEqual(['b'])
    expect(helpers).toHaveLength(1)
  })

  it('moves subscribers to a fresh helper when the tab switches device', async () => {
    const { manager, helpers, sent } = setup()
    await manager.probeAvailability()
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    manager.subscribe('a', 'sim-1')
    manager.reconcile(new Map([['sim-1', 'UDID-2']]))
    await flush()
    expect(helpers.map((h) => h.udid)).toEqual(['UDID-1', 'UDID-2'])
    expect(helpers[0].exitCode).not.toBeNull()
    helpers[1].sendFrame()
    await flush()
    expect(sent.at(-1)?.to).toEqual(['a'])
  })

  it('stops the helper a while after the last viewer leaves', async () => {
    vi.useFakeTimers()
    const { manager, helpers, lastState } = setup()
    await manager.probeAvailability()
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    manager.subscribe('a', 'sim-1')
    manager.unsubscribe('a', 'sim-1')
    vi.advanceTimersByTime(14_000)
    expect(helpers[0].stdin.writableEnded).toBe(false)
    vi.advanceTimersByTime(2_000)
    // Closing stdin is how the manager tells the helper to exit.
    expect(helpers[0].stdin.writableEnded).toBe(true)
    expect(lastState('sim-1')?.payload.state.status).toBe('idle')
  })

  it('reports a helper exit as an error and restarts waiting tabs after bootDevice', async () => {
    const { manager, helpers, simctlCalls, lastState } = setup()
    await manager.probeAvailability()
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    manager.subscribe('a', 'sim-1')
    helpers[0].sendEvent({ event: 'error', code: 'not_booted', message: 'The simulator is not booted' })
    await flush()
    helpers[0].exit(1)
    expect(lastState('sim-1')?.payload.state).toMatchObject({
      status: 'error',
      error: 'The simulator is not booted'
    })
    await manager.bootDevice('UDID-1')
    expect(simctlCalls.map((c) => c[0])).toEqual(['boot', 'bootstatus'])
    expect(helpers).toHaveLength(2)
    expect(helpers[1].udid).toBe('UDID-1')
  })

  it('resolves captureFrame with null when the helper exits before a frame', async () => {
    const { manager, helpers } = setup()
    await manager.probeAvailability()
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    const pending = manager.captureFrame('sim-1')
    expect(helpers).toHaveLength(1)
    helpers[0].exit(1)
    await expect(pending).resolves.toBeNull()
  })

  it('writes touch and button commands to the helper', async () => {
    const { manager, helpers } = setup()
    await manager.probeAvailability()
    manager.reconcile(new Map([['sim-1', 'UDID-1']]))
    manager.subscribe('a', 'sim-1')
    expect(manager.touch('sim-1', 'down', 0.25, 0.5)).toBe(true)
    expect(manager.button('sim-1', 'home')).toBe(true)
    await flush()
    expect(helpers[0].commands).toEqual([
      { cmd: 'touch', phase: 'down', x: 0.25, y: 0.5 },
      { cmd: 'button', button: 'home', phase: 'press' }
    ])
  })

  it('drops tab state when the tab leaves the pane tree', () => {
    const { manager, events } = setup()
    manager.reconcile(new Map([['sim-1', undefined]]))
    manager.reconcile(new Map())
    expect(events.at(-1)).toEqual({ type: 'simulator/tabRemoved', payload: 'sim-1' })
  })
})

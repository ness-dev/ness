// Owns the `ness-sim` helper processes behind Simulator tabs.
//
// One helper per tab that has a device and at least one viewer. Helpers
// are started lazily when a client subscribes (the tab became visible) or
// an agent asks for a screenshot/tap, and stopped a little after the last
// subscriber leaves, so a hidden tab costs nothing. Frames go out on the
// `simulator:frame` signal as base64 JPEG: signals are JSON-encoded on
// the WebSocket transport, so a Buffer would balloon into a number array.
//
// Device discovery and boot go through `xcrun simctl`, the supported CLI;
// only streaming and input need the private-framework helper.

import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync } from 'fs'
import { promisify } from 'util'
import type { SimulatorTabState } from '../shared/state/simulator'
import type { StateEvent } from '../shared/state'
import type { SimulatorButton, SimulatorDevice, SimulatorTouchPhase } from '../shared/simulator'

const execFileAsync = promisify(execFile)

/** How long a helper outlives its last viewer. Long enough to survive tab
 *  switching and pane re-layout without a cold restart. */
const IDLE_STOP_MS = 15_000

export interface SimulatorFrame {
  /** JPEG bytes. */
  data: Buffer
  width: number
  height: number
}

export type HelperRecord =
  | { type: 'frame'; frame: SimulatorFrame }
  | { type: 'event'; event: Record<string, unknown> }

/** Splits the helper's stdout into records: [type:u8][len:u32 BE][payload].
 *  'F' payloads start with [width:u32 BE][height:u32 BE]. */
export class HelperRecordParser {
  private buf: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): HelperRecord[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    const out: HelperRecord[] = []
    while (this.buf.length >= 5) {
      const len = this.buf.readUInt32BE(1)
      if (this.buf.length < 5 + len) break
      const type = String.fromCharCode(this.buf[0])
      const payload = this.buf.subarray(5, 5 + len)
      this.buf = this.buf.subarray(5 + len)
      if (type === 'F' && payload.length >= 8) {
        out.push({
          type: 'frame',
          frame: {
            width: payload.readUInt32BE(0),
            height: payload.readUInt32BE(4),
            // Copy out: the slice would otherwise pin the whole read chunk.
            data: Buffer.from(payload.subarray(8))
          }
        })
      } else if (type === 'J') {
        try {
          const event = JSON.parse(payload.toString('utf8'))
          if (event && typeof event === 'object') out.push({ type: 'event', event })
        } catch {
          // A malformed line is a helper bug; skip it rather than wedge the stream.
        }
      }
    }
    return out
  }
}

/** Parse `xcrun simctl list devices available -j`, keeping iOS devices. */
export function parseSimctlDevices(json: string): SimulatorDevice[] {
  const parsed = JSON.parse(json) as {
    devices?: Record<string, Array<{ udid: string; name: string; state: string; isAvailable?: boolean; deviceTypeIdentifier?: string }>>
  }
  const out: SimulatorDevice[] = []
  for (const [runtimeId, devices] of Object.entries(parsed.devices ?? {})) {
    const m = /SimRuntime\.iOS-(\d+)-(\d+)/.exec(runtimeId)
    if (!m) continue
    const runtime = `iOS ${m[1]}.${m[2]}`
    for (const d of devices) {
      if (d.isAvailable === false) continue
      out.push({
        udid: d.udid,
        name: d.name,
        state: d.state,
        runtime,
        deviceTypeIdentifier: d.deviceTypeIdentifier
      })
    }
  }
  // Booted first, then newest runtime, then name: the likeliest pick on top.
  return out.sort(
    (a, b) =>
      Number(b.state === 'Booted') - Number(a.state === 'Booted') ||
      b.runtime.localeCompare(a.runtime, undefined, { numeric: true }) ||
      a.name.localeCompare(b.name, undefined, { numeric: true })
  )
}

interface Session {
  tabId: string
  udid: string
  proc: ChildProcessWithoutNullStreams | null
  subscribers: Set<string>
  lastFrame: SimulatorFrame | null
  frameWaiters: Array<(frame: SimulatorFrame | null) => void>
  stopTimer: NodeJS.Timeout | null
  state: SimulatorTabState
}

export interface SimulatorManagerOptions {
  helperPath: string
  dispatch: (event: StateEvent) => void
  /** Targeted send: frames go only to the clients watching the tab. */
  sendSignalTo: (clientIds: Iterable<string>, name: string, ...args: unknown[]) => void
  log: (message: string) => void
  /** Test seams. Default to the real helper process, `xcrun simctl`, and
   *  the darwin + helper + simctl availability check. */
  spawnHelper?: (helperPath: string, args: string[]) => ChildProcessWithoutNullStreams
  runSimctl?: (args: string[], timeoutMs: number) => Promise<string>
  checkAvailable?: () => Promise<boolean>
}

async function defaultRunSimctl(args: string[], timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync('xcrun', ['simctl', ...args], {
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024
  })
  return stdout
}

export class SimulatorManager {
  private sessions = new Map<string, Session>()
  /** Last device each tab was reconciled with, including tabs without a
   *  session yet; subscribe() needs it to know what to start. */
  private tabDevices = new Map<string, string | undefined>()
  /** Viewers of tabs that have no device yet, or that subscribed before the
   *  first reconcile (boot races the availability probe). Promoted to real
   *  subscribers once the tab has a device. */
  private pendingSubscribers = new Map<string, Set<string>>()
  private available = false

  constructor(private readonly opts: SimulatorManagerOptions) {}

  /** macOS with Xcode's simctl and the bundled helper. */
  async probeAvailability(): Promise<boolean> {
    const ok = this.opts.checkAvailable
      ? await this.opts.checkAvailable()
      : await this.defaultCheckAvailable()
    this.available = ok
    this.opts.dispatch({ type: 'simulator/availabilityChanged', payload: ok })
    return ok
  }

  private async defaultCheckAvailable(): Promise<boolean> {
    if (process.platform !== 'darwin' || !existsSync(this.opts.helperPath)) return false
    try {
      await this.simctl(['help'], 15_000)
      return true
    } catch {
      return false
    }
  }

  private simctl(args: string[], timeoutMs: number): Promise<string> {
    return (this.opts.runSimctl ?? defaultRunSimctl)(args, timeoutMs)
  }

  isAvailable(): boolean {
    return this.available
  }

  async listDevices(): Promise<SimulatorDevice[]> {
    if (!this.available) return []
    return parseSimctlDevices(await this.simctl(['list', 'devices', 'available', '-j'], 30_000))
  }

  /** Boot (if needed) and wait until the device reports booted. */
  async bootDevice(udid: string): Promise<void> {
    if (!this.available) throw new Error('iOS Simulator is not available on this machine')
    try {
      await this.simctl(['boot', udid], 120_000)
    } catch (err) {
      // 149 = "Unable to boot device in current state: Booted".
      const msg = err instanceof Error ? err.message : String(err)
      if (!/current state: Booted/i.test(msg)) throw err
    }
    await this.simctl(['bootstatus', udid, '-b'], 600_000)
    // Tabs on this device were waiting on "not booted"; retry them.
    for (const s of this.sessions.values()) {
      if (s.udid === udid && !s.proc && s.subscribers.size > 0) this.start(s)
    }
  }

  /** Sync with the pane tree: `tabs` maps every simulator tab id to its
   *  device (or undefined while the tab shows its picker). */
  reconcile(tabs: Map<string, string | undefined>): void {
    for (const tabId of [...this.tabDevices.keys()]) {
      if (!tabs.has(tabId)) {
        this.tabDevices.delete(tabId)
        this.pendingSubscribers.delete(tabId)
        this.dropSession(tabId)
        this.opts.dispatch({ type: 'simulator/tabRemoved', payload: tabId })
      }
    }
    for (const [tabId, udid] of tabs) {
      const known = this.tabDevices.has(tabId)
      const prev = this.tabDevices.get(tabId)
      this.tabDevices.set(tabId, udid)
      if (known && prev === udid) continue
      const session = this.sessions.get(tabId)
      if (session && session.udid !== udid) {
        // Device switched: carry viewers over to a fresh session.
        const subs = new Set(session.subscribers)
        this.dropSession(tabId)
        if (udid && subs.size) {
          const next = this.ensureSession(tabId, udid)
          for (const c of subs) next.subscribers.add(c)
          this.start(next)
        } else {
          this.setState(tabId, { status: 'idle' })
        }
      } else if (!session) {
        this.setState(tabId, { status: 'idle' })
      }
    }
    for (const [tabId, clients] of [...this.pendingSubscribers]) {
      if (!this.tabDevices.get(tabId)) continue
      this.pendingSubscribers.delete(tabId)
      for (const clientId of clients) this.subscribe(clientId, tabId)
    }
  }

  subscribe(clientId: string, tabId: string): void {
    const udid = this.tabDevices.get(tabId)
    if (!udid) {
      let pending = this.pendingSubscribers.get(tabId)
      if (!pending) this.pendingSubscribers.set(tabId, (pending = new Set()))
      pending.add(clientId)
      return
    }
    const session = this.ensureSession(tabId, udid)
    session.subscribers.add(clientId)
    if (session.stopTimer) {
      clearTimeout(session.stopTimer)
      session.stopTimer = null
    }
    if (!session.proc) this.start(session)
    else if (session.lastFrame) {
      // A late joiner gets the current picture immediately rather than
      // waiting for the screen to change.
      this.emitFrame(tabId, session.lastFrame, [clientId])
    }
  }

  unsubscribe(clientId: string, tabId: string): void {
    this.pendingSubscribers.get(tabId)?.delete(clientId)
    const session = this.sessions.get(tabId)
    if (!session) return
    session.subscribers.delete(clientId)
    this.scheduleIdleStop(session)
  }

  unsubscribeClient(clientId: string): void {
    for (const pending of this.pendingSubscribers.values()) pending.delete(clientId)
    for (const session of this.sessions.values()) {
      if (session.subscribers.delete(clientId)) this.scheduleIdleStop(session)
    }
  }

  touch(tabId: string, phase: SimulatorTouchPhase, x: number, y: number): boolean {
    return this.send(tabId, { cmd: 'touch', phase, x, y })
  }

  button(tabId: string, button: SimulatorButton, phase: 'down' | 'up' | 'press' = 'press'): boolean {
    return this.send(tabId, { cmd: 'button', button, phase })
  }

  /** Most recent frame, starting the helper for it if nobody is watching.
   *  Used by agents, who may drive a tab nobody has open. */
  async captureFrame(tabId: string, timeoutMs = 10_000): Promise<SimulatorFrame | null> {
    const udid = this.tabDevices.get(tabId)
    if (!udid) return null
    const session = this.ensureSession(tabId, udid)
    if (session.proc && session.lastFrame) {
      this.scheduleIdleStop(session)
      return session.lastFrame
    }
    if (!session.proc) this.start(session)
    this.scheduleIdleStop(session)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        session.frameWaiters = session.frameWaiters.filter((w) => w !== done)
        resolve(session.lastFrame)
      }, timeoutMs)
      const done = (frame: SimulatorFrame | null): void => {
        clearTimeout(timer)
        resolve(frame)
      }
      session.frameWaiters.push(done)
    })
  }

  /** Make sure input for `tabId` has a live helper to go to. */
  async ensureRunning(tabId: string): Promise<boolean> {
    const frame = await this.captureFrame(tabId)
    return !!frame && !!this.sessions.get(tabId)?.proc
  }

  getTabState(tabId: string): SimulatorTabState | undefined {
    return this.sessions.get(tabId)?.state
  }

  dispose(): void {
    for (const tabId of [...this.sessions.keys()]) this.dropSession(tabId)
  }

  // -------------------------------------------------------------------------

  private ensureSession(tabId: string, udid: string): Session {
    let session = this.sessions.get(tabId)
    if (session && session.udid !== udid) {
      this.dropSession(tabId)
      session = undefined
    }
    if (!session) {
      session = {
        tabId,
        udid,
        proc: null,
        subscribers: new Set(),
        lastFrame: null,
        frameWaiters: [],
        stopTimer: null,
        state: { status: 'idle' }
      }
      this.sessions.set(tabId, session)
    }
    return session
  }

  private start(session: Session): void {
    if (session.proc) return
    if (!this.available) {
      this.setSessionState(session, { status: 'error', error: 'iOS Simulator is not available on this machine' })
      return
    }
    this.setSessionState(session, { status: 'starting' })
    const args = ['--udid', session.udid]
    const proc = this.opts.spawnHelper
      ? this.opts.spawnHelper(this.opts.helperPath, args)
      : spawn(this.opts.helperPath, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    session.proc = proc
    const parser = new HelperRecordParser()
    let lastError: string | undefined
    proc.stdout.on('data', (chunk: Buffer) => {
      for (const record of parser.push(chunk)) {
        if (session.proc !== proc) return
        if (record.type === 'frame') {
          session.lastFrame = record.frame
          if (session.state.status !== 'streaming') {
            this.setSessionState(session, { ...session.state, status: 'streaming', error: undefined })
          }
          const waiters = session.frameWaiters
          session.frameWaiters = []
          for (const w of waiters) w(record.frame)
          if (session.subscribers.size > 0) this.emitFrame(session.tabId, record.frame, session.subscribers)
        } else {
          const e = record.event
          if (e.event === 'ready') {
            this.setSessionState(session, {
              status: session.lastFrame ? 'streaming' : 'starting',
              deviceName: typeof e.name === 'string' ? e.name : undefined,
              displayWidth: typeof e.displayWidth === 'number' ? e.displayWidth : undefined,
              displayHeight: typeof e.displayHeight === 'number' ? e.displayHeight : undefined
            })
          } else if (e.event === 'error') {
            lastError = typeof e.message === 'string' ? e.message : 'Simulator helper error'
            this.opts.log(`simulator tab=${session.tabId} ${String(e.code)}: ${lastError}`)
          }
        }
      }
    })
    proc.stderr.on('data', (chunk: Buffer) => {
      this.opts.log(`simulator helper stderr tab=${session.tabId}: ${chunk.toString().trim()}`)
    })
    proc.on('error', (err) => {
      lastError = err.message
    })
    proc.on('exit', (code, signal) => {
      if (session.proc !== proc) return
      session.proc = null
      const waiters = session.frameWaiters
      session.frameWaiters = []
      for (const w of waiters) w(null)
      if (this.sessions.get(session.tabId) !== session) return
      this.opts.log(`simulator helper exited tab=${session.tabId} code=${code} signal=${signal}`)
      this.setSessionState(session, {
        ...session.state,
        status: 'error',
        error: lastError ?? `Simulator helper exited (${signal ?? code})`
      })
    })
  }

  private send(tabId: string, cmd: Record<string, unknown>): boolean {
    const proc = this.sessions.get(tabId)?.proc
    if (!proc || !proc.stdin.writable) return false
    proc.stdin.write(JSON.stringify(cmd) + '\n')
    return true
  }

  private emitFrame(tabId: string, frame: SimulatorFrame, to: Iterable<string>): void {
    this.opts.sendSignalTo(to, 'simulator:frame', tabId, frame.data.toString('base64'), frame.width, frame.height)
  }

  private scheduleIdleStop(session: Session): void {
    if (session.subscribers.size > 0) return
    if (session.stopTimer) clearTimeout(session.stopTimer)
    session.stopTimer = setTimeout(() => {
      session.stopTimer = null
      if (session.subscribers.size > 0) return
      this.stopProc(session)
      this.setSessionState(session, { ...session.state, status: 'idle', error: undefined })
    }, IDLE_STOP_MS)
  }

  private stopProc(session: Session): void {
    const proc = session.proc
    session.proc = null
    session.lastFrame = null
    if (proc) {
      // Closing stdin is the helper's exit signal; kill is the backstop.
      proc.stdin.end()
      setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
      }, 2000).unref()
    }
  }

  private dropSession(tabId: string): void {
    const session = this.sessions.get(tabId)
    if (!session) return
    if (session.stopTimer) clearTimeout(session.stopTimer)
    this.stopProc(session)
    for (const w of session.frameWaiters) w(null)
    this.sessions.delete(tabId)
  }

  private setSessionState(session: Session, state: SimulatorTabState): void {
    session.state = state
    this.setState(session.tabId, state)
  }

  private setState(tabId: string, state: SimulatorTabState): void {
    this.opts.dispatch({ type: 'simulator/tabStateChanged', payload: { tabId, state } })
  }
}

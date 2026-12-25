import { useCallback, useEffect, useRef, useState } from 'react'
import { Home, Loader2, Lock, RefreshCw, Smartphone, Undo2 } from 'lucide-react'
import { useBackend } from '../backend'
import { useSimulatorAvailable, useSimulatorTab } from '../store'
import type { SimulatorDevice } from '../types'
import { Tooltip } from './Tooltip'

interface SimulatorPanelProps {
  tabId: string
  worktreePath: string
  udid: string | undefined
  visible: boolean
}

/**
 * An iOS Simulator tab. With no device chosen it lists the backend's
 * simulators; with one chosen it draws the streamed framebuffer onto a
 * canvas and turns pointer input into touches.
 *
 * Frames arrive on the `simulator:frame` signal only while this panel is
 * subscribed, and it subscribes only while visible, so a background tab
 * doesn't keep a helper streaming.
 */
export function SimulatorPanel({ tabId, worktreePath, udid, visible }: SimulatorPanelProps): JSX.Element {
  const available = useSimulatorAvailable()
  if (!available) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-app px-6 text-center text-sm text-faint">
        iOS Simulator tabs need a Mac with Xcode installed on the machine running this workspace.
      </div>
    )
  }
  if (!udid) return <DevicePicker tabId={tabId} worktreePath={worktreePath} />
  return <SimulatorView key={udid} tabId={tabId} worktreePath={worktreePath} udid={udid} visible={visible} />
}

function DevicePicker({ tabId, worktreePath }: { tabId: string; worktreePath: string }): JSX.Element {
  const backend = useBackend()
  const [devices, setDevices] = useState<SimulatorDevice[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [booting, setBooting] = useState<string | null>(null)

  const refresh = useCallback(() => {
    setError(null)
    backend
      .simulatorListDevices()
      .then(setDevices)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [backend])

  useEffect(() => refresh(), [refresh])

  const pick = async (device: SimulatorDevice): Promise<void> => {
    if (device.state !== 'Booted') {
      setBooting(device.udid)
      const result = await backend.simulatorBootDevice(device.udid)
      setBooting(null)
      if (!result.ok) {
        setError(result.error ?? 'Boot failed')
        return
      }
    }
    await backend.simulatorSetTabDevice(worktreePath, tabId, device.udid)
  }

  return (
    <div className="absolute inset-0 overflow-y-auto bg-app">
      <div className="mx-auto max-w-md px-6 py-8">
        <div className="mb-4 flex items-center gap-2">
          <Smartphone className="icon-base text-dim" />
          <h2 className="text-base font-medium text-fg-bright">Choose a simulator</h2>
          <div className="flex-1" />
          <Tooltip label="Refresh">
            <button
              onClick={refresh}
              className="rounded p-1 text-faint transition-colors hover:text-fg"
              aria-label="Refresh device list"
            >
              <RefreshCw className="icon-sm" />
            </button>
          </Tooltip>
        </div>
        {error && <div className="mb-3 whitespace-pre-wrap break-words text-xs text-red-500">{error}</div>}
        {devices === null ? (
          <div className="flex items-center gap-2 text-sm text-faint">
            <Loader2 className="icon-sm animate-spin" /> Loading devices…
          </div>
        ) : devices.length === 0 ? (
          <div className="text-sm text-faint">
            No iOS simulators found. Create one in Xcode (Window → Devices and Simulators).
          </div>
        ) : (
          <ul className="divide-y divide-border rounded border border-border">
            {devices.map((d) => (
              <li key={d.udid}>
                <button
                  onClick={() => void pick(d)}
                  disabled={booting !== null}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-panel disabled:opacity-60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-fg">{d.name}</div>
                    <div className="text-xs text-faint">{d.runtime}</div>
                  </div>
                  {booting === d.udid ? (
                    <span className="flex items-center gap-1 text-xs text-faint">
                      <Loader2 className="icon-xs animate-spin" /> Booting…
                    </span>
                  ) : (
                    <span className={`text-xs ${d.state === 'Booted' ? 'text-green-500' : 'text-faint'}`}>
                      {d.state}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function SimulatorView({
  tabId,
  worktreePath,
  udid,
  visible
}: {
  tabId: string
  worktreePath: string
  udid: string
  visible: boolean
}): JSX.Element {
  const backend = useBackend()
  const tabState = useSimulatorTab(tabId)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [hasFrame, setHasFrame] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [booting, setBooting] = useState(false)
  const pointerDown = useRef(false)
  const pendingMove = useRef<{ x: number; y: number } | null>(null)
  const moveRaf = useRef<number | null>(null)

  useEffect(() => {
    if (!visible) return
    backend.simulatorSubscribe(tabId)
    return () => backend.simulatorUnsubscribe(tabId)
  }, [backend, tabId, visible, retryKey])

  // Decode off the main thread with createImageBitmap and drop frames that
  // arrive while one is still decoding: the newest frame is the only one
  // worth painting.
  useEffect(() => {
    let decoding = false
    let queued: { data: string } | null = null
    let disposed = false
    const paint = async (data: string): Promise<void> => {
      decoding = true
      try {
        const bitmap = await createImageBitmap(new Blob([base64ToBytes(data)], { type: 'image/jpeg' }))
        const canvas = canvasRef.current
        if (!disposed && canvas) {
          if (canvas.width !== bitmap.width) canvas.width = bitmap.width
          if (canvas.height !== bitmap.height) canvas.height = bitmap.height
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
          setHasFrame(true)
        }
        bitmap.close()
      } catch {
        // A corrupt frame is skipped; the next one repaints.
      } finally {
        decoding = false
        if (queued && !disposed) {
          const next = queued
          queued = null
          void paint(next.data)
        }
      }
    }
    const off = backend.onSimulatorFrame((frameTab, data) => {
      if (frameTab !== tabId) return
      if (decoding) queued = { data }
      else void paint(data)
    })
    return () => {
      disposed = true
      off()
    }
  }, [backend, tabId])

  const toNormalized = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    }
  }

  const flushMove = (): void => {
    moveRaf.current = null
    const p = pendingMove.current
    pendingMove.current = null
    if (p && pointerDown.current) backend.simulatorTouch(tabId, 'move', p.x, p.y)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointerDown.current = true
    const p = toNormalized(e)
    backend.simulatorTouch(tabId, 'down', p.x, p.y)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!pointerDown.current) return
    // Coalesce to one move per frame; pointermove can fire far faster
    // than the simulator usefully consumes.
    pendingMove.current = toNormalized(e)
    if (moveRaf.current === null) moveRaf.current = requestAnimationFrame(flushMove)
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!pointerDown.current) return
    pointerDown.current = false
    if (moveRaf.current !== null) {
      cancelAnimationFrame(moveRaf.current)
      moveRaf.current = null
    }
    pendingMove.current = null
    const p = toNormalized(e)
    backend.simulatorTouch(tabId, 'up', p.x, p.y)
  }

  const status = tabState?.status ?? 'idle'
  const error = status === 'error' ? tabState?.error : undefined
  const notBooted = !!error && /not booted/i.test(error)

  const boot = async (): Promise<void> => {
    setBooting(true)
    await backend.simulatorBootDevice(udid)
    setBooting(false)
    setRetryKey((k) => k + 1)
  }

  return (
    <div className="absolute inset-0 flex flex-col bg-app">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border bg-panel px-2 text-xs">
        <Smartphone className="icon-xs text-dim" />
        <span className="truncate text-fg">{tabState?.deviceName ?? 'Simulator'}</span>
        {status === 'starting' && <Loader2 className="icon-xs animate-spin text-faint" />}
        <div className="flex-1" />
        <Tooltip label="Home">
          <button
            onClick={() => backend.simulatorButton(tabId, 'home')}
            className="rounded p-1 text-faint transition-colors hover:text-fg"
            aria-label="Home"
          >
            <Home className="icon-sm" />
          </button>
        </Tooltip>
        <Tooltip label="Lock">
          <button
            onClick={() => backend.simulatorButton(tabId, 'lock')}
            className="rounded p-1 text-faint transition-colors hover:text-fg"
            aria-label="Lock"
          >
            <Lock className="icon-sm" />
          </button>
        </Tooltip>
        <Tooltip label="Choose another simulator">
          <button
            onClick={() => void backend.simulatorSetTabDevice(worktreePath, tabId, '')}
            className="rounded p-1 text-faint transition-colors hover:text-fg"
            aria-label="Choose another simulator"
          >
            <Undo2 className="icon-sm" />
          </button>
        </Tooltip>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className={`h-auto max-h-full w-auto max-w-full touch-none select-none rounded-3xl shadow-lg ${
            error ? 'pointer-events-none opacity-30' : ''
          }`}
          style={{ display: hasFrame ? 'block' : 'none' }}
        />
        {/* Shown before the first frame and again whenever the stream fails:
            a helper that dies mid-session must not leave a silently frozen
            screen behind, so the last frame dims under the error. */}
        {(!hasFrame || error) && (
          <div
            className={`max-w-md space-y-3 text-center text-sm text-faint ${
              hasFrame ? 'absolute rounded-lg border border-border bg-panel px-4 py-3 shadow-lg' : ''
            }`}
          >
            {error ? (
              <>
                <div className="whitespace-pre-wrap break-words text-red-500">{error}</div>
                {notBooted ? (
                  <button
                    onClick={() => void boot()}
                    disabled={booting}
                    className="rounded border border-border px-3 py-1 text-fg hover:bg-panel disabled:opacity-60"
                  >
                    {booting ? 'Booting…' : 'Boot simulator'}
                  </button>
                ) : (
                  <button
                    onClick={() => setRetryKey((k) => k + 1)}
                    className="rounded border border-border px-3 py-1 text-fg hover:bg-panel"
                  >
                    Retry
                  </button>
                )}
              </>
            ) : (
              <div className="flex items-center justify-center gap-2">
                <Loader2 className="icon-sm animate-spin" /> Connecting to simulator…
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Maximize, Minimize } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useViewerVisibility } from '../hooks/useViewerVisibility'
import { buildVncWebSocketUrl } from '../utils/buildVncWebSocketUrl'
import { attachClipboardBridge } from '../utils/clipboardBridge'
import { connection, vncQuality, watchDesktop } from '../utils/stream'
import { attachDesktopInput } from '../utils/desktopInput'
import { VncFilePicker } from './VncFilePicker'
import { attachRfbListeners, type OverlayState } from '../utils/connectionEvents'

interface VncViewerProps {
  vncPort: number
  displayId?: string
  manual: boolean
  url?: string
  className?: string
  interactive?: boolean
}

const RECONNECT_DELAY_MS = 1500
type ClipboardBridge = ReturnType<typeof attachClipboardBridge>

/* ── Sync interactive state to RFB ── */

function useSyncInteractive(
  interactive: boolean,
  rfbRef: React.RefObject<RFB | null>,
  interactiveRef: React.MutableRefObject<boolean>,
  clipboardRef: React.RefObject<ClipboardBridge | null>,
) {
  useEffect(() => {
    interactiveRef.current = interactive
    clipboardRef.current?.cancel()
    const rfb = rfbRef.current
    if (!rfb) return
    rfb.viewOnly = !interactive
    rfb.focusOnClick = interactive
  }, [interactive, rfbRef, interactiveRef, clipboardRef])
}

/* ── RFB connection lifecycle ── */

function useRfbConnection(
  enabled: boolean,
  url: string,
  vncPort: number,
  screenRef: React.RefObject<HTMLDivElement | null>,
  rfbRef: React.MutableRefObject<RFB | null>,
  interactiveRef: React.MutableRefObject<boolean>,
  clipboardRef: React.MutableRefObject<ClipboardBridge | null>,
) {
  const reconnectTimerRef = useRef<number | null>(null)
  const reconnectAttemptRef = useRef(0)
  const [connectionOverlay, setConnectionOverlay] = useState<OverlayState>({
    tone: 'info',
    text: 'Connecting to display...',
  })
  const [reconnectKey, setReconnectKey] = useState(0)
  const [Client, setClient] = useState<typeof RFB>()

  useEffect(() => {
    if (!enabled || Client) return
    let disposed = false
    void import('@novnc/novnc').then(({ default: Rfb }) => {
      if (!disposed) setClient(() => Rfb)
    }).catch(() => {
      if (!disposed) setConnectionOverlay({ tone: 'error', text: 'Could not load VNC. Reload to retry.' })
    })
    return () => { disposed = true }
  }, [enabled, Client])

  useEffect(() => {
    const screen = screenRef.current
    if (!screen || !enabled || !Client) return

    const lifecycle = { disposed: false, terminalFailure: false }

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current)
        reconnectTimerRef.current = null
      }
    }

    const scheduleReconnect = () => {
      if (lifecycle.disposed || lifecycle.terminalFailure || reconnectTimerRef.current !== null)
        return
      reconnectAttemptRef.current += 1
      setConnectionOverlay({
        tone: 'info',
        text:
          reconnectAttemptRef.current > 1
            ? `Connection lost. Retrying (${reconnectAttemptRef.current})...`
            : 'Connection lost. Reconnecting...',
      })
      reconnectTimerRef.current = window.setTimeout(
        () => {
          reconnectTimerRef.current = null
          setReconnectKey((current) => current + 1)
        },
        Math.min(RECONNECT_DELAY_MS * 2 ** Math.min(reconnectAttemptRef.current - 1, 5), 30000),
      )
    }

    screen.replaceChildren()
    const rfb = new Client(screen, url)
    rfbRef.current = rfb
    configureRfb(rfb, interactiveRef)
    const network = connection()
    const tune = () => Object.assign(rfb, vncQuality(network))
    tune()
    network?.addEventListener('change', tune)
    attachRfbListeners(
      rfb,
      lifecycle,
      clearReconnectTimer,
      reconnectAttemptRef,
      setConnectionOverlay,
      scheduleReconnect,
    )
    let connected = false
    rfb.addEventListener('connect', () => {
      connected = true
    })
    rfb.addEventListener('disconnect', () => {
      connected = false
      if (!lifecycle.disposed) clipboardRef.current?.cancel()
    })
    const clipboard = attachClipboardBridge({
      screen,
      rfb,
      canInteract: () => connected && interactiveRef.current,
      clipboard: navigator.clipboard,
      writeRemoteText: (text, signal) =>
        apiFetch(`/api/displays/${vncPort}/clipboard`, {
          method: 'POST',
          body: { text },
          signal,
        }),
      onError: (message) => toast.error(message, { id: `clipboard-${vncPort}` }),
    })
    clipboardRef.current = clipboard

    return () => {
      lifecycle.disposed = true
      network?.removeEventListener('change', tune)
      clearReconnectTimer()
      clipboard.dispose()
      if (clipboardRef.current === clipboard) clipboardRef.current = null
      detachAndDisconnect(rfb, rfbRef, screen)
    }
  }, [enabled, Client, reconnectKey, url, vncPort, screenRef, rfbRef, interactiveRef, clipboardRef])

  return { connectionOverlay }
}

function configureRfb(rfb: RFB, interactiveRef: React.MutableRefObject<boolean>) {
  const computedStyle = getComputedStyle(document.documentElement)
  rfb.background =
    computedStyle.getPropertyValue('--overlay-strong').trim() ||
    computedStyle.getPropertyValue('--background').trim()
  rfb.scaleViewport = true
  rfb.resizeSession = false
  rfb.focusOnClick = interactiveRef.current
  rfb.viewOnly = !interactiveRef.current
}

function detachAndDisconnect(
  rfb: RFB,
  rfbRef: React.MutableRefObject<RFB | null>,
  screen: HTMLDivElement,
) {
  rfb.disconnect()
  if (rfbRef.current === rfb) rfbRef.current = null
  screen.replaceChildren()
}

/* ── Connection overlay ── */

function VncConnectionOverlay({ overlay }: { overlay: OverlayState }) {
  if (!overlay) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-3">
      <div
        className={cn(
          'max-w-full rounded-md border px-3 py-1.5 text-xs font-medium shadow-lg',
          overlay.tone === 'error' ? 'status-banner-danger' : 'border-line bg-overlay text-ink',
        )}
      >
        {overlay.text}
      </div>
    </div>
  )
}

/* ── Main component ── */

export function VncViewer({
  vncPort,
  displayId,
  manual,
  url = buildVncWebSocketUrl(vncPort),
  className,
  interactive = false,
}: VncViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const screenRef = useRef<HTMLDivElement>(null)
  const rfbRef = useRef<RFB | null>(null)
  const interactiveRef = useRef(interactive)
  const clipboardRef = useRef<ClipboardBridge | null>(null)
  const { enabled, visible } = useViewerVisibility(containerRef, 3000)
  const video = useRef<HTMLVideoElement>(null)
  const [fallback, setFallback] = useState(false)
  const [control, setControl] = useState<RTCDataChannel | null>(null)
  const [playing, setPlaying] = useState(false)
  const streaming = !fallback && Boolean(displayId) && typeof RTCPeerConnection !== 'undefined'
  useEffect(() => {
    if (!streaming || !enabled || !video.current || !displayId) return
    const stop = watchDesktop(video.current, vncPort, displayId, () => setFallback(true),
      manual ? setControl : undefined)
    return () => {
      stop()
      setPlaying(false)
      setControl(null)
    }
  }, [enabled, streaming, displayId, manual, vncPort])

  const controlling = manual && interactive && visible && enabled && streaming && playing && !!control
  useEffect(() => {
    if (!controlling || !video.current || !control || !displayId) return
    return attachDesktopInput(video.current, control, vncPort, displayId, () => setFallback(true))
  }, [controlling, control, vncPort, displayId])

  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === containerRef.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  const toggleFullscreen = async (button: HTMLElement | null) => {
    try {
      if (document.fullscreenElement === containerRef.current) await document.exitFullscreen()
      else await containerRef.current?.requestFullscreen()
    } catch {
      toast.error('Fullscreen is unavailable in this browser')
    } finally {
      button?.blur()
    }
  }

  useSyncInteractive(interactive && visible, rfbRef, interactiveRef, clipboardRef)
  const { connectionOverlay } = useRfbConnection(
    enabled && !streaming,
    url,
    vncPort,
    screenRef,
    rfbRef,
    interactiveRef,
    clipboardRef,
  )

  return (
    <div
      ref={containerRef}
      className={cn('bg-overlay-strong relative h-full w-full overflow-hidden', !interactive && 'cursor-none', className)}
    >
      <div
        ref={screenRef}
        className={cn('absolute inset-0 h-full w-full', !interactive && 'pointer-events-none')}
      />
      {streaming ? (
        <video
          ref={video}
          onPlaying={() => setPlaying(true)}
          muted playsInline autoPlay disablePictureInPicture
          aria-label="Remote desktop"
          tabIndex={controlling ? 0 : -1}
          className={cn('absolute inset-0 h-full w-full object-contain',
            controlling ? 'touch-none cursor-default' : 'pointer-events-none')}
        />
      ) : <VncConnectionOverlay overlay={connectionOverlay} />}
      {streaming && enabled && (!playing || (interactive && !control)) && (
        <VncConnectionOverlay overlay={{ tone: 'info', text: playing ? 'Connecting controls...' : 'Connecting to display...' }} />
      )}
      {interactive && <VncFilePicker key={vncPort} vncPort={vncPort} visible={visible} />}
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="absolute top-2 right-2 z-10 cursor-default"
        aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        title={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        onClick={(event) => void toggleFullscreen(event.currentTarget)}
      >
        {fullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
      </Button>
    </div>
  )
}

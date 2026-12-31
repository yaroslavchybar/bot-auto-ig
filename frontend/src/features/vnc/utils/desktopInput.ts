import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { attachClipboardBridge } from './clipboardBridge'

type Point = { x: number, y: number }

// The video uses object-fit: contain. Ignore presses in the letterbox and
// clamp a captured drag to the nearest edge until the button is released.
export function desktopPoint(
  video: HTMLVideoElement, event: MouseEvent, clamp: boolean,
): Point | null {
  const rect = video.getBoundingClientRect()
  if (!video.videoWidth || !video.videoHeight || !rect.width || !rect.height) return null
  const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight)
  const width = video.videoWidth * scale
  const height = video.videoHeight * scale
  const x = (event.clientX - rect.left - (rect.width - width) / 2) / width
  const y = (event.clientY - rect.top - (rect.height - height) / 2) / height
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null
  const normalize = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 65535)
  return { x: normalize(x), y: normalize(y) }
}

export function attachDesktopInput(
  video: HTMLVideoElement, channel: RTCDataChannel, port: number, id: string, fallback: () => void,
) {
  const events = new AbortController()
  const { signal } = events
  let frame = 0
  let move: Point | null = null
  let copy: AbortController | undefined
  let wheelX = 0
  let wheelY = 0
  const active = () => !signal.aborted && channel.readyState === 'open'

  function send(event: object) {
    if (!active()) return
    try {
      if (channel.bufferedAmount > 16384) return fallback()
      channel.send(JSON.stringify(event))
    } catch {
      fallback()
    }
  }

  function release() {
    cancelAnimationFrame(frame)
    frame = 0
    move = null
    wheelX = wheelY = 0
    copy?.abort()
    send({ type: 'release' })
  }

  function key(code: string, down: boolean) {
    send({ type: 'key', code, down })
  }

  const remote = Object.assign(new EventTarget(), {
    sendKey(_keysym: number, code: string, down?: boolean) {
      if (down !== false) key(code, true)
      if (down !== true) key(code, false)
    },
  })
  const clipboardPath = `/api/displays/${port}/clipboard?displayId=${encodeURIComponent(id)}`
  const report = (message: string) => toast.error(message, { id: `clipboard-${port}` })
  const clipboard = attachClipboardBridge({
    screen: video, rfb: remote, canInteract: active, clipboard: navigator.clipboard,
    writeRemoteText: (text, signal) => apiFetch(clipboardPath, { method: 'POST', body: { text }, signal }),
    onError: report,
  })
  channel.addEventListener('message', event => {
    if (event.data !== 'clipboard' || video.ownerDocument.activeElement !== video) return
    copy?.abort()
    const request = new AbortController()
    copy = request
    void apiFetch<{ text: string }>(clipboardPath, { signal: request.signal, maxRetries: 1 })
      .then(detail => {
        if (!request.signal.aborted) remote.dispatchEvent(new CustomEvent('clipboard', { detail }))
      })
      .catch(() => { if (!request.signal.aborted) report('Could not read remote clipboard') })
  }, { signal })

  function keyboard(event: KeyboardEvent) {
    if (event.defaultPrevented || !event.code || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    // X11 handles key repeat while the physical key stays down.
    if (!event.repeat) key(event.code, event.type === 'keydown')
  }
  video.addEventListener('keydown', keyboard, { signal })
  video.addEventListener('keyup', keyboard, { signal })
  video.addEventListener('contextmenu', event => event.preventDefault(), { signal })

  function button(event: PointerEvent) {
    if (!event.isPrimary) return
    const down = event.type === 'pointerdown'
    const point = desktopPoint(video, event, !down)
    const button = [1, 2, 3, 8, 9][event.button]
    if (!point || !button) return
    event.preventDefault()
    if (down) {
      video.focus({ preventScroll: true })
      video.setPointerCapture(event.pointerId)
    }
    move = null
    send({ type: 'button', button, down, ...point })
  }
  video.addEventListener('pointerdown', button, { signal })
  video.addEventListener('pointerup', button, { signal })
  video.addEventListener('pointercancel', release, { signal })
  video.addEventListener('pointermove', event => {
    if (!event.isPrimary) return
    move = desktopPoint(video, event, !!event.buttons)
    if (frame || !move) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (move && channel.bufferedAmount < 4096) send({ type: 'move', ...move })
      move = null
    })
  }, { signal })
  video.addEventListener('wheel', event => {
    const point = desktopPoint(video, event, false)
    if (!point) return
    event.preventDefault()
    move = null
    const unit = event.deltaMode === 1 ? 1 / 3 : event.deltaMode === 2 ? 8 : 1 / 90
    wheelX += event.deltaX * unit
    wheelY += event.deltaY * unit
    const horizontal = Math.abs(wheelX) > Math.abs(wheelY)
    const ticks = Math.trunc(horizontal ? wheelX : wheelY)
    if (!ticks) return
    if (horizontal) wheelX -= ticks
    else wheelY -= ticks
    send({ type: 'wheel', steps: Math.max(-10, Math.min(10, ticks)), horizontal, ...point })
  }, { passive: false, signal })
  video.addEventListener('blur', release, { signal })
  window.addEventListener('blur', release, { signal })
  return () => {
    release()
    clipboard.dispose()
    events.abort()
    video.blur()
  }
}

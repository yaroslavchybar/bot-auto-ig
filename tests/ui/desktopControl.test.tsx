import { act } from 'react'
import { expect, test, vi } from 'vite-plus/test'
import { VncViewer } from '../../frontend/src/features/vnc/components/VncViewer'
import { mount } from './mount'

const { openVnc, offer } = vi.hoisted(() => ({
  openVnc: vi.fn(),
  offer: vi.fn().mockResolvedValue({ type: 'answer', sdp: 'answer' }),
}))
vi.mock('@/lib/api', () => ({ apiFetch: offer }))
vi.mock('@novnc/novnc', () => ({
  default: class extends EventTarget {
    constructor() { super(); openVnc(this) }
    disconnect() {}
  },
}))
vi.mock('@/features/vnc/hooks/useViewerVisibility', () => ({
  useViewerVisibility: () => ({ visible: true, enabled: true }),
}))
vi.mock('@/features/vnc/components/VncFilePicker', () => ({ VncFilePicker: () => null }))

function peer() {
  const sent: unknown[] = []
  const channel = Object.assign(new EventTarget(), {
    readyState: 'open',
    bufferedAmount: 0,
    send: (message: string) => sent.push(JSON.parse(message)),
    close: vi.fn(),
    onmessage: vi.fn(),
    onclose: vi.fn(),
  })
  const createChannel = vi.fn(() => channel)
  const close = vi.fn()
  vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({
    codecs: [{ mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1' }],
  }) })
  vi.stubGlobal('RTCPeerConnection', class {
    close = close
    createDataChannel = createChannel
    addTransceiver() { return { setCodecPreferences: vi.fn() } }
    async createOffer() { return { sdp: 'v=0' } }
    async setLocalDescription() {}
    async setRemoteDescription() {}
  })
  return { channel, createChannel, close, sent }
}

test('manual control toggles without a new stream and a broken channel falls back to interactive VNC', async () => {
  const { channel, createChannel, close, sent } = peer()
  const page = mount()
  const render = (interactive: boolean) => page.render(
    <VncViewer vncPort={6081} displayId="lease" manual interactive={interactive} />,
  )
  try {
    await render(false)
    expect(createChannel).toHaveBeenCalledWith('control', { ordered: true })
    expect(offer).toHaveBeenCalledWith('/api/displays/6081/stream',
      expect.objectContaining({ body: { id: 'lease', sdp: 'v=0', control: true } }))
    await act(async () => channel.onmessage({ data: 'ready' }))
    const video = page.container.querySelector('video')!
    await act(async () => { video.dispatchEvent(new Event('playing')) })
    Object.defineProperties(video, { videoWidth: { value: 1024 }, videoHeight: { value: 720 } })
    video.getBoundingClientRect = () => new DOMRect(10, 10, 1024, 920)
    video.setPointerCapture = vi.fn()
    const press = () => video.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }))
    press()
    expect(sent).toEqual([])
    await render(true)
    expect(video.classList.contains('cursor-default')).toBe(true)
    const pointer = (type: string, x: number, y: number) => video.dispatchEvent(
      new PointerEvent(type, { clientX: x, clientY: y, button: 0, isPrimary: true }),
    )
    pointer('pointerdown', 500, 30)
    expect(sent).toEqual([])
    pointer('pointerdown', 522, 470)
    pointer('pointerup', 1200, 1050)
    // happy-dom's WheelEvent lacks MouseEvent coordinates.
    video.dispatchEvent(Object.assign(new MouseEvent('wheel', { clientX: 522, clientY: 470 }),
      { deltaX: 0, deltaY: -100, deltaMode: 0 }))
    press()
    expect(sent).toEqual([
      { type: 'button', button: 1, down: true, x: 32768, y: 32768 },
      { type: 'button', button: 1, down: false, x: 65535, y: 65535 },
      { type: 'wheel', horizontal: false, steps: -1, x: 32768, y: 32768 },
      { type: 'key', code: 'KeyA', down: true },
    ])
    await render(false)
    press()
    expect(sent.at(-1)).toEqual({ type: 'release' })
    await render(true)
    expect(createChannel).toHaveBeenCalledTimes(1)
    expect(openVnc).not.toHaveBeenCalled()
    await act(async () => channel.onclose())
    expect(close).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(openVnc).toHaveBeenCalledTimes(1))
    expect(openVnc.mock.calls[0][0].viewOnly).toBe(false)
  } finally {
    await page.unmount()
    vi.unstubAllGlobals()
  }
})

test('automation displays only request H.264 video', async () => {
  const { createChannel } = peer()
  const page = mount()
  try {
    await page.render(<VncViewer vncPort={6081} displayId="agent" manual={false} interactive={false} />)
    expect(offer).toHaveBeenCalledWith('/api/displays/6081/stream',
      expect.objectContaining({ body: { id: 'agent', sdp: 'v=0', control: false } }))
    expect(createChannel).not.toHaveBeenCalled()
    expect(openVnc).not.toHaveBeenCalled()
  } finally {
    await page.unmount()
    vi.unstubAllGlobals()
  }
})

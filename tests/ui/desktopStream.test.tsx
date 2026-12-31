import { expect, test, vi } from 'vite-plus/test'
import { vncQuality, watchDesktop } from '../../frontend/src/features/vnc/utils/stream'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn().mockResolvedValue(null) }))

test('VNC starts at quality four and adapts to low bandwidth and high latency', () => {
  expect(vncQuality()).toEqual({ qualityLevel: 4, compressionLevel: 1 })
  expect(vncQuality({ downlink: 2 })).toEqual({ qualityLevel: 3, compressionLevel: 2 })
  expect(vncQuality({ rtt: 600 }).qualityLevel).toBe(2)
  expect(vncQuality({ saveData: true }).qualityLevel).toBe(2)
})

test('an unavailable H.264 stream closes the peer before falling back', async () => {
  const close = vi.fn()
  const fallback = vi.fn()
  vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({
    codecs: [{ mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1' }],
  }) })
  vi.stubGlobal('RTCPeerConnection', class {
    close = close
    addTransceiver() { return { setCodecPreferences: vi.fn() } }
    async createOffer() { return { sdp: 'v=0' } }
    async setLocalDescription() {}
  })
  try {
    const stop = watchDesktop(document.createElement('video'), 6081, 'display', fallback)
    await vi.waitFor(() => expect(fallback).toHaveBeenCalledTimes(1))
    expect(close).toHaveBeenCalledTimes(1)
    stop()
  } finally {
    vi.unstubAllGlobals()
  }
})


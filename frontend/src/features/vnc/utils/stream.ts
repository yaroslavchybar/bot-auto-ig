import { apiFetch } from '@/lib/api'

type Connection = {
  downlink?: number
  effectiveType?: string
  rtt?: number
  saveData?: boolean
}
type Network = Connection & EventTarget

export function connection(): Network | undefined {
  return (navigator as Navigator & { connection?: Network }).connection
}

export function vncQuality(link?: Connection) {
  const mbps = link?.downlink ?? Infinity
  const latency = link?.rtt ?? 0
  if (link?.saveData || mbps < 1 || latency >= 500 || link?.effectiveType?.includes('2g'))
    return { qualityLevel: 2, compressionLevel: 3 }
  if (mbps < 3 || latency >= 250 || link?.effectiveType === '3g')
    return { qualityLevel: 3, compressionLevel: 2 }
  return { qualityLevel: 4, compressionLevel: 1 }
}

// Negotiate control once for manual displays so locking input never restarts video.
export function watchDesktop(
  video: HTMLVideoElement,
  port: number,
  id: string,
  fallback: () => void,
  onControl?: (channel: RTCDataChannel) => void,
) {
  const abort = new AbortController()
  let pc: RTCPeerConnection | undefined
  let timeout: ReturnType<typeof setTimeout>
  let controlTimeout: ReturnType<typeof setTimeout> | undefined
  let control: RTCDataChannel | undefined
  let lastFrames = 0
  function close() {
    if (abort.signal.aborted) return
    clearTimeout(controlTimeout)
    clearTimeout(timeout)
    abort.abort()
    control?.close()
    pc?.close()
    video.srcObject = null
    video.removeEventListener('timeupdate', progress)
    video.removeEventListener('error', fail)
  }
  function fail() {
    if (abort.signal.aborted) return
    close()
    fallback()
  }
  function progress() {
    if (video.readyState < 2 || video.paused) return
    // A live track can advance its clock while rendering the same frozen frame.
    const frames = video.getVideoPlaybackQuality?.().totalVideoFrames
    if (frames !== undefined) {
      if (frames === lastFrames) return
      lastFrames = frames
    }
    clearTimeout(timeout)
    timeout = setTimeout(fail, 5000)
  }
  async function connect() {
    const peer = new RTCPeerConnection()
    pc = peer
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') fail()
    }
    peer.ontrack = ({ track }) => {
      if (abort.signal.aborted) return
      track.onended = fail
      video.srcObject = new MediaStream([track])
      void video.play().catch(fail)
    }
    if (onControl) {
      const channel = peer.createDataChannel('control', { ordered: true })
      control = channel
      controlTimeout = setTimeout(fail, 6000)
      channel.onclose = fail
      channel.onerror = fail
      channel.onmessage = event => {
        if (abort.signal.aborted || event.data !== 'ready') return
        clearTimeout(controlTimeout)
        onControl(channel)
      }
    }
    const transceiver = peer.addTransceiver('video', { direction: 'recvonly' })
    const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs
      .filter(c => c.mimeType.toLowerCase() === 'video/h264' && c.sdpFmtpLine?.includes('packetization-mode=1'))
    if (!codecs?.length) return fail()
    transceiver.setCodecPreferences(codecs)
    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)
    // ICE-lite learns the viewer address from the first connectivity check.
    const answer = await apiFetch<RTCSessionDescriptionInit | null>(`/api/displays/${port}/stream`, {
      method: 'POST', body: { id, sdp: offer.sdp, control: !!onControl }, signal: abort.signal, timeout: 4500,
    })
    if (!answer) return fail()
    if (!abort.signal.aborted) await peer.setRemoteDescription(answer)
  }
  video.addEventListener('timeupdate', progress)
  video.addEventListener('error', fail)
  timeout = setTimeout(fail, 6000)
  void connect().catch(fail)
  return close
}

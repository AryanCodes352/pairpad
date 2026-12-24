import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function observeCall(page) {
  const signaling = { pulse: 0, ice: 0, closed: false }
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.startsWith('/call/')) return
    socket.on('close', () => {
      signaling.closed = true
    })
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return
      const { type } = JSON.parse(payload)
      if (type === 'pulse') signaling.pulse++
      if (type === 'ice') signaling.ice++
    })
  })
  await page.addInitScript(() => {
    const NativePeer = globalThis.RTCPeerConnection
    globalThis.verifiedCalls = []
    globalThis.RTCPeerConnection = class extends NativePeer {
      constructor(configuration) {
        super(configuration)
        globalThis.verifiedCalls.push(this)
      }
    }
  })
  return signaling
}

export async function soakCall(pages, signals) {
  async function sample(page) {
    return page.getByLabel('Peer media').evaluate(async (video) => {
      const peer = globalThis.verifiedCalls.find(
        (connection) =>
          connection.connectionState !== 'closed' &&
          connection
            .getTransceivers()
            .some((transceiver) => transceiver.currentDirection === 'recvonly'),
      )
      if (!peer) throw new Error('Missing receiving peer')
      const reports = await peer.getStats()
      const canvas = globalThis.document.createElement('canvas')
      canvas.width = canvas.height = 32
      const pixels = canvas.getContext('2d')
      pixels.drawImage(video, 0, 0, 32, 32)
      const contrast =
        pixels.getImageData(16, 8, 1, 1).data[0] - pixels.getImageData(16, 24, 1, 1).data[0]
      let audioPackets = 0
      let videoFrames = 0
      for (const report of reports.values()) {
        if (report.type === 'inbound-rtp' && report.kind === 'audio')
          audioPackets += report.packetsReceived ?? 0
        if (report.type === 'inbound-rtp' && report.kind === 'video')
          videoFrames += report.framesDecoded ?? 0
      }
      return {
        contrast,
        audioPackets,
        videoFrames,
        connection: peer.connectionState,
        ice: peer.iceConnectionState,
      }
    })
  }

  let previous = await Promise.all(pages.map(sample))
  const started = performance.now()
  let nextReport = 60000
  do {
    await delay(15000)
    const now = await Promise.all(pages.map(sample))
    now.forEach((report, index) => {
      assert.equal(report.connection, 'connected')
      assert.ok(['connected', 'completed'].includes(report.ice))
      assert.ok(report.audioPackets > previous[index].audioPackets, 'Inbound audio stopped')
      assert.ok(report.videoFrames > previous[index].videoFrames, 'Inbound video stopped')
      assert.ok(
        report.contrast * (index === 0 ? 1 : -1) > 40,
        'Displayed frame is not the other camera',
      )
      assert.equal(signals[index].closed, false)
      assert.ok(signals[index].ice > 0, 'No trickled ICE received')
    })
    previous = now
    const elapsed = performance.now() - started
    if (elapsed >= nextReport) {
      console.log(
        'Call soak',
        Math.floor(elapsed / 1000),
        'seconds. Both peers still receiving audio, video, and heartbeats.',
      )
      nextReport += 60000
    }
  } while (performance.now() - started < 600000)
  for (const signal of signals) assert.ok(signal.pulse >= 35, 'Too few call heartbeat frames')
}

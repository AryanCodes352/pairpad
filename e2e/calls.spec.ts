import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { inviteMember } from './invite'
import { fakeMediaArgs } from './media-fixture'
import { mkdirSync } from 'node:fs'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const video = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Media from ' + name }).getByLabel('Peer media')

async function observe(page: Page) {
  await page.addInitScript(() => {
    const peers: RTCPeerConnection[] = []
    const captures: MediaStreamConstraints[] = []
    Object.assign(window, { testMedia: { peers, captures } })
    const Peer = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Peer {
      constructor(config?: RTCConfiguration) {
        super(config)
        peers.push(this)
      }
    }
    const devices = navigator.mediaDevices
    const getUserMedia = devices.getUserMedia.bind(devices)
    devices.getUserMedia = (constraints = {}) => {
      captures.push(constraints)
      return getUserMedia(constraints)
    }
  })
}

async function mediaState(page: Page) {
  return page.evaluate(() => {
    const { testMedia } = window as Window & {
      testMedia?: { captures: MediaStreamConstraints[]; peers: RTCPeerConnection[] }
    }
    if (!testMedia) throw new Error('Missing media observations')
    return {
      captures: testMedia.captures.map(({ audio, video }) => ({ audio: !!audio, video: !!video })),
      peers: testMedia.peers.map((peer) => ({
        state: peer.connectionState,
        directions: peer.getTransceivers().map((item) => item.currentDirection),
        senders: peer.getSenders().filter((sender) => sender.track).length,
      })),
    }
  })
}

async function remoteVideo(page: Page, name: string, expectedContrast: 1 | -1) {
  await expect(video(page, name)).toBeVisible({ timeout: 35000 })
  await expect
    .poll(async () => {
      const contrast = await video(page, name).evaluate((element: HTMLVideoElement) => {
        if (!element.videoWidth || !element.currentTime) return 0
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 32
        const pixels = canvas.getContext('2d')!
        pixels.drawImage(element, 0, 0, 32, 32)
        return (
          pixels.getImageData(16, 8, 1, 1).data[0]! - pixels.getImageData(16, 24, 1, 1).data[0]!
        )
      })
      return contrast * expectedContrast
    })
    .toBeGreaterThan(40)
}

async function register(page: Page, origin: string, name: string) {
  await observe(page)
  const response = await page.request.post(origin + '/api/auth/register', {
    headers: { Origin: origin, 'X-Pairpad': '1' },
    data: { name, password: crypto.randomUUID() },
  })
  expect(response.status()).toBe(201)
}

async function delayIce(page: Page) {
  let route: WebSocketRoute | undefined
  let firstPair: number | undefined
  const observed = { candidates: 0, restarts: 0 }
  await page.routeWebSocket('**/call/**', (browserSocket) => {
    route = browserSocket
    const server = browserSocket.connectToServer()
    browserSocket.onMessage((message) => {
      if (typeof message !== 'string') return server.send(message)
      const signal = JSON.parse(message)
      if (signal.type === 'ice') {
        observed.candidates++
        firstPair ??= signal.pair
        if (signal.pair === firstPair && signal.revision === 1) {
          setTimeout(() => server.send(message), 6500)
          return
        }
      } else if (signal.type === 'offer' || signal.type === 'answer') {
        if (signal.revision > 1) observed.restarts++
        signal.sdp = signal.sdp.replace(/^a=(?:candidate:.*|end-of-candidates)\r?\n/gm, '')
        server.send(JSON.stringify(signal))
        return
      }
      server.send(message)
    })
  })
  return { observed, drop: () => route?.close({ code: 1012 }) }
}

test('passive viewers receive from either room member and rejoin without capturing devices', async ({
  baseURL,
  playwright,
  channel,
}, info) => {
  test.setTimeout(120000)
  mkdirSync(info.outputDir, { recursive: true })
  const browsers = await Promise.all([
    playwright.chromium.launch({ channel, args: fakeMediaArgs(info.outputDir) }),
    playwright.chromium.launch({ channel, args: fakeMediaArgs(info.outputDir, true) }),
  ])
  try {
    if (!baseURL) throw new Error('Missing test origin')
    const options = { baseURL, permissions: ['camera', 'microphone'] }
    const [owner, editor, viewer] = await Promise.all([
      browsers[0].newPage(options),
      browsers[1].newPage(options),
      browsers[0].newPage(options),
    ])
    await Promise.all([
      register(owner, baseURL, 'room_sender'),
      register(editor, baseURL, 'room_editor'),
      register(viewer, baseURL, 'room_viewer'),
    ])
    const delayed = await delayIce(editor)
    await owner.goto('/')
    expect((await owner.request.get('/')).headers()['permissions-policy']).toContain('camera=()')
    await button(owner, 'Create Room').click()
    await editor.goto(await inviteMember(owner, 'editor'))
    const invitation = await inviteMember(owner, 'viewer')
    const room = owner.url()
    await expect(editor.getByText('editor', { exact: true })).toBeVisible()
    expect((await mediaState(editor)).captures).toEqual([])
    await button(owner, 'Audio / video call').click()
    await button(owner, 'Turn on camera').click()
    await remoteVideo(editor, 'room_sender', -1)
    await viewer.goto(invitation)
    await remoteVideo(viewer, 'room_sender', -1)
    expect((await mediaState(owner)).captures).toEqual([{ audio: false, video: true }])
    for (const watcher of [editor, viewer]) {
      const state = await mediaState(watcher)
      expect(state.captures).toEqual([])
      expect(state.peers).toEqual([
        { state: 'connected', directions: ['recvonly', 'recvonly'], senders: 0 },
      ])
      await expect(button(watcher, 'Audio / video call')).toHaveAttribute('aria-expanded', 'false')
    }

    await editor.evaluate(() => {
      const state = window as Window & { testMedia?: { peers: RTCPeerConnection[] } }
      const connection = state.testMedia?.peers.find((peer) => peer.connectionState === 'connected')
      if (!connection) throw new Error('Missing viewer connection')
      Object.defineProperty(connection, 'iceConnectionState', {
        configurable: true,
        get: () => 'failed',
      })
      connection.dispatchEvent(new Event('iceconnectionstatechange'))
      Reflect.deleteProperty(connection, 'iceConnectionState')
    })
    await expect.poll(() => delayed.observed.restarts).toBeGreaterThan(0)
    expect(delayed.observed.candidates).toBeGreaterThan(0)

    await button(editor, 'Audio / video call').click()
    await button(editor, 'Turn on camera').click()
    await Promise.all([remoteVideo(owner, 'room_editor', 1), remoteVideo(viewer, 'room_editor', 1)])
    await button(owner, 'Turn off camera').click()
    await expect(video(viewer, 'room_sender')).toHaveCount(0)
    await remoteVideo(owner, 'room_editor', 1)
    await button(owner, 'Turn on camera').click()
    await remoteVideo(viewer, 'room_sender', -1)

    const beforeReconnect = (await mediaState(editor)).peers.length
    delayed.drop()
    await expect
      .poll(async () => (await mediaState(editor)).peers.length)
      .toBeGreaterThan(beforeReconnect)
    await remoteVideo(editor, 'room_sender', -1)
    await remoteVideo(viewer, 'room_editor', 1)
    await editor.goto('/')
    await expect(video(viewer, 'room_editor')).toHaveCount(0)
    await remoteVideo(viewer, 'room_sender', -1)
    await editor.goto(room)
    await remoteVideo(editor, 'room_sender', -1)
    expect((await mediaState(editor)).captures).toEqual([])
    await viewer.goto('/')
    await viewer.goto(room)
    await remoteVideo(viewer, 'room_sender', -1)
    expect((await mediaState(viewer)).captures).toEqual([])
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()))
  }
})

test('microphone is explicit and a passive viewer receives audio without publishing', async ({
  playwright,
  channel,
  baseURL,
}, info) => {
  if (!baseURL) throw new Error('Missing test origin')
  mkdirSync(info.outputDir, { recursive: true })
  const browser = await playwright.chromium.launch({ channel, args: fakeMediaArgs(info.outputDir) })
  try {
    const page = await browser.newPage({ baseURL, permissions: ['microphone', 'camera'] })
    const viewer = await browser.newPage({ baseURL })
    await register(page, baseURL, 'audio_sender')
    await register(viewer, baseURL, 'audio_viewer')
    await page.goto('/')
    await button(page, 'Create Room').click()
    await viewer.goto(await inviteMember(page, 'viewer'))
    await button(page, 'Audio / video call').click()
    await button(page, 'Turn on microphone').click()
    const audio = viewer.getByLabel('Peer audio')
    await expect(audio).toBeAttached()
    await expect
      .poll(() =>
        viewer.evaluate(async () => {
          const state = window as Window & { testMedia?: { peers: RTCPeerConnection[] } }
          const reports = await state.testMedia?.peers[0]?.getStats()
          return [...(reports?.values() ?? [])].some(
            (report) =>
              report.type === 'inbound-rtp' &&
              report.kind === 'audio' &&
              report.packetsReceived > 0,
          )
        }),
      )
      .toBe(true)
    expect((await mediaState(viewer)).captures).toEqual([])
    expect((await mediaState(page)).captures).toEqual([{ audio: true, video: false }])
    await expect(viewer.getByLabel('Peer media')).toHaveCount(0)
    await button(page, 'Turn on camera').click()
    await remoteVideo(viewer, 'audio_sender', -1)
    await button(page, 'Turn off camera').click()
    await expect(viewer.getByLabel('Peer media')).toHaveCount(0)
    await expect(audio).toBeAttached()
    expect((await mediaState(viewer)).peers).toHaveLength(1)
    await button(page, 'Turn off microphone').click()
    await expect(audio).toHaveCount(0)
    await button(page, 'Turn on microphone').click()
    await expect(audio).toBeAttached()
    await button(page, 'People').click()
    await button(page, 'Remove').click()
    await button(page, 'Confirm removal').click()
    await expect(viewer.getByRole('alert').filter({ hasText: 'Access removed' })).toBeVisible()
    await expect(audio).toHaveCount(0)
  } finally {
    await browser.close()
  }
})

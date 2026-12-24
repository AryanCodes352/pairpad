import { expect, test, type Page } from '@playwright/test'
import { inviteMember } from './invite'
import { fakeMediaArgs } from './media-fixture'
import { mkdirSync } from 'node:fs'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function openCall(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: /^Live$/ })).toBeVisible()
  await button(page, 'Audio / video call').click()
}
async function observeMedia(page: Page) {
  await page.addInitScript(() => {
    const Peer = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Peer {
      constructor(config?: RTCConfiguration) {
        super(config)
        Object.assign(window, { testPeer: this })
      }
    }
  })
}

test('two opt-in members exchange audio and video, control devices and close on removal', async ({
  baseURL,
  playwright,
  channel,
}, testInfo) => {
  test.setTimeout(100000)
  mkdirSync(testInfo.outputDir, { recursive: true })
  const args = fakeMediaArgs(testInfo.outputDir)
  const localBrowser = await playwright.chromium.launch({ channel, args })
  const remoteBrowser = await playwright.chromium.launch({ channel, args })
  const page = await localBrowser.newPage({ baseURL, permissions: ['camera', 'microphone'] })
  await observeMedia(page)
  await page.goto('/')
  const home = await page.request.get('/')
  expect(home.headers()['permissions-policy']).toContain('camera=()')
  await button(page, 'Create Room').click()
  const url = await inviteMember(page, 'viewer')
  const peer = await remoteBrowser.newPage({ permissions: ['camera', 'microphone'] })
  await observeMedia(peer)
  await peer.goto(url)
  try {
    await openCall(page)
    await openCall(peer)
    await expect(page.locator('video')).toHaveCount(0)
    await button(page, 'Join audio and video').click()
    await expect(page.getByText('Waiting for another room member…')).toBeVisible()
    await expect(peer.locator('video')).toHaveCount(0)
    await button(peer, 'Join audio and video').click()
    for (const p of [page, peer]) {
      await expect(p.getByText('Call connected')).toBeVisible({ timeout: 30000 })
      const video = p.getByLabel('Peer media')
      const play = button(p, 'Play peer media')
      await expect
        .poll(async () => {
          if (await play.isVisible()) await play.click()
          return video.evaluate((element: HTMLVideoElement) => element.currentTime > 0)
        })
        .toBe(true)
      await expect
        .poll(() =>
          video.evaluate((element: HTMLVideoElement) => ({
            audio: (element.srcObject as MediaStream | null)?.getAudioTracks().length,
            video: (element.srcObject as MediaStream | null)?.getVideoTracks().length,
            playing: element.videoWidth > 0 && element.currentTime > 0,
          })),
        )
        .toEqual({ audio: 1, video: 1, playing: true })
    }
    await button(page, 'Mute microphone').click()
    await button(page, 'Pause camera').click()
    const stopped = await page
      .getByLabel('Your media')
      .evaluate((element: HTMLVideoElement) =>
        (element.srcObject as MediaStream).getTracks().every((track) => !track.enabled),
      )
    expect(stopped).toBe(true)
    await button(page, 'Unmute microphone').click()
    await button(page, 'Resume camera').click()
    await button(page, 'Leave call').click()
    await expect(peer.getByText('The other participant left the call.')).toBeVisible()
    await expect(page.getByLabel('Your media')).toHaveCount(0)
    await expect(peer.getByLabel('Peer media')).toHaveCount(0)
    await button(page, 'Join audio').click()
    await expect(page.getByText('Waiting for another room member…')).toBeVisible()
    await button(peer, 'Join audio').click()
    for (const p of [page, peer]) {
      await expect(p.getByText('Call connected')).toBeVisible({ timeout: 30000 })
      const media = p.getByLabel('Peer media')
      await expect
        .poll(() =>
          media.evaluate((element: HTMLVideoElement) =>
            (element.srcObject as MediaStream | null)?.getTracks().map((track) => track.kind),
          ),
        )
        .toEqual(['audio'])
      await expect
        .poll(() =>
          p.evaluate(async () => {
            const connection = (window as Window & { testPeer?: RTCPeerConnection }).testPeer
            const stats = await connection?.getStats()
            return Array.from(stats?.values() ?? []).some(
              (report) =>
                report.type === 'inbound-rtp' &&
                report.kind === 'audio' &&
                report.packetsReceived > 0,
            )
          }),
        )
        .toBe(true)
    }
    await button(page, 'People').click()
    await button(page, 'Remove').click()
    await button(page, 'Confirm removal').click()
    await expect(page.getByText('The other participant left the call.')).toBeVisible()
    await expect(peer.getByRole('alert').filter({ hasText: 'Access removed' })).toBeVisible()
  } finally {
    await Promise.all([remoteBrowser.close(), localBrowser.close()])
  }
})

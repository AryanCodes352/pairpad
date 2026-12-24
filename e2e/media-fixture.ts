import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function fakeMediaArgs(directory: string, alternate = false) {
  // A deterministic 320×240 YUV frame. Chromium loops it as a test camera.
  const path = resolve(directory, alternate ? 'peer-camera.y4m' : 'test-camera.y4m')
  const luma = Buffer.alloc(320 * 240)
  for (let y = 0; y < 240; y++) luma.fill(y < 120 === alternate ? 160 : 70, y * 320, (y + 1) * 320)
  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from('YUV4MPEG2 W320 H240 F30:1 Ip A1:1 C420\nFRAME\n'),
      luma,
      Buffer.alloc(160 * 120 * 2, 128),
    ]),
  )
  return [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-video-capture=' + path,
  ]
}

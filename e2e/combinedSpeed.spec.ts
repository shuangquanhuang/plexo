import type { DownloadState } from '../src/shared/types'
import {
  combineNetworks,
  NO_COMBINED_SPEED,
  sampleCombined,
  type CombinedSpeed
} from '../src/renderer/src/utils/combinedSpeed'
import { BLOCK, expect, test } from './fixtures'

// The download list's speed band: every running download's speed, added up. The sums are checked
// on their own, then the band through the real UI.

/** A running download with a speed on each network named. */
function running(
  speeds: Record<string, number>,
  status: DownloadState['status'] = 'downloading'
): DownloadState {
  return {
    kind: 'http',
    status,
    streams: Object.keys(speeds).map((interfaceId) => ({ interfaceId, status: 'downloading' })),
    networks: Object.entries(speeds).map(([id, speedBytesPerSec]) => ({
      transfer: 'http',
      id,
      label: id.toUpperCase(),
      kind: 'ethernet',
      enabled: true,
      bytesDownloaded: 1,
      speedBytesPerSec
    }))
  } as unknown as DownloadState
}

test.describe('combined speed', () => {
  test('adds up each network across the running downloads', () => {
    const networks = combineNetworks([
      running({ a: 10, b: 1 }),
      running({ a: 5 }),
      running({ a: 100 }, 'paused')
    ])
    expect(networks.map(({ id, speedBytesPerSec }) => [id, speedBytesPerSec])).toEqual([
      ['a', 15],
      ['b', 1]
    ])
  })

  test('keeps one sample a second, with the average and the best five seconds', () => {
    let speed: CombinedSpeed = NO_COMBINED_SPEED
    const at = (now: number, bytesPerSec: number): void => {
      speed = sampleCombined(speed, [running({ a: bytesPerSec })], now)
    }
    at(0, 10)
    at(400, 999) // too soon for another
    at(1000, 10)
    at(2000, 10)
    at(3000, 10)
    expect(speed.history.a).toEqual([10, 10, 10, 10])
    expect(speed.peak).toBeUndefined()
    at(4000, 60)
    expect(speed.peak).toBe(20)
    expect(speed.average).toBe(20)
  })

  test('carries the minute across one download finishing and the next starting', () => {
    let speed = sampleCombined(NO_COMBINED_SPEED, [running({ a: 10 })], 0)
    speed = sampleCombined(speed, [], 1000)
    speed = sampleCombined(speed, [running({ b: 20 })], 2000)
    expect(speed.history).toEqual({ a: [10, 0], b: [0, 20] })
  })

  test('starts over after nothing has downloaded for a while', () => {
    let speed = sampleCombined(NO_COMBINED_SPEED, [running({ a: 10 })], 0)
    speed = sampleCombined(speed, [running({ a: 30 })], 60_000)
    expect(speed.history.a).toEqual([30])
    expect(speed.average).toBe(30)
  })

  test('the list shows it while something downloads @smoke', async ({ plexo, serve }) => {
    const origin = await serve({ size: 16 * BLOCK })
    const held = origin.hold(4 * BLOCK)
    const band = plexo.page.getByRole('region', { name: 'Combined speed' })
    await expect(band).toHaveCount(0)
    await plexo.start(origin.url(), origin.sha256, { fileName: 'band.bin' })
    await held

    await expect(band.getByText(/^TOTAL SPEED/)).toBeVisible()
    await expect(band.getByRole('img', { name: /^Combined throughput/ })).toBeVisible()

    origin.release()
    await plexo.waitForStatus('completed')
    await expect(band).toHaveCount(0)
  })
})

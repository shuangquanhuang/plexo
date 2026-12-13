import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './fixtures'

/** One-shot 10000mb Leaseweb SG check after 1000mb mean ≥185. */
const HOST = 'http://speedtest.sin1.sg.leaseweb.net'
const MIB = 1024 * 1024
const FILE = { name: '10000mb.bin', bytes: 10000 * MIB }

test.describe('Leaseweb Singapore 10000mb @speed', () => {
  test.use({
    appEnv: {
      PLEXO_E2E_BLOCK_BYTES: String(16 * MIB),
      PLEXO_E2E_STREAMS: '',
      PLEXO_E2E_HEDGE_MS: '2000'
    }
  })

  test.beforeEach(async ({ plexo }) => {
    await plexo.evaluateMain((_electron) => {
      delete process.env.PLEXO_E2E_INTERFACES
      delete process.env.PLEXO_E2E_STREAMS
    }, null)
  })

  test('transfer mean on 10000 MiB SIN-01 with Auto', async ({ plexo }, testInfo) => {
    test.setTimeout(45 * 60_000)
    const ifaces = await plexo.api.listInterfaces()
    const nicIds = ifaces.map((n) => n.id)
    expect(nicIds.length).toBeGreaterThan(0)

    const url = `${HOST}/${FILE.name}`
    const probe = await plexo.api.probeUrl(url)
    expect(probe.kind).toBe('http')
    if (probe.kind !== 'http') throw new Error('expected http probe')
    const id = await plexo.api.startDownload({
      kind: 'http',
      url: probe.finalUrl,
      requestedUrl: probe.requestedUrl,
      destinationDir: plexo.dirs.dest,
      suggestedFileName: probe.suggestedFileName,
      totalBytes: probe.totalBytes ?? 0,
      supportsRanges: !!probe.supportsRanges,
      interfaceIds: nicIds,
      etag: probe.etag,
      lastModified: probe.lastModified
    })

    await plexo.waitUntil((s) => s.id === id && s.status === 'downloading', 60_000)
    const transferStarted = Date.now()
    let peakSpeed = 0
    let peakStreams = 0
    const state = await plexo.waitUntil((s) => {
      if (s.id !== id) return false
      if (s.kind === 'http') {
        peakSpeed = Math.max(peakSpeed, s.speedBytesPerSec ?? 0)
        peakStreams = Math.max(peakStreams, s.peakStreams ?? s.streams.length)
      }
      return s.status === 'completed' || s.status === 'error'
    }, 40 * 60_000)

    const sec = (Date.now() - transferStarted) / 1000
    const meanMBps = FILE.bytes / MIB / sec
    const byNic =
      state.kind === 'http'
        ? Object.fromEntries(
            state.networks.map((n) => [
              n.id,
              {
                status: n.status,
                kind: n.kind,
                bytes: n.bytesDownloaded,
                share: Number((n.bytesDownloaded / FILE.bytes).toFixed(3))
              }
            ])
          )
        : {}
    const report = {
      when: new Date().toISOString(),
      file: FILE.name,
      meanMBps: Number(meanMBps.toFixed(2)),
      peakObservedMBps: Number((peakSpeed / MIB).toFixed(2)),
      peakStreams,
      transferSeconds: Number(sec.toFixed(3)),
      status: state.status,
      error: state.error,
      byNic
    }
    mkdirSync(testInfo.outputDir, { recursive: true })
    writeFileSync(join(testInfo.outputDir, 'leaseweb-sg-10g.json'), JSON.stringify(report, null, 2))
    // eslint-disable-next-line no-console
    console.log('[leaseweb-sg-10g]', JSON.stringify(report))
    expect(state.status).toBe('completed')
    // Same acceptance bar as 1000mb: transfer mean > 190 MB/s.
    expect(Number(report.meanMBps), '10000mb.bin transfer mean MB/s').toBeGreaterThan(190)
    // eslint-disable-next-line no-console
    console.log(
      `[leaseweb-sg-10g] mean=${report.meanMBps} peak=${report.peakObservedMBps} streams=${peakStreams}`
    )
  })
})

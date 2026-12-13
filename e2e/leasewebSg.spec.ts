import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type PlexoApp } from './fixtures'

/**
 * Real-network Leaseweb Singapore (SIN-01) throughput via Plexo Auto.
 * KB: https://kb.leaseweb.com/kb/network/network-link-speeds/
 * Goal: transfer mean (wall clock from first downloading sample) > 200 MB/s.
 * This host reaches SG over HTTP :80; HTTPS :443 is unreachable here.
 */

const HOST = 'http://speedtest.sin1.sg.leaseweb.net'
const MIB = 1024 * 1024
const FILES = [
  { name: '100mb.bin', bytes: 100 * MIB },
  { name: '1000mb.bin', bytes: 1000 * MIB }
] as const

test.describe('Leaseweb Singapore speed @speed', () => {
  test.use({
    appEnv: {
      // PB hot batch up to 32 MiB; leave Auto streams; stall handoff is independent of hedge.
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

  test('transfer mean on 100 / 1000 MiB SIN-01 with Auto', async ({ plexo }, testInfo) => {
    test.setTimeout(30 * 60_000)
    const ifaces = await plexo.api.listInterfaces()
    const nicIds = ifaces.map((n) => n.id)
    expect(nicIds.length, 'at least one real NIC').toBeGreaterThan(0)

    const results: Array<Record<string, unknown>> = []
    for (const file of FILES) {
      const url = `${HOST}/${file.name}`
      let id: string
      try {
        id = await startReal(plexo, url, nicIds)
      } catch (error) {
        results.push({
          file: file.name,
          url,
          error: error instanceof Error ? error.message : String(error),
          nics: nicIds
        })
        continue
      }

      // Mean must exclude probe — start the clock once the download is moving.
      await plexo.waitUntil((s) => s.id === id && s.status === 'downloading', 60_000)
      const transferStarted = Date.now()
      let peakSpeed = 0
      let peakStreams = 0
      const timeoutMs = file.bytes >= 500 * MIB ? 20 * 60_000 : 10 * 60_000
      const state = await plexo.waitUntil((s) => {
        if (s.id !== id) return false
        if (s.kind === 'http') {
          peakSpeed = Math.max(peakSpeed, s.speedBytesPerSec ?? 0)
          peakStreams = Math.max(peakStreams, s.peakStreams ?? s.streams.length)
        }
        return s.status === 'completed' || s.status === 'error'
      }, timeoutMs)

      const sec = (Date.now() - transferStarted) / 1000
      const meanMBps = file.bytes / MIB / sec
      if (state.status !== 'completed') {
        results.push({
          file: file.name,
          url,
          error: state.error ?? `status=${state.status}`,
          nics: nicIds,
          status: state.status
        })
        continue
      }
      const byNic =
        state.kind === 'http'
          ? Object.fromEntries(
              state.networks.map((n) => [
                n.id,
                {
                  status: n.status,
                  kind: n.kind,
                  bytes: n.bytesDownloaded,
                  share: Number((n.bytesDownloaded / file.bytes).toFixed(3))
                }
              ])
            )
          : {}
      results.push({
        file: file.name,
        url,
        bytes: file.bytes,
        transferSeconds: Number(sec.toFixed(3)),
        meanMBps: Number(meanMBps.toFixed(2)),
        peakObservedMBps: Number((peakSpeed / MIB).toFixed(2)),
        peakStreams,
        hit200Mean: meanMBps > 200,
        nics: nicIds,
        byNic,
        status: state.status
      })
    }

    mkdirSync(testInfo.outputDir, { recursive: true })
    const report = {
      when: new Date().toISOString(),
      host: HOST,
      goal: 'transfer mean > 200 MB/s',
      interfaces: ifaces.map((n) => ({ id: n.id, device: n.device, kind: n.kind })),
      results
    }
    writeFileSync(join(testInfo.outputDir, 'leaseweb-sg-report.json'), JSON.stringify(report, null, 2))
    // eslint-disable-next-line no-console
    console.log('[leaseweb-sg]', JSON.stringify(report))

    const gb = results.find((r) => r.file === '1000mb.bin')
    expect(gb, '1000mb.bin result').toBeTruthy()
    expect(gb!.status).toBe('completed')
    // Goal: transfer mean > 200 MB/s on Leaseweb SG. Do not soften this assertion.
    expect(Number(gb!.meanMBps), '1000mb.bin transfer mean MB/s').toBeGreaterThan(200)
    // eslint-disable-next-line no-console
    console.log(
      `[leaseweb-sg] 1000mb mean=${gb!.meanMBps} peak=${gb!.peakObservedMBps} hit200=${gb!.hit200Mean}`
    )
  })
})

async function startReal(plexo: PlexoApp, url: string, nicIds: string[]): Promise<string> {
  await plexo.evaluateMain((_e) => {
    delete process.env.PLEXO_E2E_STREAMS
  }, null)
  const probe = await plexo.api.probeUrl(url)
  expect(probe.kind).toBe('http')
  if (probe.kind !== 'http') throw new Error('expected http probe')
  const multi = probe.supportsRanges && probe.totalBytes !== null
  return plexo.api.startDownload({
    kind: 'http',
    url: probe.finalUrl,
    requestedUrl: probe.requestedUrl,
    destinationDir: plexo.dirs.dest,
    suggestedFileName: probe.suggestedFileName,
    totalBytes: probe.totalBytes ?? 0,
    supportsRanges: !!multi,
    interfaceIds: multi ? nicIds : nicIds.slice(0, 1),
    etag: probe.etag,
    lastModified: probe.lastModified
  })
}

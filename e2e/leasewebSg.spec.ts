import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type PlexoApp } from './fixtures'

/**
 * Real-network Leaseweb Singapore (SIN-01) throughput via Plexo Auto.
 * KB: https://kb.leaseweb.com/kb/network/network-link-speeds/
 * This host reaches SG over HTTP :80; HTTPS :443 is unreachable here.
 */

const HOST = 'http://speedtest.sin1.sg.leaseweb.net'
const FILES = [
  { name: '10mb.bin', bytes: 10 * 1024 * 1024 },
  { name: '100mb.bin', bytes: 100 * 1024 * 1024 },
  { name: '1000mb.bin', bytes: 1000 * 1024 * 1024 }
] as const

test.describe('Leaseweb Singapore speed @speed', () => {
  // Production block size; Auto streams; no fake NICs — use real adapters.
  test.use({
    appEnv: {
      PLEXO_E2E_BLOCK_BYTES: String(8 * 1024 * 1024),
      PLEXO_E2E_STREAMS: '',
      // Empty override is replaced after launch; fixtures always set interfaces — clear in beforeEach.
      PLEXO_E2E_HEDGE_MS: '2000'
    }
  })

  test.beforeEach(async ({ plexo }) => {
    await plexo.evaluateMain((_electron) => {
      delete process.env.PLEXO_E2E_INTERFACES
      delete process.env.PLEXO_E2E_STREAMS
    }, null)
  })

  test('download 10 / 100 / 1000 MiB from SIN-01 with Auto', async ({ plexo }, testInfo) => {
    test.setTimeout(30 * 60_000)
    const ifaces = await plexo.api.listInterfaces()
    const nicIds = ifaces.map((n) => n.id)
    expect(nicIds.length, 'at least one real NIC').toBeGreaterThan(0)

    const results: Array<Record<string, unknown>> = []
    for (const file of FILES) {
      const url = `${HOST}/${file.name}`
      const started = Date.now()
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
      const timeoutMs = file.bytes >= 500 * 1024 * 1024 ? 20 * 60_000 : 10 * 60_000
      // Wait on this id — current() would otherwise match a prior completed download.
      const state = await plexo.waitUntil(
        (s) => s.id === id && (s.status === 'completed' || s.status === 'error'),
        timeoutMs
      )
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
      const sec = (Date.now() - started) / 1000
      const mibs = file.bytes / (1024 * 1024) / sec
      const peakSpeed =
        Math.max(
          0,
          ...plexo.sessions
            .at(-1)!
            .filter((s) => s.id === id)
            .map((s) => s.speedBytesPerSec ?? 0)
        ) /
        (1024 * 1024)
      const peakStreams =
        state.kind === 'http' ? Math.max(state.peakStreams ?? 0, state.streams.length) : 0
      const byNic =
        state.kind === 'http'
          ? Object.fromEntries(
              state.networks.map((n) => [
                n.id,
                {
                  status: n.status,
                  bytes: n.bytesDownloaded,
                  MBps: Number(((n.speedBytesPerSec ?? 0) / (1024 * 1024)).toFixed(2))
                }
              ])
            )
          : {}
      results.push({
        file: file.name,
        url,
        bytes: file.bytes,
        seconds: Number(sec.toFixed(3)),
        avgMBps: Number(mibs.toFixed(2)),
        peakObservedMBps: Number(peakSpeed.toFixed(2)),
        peakStreams,
        hit200MBps: mibs >= 200 || peakSpeed >= 200,
        nics: nicIds,
        byNic,
        status: state.status,
        error: state.error ?? null
      })
    }

    mkdirSync(testInfo.outputDir, { recursive: true })
    const report = {
      when: new Date().toISOString(),
      host: HOST,
      interfaces: ifaces.map((n) => ({ id: n.id, device: n.device, kind: n.kind })),
      results
    }
    writeFileSync(join(testInfo.outputDir, 'leaseweb-sg-report.json'), JSON.stringify(report, null, 2))
    // eslint-disable-next-line no-console
    console.log('[leaseweb-sg]', JSON.stringify(report))

    const ok = results.filter((r) => !('error' in r && r.error) || r.status === 'completed')
    expect(ok.length, 'at least one SG file completed').toBeGreaterThan(0)
    for (const r of results) {
      if (r.status === 'completed') {
        expect(Number(r.avgMBps)).toBeGreaterThan(1)
      }
    }
  })
})

/** Probe + start with real NIC ids and Auto concurrency (no streamsPerNetwork pin). */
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

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request as httpRequest } from 'node:http'
import { BLOCK, expect, test } from './fixtures'
import { CLI_PORT_FILE, type CliRequest, type CliResponse } from '../src/shared/cliProtocol'

const SIZE = 16 * BLOCK

async function postCli(userData: string, body: CliRequest): Promise<CliResponse> {
  const raw = JSON.parse(await readFile(join(userData, CLI_PORT_FILE), 'utf8')) as { port: number }
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: raw.port,
        path: '/cli',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': payload.length }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as CliResponse)
          } catch (error) {
            reject(error)
          }
        })
      }
    )
    req.on('error', reject)
    req.write(payload)
    req.end()
  })
}

test.describe('download CLI @smoke', () => {
  test('list / pause / start / stop drive the running manager', async ({ plexo, serve, dirs }) => {
    const origin = await serve({ size: SIZE })
    const held = origin.hold(4 * BLOCK)
    const id = await plexo.start(origin.url(), origin.sha256, { fileName: 'cli-batch.bin' })
    await held
    await plexo.waitUntil((state) => state.status === 'downloading' && state.bytesDownloaded > 0)

    const listed = await postCli(dirs.userData, {
      action: 'list',
      ids: [],
      all: false,
      json: true
    })
    expect(listed.ok).toBe(true)
    expect(listed.downloads?.some((row) => row.id === id)).toBe(true)

    const paused = await postCli(dirs.userData, {
      action: 'pause',
      ids: [id],
      all: false,
      json: true
    })
    expect(paused.ok).toBe(true)
    expect(paused.ids).toEqual([id])
    await plexo.waitForStatus('paused')

    const started = await postCli(dirs.userData, {
      action: 'start',
      ids: [id],
      all: false,
      json: true
    })
    expect(started.ok).toBe(true)
    await plexo.waitForStatus('downloading')

    const stopped = await postCli(dirs.userData, {
      action: 'stop',
      ids: [],
      all: true,
      json: true
    })
    expect(stopped.ok).toBe(true)
    expect(stopped.ids).toContain(id)
    await plexo.waitForStatus('cancelled')

    origin.release()
  })
})

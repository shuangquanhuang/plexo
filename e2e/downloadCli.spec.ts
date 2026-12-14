import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request as httpRequest } from 'node:http'
import { promisify } from 'node:util'
import {
  BLOCK,
  electronArgs,
  expect,
  interfacesEnv,
  NETWORKS,
  PROJECT_ROOT,
  test
} from './fixtures'
import {
  CLI_PORT_FILE,
  CLI_TOKEN_HEADER,
  type CliRequest,
  type CliResponse
} from '../src/shared/cliProtocol'

const SIZE = 16 * BLOCK

/** A real `plexo --cli …` launch beside the running one. */
async function runCli(userData: string, args: string[]): Promise<string> {
  const electronPath = require('electron') as unknown as string
  const { stdout } = await promisify(execFile)(
    electronPath,
    electronArgs(PROJECT_ROOT, ['--cli', ...args]),
    {
      env: {
        ...process.env,
        PLEXO_USER_DATA: userData,
        PLEXO_E2E_INTERFACES: interfacesEnv(NETWORKS)
      }
    }
  )
  return stdout
}

async function portFile(userData: string): Promise<{ port: number; token: string }> {
  return JSON.parse(await readFile(join(userData, CLI_PORT_FILE), 'utf8'))
}

async function postCli(userData: string, body: CliRequest): Promise<CliResponse> {
  const raw = await portFile(userData)
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: raw.port,
        path: '/cli',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': payload.length,
          [CLI_TOKEN_HEADER]: raw.token
        }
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

  test('add downloads a link into the folder asked for, under the name asked for', async ({
    plexo,
    serve,
    dirs
  }) => {
    const origin = await serve({ size: SIZE })
    await plexo.expectNextDownload(origin.sha256)

    const added = await postCli(dirs.userData, {
      action: 'add',
      ids: [],
      all: false,
      json: true,
      url: origin.url(),
      dir: dirs.dest,
      name: 'from-cli.bin'
    })
    expect(added.errors).toEqual([])
    expect(added.ids).toHaveLength(1)
    const done = await plexo.waitForStatus('completed')
    expect(done.id).toBe(added.ids[0])
    expect(done.destinationPath).toBe(join(dirs.dest, 'from-cli.bin'))

    const history = await postCli(dirs.userData, {
      action: 'history',
      ids: [],
      all: false,
      json: true
    })
    expect(history.history).toMatchObject([
      { id: done.id, destinationPath: done.destinationPath, missing: false }
    ])

    const removed = await postCli(dirs.userData, {
      action: 'remove',
      ids: [done.id],
      all: false,
      json: true,
      deleteFile: true
    })
    expect(removed.errors).toEqual([])
    expect(existsSync(done.destinationPath)).toBe(false)
    expect(await plexo.all()).toEqual([])
  })

  test('remove drops a running download and what it had saved', async ({ plexo, serve, dirs }) => {
    const origin = await serve({ size: SIZE })
    const held = origin.hold(4 * BLOCK)
    await plexo.start(origin.url(), origin.sha256, { fileName: 'cli-remove.bin' })
    await held
    const { id } = await plexo.waitForStatus('downloading')

    const removed = await postCli(dirs.userData, {
      action: 'remove',
      ids: [id],
      all: false,
      json: true
    })
    expect(removed.ok).toBe(true)
    await expect.poll(async () => (await plexo.all()).length).toBe(0)
    plexo.tracked.delete(id)
    origin.release()
  })

  test('a command without the token in the port file is refused', async ({ plexo, dirs }) => {
    void plexo
    const { port, token } = await portFile(dirs.userData)
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    // What a web page could send without asking first: a plain POST with no custom header.
    const response = await fetch(`http://127.0.0.1:${port}/cli`, {
      method: 'POST',
      body: JSON.stringify({ action: 'remove', ids: [], all: true, json: true })
    })
    expect(response.status).toBe(401)
  })

  test('a second launch adds every link in a list file', async ({ plexo, serve, dirs }) => {
    const origin = await serve({ size: SIZE })
    const list = join(dirs.userData, 'list.tsv')
    await writeFile(list, `${origin.url()}\t${dirs.dest}\tlisted.bin\n`, 'utf8')
    await plexo.expectNextDownload(origin.sha256)

    const output = await runCli(dirs.userData, ['add', '--from', list])

    expect(output).toContain('Added listed.bin')
    const done = await plexo.waitForStatus('completed')
    expect(done.destinationPath).toBe(join(dirs.dest, 'listed.bin'))
  })

  test('a second launch adds the link at the end of its command line', async ({
    plexo,
    serve,
    dirs
  }) => {
    const origin = await serve({ size: SIZE })
    await plexo.expectNextDownload(origin.sha256)

    await runCli(dirs.userData, ['add', '--dir', dirs.dest, '--name', 'argv.bin', origin.url()])

    const done = await plexo.waitForStatus('completed')
    expect(done.destinationPath).toBe(join(dirs.dest, 'argv.bin'))
  })
})

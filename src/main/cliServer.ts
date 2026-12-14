import { createServer, type Server } from 'node:http'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { app } from 'electron'
import type { DownloadManager } from './download/downloadManager'
import {
  CLI_PORT_FILE,
  CLI_TOKEN_HEADER,
  type CliDownloadRow,
  type CliRequest,
  type CliResponse,
  formatCliHelp
} from '../shared/cliProtocol'
import { listHistory } from './download/history'
import { applyDownloadUpdate } from '../shared/downloadUpdate'
import type { DownloadState } from '../shared/types'

function portPath(): string {
  return join(app.getPath('userData'), CLI_PORT_FILE)
}

export async function readCliPortFile(): Promise<number | null> {
  try {
    const raw = JSON.parse(await readFile(portPath(), 'utf8')) as { port?: number }
    return typeof raw.port === 'number' && raw.port > 0 ? raw.port : null
  } catch {
    return null
  }
}

/** New each launch; only something that can read this user's files can learn it. */
const token = randomBytes(32).toString('hex')

async function writeCliPortFile(port: number): Promise<void> {
  await writeFile(portPath(), JSON.stringify({ port, pid: process.pid, token }), {
    encoding: 'utf8',
    mode: 0o600
  })
}

async function clearCliPortFile(): Promise<void> {
  await unlink(portPath()).catch(() => {})
}

function percentOf(state: DownloadState): number | null {
  if (state.totalBytes <= 0) return null
  return Math.min(100, Math.floor((state.bytesDownloaded / state.totalBytes) * 100))
}

function rowOf(state: DownloadState): CliDownloadRow {
  return {
    id: state.id,
    fileName: state.fileName,
    status: state.status,
    bytesDownloaded: state.bytesDownloaded,
    totalBytes: state.totalBytes,
    percent: percentOf(state),
    destinationPath: state.destinationPath
  }
}

async function activeStates(manager: DownloadManager): Promise<DownloadState[]> {
  const snapshots = await manager.listDownloads()
  return snapshots
    .map((snapshot) => applyDownloadUpdate(null, snapshot))
    .filter((state): state is DownloadState => state !== null)
}

type Target = Pick<DownloadState, 'id' | 'status'> & { resumable?: boolean }

function resolveTargets(states: Target[], request: CliRequest): Target[] {
  if (!request.all) {
    return request.ids.map((id) => {
      const found = states.find((state) => state.id === id)
      if (!found) throw Object.assign(new Error(`No download with id ${id}`), { id })
      return found
    })
  }
  switch (request.action) {
    case 'pause':
      return states.filter((state) => state.status === 'downloading' || state.status === 'queued')
    case 'start':
      return states.filter(
        (state) =>
          state.status === 'paused' ||
          state.status === 'queued' ||
          (state.status === 'error' && state.resumable !== false)
      )
    case 'stop':
      return states.filter(
        (state) =>
          state.status === 'downloading' ||
          state.status === 'paused' ||
          state.status === 'queued' ||
          state.status === 'error'
      )
    default:
      return states
  }
}

async function addDownload(manager: DownloadManager, request: CliRequest): Promise<CliResponse> {
  try {
    const { url, dir, name } = request
    if (!url) throw new Error('add needs a link.')
    if (dir !== undefined && !isAbsolute(dir)) throw new Error('--dir must be a full path.')
    const id = await manager.addLink(url, { dir, name })
    const added = (await activeStates(manager)).find((state) => state.id === id)
    const fileName =
      added?.fileName ?? (await listHistory()).find((entry) => entry.id === id)?.fileName
    return {
      ok: true,
      action: 'add',
      message: `Added ${fileName ?? url} (${id})`,
      ids: [id],
      errors: []
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      action: 'add',
      message: `Couldn’t add ${request.url}`,
      ids: [],
      errors: [{ error: text }]
    }
  }
}

export async function executeCliRequest(
  manager: DownloadManager,
  request: CliRequest
): Promise<CliResponse> {
  if (request.action === 'help') {
    return { ok: true, action: 'help', message: formatCliHelp(), ids: [], errors: [] }
  }

  if (request.action === 'add') return addDownload(manager, request)

  if (request.action === 'history') {
    const history = (await listHistory()).map((entry) => ({
      id: entry.id,
      fileName: entry.fileName,
      destinationPath: entry.destinationPath,
      totalBytes: entry.totalBytes,
      missing: entry.missing === true
    }))
    return {
      ok: true,
      action: 'history',
      message: `${history.length} finished download(s).`,
      ids: history.map((row) => row.id),
      history,
      errors: []
    }
  }

  const states = await activeStates(manager)

  if (request.action === 'list') {
    const downloads = states.map(rowOf)
    return {
      ok: true,
      action: 'list',
      message: downloads.length === 0 ? 'No active downloads.' : `${downloads.length} download(s).`,
      ids: downloads.map((row) => row.id),
      downloads,
      errors: []
    }
  }

  const errors: CliResponse['errors'] = []
  let targets: Pick<DownloadState, 'id' | 'status'>[] = []
  try {
    // A finished one, from history, can be removed too.
    const finished =
      request.action === 'remove' && !request.all
        ? (await listHistory()).map((entry) => ({ id: entry.id, status: entry.status }))
        : []
    targets = resolveTargets([...states, ...finished], request)
  } catch (error) {
    const id = (error as { id?: string }).id
    return {
      ok: false,
      action: request.action,
      message: 'Nothing changed.',
      ids: [],
      errors: [{ id, error: error instanceof Error ? error.message : String(error) }]
    }
  }

  const done: string[] = []
  for (const target of targets) {
    try {
      if (request.action === 'pause') {
        await manager.pause(target.id)
      } else if (request.action === 'start') {
        if (target.status === 'queued') await manager.startNext(target.id)
        else manager.resume(target.id)
      } else if (request.action === 'stop') {
        await manager.cancel(target.id)
      } else if (request.action === 'remove') {
        await manager.remove(target.id, { deleteFile: request.deleteFile })
      }
      done.push(target.id)
    } catch (error) {
      errors.push({
        id: target.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  const verb = { pause: 'Paused', start: 'Started', stop: 'Stopped', remove: 'Removed' }[
    request.action
  ]
  const message =
    done.length === 0
      ? `No downloads to ${request.action}.`
      : `${verb} ${done.length} download(s): ${done.join(', ')}`

  return {
    ok: errors.length === 0,
    action: request.action,
    message,
    ids: done,
    errors
  }
}

let server: Server | null = null
let managerRef: DownloadManager | null = null

/** Localhost-only control plane so a second plexo --cli process can drive downloads. */
export async function startCliServer(manager: DownloadManager): Promise<number> {
  managerRef = manager
  if (server) {
    const port = await readCliPortFile()
    if (port) return port
  }

  server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (req.method !== 'POST' || req.url !== '/cli') {
      res.writeHead(404)
      res.end()
      return
    }
    if (req.headers[CLI_TOKEN_HEADER] !== token) {
      res.writeHead(401)
      res.end()
      return
    }
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as CliRequest
          if (!managerRef) throw new Error('Download manager not ready')
          const result = await executeCliRequest(managerRef, body)
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify(result))
        } catch (error) {
          const result: CliResponse = {
            ok: false,
            action: 'help',
            message: error instanceof Error ? error.message : String(error),
            ids: [],
            errors: [{ error: error instanceof Error ? error.message : String(error) }]
          }
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(JSON.stringify(result))
        }
      })()
    })
  })

  const port: number = await new Promise((resolve, reject) => {
    server!.once('error', reject)
    server!.listen(0, '127.0.0.1', () => {
      const address = server!.address()
      if (!address || typeof address === 'string') {
        reject(new Error('CLI server failed to bind'))
        return
      }
      resolve(address.port)
    })
  })

  await writeCliPortFile(port)
  app.on('will-quit', () => {
    server?.close()
    void clearCliPortFile()
  })
  return port
}

export async function stopCliServer(): Promise<void> {
  await new Promise<void>((resolve) => {
    if (!server) return resolve()
    server.close(() => resolve())
    server = null
  })
  await clearCliPortFile()
}

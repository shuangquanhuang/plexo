import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join, resolve as resolvePath } from 'node:path'
import { request as httpRequest } from 'node:http'
import { app } from 'electron'
import {
  CLI_PORT_FILE,
  CLI_TOKEN_HEADER,
  parseCliList,
  type CliRequest,
  type CliResponse,
  formatCliText
} from '../shared/cliProtocol'

function portPath(userDataDir: string): string {
  return join(userDataDir, CLI_PORT_FILE)
}

type Server = { port: number; token: string }

async function readServer(userDataDir: string): Promise<Server | null> {
  try {
    const raw = JSON.parse(await readFile(portPath(userDataDir), 'utf8')) as Partial<Server>
    return typeof raw.port === 'number' && raw.port > 0
      ? { port: raw.port, token: raw.token ?? '' }
      : null
  } catch {
    return null
  }
}

function postCli(server: Server, body: CliRequest): Promise<CliResponse> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: server.port,
        path: '/cli',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': payload.length,
          [CLI_TOKEN_HEADER]: server.token
        },
        // add waits on the link being checked, which can take a while.
        timeout: 120_000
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
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('CLI request timed out'))
    })
    req.write(payload)
    req.end()
  })
}

async function health(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path: '/health', method: 'GET', timeout: 1000 },
      (res) => {
        res.resume()
        resolve((res.statusCode ?? 500) < 300)
      }
    )
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
    req.end()
  })
}

async function waitForServer(userDataDir: string, timeoutMs: number): Promise<Server> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const server = await readServer(userDataDir)
    if (server && (await health(server.port))) return server
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('Timed out waiting for Plexo CLI server')
}

/** Starts the packaged/dev app without --cli so it becomes the primary instance. */
function spawnPrimary(): void {
  const exe = process.execPath
  const args = app.isPackaged ? [] : [app.getAppPath()]
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    env: process.env
  })
  child.unref()
}

function print(text: string): void {
  try {
    process.stdout.write(`${text}\n`)
  } catch {
    // GUI launches may have a closed stdout; the HTTP round-trip still applied the command.
  }
}

/** The requests to send: an add from a list file is one per link, sent in turn. Paths are
 * resolved here, against the folder the command was run in. */
async function requestsFor(request: CliRequest): Promise<CliRequest[]> {
  if (request.action !== 'add') return [request]
  const { from, ...rest } = request
  const entries =
    from === undefined
      ? [{ url: rest.url!, name: rest.name }]
      : parseCliList(await readFile(resolvePath(from), 'utf8'))
  return entries.map((entry: { url: string; dir?: string; name?: string }) => {
    const dir = entry.dir ?? rest.dir
    return {
      ...rest,
      url: entry.url,
      name: entry.name,
      dir: dir === undefined ? undefined : resolvePath(dir)
    }
  })
}

/**
 * Runs a CLI request against the local control server, starting Plexo first when needed.
 * Prints human or JSON text to stdout; returns a process exit code.
 */
export async function runCliClient(request: CliRequest): Promise<number> {
  const userDataDir = app.getPath('userData')
  const requests = await requestsFor(request)
  let server = await readServer(userDataDir)
  if (!server || !(await health(server.port))) {
    spawnPrimary()
    server = await waitForServer(userDataDir, 45_000)
  }

  let code = 0
  for (const each of requests) {
    const response = await postCli(server, each)
    print(request.json ? JSON.stringify(response, null, 2) : formatCliText(response))
    if (!response.ok) code = 1
  }
  return code
}

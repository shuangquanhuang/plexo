import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request as httpRequest } from 'node:http'
import { app } from 'electron'
import {
  CLI_PORT_FILE,
  type CliRequest,
  type CliResponse,
  formatCliText
} from '../shared/cliProtocol'

function portPath(userDataDir: string): string {
  return join(userDataDir, CLI_PORT_FILE)
}

async function readPort(userDataDir: string): Promise<number | null> {
  try {
    const raw = JSON.parse(await readFile(portPath(userDataDir), 'utf8')) as { port?: number }
    return typeof raw.port === 'number' && raw.port > 0 ? raw.port : null
  } catch {
    return null
  }
}

function postCli(port: number, body: CliRequest): Promise<CliResponse> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: '/cli',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': payload.length
        },
        timeout: 30_000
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

async function waitForServer(userDataDir: string, timeoutMs: number): Promise<number> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const port = await readPort(userDataDir)
    if (port && (await health(port))) return port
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

/**
 * Runs a CLI request against the local control server, starting Plexo first when needed.
 * Prints human or JSON text to stdout; returns a process exit code.
 */
export async function runCliClient(request: CliRequest): Promise<number> {
  const userDataDir = app.getPath('userData')
  let port = await readPort(userDataDir)
  if (!port || !(await health(port))) {
    spawnPrimary()
    port = await waitForServer(userDataDir, 45_000)
  }

  const response = await postCli(port, request)
  const text = request.json ? JSON.stringify(response, null, 2) : formatCliText(response)
  try {
    process.stdout.write(`${text}\n`)
  } catch {
    // GUI launches may have a closed stdout; the HTTP round-trip still applied the command.
  }
  return response.ok ? 0 : 1
}

/** Command-line control of downloads (see src/main/cliServer.ts). */

export const CLI_PORT_FILE = 'cli.port'
export const CLI_FLAG = '--cli'

export type CliAction = 'list' | 'pause' | 'start' | 'stop' | 'help'

export type CliRequest = {
  action: CliAction
  /** Explicit download ids; empty with `all` means every applicable download. */
  ids: string[]
  all: boolean
  json: boolean
}

export type CliDownloadRow = {
  id: string
  fileName: string
  status: string
  bytesDownloaded: number
  totalBytes: number
  percent: number | null
}

export type CliResponse = {
  ok: boolean
  action: CliAction
  message: string
  ids: string[]
  downloads?: CliDownloadRow[]
  errors: { id?: string; error: string }[]
}

const ACTIONS = new Set<string>(['list', 'pause', 'start', 'resume', 'stop', 'cancel', 'help'])

function normalizeAction(word: string): CliAction | null {
  if (word === 'resume') return 'start'
  if (word === 'cancel') return 'stop'
  if (ACTIONS.has(word) && word !== 'resume' && word !== 'cancel') return word as CliAction
  return null
}

/** Strips Electron/runtime noise and returns tokens after `--cli`, or null if this isn't a CLI launch. */
export function cliTokensFromArgv(argv: readonly string[]): string[] | null {
  const tokens: string[] = []
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '.' || arg.endsWith('electron.exe') || arg.endsWith('plexo.exe')) continue
    if (arg.startsWith('--inspect') || arg.startsWith('--remote-debugging')) continue
    if (arg === '--allow-file-access-from-files') continue
    tokens.push(arg)
  }
  const flag = tokens.indexOf(CLI_FLAG)
  if (flag < 0) return null
  return tokens.slice(flag + 1)
}

/** Parses `plexo --cli <action> [ids...] [--all] [--json]`. */
export function parseCliRequest(tokens: readonly string[]): CliRequest | { error: string } {
  if (tokens.length === 0 || tokens[0] === 'help' || tokens[0] === '--help' || tokens[0] === '-h') {
    return { action: 'help', ids: [], all: false, json: false }
  }
  const action = normalizeAction(tokens[0]!)
  if (!action) {
    return { error: `Unknown CLI action "${tokens[0]}". Try: list, pause, start, stop, help.` }
  }
  const ids: string[] = []
  let all = false
  let json = false
  for (const token of tokens.slice(1)) {
    if (token === '--all' || token === '-a') {
      all = true
      continue
    }
    if (token === '--json' || token === '-j') {
      json = true
      continue
    }
    if (token.startsWith('-')) {
      return { error: `Unknown option "${token}".` }
    }
    ids.push(token)
  }
  if (action !== 'list' && action !== 'help' && !all && ids.length === 0) {
    return {
      error: `Specify download id(s) or --all for ${action}. Example: plexo --cli ${action} --all`
    }
  }
  return { action, ids, all, json }
}

export function formatCliHelp(): string {
  return [
    'Plexo download CLI',
    '',
    '  plexo --cli list [--json]',
    '  plexo --cli pause  <id…> | --all [--json]',
    '  plexo --cli start  <id…> | --all [--json]',
    '  plexo --cli stop   <id…> | --all [--json]',
    '  plexo --cli help',
    '',
    'start  resumes paused / resumable errors, or promotes a queued download',
    'stop   cancels an active, paused, queued, or failed download',
    '',
    'Talks to a running Plexo; starts one if needed. Prefers the already-open instance.'
  ].join('\n')
}

export function formatCliText(response: CliResponse): string {
  if (response.action === 'help') return formatCliHelp()
  if (response.action === 'list') {
    const rows = response.downloads ?? []
    if (rows.length === 0) return 'No active downloads.'
    return rows
      .map((row) => {
        const pct = row.percent === null ? '?' : `${row.percent}%`
        return `${row.id}  ${row.status.padEnd(12)}  ${pct.padStart(4)}  ${row.fileName}`
      })
      .join('\n')
  }
  const lines = [response.message]
  for (const entry of response.errors) {
    lines.push(entry.id ? `  ${entry.id}: ${entry.error}` : `  ${entry.error}`)
  }
  return lines.join('\n')
}

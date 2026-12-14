/** Command-line control of downloads (see src/main/cliServer.ts). */

export const CLI_PORT_FILE = 'cli.port'
export const CLI_FLAG = '--cli'
/** Carries the token from the port file: without it, a web page could POST to the port. */
export const CLI_TOKEN_HEADER = 'x-plexo-token'

export type CliAction = 'list' | 'history' | 'add' | 'pause' | 'start' | 'stop' | 'remove' | 'help'

export type CliRequest = {
  action: CliAction
  /** Explicit download ids; empty with `all` means every applicable download. */
  ids: string[]
  all: boolean
  json: boolean
  /** add: the link, where to save it and under what name. */
  url?: string
  dir?: string
  name?: string
  /** add: a list file of links (see parseCliList), read by the launch that sends them. */
  from?: string
  /** remove: a finished download's file goes too. */
  deleteFile?: boolean
}

export type CliListEntry = { url: string; dir?: string; name?: string }

export type CliHistoryRow = {
  id: string
  fileName: string
  destinationPath: string
  totalBytes: number
  missing: boolean
}

export type CliDownloadRow = {
  id: string
  fileName: string
  status: string
  bytesDownloaded: number
  totalBytes: number
  percent: number | null
  destinationPath: string
}

export type CliResponse = {
  ok: boolean
  action: CliAction
  message: string
  ids: string[]
  downloads?: CliDownloadRow[]
  history?: CliHistoryRow[]
  errors: { id?: string; error: string }[]
}

const ACTIONS: Record<string, CliAction> = {
  list: 'list',
  history: 'history',
  add: 'add',
  pause: 'pause',
  start: 'start',
  resume: 'start',
  stop: 'stop',
  cancel: 'stop',
  remove: 'remove',
  delete: 'remove',
  rm: 'remove',
  help: 'help'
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

const ADD_OPTIONS = { '--dir': 'dir', '--name': 'name', '--from': 'from' } as const

/** Parses `plexo --cli <action> [options] [ids…|url]`. */
export function parseCliRequest(tokens: readonly string[]): CliRequest | { error: string } {
  if (tokens.length === 0 || tokens[0] === 'help' || tokens[0] === '--help' || tokens[0] === '-h') {
    return { action: 'help', ids: [], all: false, json: false }
  }
  const word = tokens[0]!
  const action = Object.hasOwn(ACTIONS, word) ? ACTIONS[word] : undefined
  if (!action) {
    return { error: `Unknown CLI action "${word}". Try: ${Object.values(ACTIONS).join(', ')}.` }
  }
  const request: CliRequest = { action, ids: [], all: false, json: false }
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token === '--all' || token === '-a') {
      request.all = true
    } else if (token === '--json' || token === '-j') {
      request.json = true
    } else if (action === 'add' && Object.hasOwn(ADD_OPTIONS, token)) {
      const value = tokens[++i]
      if (value === undefined) return { error: `${token} needs a value.` }
      request[ADD_OPTIONS[token as keyof typeof ADD_OPTIONS]] = value
    } else if (action === 'remove' && token === '--delete-file') {
      request.deleteFile = true
    } else if (token.startsWith('-')) {
      return { error: `Unknown option "${token}".` }
    } else {
      request.ids.push(token)
    }
  }
  if (action === 'add') return addRequest(request)
  const needsTarget = action !== 'list' && action !== 'history' && action !== 'help'
  if (needsTarget && !request.all && request.ids.length === 0) {
    return {
      error: `Specify download id(s) or --all for ${action}. Example: plexo --cli ${action} --all`
    }
  }
  return request
}

function addRequest(request: CliRequest): CliRequest | { error: string } {
  const [url, ...more] = request.ids
  if (request.all || more.length > 0 || (url === undefined) === (request.from === undefined)) {
    return { error: 'add takes one link, or --from <list file> for several.' }
  }
  if (request.from !== undefined && request.name !== undefined) {
    return { error: '--name goes with a single link; put names in the list file.' }
  }
  return { ...request, ids: [], ...(url !== undefined && { url }) }
}

/** A list file: a link per line, then optionally a folder and a file name, separated by tabs.
 * Blank lines and lines starting with # are skipped. */
export function parseCliList(text: string): CliListEntry[] {
  return text
    .replace(/^\ufeff/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => {
      const [url, dir, name] = line.split('\t').map((part) => part.trim())
      return { url: url!, ...(dir && { dir }), ...(name && { name }) }
    })
}

export function formatCliHelp(): string {
  return [
    'Plexo download CLI',
    '',
    '  plexo --cli list    [--json]',
    '  plexo --cli history [--json]',
    '  plexo --cli add     [--dir <folder>] [--name <file>] [--json] <link>',
    '  plexo --cli add     [--dir <folder>] --from <list file> [--json]',
    '  plexo --cli pause   <id…> | --all [--json]',
    '  plexo --cli start   <id…> | --all [--json]',
    '  plexo --cli stop    <id…> | --all [--json]',
    '  plexo --cli remove  <id…> | --all [--delete-file] [--json]',
    '  plexo --cli help',
    '',
    'add     downloads over every network. The link goes last on the command line. A list file',
    '        holds a link per line, then optionally a folder and a name, separated by tabs.',
    'history lists finished downloads',
    'start   resumes paused / resumable errors, or promotes a queued download',
    'stop    cancels an active, paused, queued, or failed download',
    'remove  cancels if needed and takes it off the list; --delete-file also deletes a finished file',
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
  if (response.action === 'history') {
    const rows = response.history ?? []
    if (rows.length === 0) return 'No finished downloads.'
    return rows
      .map((row) => `${row.id}  ${row.missing ? 'missing  ' : ''}${row.destinationPath}`)
      .join('\n')
  }
  const lines = [response.message]
  for (const entry of response.errors) {
    lines.push(entry.id ? `  ${entry.id}: ${entry.error}` : `  ${entry.error}`)
  }
  return lines.join('\n')
}

import { SPEED_HISTORY_SECONDS, type DownloadState } from '@shared/types'
import { groupByNetwork, networkActive, networksInPlay, type NetworkGroup } from './format'

/** One network's part of every running download, added up. */
export interface CombinedNetwork {
  id: string
  label: string
  kind: NetworkGroup['kind']
  speedBytesPerSec: number
  active: boolean
}

export function combineNetworks(downloads: DownloadState[]): CombinedNetwork[] {
  const byId = new Map<string, CombinedNetwork>()
  for (const download of downloads) {
    if (download.status !== 'downloading') continue
    for (const group of networksInPlay(groupByNetwork(download))) {
      const sum = byId.get(group.id)
      byId.set(group.id, {
        id: group.id,
        label: group.label,
        kind: group.kind,
        speedBytesPerSec: (sum?.speedBytesPerSec ?? 0) + group.speedBytesPerSec,
        active: (sum?.active ?? false) || networkActive(group)
      })
    }
  }
  return [...byId.values()]
}

/** The speed of everything together, one sample a second while anything downloads. Kept apart from
 * each download's own history, which goes when that download finishes. */
export interface CombinedSpeed {
  /** The last minute by network id, every series as long as the others. */
  history: Record<string, number[]>
  sampledAt: number | null
  total: number
  samples: number
  /** Mean of every sample since it started. */
  average: number
  /** The latest few totals, for the peak. */
  recent: number[]
  /** The fastest PEAK_SAMPLES in a row; none until there are that many. */
  peak?: number
}

export const NO_COMBINED_SPEED: CombinedSpeed = {
  history: {},
  sampledAt: null,
  total: 0,
  samples: 0,
  average: 0,
  recent: []
}

const SAMPLE_MS = 1000
/** As long a stretch as a single download's peak is read over. */
const PEAK_SAMPLES = 5
/** Longer than the queue takes to start the next download; past it, this is a new run. */
const IDLE_RESET_MS = 5000

/** `previous` unchanged until a sample is due. */
export function sampleCombined(
  previous: CombinedSpeed,
  downloads: DownloadState[],
  now: number
): CombinedSpeed {
  if (!downloads.some((download) => download.status === 'downloading')) return previous
  const stale = previous.sampledAt === null || now - previous.sampledAt > IDLE_RESET_MS
  const base = stale ? NO_COMBINED_SPEED : previous
  if (base.sampledAt !== null && now - base.sampledAt < SAMPLE_MS) return previous

  const networks = combineNetworks(downloads)
  const length = Object.values(base.history)[0]?.length ?? 0
  const ids = new Set([...Object.keys(base.history), ...networks.map((network) => network.id)])
  const history = Object.fromEntries(
    [...ids].map((id) => {
      const speed = networks.find((network) => network.id === id)?.speedBytesPerSec ?? 0
      const series = [...(base.history[id] ?? new Array<number>(length).fill(0)), speed]
      return [id, series.slice(-SPEED_HISTORY_SECONDS)]
    })
  )
  const current = networks.reduce((sum, network) => sum + network.speedBytesPerSec, 0)
  const recent = [...base.recent, current].slice(-PEAK_SAMPLES)
  const total = base.total + current
  const samples = base.samples + 1
  const held =
    recent.length === PEAK_SAMPLES ? recent.reduce((a, b) => a + b, 0) / PEAK_SAMPLES : undefined
  return {
    history,
    sampledAt: now,
    total,
    samples,
    average: total / samples,
    recent,
    peak: held === undefined ? base.peak : Math.max(base.peak ?? 0, held)
  }
}

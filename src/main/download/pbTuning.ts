// Personal Bond historical-A formulas ported for dual-NIC WAN mean throughput.
// See PersonalBond-200 docs/200MBps.md §§4.2–4.5.

const MIB = 1024 * 1024

/** Hot path: smooth useful rate at least this → Standby uses 55–120 ms dispatch. */
export const HOT_BYTES_PER_SEC = 32 * MIB

/** Cold Standby quiet threshold (PB .165 s). */
export const STANDBY_COLD_MS = 165

/** Hot Standby quiet floor/ceiling (PB clamp(6×latency_ms, 55, 120)). */
export const STANDBY_HOT_MIN_MS = 55
export const STANDBY_HOT_MAX_MS = 120
/** Without a measured connect latency, use the midpoint of the hot window. */
export const STANDBY_HOT_DEFAULT_MS = 80

/** Cross-NIC FastRetry-style hedge wait when the holder is stalled (not full hedgeAfterMs). */
export const STALL_HANDOFF_MS = 200

/** Extra Standby streams above the ceiling while primary is quiet (PB burst up to +2).
 * ConcurrencyController only grants the hot extra near bestLimit (disciplined). */
export const STANDBY_HOT_EXTRA = 2
export const STANDBY_COLD_EXTRA = 1

/** Unassigned bytes at/below this → short-tail coalesce of contiguous pending blocks. */
export const SHORT_TAIL_BYTES = 48 * MIB

/**
 * Cross-NIC partial-window handoff: race a trailing shard when the holder ETA is ≥ this
 * times the requester's predicted finish (PB gap: partial / both_low dominate after sync stalls).
 */
export const PARTIAL_HANDOFF_MARGIN = 1.1

/** Boost ethernet handoffScore so Eth steals lagging Wi-Fi tails sooner. */
export const ETH_HANDOFF_BOOST = 1.35

/** Healthy cross-NIC wait before considering a lagging holder (ms). */
export const PARTIAL_HEDGE_MS = 400

/**
 * Wi-Fi Range budget as a fraction of batchTargetBytes. Slightly smaller wifi shards keep
 * handoff hot and let Eth take more of the pipe (PB rejected fixed 4 MiB wifi caps — this scales).
 */
export const WIFI_BATCH_SCALE = 0.75

/** PB TargetSeconds for Range batching, clamped. */
export function targetSeconds(latencyMs = 15, bulkHot = false): number {
  let target = latencyMs >= 1000 ? 0.45 : Math.min(0.7, Math.max(0.45, 0.41 + latencyMs * 0.003))
  target = Math.min(0.8, Math.max(0.28, target))
  if (bulkHot) target = Math.min(1.05, Math.max(0.72, target * 1.65))
  return target
}

/**
 * PB BatchSize target bytes: R × T / C, then power-of-two blocks.
 * Returns a byte budget for one Range request (1 MiB … 32 MiB when bulk-hot).
 */
export function batchTargetBytes(
  bytesPerSec: number,
  streams: number,
  opts: { bulk?: boolean; congested?: boolean; unassignedBytes?: number; totalStreams?: number } = {}
): number {
  const { bulk = false, congested = false, unassignedBytes = Infinity, totalStreams = streams } =
    opts
  const c = Math.max(1, streams)
  const seconds = targetSeconds(15, bulk && bytesPerSec >= 40 * MIB && !congested)
  const raw =
    bytesPerSec > 0 ? (seconds * bytesPerSec) / c : bulk ? 8 * MIB : 4 * MIB
  const cap = congested ? 8 * MIB : bulk ? 32 * MIB : 16 * MIB
  const shareCap =
    Number.isFinite(unassignedBytes) && totalStreams > 0
      ? Math.max(MIB, unassignedBytes / (2 * totalStreams))
      : cap
  const limit = Math.min(cap, shareCap)
  // Power-of-two steps from 1 MiB, grow while target ≥ 1.5 × current.
  let size = MIB
  while (size * 2 <= limit && raw >= size * 1.5) size *= 2
  return Math.min(limit, Math.max(MIB, size))
}

/** Quiet ms before Standby may open (primary traffic clock). */
export function standbyQuietMs(bytesPerSec: number, latencyMs?: number): number {
  if (bytesPerSec < HOT_BYTES_PER_SEC) return STANDBY_COLD_MS
  if (latencyMs != null && latencyMs > 0) {
    return Math.min(STANDBY_HOT_MAX_MS, Math.max(STANDBY_HOT_MIN_MS, 6 * latencyMs))
  }
  return STANDBY_HOT_DEFAULT_MS
}

export function standbyExtra(bytesPerSec: number): number {
  return bytesPerSec >= HOT_BYTES_PER_SEC ? STANDBY_HOT_EXTRA : STANDBY_COLD_EXTRA
}

/** Score for FastRetry handoff: R / (1 + active). */
export function handoffScore(bytesPerSec: number, active: number): number {
  return bytesPerSec / (1 + Math.max(0, active))
}

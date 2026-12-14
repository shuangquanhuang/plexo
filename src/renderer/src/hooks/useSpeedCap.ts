import { useAppStore } from '../store/useAppStore'
import { useFormatSpeedLimit } from './useFormatSpeed'

/** The cap over every download, beside the speed it holds down — slow mode named, so a low
 * number explains itself. Empty with none. */
export function useSpeedCap(): string {
  const formatSpeedLimit = useFormatSpeedLimit()
  const speedLimit = useAppStore((store) => store.speedLimit)
  const slowMode = useAppStore((store) => store.slowMode)
  const slowModeSpeed = useAppStore((store) => store.slowModeSpeed)
  return slowMode
    ? ` · SLOW MODE ${formatSpeedLimit(slowModeSpeed)}`
    : speedLimit !== undefined
      ? ` · LIMIT ${formatSpeedLimit(speedLimit)}`
      : ''
}

import { SPEED_HISTORY_SECONDS } from '@shared/types'
import { useFormatSpeed } from '../hooks/useFormatSpeed'
import { useNetworkVisuals } from '../hooks/useNetworkVisuals'
import { useSpeedCap } from '../hooks/useSpeedCap'
import { useAppStore } from '../store/useAppStore'
import { combineNetworks } from '../utils/combinedSpeed'
import { flowStep } from '../utils/combineFlow'
import { CombineDiagram } from './CombineDiagram'
import { HeroBand } from './HeroBand'
import { BigStat, Dot, InlineStat } from './HeroStats'
import { ThroughputChart } from './ThroughputChart'

/** A download screen's hero band over the list: every running download's speed together. Gone
 * while nothing downloads, leaving the list the room. */
export function CombinedSpeedBand(): React.JSX.Element | null {
  const downloads = useAppStore((store) => store.downloads)
  const combined = useAppStore((store) => store.combinedSpeed)
  const formatSpeed = useFormatSpeed()
  const speedCap = useSpeedCap()
  const networkVisual = useNetworkVisuals()

  const running = Object.values(downloads).filter((download) => download.status === 'downloading')
  if (running.length === 0) return null

  const networks = combineNetworks(running)
  const visuals = networks.map((network) => networkVisual(network.id, network.kind, network.label))
  const speed = networks.reduce((sum, network) => sum + network.speedBytesPerSec, 0)
  const [speedValue, speedUnit] = formatSpeed(speed).split(' ')

  return (
    <section aria-label="Combined speed" className="shrink-0">
      <HeroBand>
        <div className="flex items-center gap-[14px]">
          <CombineDiagram
            networks={networks.map((network, index) => {
              const share = speed > 0 ? network.speedBytesPerSec / speed : 0
              return {
                id: network.id,
                solid: visuals[index].solid,
                label: visuals[index].name,
                speedBytesPerSec: network.speedBytesPerSec,
                active: network.active,
                share,
                step: flowStep(share, network.active)
              }
            })}
          />
          <div className="flex min-w-[130px] shrink-0 flex-col gap-[7px]">
            <BigStat
              label={`TOTAL SPEED${speedCap}`}
              value={speedValue}
              unit={speedUnit}
              valueClass="text-foreground"
            />
            <div className="flex items-center gap-2 font-mono text-[10px] leading-none font-medium tabular-nums text-muted-foreground">
              <InlineStat label="AVG" value={formatSpeed(combined.average)} />
              <Dot />
              <InlineStat
                label="PEAK"
                value={combined.peak === undefined ? '—' : formatSpeed(combined.peak)}
              />
            </div>
          </div>
          <div className="ml-auto min-w-0 max-w-[640px] flex-1">
            <div className="font-mono text-[9.5px] leading-none font-medium tracking-[0.12em] text-muted-foreground">
              THROUGHPUT · LAST {SPEED_HISTORY_SECONDS}S
            </div>
            <ThroughputChart
              order={networks.map((network, index) => ({
                interfaceId: network.id,
                solid: visuals[index].solid,
                name: visuals[index].name
              }))}
              historyByInterface={combined.history}
            />
          </div>
        </div>
      </HeroBand>
    </section>
  )
}

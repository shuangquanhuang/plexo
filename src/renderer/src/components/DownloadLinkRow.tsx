import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { TruncatedText } from './TruncatedText'

/** Shows the download URL/magnet with one-click copy (detail screens). */
export function DownloadLinkRow({ url }: { url: string }): React.JSX.Element | null {
  const [copied, setCopied] = useState(false)
  if (!url) return null

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ignore clipboard write failures
    }
  }

  return (
    <div
      className="flex w-full min-w-0 items-center gap-2"
      data-testid="download-link-row"
    >
      <div className="min-w-0 flex-1 font-mono text-[11px] leading-snug text-muted-foreground">
        <TruncatedText text={url} />
      </div>
      <button
        type="button"
        aria-label={copied ? 'Copied' : 'Copy link'}
        title={copied ? 'Copied' : 'Copy link'}
        data-testid="download-link-copy"
        onClick={() => void copy()}
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copied ? <Check size={14} strokeWidth={1.8} /> : <Copy size={14} strokeWidth={1.5} />}
      </button>
    </div>
  )
}

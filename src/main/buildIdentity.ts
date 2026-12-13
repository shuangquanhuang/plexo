/**
 * Git identity baked in at `electron-vite` build time (see electron.vite.config.ts).
 * Packaged installs have no `.git` — these constants are the only source of truth.
 */
declare const __PLEXO_GIT_SHA__: string
declare const __PLEXO_GIT_SUBJECT__: string

export type BuildIdentity = {
  /** Short SHA, e.g. `8283bf8`. */
  sha: string
  /** `git log -1 --pretty=%s`. */
  subject: string
  /** Display line: `8283bf8 — fix(http): …`. */
  label: string
}

export function buildIdentity(): BuildIdentity {
  const sha =
    typeof __PLEXO_GIT_SHA__ === 'string' && __PLEXO_GIT_SHA__ !== ''
      ? __PLEXO_GIT_SHA__
      : 'unknown'
  const subject =
    typeof __PLEXO_GIT_SUBJECT__ === 'string' && __PLEXO_GIT_SUBJECT__ !== ''
      ? __PLEXO_GIT_SUBJECT__
      : ''
  return {
    sha,
    subject,
    label: subject ? `${sha} — ${subject}` : sha
  }
}

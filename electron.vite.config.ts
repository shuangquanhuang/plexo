import { execSync } from 'node:child_process'
import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Telegram API credentials bundled into release builds (see src/main/telegram/service.ts):
// whoever cuts a release sets TELEGRAM_API_ID/HASH (CI secrets), so users sign in with just
// their phone. Unset in dev builds — the app then asks for the user's own credentials.
const telegramDefine = {
  __PLEXO_TG_API_ID__: JSON.stringify(
    process.env.TELEGRAM_API_ID ? Number(process.env.TELEGRAM_API_ID) : undefined
  ),
  __PLEXO_TG_API_HASH__: JSON.stringify(process.env.TELEGRAM_API_HASH || undefined)
}

/** Baked into the main bundle so packaged installs (no `.git`) still show which commit they are. */
function gitIdentity(): { sha: string; subject: string } {
  try {
    const sha = execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    const subject = execSync('git log -1 --pretty=%s', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
    if (!sha) return { sha: 'unknown', subject: '' }
    return { sha, subject }
  } catch {
    return { sha: 'unknown', subject: '' }
  }
}

const git = gitIdentity()
const gitDefine = {
  __PLEXO_GIT_SHA__: JSON.stringify(git.sha),
  __PLEXO_GIT_SUBJECT__: JSON.stringify(git.subject)
}

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    },
    build: { sourcemap: 'hidden' },
    define: {
      ...telegramDefine,
      ...gitDefine,
      __PLEXO_SENTRY_DSN__: JSON.stringify(process.env.SENTRY_DSN || '')
    }
  },
  preload: {
    build: { sourcemap: 'hidden', externalizeDeps: { exclude: ['@sentry/electron'] } },
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    build: { sourcemap: 'hidden' },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})

import { expect, test } from './fixtures'

/** Regression: electron-updater's default console logger threw EPIPE when stdout was closed. */
test.describe('updater logging @smoke', () => {
  test('checkForUpdates does not throw when the updater logger would write', async ({ plexo }) => {
    const result = await plexo.evaluateMain(({ app }) => {
      const requireApp = process
        .getBuiltinModule('node:module')
        .createRequire(app.getAppPath() + '/package.json')
      const { autoUpdater } = requireApp('electron-updater') as typeof import('electron-updater')
      // After startUpdater, logger is NoOp (null → NoOpLogger). Calling info must be safe.
      autoUpdater.logger?.info?.('plexo e2e updater logger probe')
      // Sync path that previously console.info'd inside isUpdaterActive.
      return autoUpdater.checkForUpdates().then(
        () => 'ok' as const,
        () => 'rejected' as const
      )
    }, null)
    expect(['ok', 'rejected']).toContain(result)
  })
})
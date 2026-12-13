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

  test('console.info survives a synchronous EPIPE from stdout.write', async ({ plexo }) => {
    const survived = await plexo.evaluateMain(() => {
      const stdout = process.stdout
      const original = stdout.write.bind(stdout)
      stdout.write = (() => {
        const err = new Error('EPIPE: broken pipe, write') as NodeJS.ErrnoException
        err.code = 'EPIPE'
        throw err
      }) as typeof stdout.write
      try {
        console.info('plexo e2e epipe probe')
        return true
      } catch {
        return false
      } finally {
        stdout.write = original
      }
    }, null)
    expect(survived).toBe(true)
  })

  test('unpackaged Check for Updates never reaches electron-updater', async ({ plexo }) => {
    const count = await plexo.evaluateMain(async ({ app, dialog, BrowserWindow }) => {
      if (app.isPackaged) return -1
      const requireApp = process
        .getBuiltinModule('node:module')
        .createRequire(app.getAppPath() + '/package.json')
      const { autoUpdater } = requireApp('electron-updater') as typeof import('electron-updater')
      let hits = 0
      const original = autoUpdater.checkForUpdates.bind(autoUpdater)
      autoUpdater.checkForUpdates = (async () => {
        hits += 1
        return null
      }) as typeof autoUpdater.checkForUpdates
      const show = dialog.showMessageBox
      dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never
      try {
        const win = BrowserWindow.getAllWindows()[0]
        await win?.webContents.executeJavaScript('window.plexo.checkForUpdates()')
        await new Promise((resolve) => setTimeout(resolve, 30))
        return hits
      } finally {
        autoUpdater.checkForUpdates = original
        dialog.showMessageBox = show
      }
    }, null)
    if (count === -1) return
    expect(count).toBe(0)
  })
})

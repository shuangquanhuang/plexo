import { execSync } from 'node:child_process'
import { expect, test } from './fixtures'

/** Confirms Settings → Updates shows the git identity baked into this build. */
test.describe('build identity @smoke', () => {
  test('Settings Updates page shows baked git SHA matching this checkout', async ({ plexo }) => {
    const build = await plexo.page.evaluate(() => window.plexo.initialState.build)
    expect(build, 'initialState.build present').toBeTruthy()
    expect(build!.sha).toMatch(/^[0-9a-f]{7,12}$/)
    expect(build!.label).toContain(build!.sha)
    expect(build!.label).toContain('—')

    await plexo.page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = plexo.page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Updates' }).click()
    const identity = dialog.getByTestId('build-identity')
    await expect(identity).toBeVisible()
    await expect(identity).toContainText(build!.sha)
    await expect(identity).toHaveText(build!.label)

    // Same short SHA as the repo HEAD used to package this binary (when built from a clean tree).
    const head = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
    expect(build!.sha).toBe(head)
  })
})

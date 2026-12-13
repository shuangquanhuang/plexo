import { BLOCK, expect, test } from './fixtures'

const SIZE = 8 * BLOCK

async function stubClipboard(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copiedText = text
        }
      }
    })
  })
}

test.describe('download link on detail screens @smoke', () => {
  test('downloading and finished screens show the URL with one-click copy', async ({
    plexo,
    serve
  }) => {
    const origin = await serve({ size: SIZE })
    const held = origin.hold(2 * BLOCK)
    await plexo.start(origin.url(), origin.sha256, { fileName: 'link-copy.bin' })
    await held
    await plexo.page.getByRole('button', { name: 'Open link-copy.bin', exact: true }).click()

    const row = plexo.page.getByTestId('download-link-row')
    await expect(row).toBeVisible()
    await expect(row).toContainText(new URL(origin.url()).hostname)

    await stubClipboard(plexo.page)
    await plexo.page.getByTestId('download-link-copy').click()
    await expect(plexo.page.getByRole('button', { name: 'Copied' })).toBeVisible()
    expect(await plexo.page.locator('body').getAttribute('data-copied-text')).toBe(origin.url())

    origin.release()
    await plexo.waitForStatus('completed')
    // Same detail stays open as CompleteScreen; URL + copy remain.
    await expect(plexo.page.getByTestId('download-link-row')).toBeVisible()
    await stubClipboard(plexo.page)
    await plexo.page.getByTestId('download-link-copy').click()
    expect(await plexo.page.locator('body').getAttribute('data-copied-text')).toBe(origin.url())
  })
})

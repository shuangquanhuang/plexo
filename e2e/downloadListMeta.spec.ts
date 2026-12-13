import { BLOCK, expect, test } from './fixtures'

const SIZE = 16 * BLOCK

test.describe('download list row meta @smoke', () => {
  test('list rows show speed, elapsed time, and save location', async ({ plexo, serve, dirs }) => {
    const origin = await serve({ size: SIZE })
    const held = origin.hold(4 * BLOCK)
    await plexo.start(origin.url(), origin.sha256, {
      fileName: 'list-meta.bin',
      destinationDir: dirs.dest
    })
    await held
    await plexo.waitUntil((state) => state.bytesDownloaded > 0)

    // List view (start via API does not open the detail).
    await expect(
      plexo.page.getByRole('button', { name: 'Open list-meta.bin', exact: true }).first()
    ).toBeVisible()

    const detail = plexo.page.getByTestId('download-row-detail')
    await expect(detail).toBeVisible()
    // Elapsed m:ss and the destination folder (absolute or ~/… under home).
    await expect(detail).toHaveText(/\d+:\d{2}/)
    const destLeaf = dirs.dest.replace(/[/\\]+$/, '').split(/[/\\]/).pop()!
    await expect(detail).toContainText(destLeaf)

    // Instant speed sits beside the file name while downloading.
    await expect(plexo.page.getByTestId('download-row-speed')).toBeVisible()
    await expect(plexo.page.getByTestId('download-row-speed')).toHaveText(/\/s/)

    origin.release()
    await plexo.waitForStatus('completed')
    await expect(detail).toContainText(/avg/)
    await expect(detail).toContainText(destLeaf)
  })
})

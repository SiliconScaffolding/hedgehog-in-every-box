// 🎲 The Other Monopoly (D:/Ace/art/the-other-monopoly): a local toy, opened straight from disk. Ace, 2026-12-29.
import { test, expect } from '@playwright/test'
import { hedgehog } from '../src/index'
const h = hedgehog({ platforms: ['web-desktop'] })
const URL = 'file:///D:/Ace/art/the-other-monopoly/index.html'
for (const scheme of ['light', 'dark'] as const) for (const width of [320, 360, 412, 1300])
  test(`${scheme} ${width}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height: 900 }); await page.goto(URL)
    for (let i = 0; i < 4; i++) await page.locator('#acts button').first().click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await page.locator('.sp').nth(5).click(); await expect(page.locator('#mid .big')).toContainText('.')
    await page.locator('details summary').click() // the two links live inside; a closed fold hides them from Tab, as it should
    await h.a11ySmoke(page)
    if (scheme === 'dark') await page.screenshot({ path: `test-results/monopoly-${width}.png` })
  })

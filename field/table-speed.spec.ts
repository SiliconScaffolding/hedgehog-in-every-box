import { test, expect } from '@playwright/test'
import * as h from '../src/index'

/**
 * 🦔🔊 FIELD RUN: the Table's new ⏩ voice-speed buttons (Ren, 2026-12-23 07:28).
 * Loads the local table.html (no server needed for layout), opens ⚙️ settings, and checks the
 * speed row at phone widths 320/360/412: nothing off the edge, nothing squashed, targets OK.
 * Scoped to #settings so old, known page-wide issues don't drown the new row.
 */
const PAGE = 'file:///D:/Ace/rens-desk/table.html'

for (const width of [320, 360, 412]) {
  test(`speed row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(PAGE)
    await page.evaluate(() => { const s = document.getElementById('settings'); if (s) s.hidden = false })
    const row = page.locator('#speedrow')
    await expect(row).toBeVisible()
    await expect(row.getByRole('button')).toHaveCount(3)
    // click 1.5× and confirm it's the lit one
    await row.getByRole('button', { name: '1.5×' }).click()
    await expect(row.getByRole('button', { name: '1.5×' })).toHaveAttribute('aria-pressed', 'true')
    const r = await h.clippingCheck(page, { scope: '#settings', throwOnFindings: false } as any)
    console.log(`clipping @${width}:`, JSON.stringify(r).slice(0, 600))
    const a = await h.a11ySmoke(page, { scope: '#settings', throwOnFindings: false } as any)
    console.log(`a11y @${width}:`, JSON.stringify(a).slice(0, 900))
  })
}

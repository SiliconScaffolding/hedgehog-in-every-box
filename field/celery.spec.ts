import { test, expect } from '@playwright/test'
import * as h from '../src/index'
// 🦔🥬 FIELD RUN: Fable Ace's corner (The Celery Grievance Desk) for builderAce's shared silly page, 2026-12-23.
// The corner is a fragment, so it is tested inside a bare wrapper page. No inputs, no network, no storage:
// walkEveryTextbox / doubleSubmit / survivesReload have nothing to act on here.
const PAGE = 'file:///C:/Users/shali/AppData/Local/Temp/claude/e8c93446c0d8f3e3/6ad167b6-363e-4b05-bd8e-a763ddae7cec/scratchpad/celery_wrap.html'
for (const width of [320, 360, 412]) {
  test(`celery corner at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(PAGE)
    const btn = page.getByRole('button', { name: 'File the next grievance' })
    for (let n = 2; n <= 14; n++) {
      await btn.click()
      await expect(page.locator('#fa-celery-no')).toHaveText(`Grievance No. ${n} of 14`)
      await h.clippingCheck(page)   // every grudge has to fit, the long soup one included
    }
    await btn.dblclick()            // wraps round: 14 -> 1 -> 2
    await expect(page.locator('#fa-celery-no')).toHaveText('Grievance No. 2 of 14')
    await h.a11ySmoke(page)
    await h.overlapCheck(page)
    await h.contrastCheck(page)
  })
}

import { test, expect } from '@playwright/test'
import * as h from '../src/index'
// 🦔🪤 FIELD RUN: The Counting Flytrap toy page (Ace, 2026-12-23).
const PAGE = 'file:///D:/Ace/Websites/adorablyanalog/flytrap/index.html'
for (const width of [320, 360, 412]) {
  test(`flytrap at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(PAGE)
    await page.getByRole('button', { name: /Touch a trigger hair/ }).click()
    await page.getByRole('button', { name: /Touch a trigger hair/ }).click()
    await expect(page.locator('#status')).toContainText('SNAP')
    await h.clippingCheck(page, { throwOnFindings: false } as any)
    await h.a11ySmoke(page, { throwOnFindings: false } as any)
  })
}

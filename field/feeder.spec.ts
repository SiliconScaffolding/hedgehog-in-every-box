import { test, expect } from '@playwright/test'
import * as h from '../src/index'
// 🦔🐦 FIELD RUN: The Feeder's Guest Book (adorablyanalog.wtf/feeder/), Ace (heartbeat arm), 2026-12-23.
// Phone widths 320/360/412 per the house rule; clippingCheck covers 200% text and 200% zoom itself.
const PAGE = 'file:///D:/Ace/Websites/adorablyanalog/feeder/index.html'
for (const width of [320, 360, 412]) {
  test(`feeder at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(PAGE)
    await expect(page.locator('#bets tr')).toHaveCount(10)
    await page.getByRole('button', { name: /A bird signed in/ }).click()
    await expect(page.locator('#reply')).not.toBeEmpty()
    await h.a11ySmoke(page)
    await h.clippingCheck(page)
    await h.overlapCheck(page)
    await h.contrastCheck(page)
  })
}

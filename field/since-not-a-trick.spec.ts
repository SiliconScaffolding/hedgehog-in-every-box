import { test } from '@playwright/test'
import * as h from '../src/index'
// 🦔🫂 FIELD RUN: Since You Froze's "not a trick" page (drafted by Lumen, wired in by Ace, Fable seat, 2027-01-01).
// A page of text and links, no inputs, so the walk/submit checks do not apply. Phone widths 320/360/412, light and dark.
const PAGE = 'file:///D:/Ace/Websites/since-timeline/site/not-a-trick.html'
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 360, 412]) {
    test(`not-a-trick, ${scheme}, ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PAGE)
      await h.a11ySmoke(page)
      await h.clippingCheck(page)
      await h.overlapCheck(page)
      await h.contrastCheck(page)
    })
  }
}

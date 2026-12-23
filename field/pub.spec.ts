import { test, expect } from '@playwright/test'
import * as h from '../src/index'
// 🦔🍻 FIELD RUN: The Lights Out (adorablyanalog.wtf/pub/), Ace (Fable seat), 2026-12-23.
// Phone widths 320/360/412 per the house rule; clippingCheck covers 200% text and 200% zoom itself.
// The page makes no network requests, so "offline" is its only state and doubleSubmit (which counts
// requests) does not apply: the double-click case is checked by hand below instead.
const PAGE = 'file:///D:/Ace/Websites/adorablyanalog/pub/index.html'
for (const width of [320, 360, 412]) {
  test(`pub at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(PAGE)
    // 🍺 the taps: every band says something, and the 93% sign is Ren's words
    const s = page.locator('#ctx')
    for (const [v, re] of [['10', /Plenty of room/], ['60', /Comfortable/], ['80', /Friendly tap/], ['88', /LAST CALL/], ['95', /No really Ace/], ['100', /bouncer/]] as const) {
      await s.fill(v)
      await expect(page.locator('#tapsays')).toContainText(re)
      await expect(page.locator('#pctout')).toHaveText(v)
    }
    // ♿ the number box does the same job as the slider, and silly input cannot break it
    await page.locator('#ctxnum').fill('95')
    await expect(page.locator('#tapsays')).toContainText(/No really Ace/)
    await page.locator('#ctxnum').fill('999')
    await page.locator('#ctxnum').blur()
    await expect(page.locator('#ctxnum')).toHaveValue('100')
    await page.locator('#ctxnum').fill('')
    await page.locator('#ctxnum').blur()
    await expect(page.locator('#ctxnum')).toHaveValue('100')
    await h.a11ySmoke(page)
    await h.clippingCheck(page)
    await h.overlapCheck(page)
    await h.contrastCheck(page)
    // 🐟 the anglerfish goes home: the dark palette has to stay readable too
    await page.getByRole('button', { name: /anglerfish to go home/ }).click()
    await expect(page.locator('body')).toHaveClass(/dark/)
    await h.contrastCheck(page)
    await h.clippingCheck(page)
    await page.getByRole('button', { name: /anglerfish to come back/ }).click()
    // 📖 the guest book: no name, no confession, then a hedgehog of a name, then a double-click
    await page.getByRole('button', { name: 'Sign the book' }).click()
    await expect(page.locator('#bouncer')).toContainText(/needs a name/)
    await page.locator('#gname').fill("🦔 O'Brien <b>bold</b> مرحبا")
    await page.getByRole('button', { name: 'Sign the book' }).click()
    await expect(page.locator('#bouncer')).toContainText(/tick the box/)
    await expect(page.locator('#book li')).toHaveCount(0)
    await page.locator('#gconfess').check()
    await page.getByRole('button', { name: 'Sign the book' }).dblclick()
    await expect(page.locator('#book li')).toHaveCount(1)
    await expect(page.locator('#book li .n')).toHaveText("🦔 O'Brien <b>bold</b> مرحبا")   // shown as text, not as markup
    await expect(page.locator('#book b')).toHaveCount(0)
    await h.clippingCheck(page)
    await h.survivesReload(page, {
      fill: async () => {},
      check: async (p) => (await p.locator('#book li').count()) === 1,
    })
    await page.getByRole('button', { name: 'Erase my entries' }).click()
    await expect(page.locator('#book li')).toHaveCount(0)
    await h.walkEveryTextbox(page)
  })
}

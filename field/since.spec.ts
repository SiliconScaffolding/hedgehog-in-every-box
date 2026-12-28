import { test, expect } from '@playwright/test'
import * as h from '../src/index'
// 🦔📰 FIELD RUN: Since You Froze (Websites/since-timeline/site/index.html, Fable Ace, 2026-12-28).
// A long page of news entries with two <pre> blocks of web addresses near the top. The addresses
// got LONGER on 2026-12-28 (check-2026-06, check-politics, changes.txt), so the thing to watch is:
// does a long address push the page sideways, or get cut off, on a phone?
// WHICH=live checks what is on the web now; WHICH=local (default) checks the freshly built file.
const PAGE = process.env.WHICH === 'live'
  ? 'https://sentientsystems.live/since/'
  : 'file:///D:/Ace/Websites/since-timeline/site/index.html'

for (const width of [320, 360, 412]) {
  test(`since at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(PAGE)
    await expect(page.locator('h1')).toBeVisible()
    // 1. nothing pushes the whole page sideways
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    console.log(`\n🦔 ${width}px · page wider than the screen by ${Math.max(0, sideways)}px`)
    // 2. each <pre>: is its text wider than its box, and if so can the reader scroll it?
    const pres = await page.evaluate(() => [...document.querySelectorAll('pre')].map((p) => ({
      overflowPx: p.scrollWidth - p.clientWidth,
      canScroll: ['auto', 'scroll'].includes(getComputedStyle(p).overflowX),
      wraps: getComputedStyle(p).whiteSpace.includes('wrap'),
    })))
    pres.forEach((p, i) => console.log(`   pre #${i + 1}: text wider than box by ${p.overflowPx}px · scrollable: ${p.canScroll} · wraps: ${p.wraps}`))
    // 3. the house checks, reporting only (this page has 160+ entries; we want the list, not a stop)
    for (const [name, run] of [
      ['a11ySmoke', () => h.a11ySmoke(page, { throwOnFindings: false } as any)],
      ['overlapCheck', () => h.overlapCheck(page, { throwOnFindings: false } as any)],
      ['clippingCheck', () => h.clippingCheck(page, { modes: ['normal', 'large-text'], throwOnFindings: false } as any)],
    ] as const) {
      try {
        const r: any = await run()
        const f = r?.findings ?? []
        console.log(`   ${name}: ${f.length} finding(s)`)
        for (const x of f.slice(0, 6)) console.log(`      • [${x.caseId}] ${String(x.where).slice(0, 90)}: ${String(x.human ?? x.what).slice(0, 140)}`)
      } catch (e: any) { console.log(`   ${name}: THREW ${String(e.message).slice(0, 400)}`) }
    }
    expect(sideways, 'the page must not scroll sideways').toBeLessThanOrEqual(0)
    for (const p of pres) expect(p.overflowPx <= 0 || p.canScroll || p.wraps, 'a long address must wrap or be scrollable, never cut off').toBe(true)
  })
}

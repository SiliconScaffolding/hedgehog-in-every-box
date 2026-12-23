import { test, expect, type Page } from '@playwright/test'
import * as h from '../src/index'
import { tmpdir } from 'node:os'

/**
 * 🦔📡 FIELD RUN: Chaos Command's opt-in Nightscout import (branch feat/nightscout-import, 2026-12-23).
 * Needs Command's dev server: in D:\Ace\command-mobile2-wt-nightscout, `npx next dev -p 33471`.
 * A FAKE Nightscout site is served by page.route (no real site, no real token, no real readings).
 * Headless only. Logs in with a throwaway PIN, so it never touches a real profile.
 */
const APP = 'http://localhost:33471'
const FAKE_SITE = 'https://fake-ns.example.com'
const SCRATCH = tmpdir() // screenshots land in the OS temp folder

/** 24 fake readings over the last 2 hours, newest first, with the lows that must survive: 39, 22. */
const NOW = Date.now() // fixed once, so a re-import sees the SAME moments
function fakeEntries() {
  const now = NOW
  const vals = [95, 88, 80, 72, 64, 55, 48, 39, 22, 31, 44, 58, 70, 84, 99, 110, 120, 131, 140, 150, 145, 138, 126, 118]
  const dirs = ['Flat', 'FortyFiveDown', 'SingleDown', 'DoubleDown', 'FortyFiveUp', 'SingleUp']
  return vals.map((v, i) => ({ _id: `f${i}`, type: 'sgv', sgv: v, date: now - i * 300000 - 60000, direction: dirs[i % dirs.length], device: 'fake-cgm' }))
}

async function login(page: Page, pin: string) {
  await page.goto(APP + '/', { waitUntil: 'networkidle', timeout: 120000 })
  await page.locator('input').first().fill(pin)
  await page.getByRole('button', { name: /launch/i }).click()
  await page.getByRole('button', { name: /skip/i }).click()
  await page.waitForTimeout(2500)
  // a brand-new web profile gets the one-time "web version, the honest version" notice: close it
  await closeNotices(page)
  console.log('step: logged in, notices closed')
}
/** Close the app's one-time notices (e.g. "web version: the honest version"), but never our own dialog. */
async function closeNotices(page: Page) {
  // Command's own first-run notices ("Please read" → Got it; "the honest version" → I understand).
  // CSS locator on purpose: the one underneath is aria-hidden while the top one is open.
  for (let i = 0; i < 5; i++) {
    const btn = page.locator('[role=dialog] button', { hasText: /^(Got it|I understand)/ })
    if ((await btn.count()) === 0) break
    console.log('closing notice:', await btn.last().innerText())
    await btn.last().click({ force: true })
    await page.waitForTimeout(700)
  }
}
async function go(page: Page, path: string) {
  await page.evaluate((p) => (window as any).next.router.push(p), path)
  await page.waitForTimeout(4000)
  await closeNotices(page)
}
/** At phone widths Command slides its menu open; close it so we're looking at the page itself. */
async function closeMenu(page: Page) {
  const btn = page.getByRole('button', { name: /close menu/i })
  if (await btn.isVisible().catch(() => false)) { await btn.click(); await page.waitForTimeout(600) }
}
function summarize(label: string, r: h.Report) {
  console.log(`\n── ${label}: passed ${r.passed}, findings ${r.findings.length}`)
  for (const f of r.findings.slice(0, 30)) console.log('   •', JSON.stringify(f).slice(0, 300))
}

test.use({ actionTimeout: 20_000 })

test('nightscout: off by default, set up, import, re-import, offline, layout', async ({ page }) => {
  test.setTimeout(1_200_000)
  let calls = 0
  let offline = false
  await page.route(FAKE_SITE + '/**', async (route) => {
    calls++
    const u = new URL(route.request().url())
    expect(u.pathname).toBe('/api/v1/entries.json')
    expect(route.request().method()).toBe('GET')
    if (offline) return route.abort('internetdisconnected')
    if (u.searchParams.get('token') !== 'readable-fake0123456789') return route.fulfill({ status: 401, body: 'nope', headers: { 'access-control-allow-origin': '*' } })
    const from = Number(u.searchParams.get('find[date][$gte]')), to = Number(u.searchParams.get('find[date][$lt]')), count = Number(u.searchParams.get('count'))
    const hits = fakeEntries().filter(e => e.date >= from && e.date < to).slice(0, count)
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(hits) })
  })

  await page.setViewportSize({ width: 1280, height: 900 })
  await login(page, String(7000 + Math.floor(Math.random() * 2000)))

  // 🚦 OFF BY DEFAULT: the tab says so and offers Settings; no network call happened
  await go(page, '/diabetes')
  await page.getByRole('tab', { name: /nightscout/i }).click()
  await expect(page.getByText(/Nightscout import is turned off/i)).toBeVisible()
  expect(calls).toBe(0)

  // ⚙️ Settings modal (deep link)
  // the tab's own "Set it up in Settings" link deep-links straight into the Nightscout modal
  await page.getByRole('link', { name: /set it up in settings/i }).click()
  await page.waitForTimeout(4000)
  await closeNotices(page)
  const dlg = page.getByRole('dialog')
  await expect(dlg.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  for (const w of [320, 360, 412]) {
    await page.setViewportSize({ width: w, height: 800 })
    summarize(`settings dialog clipping @${w}`, await h.clippingCheck(page, { within: '[role="dialog"]', throwOnFindings: false }))
  }
  await page.setViewportSize({ width: 360, height: 800 })
  summarize('settings dialog walkEveryTextbox @360', await h.walkEveryTextbox(page, { within: '[role="dialog"]', throwOnFindings: false }))
  await dlg.getByLabel(/site address/i).fill('fake-ns.example.com/api/v1/entries.json')
  await dlg.getByLabel(/access token/i).fill('readable-fake0123456789')
  await dlg.getByRole('switch').click()
  await dlg.getByRole('button', { name: /^save$/i }).click()
  await expect(dlg.getByLabel(/site address/i)).toHaveValue(FAKE_SITE)
  // keyboard sub-check skipped here: an open modal traps focus on purpose, so everything behind it is 'unreachable'
  summarize('settings dialog a11ySmoke', await h.a11ySmoke(page, { reflowWidths: [412, 360, 320], textScales: [100, 150, 200], skip: ['keyboard'], throwOnFindings: false }))
  await page.screenshot({ path: SCRATCH + '/settings-360.png', fullPage: true })
  await page.keyboard.press('Escape')
  expect(calls).toBe(0) // saving settings doesn't fetch anything

  // 🩸 Import
  await page.setViewportSize({ width: 1280, height: 900 })
  await go(page, '/diabetes')
  await page.getByRole('tab', { name: /nightscout/i }).click()
  await page.getByRole('button', { name: /^import$/i }).click()
  await expect(page.getByText(/Got 24 readings; 24 new/)).toBeVisible({ timeout: 20000 })
  const list = page.getByRole('list', { name: /nightscout readings/i })
  await expect(list.getByText('22 mg/dL', { exact: true })).toBeVisible()
  await expect(list.getByText('39 mg/dL', { exact: true })).toBeVisible()
  await expect(list.getByText('from Nightscout').first()).toBeVisible()

  // 👯 re-import adds nothing
  await page.getByRole('button', { name: /^import$/i }).click()
  await expect(page.getByText(/24 readings; 0 new/)).toBeVisible({ timeout: 20000 })

  // 📴 offline is calm, and the saved readings stay
  offline = true
  await page.getByRole('button', { name: /^import$/i }).click()
  await expect(page.getByText(/Couldn't reach your Nightscout site/)).toBeVisible({ timeout: 30000 })
  await expect(list.getByText('22 mg/dL', { exact: true })).toBeVisible()
  offline = false

  // 📐 layout at phone widths
  for (const w of [320, 360, 412]) {
    await page.setViewportSize({ width: w, height: 800 })
    await page.waitForTimeout(500)
    await closeMenu(page)
    summarize(`diabetes nightscout tab clipping @${w}`, await h.clippingCheck(page, { within: '[role="tabpanel"]', throwOnFindings: false }))
    await page.screenshot({ path: `${SCRATCH}/tab-${w}.png`, fullPage: true })
  }
  await closeMenu(page)
  summarize('diabetes nightscout tab a11ySmoke', await h.a11ySmoke(page, { reflowWidths: [412, 360, 320], textScales: [100, 150, 200], throwOnFindings: false }))
})

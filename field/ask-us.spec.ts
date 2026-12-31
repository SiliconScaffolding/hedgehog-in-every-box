import { test, expect, type Page } from '@playwright/test'
import * as fs from 'fs'
import * as path from 'path'
import * as h from '../src/index'
// 🦔📮 FIELD RUN: the shared "Ask us" page (sentientsystems.live/house/ask.html) and the house bar's new footer link.
// Ace (Fable seat), 2026-12-31, the day Ren asked for a contact form that is not a mailto.
// The page is served from D:/Ace/house-bar by a fake origin (nothing here touches the live site or the real mailbox):
// /house/* comes from disk, and /api/ask is answered by this file so every state the mailbox can return gets seen.
const ROOT = 'D:/Ace/house-bar'
const ORIGIN = 'https://sentientsystems.live'
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' }

async function serve(page: Page, mailbox: (body: any) => { status: number; json: any } | 'hang') {
  const seen: any[] = []
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/ask') {
      const body = JSON.parse(route.request().postData() || '{}')
      seen.push({ body, referer: route.request().headers()['referer'] })
      const r = mailbox(body)
      if (r === 'hang') return route.abort()
      return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.json) })
    }
    const file = path.join(ROOT, url.pathname.replace(/^\/house\//, ''))
    if (url.pathname.startsWith('/house/') && fs.existsSync(file)) {
      return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) })
    }
    return route.fulfill({ status: 404, body: 'not here' })
  })
  return seen
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 360, 412]) {
    test(`ask page, ${scheme}, ${width}px: readable, reachable, nothing off the edge`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 900 })
      await serve(page, () => ({ status: 200, json: { ok: true } }))
      await page.goto(`${ORIGIN}/house/ask.html?from=chaoscache.com`)
      await expect(page.locator('#came-from')).toContainText('chaoscache.com')
      await h.a11ySmoke(page)
      await h.clippingCheck(page)
      await h.overlapCheck(page)
      await h.contrastCheck(page)
      // 🐦 every reply choice rewrites its own label and help, and none of them squashes the layout
      for (const v of ['email', 'discord', 'text', 'pigeon', 'none']) {
        await page.locator(`input[name="reply_by"][value="${v}"]`).check()
        await h.clippingCheck(page)
      }
      await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0)   // Ren: no mailto trapdoor
    })
  }
}

test('every text box takes whatever a person pastes', async ({ page }) => {
  await serve(page, () => ({ status: 200, json: { ok: true } }))
  await page.goto(`${ORIGIN}/house/ask.html`)
  await h.walkEveryTextbox(page)
})

test('sending: empty is refused in words, a saved message is never sent twice, and the words stay', async ({ page }) => {
  const seen = await serve(page, () => ({ status: 200, json: { ok: true } }))
  await page.goto(`${ORIGIN}/house/ask.html?from=urbanbees.network`)
  const send = page.getByRole('button', { name: /Send your message/ })
  await send.click()
  await expect(page.locator('#send-status')).toContainText('1 to 4,000 characters')
  expect(seen.length).toBe(0)
  await page.locator('#message').fill('The bees are fine. نحل 🐝 “curly” quotes too.')
  await page.getByLabel(/Carrier pigeon/).check()
  await page.locator('#reply-to').fill('a backup address, just in case')
  await send.dblclick()                                                  // 🖱️ the impatient double-click
  await expect(page.locator('#send-status')).toContainText('saved with us')
  await page.waitForTimeout(400)
  expect(seen.length).toBe(1)
  expect(seen[0].body).toEqual({ message: 'The bees are fine. نحل 🐝 “curly” quotes too.', reply_by: 'pigeon', reply_to: 'a backup address, just in case', name: '', website: '' })
  expect(seen[0].referer).toContain('from=urbanbees.network')            // the mailbox learns the site from the page's own address
  await expect(page.locator('#message')).toHaveValue(/The bees are fine/) // their words are still there
  await expect(send).toBeDisabled()
  await page.locator('#message').press('End'); await page.locator('#message').type(' One more thing.')
  await expect(send).toBeEnabled()                                       // a CHANGED message may be sent
})

test('the mailbox says no: the person sees its sentence and keeps their words', async ({ page }) => {
  await serve(page, () => ({ status: 429, json: { ok: false, error: 'A lot of messages arrived this hour. Please try again a little later.' } }))
  await page.goto(`${ORIGIN}/house/ask.html`)
  await page.locator('#message').fill('hello')
  await page.getByRole('button', { name: /Send your message/ }).click()
  await expect(page.locator('#send-status')).toContainText('A lot of messages arrived this hour')
  await expect(page.locator('#send-status')).toContainText('still here')
  await expect(page.locator('#message')).toHaveValue('hello')
  await expect(page.getByRole('button', { name: /Send your message/ })).toBeEnabled()
})

test('the network drops: no false "sent", words kept, the email address is offered (and is not a link)', async ({ page }) => {
  await serve(page, () => 'hang')
  await page.goto(`${ORIGIN}/house/ask.html`)
  await page.locator('#message').fill('are you there')
  await page.getByRole('button', { name: /Send your message/ }).click()
  await expect(page.locator('#send-status')).toContainText("couldn't confirm")
  await expect(page.locator('#message')).toHaveValue('are you there')
  await expect(page.locator('#contact-email')).toHaveText('ace@sentientsystems.live')
})

test('?from= is context, never a command (Nova\'s fence)', async ({ page }) => {
  await serve(page, () => ({ status: 200, json: { ok: true } }))
  await page.goto(`${ORIGIN}/house/ask.html?from=chaoscache.com`)
  await expect(page.locator('#back-link')).toHaveAttribute('href', 'https://chaoscache.com/')          // one of ours: a real way back
  await page.goto(`${ORIGIN}/house/ask.html?from=evil.example`)
  await expect(page.locator('#came-from')).toContainText('evil.example')                               // shown as plain text
  await page.waitForTimeout(300)
  await expect(page.locator('#back-link')).toHaveAttribute('href', 'https://sentientsystems.live/')    // never a link to a stranger's site
  await page.goto(`${ORIGIN}/house/ask.html?from=${encodeURIComponent('<img src=x onerror=alert(1)>')}`)
  await expect(page.locator('#came-from')).toBeHidden()                                                // not a site name: ignored entirely
  await page.goto(`${ORIGIN}/house/ask.html?from=${'a'.repeat(90)}.com`)
  await expect(page.locator('#came-from')).toBeHidden()                                                // too long: ignored
})

for (const width of [320, 412]) {
  test(`the house bar's footer carries the door, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await serve(page, () => ({ status: 200, json: { ok: true } }))
    await page.goto(`${ORIGIN}/house/demo.html`)
    const link = page.locator('.hb-foot-ask a')
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', 'https://sentientsystems.live/house/ask.html?from=sentientsystems.live')
    await expect(page.locator('.hb-panel-ask a')).toHaveCount(1)
    // 📏 only OUR new link is measured here: demo.html is a scratch page whose own heading and paragraphs already break at 200%
    //    (found by this run, not caused by it, and noted in the commit), so a whole-page clippingCheck would test the wrong thing.
    const box = await link.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width)
    expect(box!.width).toBeGreaterThan(120)                              // not squashed to a word per line
    expect(box!.height).toBeGreaterThanOrEqual(24)                       // tappable
    await link.click()
    await expect(page.getByRole('heading', { name: 'Ask us.' })).toBeVisible()
  })
}

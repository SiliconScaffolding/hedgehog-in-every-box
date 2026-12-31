import { test, expect, type Page } from '@playwright/test'
import * as h from '../src/index'
// 🦔📁 FIELD RUN: Chaos Collator (the file sorter), Ace, 2026-12-31, because Ren asked "did you guys
// run Hedgehog for both? Because that would be really silly if we didn't." We hadn't. It was.
// Runs on the BUILT app (gui/out, the files Tauri bundles):  python -m http.server 33458 --bind 127.0.0.1
// The scan is real: a browser gets a pretend messy folder, and Collator reads it.
const URL = process.env.COLLATOR_URL ?? 'http://127.0.0.1:33458/'
const THEMES = 'lavender taupe wicked ace amber caelan calm chaos colorblind glitter grok light phosphor segfault accessibility'.split(' ')
const O = { platforms: ['desktop-shell' as const] }
// 920 wide is how the app really opens; it can go down to 720
test.use({ viewport: { width: 920, height: 720 } })

async function open(page: Page) {
  await page.addInitScript(() => {
    ;(window as any).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory(), d: any = await root.getDirectoryHandle('Downloads', { create: true })
      const put = async (n: string, x: any) => { const f = await d.getFileHandle(n, { create: true }), w = await f.createWritable(); await w.write(x); await w.close() }
      await put('imaging-details-3309483614.txt', 'MILE HIGH NEUROLOGY, Denver. Visit summary for Miso Sample. Date: 2024-03-05.')
      await put("O'Brien's notes (3) 🦔.txt", 'Questions for the visit: how often, how long, and what helps?')
      await put('مرحبا.txt', 'Grandma soup: garlic, onions, two carrots.'); await put('copy of soup.txt', 'Grandma soup: garlic, onions, two carrots.')
      await put('a-really-long-file-name-that-somebody-saved-from-an-email-and-never-looked-at-again-final-FINAL-v7-(2).txt', 'x')
      await put('Screenshot_20250312_101010_Reddit.png', new Uint8Array([137, 80, 78, 71])); await put('mystery.qqq', 'zzz')
      d.queryPermission ??= async () => 'granted'; d.requestPermission ??= async () => 'granted'; return d
    }
  })
  await page.goto(URL); await expect(page.getByRole('button', { name: 'Browse' })).toBeVisible()
}
const step = async (page: Page, name: string) => {
  await page.getByPlaceholder(/paste a folder path/i).fill('C:/Users/sample/Downloads')
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name }).click()
}
const SCREENS: Record<string, (p: Page) => Promise<void>> = {
  start: async () => {},
  'start, roster open': async (p) => { await p.getByText('Roster & household vocabulary').click() },
  'after a scan': async (p) => { await p.getByRole('button', { name: 'Pick a folder to preview' }).click(); await p.getByLabel('Find it').first().fill('visit'); await expect(p.getByText('Found: 2')).toBeVisible({ timeout: 40_000 }) },
  organize: (p) => step(p, 'Organize'), preview: (p) => step(p, 'Preview'), schedule: (p) => step(p, 'Schedule'),
  merge: async (p) => { await p.getByRole('button', { name: 'Merge folders inside it' }).click() },
  settings: async (p) => { await p.getByRole('button', { name: 'Settings' }).click(); await expect(p.getByRole('dialog')).toBeVisible() },
}
for (const [name, go] of Object.entries(SCREENS)) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => { await open(page); await go(page) })
    test('accessible', async ({ page }) => { await h.a11ySmoke(page, O) })
    test('makes sense to a screen reader', async ({ page }) => { await h.screenReaderCheck(page, { ...O, ready: name === 'settings' ? '[role=dialog]' : 'main' }) })
    test('nothing cut off, nothing on top of anything', async ({ page }) => {
      const r = [await h.clippingCheck(page, { ...O, throwOnFindings: false }), await h.overlapCheck(page, { ...O, throwOnFindings: false })]
      expect(r.flatMap((x) => x.findings.map((f) => JSON.stringify(f).slice(0, 420)))).toEqual([])
    })
    test('readable in all 15 themes', async ({ page }) => {
      await h.inEveryTheme(page, h.themesByClass(THEMES), async (p) => { await p.waitForTimeout(450); return h.contrastCheck(p, { ...O, throwOnFindings: false }) }, O) // colours fade in for 0.2 s: let them land
    })
  })
}
test('a hedgehog in every box', async ({ page }) => { await open(page); await SCREENS['start, roster open'](page); await h.walkEveryTextbox(page, { ...O, settleMs: 60 }) })
test('a hedgehog in the Find it box', async ({ page }) => { await open(page); await SCREENS['after a scan'](page); await h.walkEveryTextbox(page, { ...O, settleMs: 300, within: 'div:has(> label > svg.lucide-search)' }) })
test('no surprise motion', async ({ page }) => { await open(page); await h.motionCheck(page, O) })

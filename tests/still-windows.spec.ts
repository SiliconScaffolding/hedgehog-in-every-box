/**
 * 🪨 THE PROOF for stillWindows: both directions, every part.
 *
 *   the window that follows the mouse  → FAILS (the real bug, rebuilt small)
 *   the same window, fixed two ways    → PASSES, while the cards inside it still lift on hover
 *   flashing, motion that ignores "reduce", motion inside a window → FAIL
 *   decorative motion that stops with "reduce" → a WARNING, not a failure
 *
 * A check that can only say "found something" isn't a check. These end at "caught it" AND at "clean".
 * Everything here is made-up data.
 */
import { expect, test, type Page } from '@playwright/test'
import { flashesPerSecond, hedgehog, type Report } from '../src'

const web = hedgehog({ platforms: ['web-desktop'] })
const ids = (r: Report) => new Set(r.findings.map((f) => f.caseId))
/** the watch is short here so the suite stays quick; the default is 3 seconds each way */
const quick = { watchMs: 1500 }

/** the theme rule that did it: every "card" lifts on hover, !important */
const THEME = `
  body { font-family: sans-serif; margin: 0; min-height: 100vh; background: #f4f0fa; }
  .bg-card { background: #fff; border: 1px solid #b9a6d8; border-radius: 12px; padding: 16px; }
  .option-card { margin: 8px 0; }
  [class*="card"]:hover { transform: translateY(-8px) scale(1.03) !important; transition: transform 0.3s; }
`
const WINDOW = `
  <main><h1>Pretend planner</h1><p>Nothing real in here.</p></main>
  <div role="dialog" aria-modal="true" aria-labelledby="t" class="dlg bg-card">
    <h2 id="t">Add a note</h2>
    <div class="option-card bg-card">Tuesday, made-up</div>
    <div class="option-card bg-card">Wednesday, made-up</div>
    <button>Save</button>
  </div>`

/** 🐛 centred with a transform, which the hover rule replaces: the window jumps and follows the mouse */
const BUG = `<style>${THEME} .dlg { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 360px; }</style>${WINDOW}`
/** ✅ fix 1: a guard rule puts the centring back, even on hover */
const FIX_GUARD = `<style>${THEME} .dlg { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 360px; }
  [role="dialog"][class*="card"]:hover, [role="dialog"][class*="card"] { transform: translate(-50%, -50%) !important; }</style>${WINDOW}`
/** ✅ fix 2: centred with margins (no transform to lose), and the theme rule leaves windows alone */
const FIX_MARGIN = `<style>${THEME.replace('[class*="card"]:hover', '[class*="card"]:not([role="dialog"]):hover')}
  .dlg { position: fixed; inset: 0; margin: auto; width: 360px; height: fit-content; }</style>${WINDOW}`

async function show(page: Page, html: string) {
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('about:blank') // a fresh window: setContent alone keeps the old page's timers running
  await page.setContent(html)
}

// ─────────────────────────────── 🖱️ the hover sweep ───────────────────────────────

test('🪨 hover sweep: CATCHES the window that follows the mouse', async ({ page }) => {
  await show(page, BUG)
  const r = await web.stillWindows(page, { skip: ['watch', 'flash'], throwOnFindings: false })
  expect([...ids(r)]).toEqual(['window-follows-the-mouse'])
  const f = r.findings[0]
  expect(f.where).toBe('"Add a note"')
  expect(Number(f.what.match(/resized (\d+)px/)![1])).toBeGreaterThan(100) // it jumps by half its own size and more, not a nudge
  expect(f.what).toContain('its transform went from') // and it says which transform changed
  expect(f.human).toMatch(/^The window .* jumped \d+px when the pointer .*, without anyone clicking\. For people with seizure conditions or vestibular disorders, unexpected motion is a medical hazard/)
})

for (const [name, html] of [['a guard rule', FIX_GUARD], ['margin centring', FIX_MARGIN]] as const) {
  test(`🪨 hover sweep: PASSES the window fixed with ${name} (and the cards inside may still lift)`, async ({ page }) => {
    await show(page, html)
    const r = await web.stillWindows(page, { skip: ['watch', 'flash'] })
    expect(r.passed).toBe(1) // one window found, swept, and still
    expect(r.skipped).toEqual([])
    // the cards inside really do still move on hover: the check is about the WINDOW
    const card = page.locator('.option-card').first()
    const before = await card.boundingBox()
    await card.hover()
    await page.waitForTimeout(400)
    expect(Math.abs((await card.boundingBox())!.y - before!.y)).toBeGreaterThan(3)
  })
}

test('🪨 hover sweep: no window open is a visible skip, not a pass', async ({ page }) => {
  await show(page, `<style>${THEME}</style><main><h1>Nothing open</h1></main>`)
  const r = await web.stillWindows(page, { skip: ['watch', 'flash'] })
  expect(r.passed).toBe(0)
  expect(r.skipped.map((s) => s.reason)).toEqual(['hover sweep: no window is open on this page (open one first, or pass `open`)'])
})

test('🪨 hover sweep: `open` opens the window, sweeps it, and closes it', async ({ page }) => {
  await show(page, BUG.replace('<div role="dialog"', '<div hidden id="d" role="dialog"') + `<button id="o" onclick="d.hidden=false">Open</button><script>addEventListener('keydown', e => { if (e.key === 'Escape') d.hidden = true })</script>`)
  const r = await web.stillWindows(page, { skip: ['watch', 'flash'], open: [{ name: 'Add a note', open: '#o' }], throwOnFindings: false })
  expect([...ids(r)]).toEqual(['window-follows-the-mouse'])
  expect(r.findings[0].where).toBe('"Add a note"')
  await expect(page.locator('#d')).toBeHidden() // closed again with Escape
})

// ─────────────────────────────── 👀 the parked-mouse watch ───────────────────────────────

test('👀 watch: CATCHES flashing (WCAG 2.3.1), and PASSES a slow colour change', async ({ page }) => {
  // headless, nobody is looking at this
  const flasher = (ms: number) => `<div id="f" style="width:600px;height:400px;background:#000"></div>
    <script>let on = false; setInterval(() => { on = !on; f.style.background = on ? '#fff' : '#000' }, ${ms})</script>`
  await show(page, flasher(100)) // 5 flashes a second
  const bad = await web.stillWindows(page, { skip: ['hover', 'watch'], watchMs: 2000, throwOnFindings: false })
  expect([...ids(bad)]).toEqual(['three-flashes'])
  expect(bad.findings.length).toBe(2) // with reduce on AND off: it ignores the setting too
  expect(bad.findings[0].human).toMatch(/^Part of the screen flashes more than 3 times a second/)

  await show(page, flasher(700)) // under one flash a second
  const ok = await web.stillWindows(page, { skip: ['hover', 'watch'], watchMs: 2000 })
  expect(ok.passed).toBe(2)
})

test('👀 watch: motion that ignores "reduce motion" FAILS; motion inside a window FAILS', async ({ page }) => {
  await show(
    page,
    `<style>
      @keyframes drift { from { transform: translateX(0) } to { transform: translateX(80px) } }
      .ticker { animation: drift 1s linear infinite alternate; width: 120px; }
      @media (prefers-reduced-motion: no-preference) { .bob { animation: drift 1s linear infinite alternate; width: 60px; } }
    </style>
    <div class="ticker">Made-up headline</div>
    <div role="dialog" aria-label="Settings" style="position:fixed;inset:0;margin:auto;width:300px;height:200px;background:#fff">
      <p class="bob">I wiggle</p>
    </div>`,
  )
  const r = await web.stillWindows(page, { skip: ['hover', 'flash'], ...quick, throwOnFindings: false })
  const byCase = (id: string) => r.findings.filter((f) => f.caseId === id).map((f) => f.where)
  expect(byCase('reduced-motion-ignored')).toEqual(['div.ticker ("Made-up headline")']) // the ticker ignores "reduce"
  expect(byCase('window-follows-the-mouse')).toEqual(['p.bob ("I wiggle")']) // respects "reduce", but it's inside a window
  expect(r.findings.length).toBe(2) // and the ticker is said once, not again with reduce off
})

test('👀 watch: decorative motion that stops with "reduce" is a WARNING, not a failure', async ({ page }) => {
  await show(
    page,
    `<style>
      @keyframes drift { from { transform: translateX(0) } to { transform: translateX(80px) } }
      @media (prefers-reduced-motion: no-preference) { .sparkle { animation: drift 1s linear infinite alternate; width: 40px; height: 40px; background: #c9b6ef; } }
    </style>
    <main><h1>Still page</h1><div class="sparkle" aria-hidden="true"></div></main>`,
  )
  const r = await web.stillWindows(page, { skip: ['hover', 'flash'], ...quick })
  expect(r.findings).toEqual([])
  expect(r.passed).toBe(2) // still with reduce on, nothing failing with it off
  expect(r.warnings!.map((w) => w.where)).toEqual(['div.sparkle'])
})

test('👀 watch: a still page PASSES (it can end at "clean")', async ({ page }) => {
  await show(page, FIX_MARGIN)
  const r = await web.stillWindows(page, quick)
  expect(r.findings).toEqual([])
  expect(r.passed).toBe(5) // the sweep, and (motion + flashing) × (reduce on + off)
})

// ─────────────────────────────── 🧰 wired in, and the arithmetic ───────────────────────────────

test('♿ a11ySmoke runs it first: every app that runs the smoke test gets it', async ({ page }) => {
  const everythingElse = ['names', 'keyboard', 'targets', 'sliders', 'handles', 'reflow', 'dark', 'contrast', 'honorific', 'images', 'axe'] as const
  await show(page, BUG)
  const bad = await web.a11ySmoke(page, { skip: [...everythingElse], still: quick, throwOnFindings: false })
  expect([...ids(bad)]).toEqual(['window-follows-the-mouse'])
  expect(bad.findings[0].check).toBe('stillWindows')

  await show(page, FIX_GUARD)
  const good = await web.a11ySmoke(page, { skip: [...everythingElse], still: quick })
  expect(good.passed).toBe(1)
})

test('🧮 flash counting: 5 flips a second counts, slow drift and tiny flicker do not', () => {
  const series = (n: number, every: number, lo: number, hi: number) => Array.from({ length: n }, (_, i) => ({ t: i * every, lum: i % 2 ? hi : lo }))
  expect(flashesPerSecond(series(30, 100, 0, 1))).toBe(5) // black/white every 100ms
  expect(flashesPerSecond(series(30, 400, 0, 1))).toBeLessThanOrEqual(2)
  expect(flashesPerSecond(series(30, 100, 0.5, 0.55))).toBe(0) // under the 10% change
  expect(flashesPerSecond(series(30, 100, 0.85, 1))).toBe(0) // darker side above 0.8: not a WCAG flash
  expect(flashesPerSecond(Array.from({ length: 30 }, (_, i) => ({ t: i * 100, lum: i / 30 })))).toBe(0) // a slow fade
})

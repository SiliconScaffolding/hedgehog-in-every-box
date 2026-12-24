/**
 * 🪨 STILL WINDOWS — a window stays where it was put.
 *
 * For people with seizure conditions or vestibular disorders, unexpected
 * motion is a medical hazard, not a style choice. motionCheck already looks at
 * the whole page; this looks at the two places it couldn't see:
 *
 *   1. 🖱️ HOVER SWEEP: for every open window (role="dialog"/"alertdialog",
 *      aria-modal, <dialog open>, Radix-style overlays), measure its box, then
 *      move the pointer in from outside, across it (edges, corners, the
 *      middle) and out again, re-measuring after every step. Then hover each
 *      thing inside it (buttons, cards, rows). Nothing is ever clicked. If the
 *      window's box moves or changes size by more than 1px, it FAILS.
 *
 *      Why this exists: in December 2026 a theme rule in one of our apps,
 *        [class*="card"]:hover { transform: translateY(-8px) scale(1.03) !important }
 *      matched a pop-up window's class ("bg-card") and REPLACED the
 *      translate(-50%, -50%) that centred it. Every time the pointer crossed
 *      the window's edge, the window jumped about 385px and back: it followed
 *      the mouse. motionCheck passed it, because nothing moved until a pointer
 *      came near.
 *
 *   2. 👀 PARKED-MOUSE WATCH: the pointer goes to a quiet corner and nobody
 *      touches anything for a few seconds, twice: once with
 *      prefers-reduced-motion: reduce, once with no-preference. It reports
 *        - anything that moves or changes size on its own
 *          (with "reduce" on: FAIL; inside a window: FAIL; marked decorative,
 *          with reduce off: a WARNING, because the person can switch it off);
 *        - flashing: a large area whose brightness flips more than 3 times in
 *          any one second (WCAG 2.3.1, the general flash threshold). Always FAIL.
 *
 * It does NOT reload the page (so a window you opened stays open). Pass
 * reload: true if the app only reads the reduce-motion setting at start-up.
 */
import type { ElementHandle, Page } from '@playwright/test'
import { inflateSync } from 'node:zlib'
import { CATALOGUE } from './catalogue'
import { finish, firstSentence, newReport, resolvePlatforms, type CommonOptions, type Finding, type Report } from './report'

export interface StillWindowsOptions extends CommonOptions {
  /** what counts as a window (default: dialogs, alertdialogs, aria-modal, <dialog open>, Radix overlays) */
  windows?: string
  /** windows to open (by clicking a selector, or running a function), sweep, and close with Escape */
  open?: { name: string; open: string | ((page: Page) => Promise<void>); close?: string | ((page: Page) => Promise<void>) }[]
  /** how far a window may move or grow before it counts, px (default 1) */
  tolerance?: number
  /** pause after each pointer step, ms, on top of two animation frames (default 50) */
  stepMs?: number
  /** longer pause at the important points, long enough for a CSS transition to finish (default 350) */
  settleMs?: number
  /** most things inside each window to hover (default 20) */
  maxChildren?: number
  /** how long to watch with nobody touching anything, per reduce-motion setting (default 3000ms) */
  watchMs?: number
  /** how often to measure every element while watching (default 100ms) */
  sampleMs?: number
  /** motion the person can turn off: a WARNING with reduce off, still a FAIL with reduce on or inside a window */
  decorative?: string
  /** never report these (e.g. a live clock you've decided is fine) */
  ignore?: string
  /** smallest flashing area that counts, CSS px² (default 21,824: 25% of WCAG's 341×256 "10 degree" field) */
  flashArea?: number
  /** reload before each watch, for apps that read reduce-motion only at start-up (default false) */
  reload?: boolean
  /** skip a part */
  skip?: ('hover' | 'watch' | 'flash')[]
}

/** the default "this is a window" selector */
export const WINDOW_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [data-radix-dialog-content], [data-radix-popper-content-wrapper], [data-radix-alert-dialog-content]'
/** the default "this motion is decoration the person opted into" selector */
export const DECORATIVE_SELECTOR = '[aria-hidden="true"], [role="presentation"], [role="none"], [data-decorative]'

const CHECK = 'stillWindows'
const why = (id: string) => firstSentence(CATALOGUE.find((c) => c.id === id)!.why)

/** describe an element in a few words (a string, so it runs in the page untouched by the bundler) */
const DESCRIBE = `(el) => {
  if (!el || !el.tagName) return 'something'
  const named = el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(/\\s+/).map(id => (document.getElementById(id) || {}).textContent || '').join(' ').trim()
  const heading = el.querySelector && el.querySelector('h1, h2, h3, h4, [role="heading"]')
  const label = (named || (heading && heading.textContent) || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40)
  return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '') + (label ? ' ("' + label + '")' : '')
}`

type Box = [number, number, number, number] // left, top, width, height

/** wait for two painted frames (a hover style lands on the next frame), then a little longer */
async function settle(page: Page, ms: number) {
  await page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => {})
  if (ms > 0) await page.waitForTimeout(ms)
}

async function measure(win: ElementHandle): Promise<{ box: Box; transform: string } | null> {
  return win
    .evaluate((e) => {
      if (!e.isConnected || !(e instanceof Element)) return null
      const r = e.getBoundingClientRect()
      return { box: [r.left, r.top, r.width, r.height] as [number, number, number, number], transform: getComputedStyle(e).transform }
    })
    .catch(() => null)
}

const drift = (a: Box, b: Box) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))

async function viewport(page: Page) {
  return page.viewportSize() ?? (await page.evaluate('({ width: innerWidth, height: innerHeight })') as { width: number; height: number })
}

/** a corner where the pointer is hovering nothing that could react */
async function quietCorner(page: Page, windowSel: string): Promise<[number, number]> {
  const vp = await viewport(page)
  const corners: [number, number][] = [[vp.width - 2, vp.height - 2], [1, vp.height - 2], [vp.width - 2, 1], [1, 1]]
  const quiet: boolean[] = await page.evaluate(
    `(${JSON.stringify(corners)}).map(([x, y]) => {
      const el = document.elementFromPoint(x, y)
      if (!el || el === document.body || el === document.documentElement) return true
      return !el.closest('a, button, input, select, textarea, [role="button"], [onclick], [tabindex], ' + ${JSON.stringify(windowSel)})
    })`,
  )
  return corners[Math.max(0, quiet.indexOf(true))]
}

/** the open windows, outermost first, without two handles for the same box */
async function findWindows(page: Page, sel: string): Promise<{ handle: ElementHandle; name: string }[]> {
  const list = await page.evaluateHandle(`(() => {
    const out = []
    for (const el of document.querySelectorAll(${JSON.stringify(sel)})) {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el)
      if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || cs.display === 'none') continue
      // a wrapper and its content with the same box are one window
      const same = (o) => { const q = o.getBoundingClientRect(); return Math.abs(q.left - r.left) < 1 && Math.abs(q.top - r.top) < 1 && Math.abs(q.width - r.width) < 1 && Math.abs(q.height - r.height) < 1 }
      if (out.some(o => (o.contains(el) || el.contains(o)) && same(o))) continue
      out.push(el)
      if (out.length >= 6) break
    }
    return out
  })()`)
  const out: { handle: ElementHandle; name: string }[] = []
  for (const p of (await list.getProperties()).values()) {
    const h = p.asElement()
    if (!h) continue
    out.push({ handle: h as ElementHandle, name: (await nameOf(h as ElementHandle)) || '(unnamed)' })
  }
  return out
}

/** describe an element we hold a handle to (the same words as DESCRIBE, as a real function so the handle is passed in) */
const nameOf = (h: ElementHandle) =>
  h
    .evaluate((el) => {
      if (!(el instanceof Element)) return ''
      const byId = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim()
      const heading = el.querySelector('h1, h2, h3, h4, [role="heading"]')
      const label = (el.getAttribute('aria-label') || byId || heading?.textContent || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)
      return label ? `"${label}"` : el.tagName.toLowerCase() + (el.id ? '#' + el.id : '')
    })
    .catch(() => '')

/** ── 🖱️ part 1: sweep the pointer over one window ── */
async function sweepWindow(page: Page, win: { handle: ElementHandle; name: string }, park: [number, number], report: Report, opts: StillWindowsOptions) {
  const tol = opts.tolerance ?? 1
  const stepMs = opts.stepMs ?? 50
  const settleMs = opts.settleMs ?? 350
  const vp = await viewport(page)
  const clampX = (x: number) => Math.min(vp.width - 1, Math.max(0, x))
  const clampY = (y: number) => Math.min(vp.height - 1, Math.max(0, y))

  await page.mouse.move(...park)
  await settle(page, settleMs)
  const start = await measure(win.handle)
  if (!start) {
    report.skipped.push({ check: CHECK, reason: `hover sweep: ${win.name} closed before it could be measured` })
    return
  }
  const home = start.box
  const [L, T, W, H] = home
  const R = L + W
  const B = T + H
  const cx = L + W / 2
  const cy = T + H / 2
  const m = 40 // how far outside the window each path starts

  // each path: a label for the message, and the points the pointer visits (true = wait for transitions there)
  type Pt = [number, number, boolean?]
  const line = (a: [number, number], b: [number, number], n = 12): Pt[] =>
    Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, i === 0 || i === n])
  const inOut = (out: [number, number], inside: [number, number]): Pt[] => [
    [...out, true],
    [...inside, true],
    [...out, false],
    [...inside, false],
    [...out, true],
  ]
  const paths: [string, Pt[]][] = [
    ['crossed it left to right through the middle', line([L - m, cy], [R + m, cy])],
    ['crossed it top to bottom through the middle', line([cx, T - m], [cx, B + m])],
    ['crossed it corner to corner (top-left to bottom-right)', line([L - m, T - m], [R + m, B + m])],
    ['crossed it corner to corner (top-right to bottom-left)', line([R + m, T - m], [L - m, B + m])],
    ['crossed its left edge', inOut([L - 20, cy], [L + 6, cy])],
    ['crossed its right edge', inOut([R + 20, cy], [R - 6, cy])],
    ['crossed its top edge', inOut([cx, T - 20], [cx, T + 6])],
    ['crossed its bottom edge', inOut([cx, B + 20], [cx, B - 6])],
    ['crossed its top-left corner', inOut([L - 15, T - 15], [L + 6, T + 6])],
    ['crossed its bottom-right corner', inOut([R + 15, B + 15], [R - 6, B - 6])],
    ['rested in the middle of it', [[cx, cy, true]]],
  ]

  let worst = 0
  let worstWhere = ''
  let worstTransform = start.transform
  let closed = false
  const look = async (where: string) => {
    const now = await measure(win.handle)
    if (!now) {
      closed = true
      return
    }
    const d = drift(home, now.box)
    if (d > worst) {
      worst = d
      worstWhere = where
      worstTransform = now.transform
    }
  }

  for (const [where, pts] of paths) {
    for (const [x, y, wait] of pts) {
      await page.mouse.move(clampX(x), clampY(y))
      await settle(page, wait ? settleMs : stepMs)
      await look(`the pointer ${where}`)
      if (closed) break
    }
    if (closed) break
  }

  if (!closed) {
    // hover each thing inside the window: a card lifting on hover is fine; the WINDOW moving is not
    const kids = await win.handle.$$(
      ':scope button, :scope a[href], :scope input, :scope select, :scope textarea, :scope [role="button"], :scope [class*="card"], :scope li, :scope [tabindex]',
    )
    let hovered = 0
    for (const kid of kids) {
      if (hovered >= (opts.maxChildren ?? 20)) break
      const r = await kid.boundingBox().catch(() => null)
      if (!r || r.width < 2 || r.height < 2) continue
      const label = (await nameOf(kid)) || 'something inside it'
      await page.mouse.move(clampX(r.x + r.width / 2), clampY(r.y + r.height / 2))
      await settle(page, stepMs)
      await look(`was over ${label}`)
      if (closed) break
      hovered++
    }
    if (!closed && hovered) {
      await settle(page, settleMs)
      await look('rested over the things inside it')
    }
  }
  await page.mouse.move(...park)

  if (closed) {
    report.skipped.push({ check: CHECK, reason: `hover sweep: ${win.name} closed while the pointer moved over it (nothing was clicked)` })
  }
  if (worst > tol) {
    const changed = worstTransform !== start.transform ? ` (its transform went from "${start.transform}" to "${worstTransform}")` : ''
    report.findings.push({
      check: CHECK,
      where: win.name,
      caseId: 'window-follows-the-mouse',
      what: `the window moved or resized ${Math.round(worst)}px when the pointer ${worstWhere.replace(/^the pointer /, '')}, with no click${changed}`,
      human: `The window ${win.name} jumped ${Math.round(worst)}px when ${worstWhere}, without anyone clicking. ${why('window-follows-the-mouse')}`,
    })
  } else if (!closed) report.passed++
}

/** ── 👀 part 2a: an in-page recorder that measures every element on a timer ── */
const START_WATCH = (windowSel: string, decoSel: string, ignoreSel: string, sampleMs: number) => `(() => {
  const els = []
  for (const el of document.querySelectorAll('body *')) {
    if (els.length >= 800) break
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    if (${JSON.stringify(ignoreSel)} && el.closest(${JSON.stringify(ignoreSel || 'x')})) continue
    els.push(el)
  }
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width, r.height] }
  const base = els.map(box)
  const worst = els.map(() => 0)
  const tick = () => els.forEach((e, i) => {
    if (!e.isConnected) return
    const b = box(e)
    const d = Math.max(...b.map((v, j) => Math.abs(v - base[i][j])))
    if (d > worst[i]) worst[i] = d
  })
  window.__hedgehogStill = { els, worst, timer: setInterval(tick, ${sampleMs}), windowSel: ${JSON.stringify(windowSel)}, decoSel: ${JSON.stringify(decoSel)} }
})()`

const STOP_WATCH = (tol: number) => `(() => {
  const s = window.__hedgehogStill
  if (!s) return []
  clearInterval(s.timer)
  const describe = ${DESCRIBE}
  const moved = s.els.filter((e, i) => s.worst[i] > ${tol})
  // name only the outermost moving things, not every child riding along
  const outer = moved.filter(el => !moved.some(o => o !== el && o.contains(el)))
  delete window.__hedgehogStill
  return outer.slice(0, 10).map(el => ({
    what: describe(el),
    px: Math.round(s.worst[s.els.indexOf(el)]),
    inWindow: !!el.closest(s.windowSel),
    decorative: !!el.closest(s.decoSel),
  }))
})()`

/** ── 👀 part 2b: brightness on screen, sampled as fast as the browser will give us pictures ── */

/** a small PNG decoder (8-bit RGB/RGBA, not interlaced: what Chromium and Playwright produce) */
export function decodePng(buf: Buffer): { width: number; height: number; channels: number; data: Uint8Array } {
  let p = 8
  let width = 0
  let height = 0
  let channels = 4
  const idat: Buffer[] = []
  while (p < buf.length) {
    const len = buf.readUInt32BE(p)
    const type = buf.toString('ascii', p + 4, p + 8)
    const body = buf.subarray(p + 8, p + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      if (body[8] !== 8 || body[12] !== 0) throw new Error('decodePng: only 8-bit, non-interlaced PNGs')
      channels = { 2: 3, 6: 4, 0: 1, 4: 2 }[body[9] as 0 | 2 | 4 | 6] ?? 4
    } else if (type === 'IDAT') idat.push(body)
    else if (type === 'IEND') break
    p += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const data = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[dst + x - channels] : 0
      const b = y > 0 ? data[dst - stride + x] : 0
      const c = x >= channels && y > 0 ? data[dst - stride + x - channels] : 0
      let v = raw[src + x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const pp = a + b - c
        const pa = Math.abs(pp - a)
        const pb = Math.abs(pp - b)
        const pc = Math.abs(pp - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      data[dst + x] = v & 255
    }
  }
  return { width, height, channels, data }
}

const LIN = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

/** relative luminance (WCAG) averaged over a grid of cells */
function cellLuminance(img: ReturnType<typeof decodePng>, cellPx: number): { cols: number; rows: number; lum: number[] } {
  const cols = Math.ceil(img.width / cellPx)
  const rows = Math.ceil(img.height / cellPx)
  const sum = new Array(cols * rows).fill(0)
  const count = new Array(cols * rows).fill(0)
  const ch = img.channels
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * ch
      const l = ch >= 3 ? 0.2126 * LIN[img.data[i]] + 0.7152 * LIN[img.data[i + 1]] + 0.0722 * LIN[img.data[i + 2]] : LIN[img.data[i]]
      const k = Math.floor(y / cellPx) * cols + Math.floor(x / cellPx)
      sum[k] += l
      count[k]++
    }
  }
  return { cols, rows, lum: sum.map((s, k) => s / Math.max(1, count[k])) }
}

/**
 * Count WCAG "general flashes" per cell: a flash is a pair of opposing changes in relative luminance
 * of 0.1 or more, where the darker side is below 0.8. Returns the most flashes any cell had in any
 * one-second window.
 */
export function flashesPerSecond(samples: { t: number; lum: number }[]): number {
  const transitions: number[] = []
  let anchor = samples[0]?.lum ?? 0 // the brightest or darkest point since the last flip
  let dir = 0 // which way the last flip went
  for (const s of samples.slice(1)) {
    const d = s.lum - anchor
    const big = Math.abs(d) >= 0.1 && Math.min(s.lum, anchor) < 0.8
    if (dir !== 0 && Math.sign(d) === dir) anchor = s.lum // still going the same way: follow it
    else if (big) {
      transitions.push(s.t)
      dir = Math.sign(d)
      anchor = s.lum
    }
  }
  let most = 0
  for (let i = 0; i < transitions.length; i++) {
    let j = i
    while (j + 1 < transitions.length && transitions[j + 1] - transitions[i] < 1000) j++
    most = Math.max(most, Math.floor((j - i + 1) / 2))
  }
  return most
}

/** watch the screen for watchMs and return how much area flashed more than 3 times in a second */
async function watchFlashes(page: Page, watchMs: number): Promise<{ area: number; worst: number; frames: number }> {
  const vp = await viewport(page)
  const scale = 0.25
  const cellCss = 32
  let cdp: Awaited<ReturnType<ReturnType<Page['context']>['newCDPSession']>> | null = null
  try {
    cdp = await page.context().newCDPSession(page)
  } catch {
    cdp = null // not Chromium: fall back to ordinary screenshots
  }
  const shoot = async (): Promise<Buffer> => {
    if (cdp) {
      const r = (await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: vp.width, height: vp.height, scale } })) as { data: string }
      return Buffer.from(r.data, 'base64')
    }
    return page.screenshot({ scale: 'css' })
  }
  const series: { t: number; lum: number[] }[] = []
  let grid = { cols: 0, rows: 0, cssPerCell: cellCss }
  const t0 = Date.now()
  while (Date.now() - t0 < watchMs) {
    const png = decodePng(await shoot())
    const pxPerCss = png.width / vp.width
    const cellPx = Math.max(1, Math.round(cellCss * pxPerCss))
    const c = cellLuminance(png, cellPx)
    grid = { cols: c.cols, rows: c.rows, cssPerCell: cellPx / pxPerCss }
    series.push({ t: Date.now() - t0, lum: c.lum })
  }
  await cdp?.detach().catch(() => {})
  let area = 0
  let worst = 0
  for (let k = 0; k < grid.cols * grid.rows; k++) {
    const f = flashesPerSecond(series.map((s) => ({ t: s.t, lum: s.lum[k] })))
    worst = Math.max(worst, f)
    if (f > 3) area += grid.cssPerCell ** 2
  }
  return { area: Math.round(area), worst, frames: series.length }
}

/** ── 👀 part 2: one watch, with one reduce-motion setting ── */
async function watch(page: Page, mode: 'reduce' | 'no-preference', park: [number, number], report: Report, opts: StillWindowsOptions, alreadyFailed: Set<string>) {
  const skip = new Set(opts.skip ?? [])
  const windowSel = opts.windows ?? WINDOW_SELECTOR
  await page.emulateMedia({ reducedMotion: mode })
  if (opts.reload) await page.reload()
  await page.mouse.move(...park)
  await page.waitForTimeout(opts.settleMs ?? 350) // let transitions from the switch itself finish
  if (mode === 'no-preference') {
    // A short animation that ends by itself (a badge that waves three times on load) is allowed:
    // WCAG 2.2.2 draws the line at motion lasting more than 5 seconds. Switching the setting can
    // restart those, so wait (up to 5s) for every finite one to finish before watching.
    await page.evaluate(`Promise.race([
      Promise.all(document.getAnimations().filter(a => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))),
      new Promise(r => setTimeout(r, 5000)),
    ])`)
  }
  const watchMs = opts.watchMs ?? 3000
  const setting = mode === 'reduce' ? 'with "reduce motion" switched on' : 'with "reduce motion" off'

  await page.evaluate(START_WATCH(windowSel, opts.decorative ?? DECORATIVE_SELECTOR, opts.ignore ?? '', opts.sampleMs ?? 100))
  const flash = skip.has('flash') ? null : await watchFlashes(page, watchMs)
  if (skip.has('flash')) await page.waitForTimeout(watchMs)
  const moved = (await page.evaluate(STOP_WATCH(opts.tolerance ?? 2))) as { what: string; px: number; inWindow: boolean; decorative: boolean }[]

  if (!skip.has('watch')) {
    let failed = false
    for (const m of moved) {
      const f: Finding = {
        check: CHECK,
        where: m.what,
        caseId: 'endless-cycling',
        what: `moved or changed size by ${m.px}px in ${watchMs}ms with nobody touching the page, ${setting}`,
        human: `${m.what} moved on its own while nobody was touching the page, ${setting}. ${why('endless-cycling')}`,
      }
      if (mode === 'reduce') {
        failed = true
        alreadyFailed.add(m.what)
        report.findings.push({ ...f, caseId: 'reduced-motion-ignored', human: `${m.what} keeps moving even with "reduce motion" switched on. ${why('reduced-motion-ignored')}` })
      } else if (alreadyFailed.has(m.what)) {
        // already reported with reduce on; once is enough
      } else if (m.inWindow) {
        failed = true
        report.findings.push({ ...f, caseId: 'window-follows-the-mouse', what: f.what + ', inside a window', human: `${m.what}, inside a window, moved on its own while nobody was touching anything. A window is where a person is reading and deciding; nothing in it should move by itself. ${why('window-follows-the-mouse')}` })
      } else if (m.decorative) {
        ;(report.warnings ??= []).push({ ...f, human: `${m.what} is decorative and moves on its own (it stops with "reduce motion" on, so the person can switch it off). Worth asking whether it needs to move at all.` })
      } else {
        failed = true
        report.findings.push(f)
      }
    }
    if (!failed) report.passed++
  }

  if (flash) {
    const min = opts.flashArea ?? 21_824
    if (flash.area >= min) {
      report.findings.push({
        check: CHECK,
        where: 'the screen',
        caseId: 'three-flashes',
        what: `about ${flash.area}px² flashed up to ${flash.worst} times in one second, ${setting} (${flash.frames} pictures in ${watchMs}ms)`,
        human: `Part of the screen flashes more than 3 times a second (up to ${flash.worst}), ${setting}. ${why('three-flashes')}`,
      })
    } else if (flash.frames < 8) {
      report.skipped.push({ check: CHECK, reason: `flashing: only ${flash.frames} pictures in ${watchMs}ms, too few to see a flash ${setting}` })
    } else report.passed++
  }
}

/**
 * 🪨 Windows stay put under the pointer, and nothing moves or flashes on its own.
 * See the top of this file for exactly what it does.
 */
export async function stillWindows(page: Page, opts: StillWindowsOptions = {}): Promise<Report> {
  const report = newReport(CHECK, resolvePlatforms(opts))
  const skip = new Set(opts.skip ?? [])
  const windowSel = opts.windows ?? WINDOW_SELECTOR
  const park = await quietCorner(page, windowSel)

  // ── 🖱️ part 1: the hover sweep ──
  if (!skip.has('hover')) {
    const open = await findWindows(page, windowSel)
    for (const w of open) await sweepWindow(page, w, park, report, opts)
    for (const o of opts.open ?? []) {
      await page.mouse.move(...park)
      if (typeof o.open === 'string') await page.locator(o.open).first().click()
      else await o.open(page)
      await page.waitForTimeout(opts.settleMs ?? 350)
      const found = await findWindows(page, windowSel)
      if (!found.length) {
        report.findings.push({
          check: CHECK,
          where: o.name,
          what: 'no window appeared',
          human: `Opening "${o.name}" didn't show anything that looks like a window (role="dialog" or similar), so it couldn't be checked, and a screen reader can't tell it's a window either.`,
        })
        continue
      }
      for (const w of found) await sweepWindow(page, { ...w, name: `"${o.name}"` }, park, report, opts)
      await page.mouse.move(...park)
      if (typeof o.close === 'string') await page.locator(o.close).first().click()
      else if (o.close) await o.close(page)
      else await page.keyboard.press('Escape')
      await page.waitForTimeout(opts.settleMs ?? 350)
    }
    if (!open.length && !opts.open?.length) {
      report.skipped.push({ check: CHECK, reason: 'hover sweep: no window is open on this page (open one first, or pass `open`)' })
    }
  }

  // ── 👀 part 2: the parked-mouse watch, both ways ──
  if (!(skip.has('watch') && skip.has('flash'))) {
    const failedWithReduce = new Set<string>()
    await watch(page, 'reduce', park, report, opts, failedWithReduce)
    await watch(page, 'no-preference', park, report, opts, failedWithReduce)
    await page.emulateMedia({ reducedMotion: null })
  }

  return finish(report, opts)
}

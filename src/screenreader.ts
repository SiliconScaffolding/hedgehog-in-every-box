/**
 * 🔊 WHAT A SCREEN READER USER MEETS.
 *
 * In December 2026 one of our own apps passed its accessibility script and
 * was still locking blind people out. The script had only ever scanned the
 * login screen. So this check starts with the question that one never asked:
 *
 *   IS THIS EVEN THE RIGHT PAGE? You say what the real page shows (`ready`).
 *   If it isn't there, or a login, a spinner, an error page or nothing at all
 *   is there instead, the check REFUSES: nothing is counted, and it fails.
 *
 * Then, on the page as it stands, with nothing pressed:
 *
 *   names     every control has a name in the browser's accessibility tree
 *             (what a screen reader is really given), sliders included
 *   mouse     nothing that only answers to a mouse
 *
 * And the parts that only show up when somebody does something. These need you
 * to say what to press, because a robot pressing Delete on its own is a worse
 * bug than any of these:
 *
 *   choices   a picked option SAYS it's picked, not just looks it
 *   errors    an error is spoken when it appears
 *   saves     "Saved" is spoken, once: not never, and not twice
 *   deletes   Delete asks first
 *   dialogs   focus goes in on opening, and comes back on closing
 *   pages     moving to another page says so
 *
 * Anything you don't list is SKIPPED WITH A REASON in the report, so "passed"
 * never quietly means "nobody looked".
 *
 * ⚠️ This reads the browser's accessibility tree and listens to live regions.
 * It is not a screen reader. It can't tell you whether the app makes sense by
 * ear, how NVDA, JAWS, VoiceOver and TalkBack differ, or whether touch
 * gestures work. A person using one of those can. Ask them. Pay them.
 *
 * Chromium only (it needs the DevTools protocol to see the real tree).
 */
import { test, type CDPSession, type Page } from '@playwright/test'
import { CATALOGUE, appliesTo, platformsOf } from './catalogue'
import { finish, firstSentence, newReport, resolvePlatforms, type CommonOptions, type Report } from './report'

/** Something to do: a selector to press (with the keyboard, the way a screen reader user would), or your own function. */
export type Step = string | ((page: Page) => Promise<unknown>)

export interface ScreenReaderOptions extends CommonOptions {
  /**
   * 🚪 Something only the REAL page shows: a selector that must be visible, or
   * your own test. Required, on purpose. Pick something the login screen does
   * NOT have (the page's own heading, not the app's logo).
   */
  ready: string | ((page: Page) => Promise<boolean>)
  /** how long to wait for `ready` (default 10000 ms) */
  readyTimeout?: number
  /** a password box belongs on this page (you're checking the login itself, or a change-password form) */
  expectPassword?: boolean
  /** sets of options where picking one highlights it: a selector matching every option in the set */
  choices?: { name: string; options: string }[]
  /** ways to cause an error that shows up on screen. `message`: words the error should contain */
  errors?: { name: string; cause: Step; message?: string | RegExp }[]
  /** things that should say they worked (Save, Add, Copy) */
  saves?: { name: string; do: Step; message?: string | RegExp }[]
  /** delete buttons. Each one IS PRESSED, so point this at throwaway data */
  deletes?: { name: string; press: Step }[]
  /** dialogs to open and close. `close` defaults to the Escape key */
  dialogs?: { name: string; open: Step; close?: Step }[]
  /** places to go inside the app. Each needs its own `ready`, for the same reason the page does */
  pages?: { name: string; go: Step; ready: ScreenReaderOptions['ready'] }[]
  /** how long to listen after each press (default 1200 ms) */
  listenFor?: number
}

export interface ScreenReaderReport extends Report {
  /** the page in the order it's read out: `button "Save"`. Read it yourself: it's the quickest way to hear the problem */
  heard: string[]
}

const CHECK = 'screenReaderCheck'
const why = (id: string) => firstSentence(CATALOGUE.find((c) => c.id === id)!.why)

// ─────────────────────────────── 👂 the listener ───────────────────────────────

/** one thing a live region said */
interface Said {
  text: string
  /** which region said it (the outermost one), so two toasters are two voices */
  region: number
  /** the region arrived with the words already in it; some screen readers miss those unless it's an alert */
  arrivedFull: boolean
}

/** Runs in the page. Writes down everything that lands in a live region, shadow roots included. */
function installListener(): void {
  const w = window as unknown as { __hedgehogSaid?: Said[] }
  if (w.__hedgehogSaid) return
  const said: Said[] = (w.__hedgehogSaid = [])
  const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"], output'
  const numbers = new WeakMap<Element, number>()
  let next = 1
  const up = (el: Element): Element | null => el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null
  // the outermost region around this; null if the nearest one says aria-live="off", or it's hidden from screen readers
  const regionOf = (start: Element | null): Element | null => {
    let region: Element | null = null
    for (let el = start; el; el = up(el)) {
      if (el.getAttribute('aria-hidden') === 'true') return null
      if (!el.matches(LIVE)) continue
      if (el.getAttribute('aria-live') === 'off') {
        if (!region) return null
        continue
      }
      region = el
    }
    return region
  }
  const note = (region: Element, arrivedFull: boolean) => {
    const text = ((region as HTMLElement).innerText ?? region.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return
    if (!numbers.has(region)) numbers.set(region, next++)
    const id = numbers.get(region)!
    // one message often arrives as several small changes: keep the fullest one
    const before = said[said.length - 1]
    if (before && before.region === id && (text.includes(before.text) || before.text.includes(text))) {
      if (text.length > before.text.length) before.text = text
      return
    }
    const alert = region.getAttribute('role') === 'alert' || region.getAttribute('aria-live') === 'assertive'
    said.push({ text, region: id, arrivedFull: arrivedFull && !alert })
  }
  const watch = (root: Node) => {
    new MutationObserver((changes) => {
      for (const c of changes) {
        if (c.type === 'childList' && !c.addedNodes.length) continue // emptying a region says nothing
        const at = c.target.nodeType === 1 ? (c.target as Element) : c.target.parentElement ?? (c.target.getRootNode() as ShadowRoot).host ?? null
        const region = regionOf(at)
        if (region) note(region, false)
        for (const n of c.addedNodes) {
          if (n.nodeType !== 1) continue
          const el = n as Element
          for (const e of [el, ...el.querySelectorAll('*')]) {
            if (e.shadowRoot) watch(e.shadowRoot)
            if (!region && e.matches(LIVE) && regionOf(e) === e) note(e, true)
          }
        }
      }
    }).observe(root, { subtree: true, childList: true, characterData: true })
    for (const e of (root as ParentNode).querySelectorAll('*')) if (e.shadowRoot) watch(e.shadowRoot)
  }
  watch(document)
}

/** Runs in the page: every line of text a person can see right now */
function visibleLines(): string[] {
  return (document.body?.innerText ?? '').split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

// ─────────────────────────────── 🚪 is this the right page? ───────────────────────────────

/** Runs in the page: what kind of page does this look like? */
function lookAround() {
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.opacity !== '0'
  }
  const text = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim()
  const count = (sel: string) => [...document.querySelectorAll(sel)].filter(shown).length
  const short = text.length < 300
  const boxes = count('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select')
  return {
    text: text.slice(0, 80),
    blank: !/[\p{L}\p{N}]/u.test(text) && !count('button, a[href], input, select, textarea, [role="button"]'),
    password: count('input[type="password"]') > 0,
    // a PIN pad, or a "sign in" page with no password box: few boxes, few words, and it asks you in
    asksYouIn: short && boxes <= 3 && /\b(sign in|log ?in|enter (your |a )?(pin|password|passcode)|unlock)\b/i.test(text),
    loading:
      count('body[aria-busy="true"], main[aria-busy="true"], [role="main"][aria-busy="true"]') > 0 ||
      (text.length < 60 && (/\b(loading|please wait|one moment)\b/i.test(text) || count('[role="progressbar"], progress') > 0)),
    broke: short && /\b(404|page not found|application error|internal server error|something went wrong)\b/i.test(text),
  }
}

/** null if the real page is here. Otherwise what's here instead, in plain words. */
async function notReallyHere(page: Page, ready: ScreenReaderOptions['ready'] | undefined, opts: ScreenReaderOptions, wait = true): Promise<string | null> {
  if (!ready) return "you didn't say what the real page shows (the `ready` option), so there's no way to know this isn't the login screen."
  const isReady = async () => {
    try {
      return typeof ready === 'string' ? await page.locator(ready).first().isVisible() : await ready(page)
    } catch {
      return false // mid-navigation, or not there yet; look again
    }
  }
  const until = Date.now() + (wait ? opts.readyTimeout ?? 10_000 : 0)
  let ok = await isReady()
  while (!ok && Date.now() < until) {
    await page.waitForTimeout(100)
    ok = await isReady()
  }
  // a page that's still navigating can drop the first question; ask again before calling it dead
  let trouble = ''
  const ask = () =>
    page.evaluate(lookAround).catch((e: Error) => {
      trouble = e.message.split('\n')[0]
      return null
    })
  let s = await ask()
  for (let i = 0; !s && i < 5; i++) {
    await page.waitForTimeout(200)
    s = await ask()
  }
  if (!s) return `the page wouldn't answer (${trouble}).`
  const says = s.text ? ` It says "${s.text}${s.text.length >= 80 ? '…' : ''}".` : ''
  const matchedAnyway = ok && wait ? ' (`ready` matched anyway, so point it at something only the real page has.)' : ''
  if (s.blank) return 'the page is blank: no words, and nothing to press.'
  if (s.password && !opts.expectPassword) return `there's a password box on screen, so this looks like the login page.${says} (If a password box belongs here, pass expectPassword: true.)`
  if (s.loading) return `the page is still loading.${says}`
  if (s.asksYouIn && !opts.expectPassword) return `this looks like the login page.${says}${matchedAnyway}`
  if (s.broke) return `this looks like an error page.${says}${matchedAnyway}`
  if (!ok) return `the thing you said the real page shows (\`ready\`) isn't on screen.${says}`
  return null
}

// ─────────────────────────────── 🌳 the accessibility tree ───────────────────────────────

interface AXNode {
  nodeId: string
  ignored: boolean
  role?: { value?: string }
  name?: { value?: string }
  childIds?: string[]
  backendDOMNodeId?: number
}

/** a control, and what Chromium calls it → what a person would */
const CONTROL_ROLES: Record<string, string> = {
  button: 'button', ToggleButton: 'button', PopUpButton: 'button', DisclosureTriangle: 'button', link: 'link', tab: 'tab',
  menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item', option: 'option', treeitem: 'tree item',
  textbox: 'text box', searchbox: 'search box', combobox: 'dropdown', listbox: 'list', spinbutton: 'number box',
  checkbox: 'checkbox', switch: 'switch', radio: 'radio button', slider: 'slider', ColorWell: 'colour picker', Date: 'date box', DateTime: 'date box', InputTime: 'time box',
}
const PRESSABLE = new Set(['button', 'link', 'tab', 'menu item', 'option', 'tree item'])
const NOISE_ROLES = new Set(['none', 'generic', 'InlineTextBox', 'RootWebArea', 'LayoutTable', 'LayoutTableRow', 'LayoutTableCell', 'LineBreak'])

/** Runs on one element: help a developer find it, because "button" is not directions */
function describeElement(this: Element) {
  const words = (e: Element | null) => ((e as HTMLElement | null)?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim()
  let near = ''
  for (let a = this.parentElement, i = 0; a && a !== document.body && i < 6 && !near; a = a.parentElement, i++) near = words(a).slice(0, 50)
  // lucide-trash-2, fa-pencil, icon-edit… the class usually knows what the button won't say
  const pic = this.querySelector('svg, i, img, [class*="icon"]')
  const picWords = `${pic?.getAttribute('class') ?? ''} ${pic?.getAttribute('data-icon') ?? ''} ${pic?.querySelector('use')?.getAttribute('href') ?? ''}`
  const icon = (picWords.match(/(?:lucide|fa|icon|bi|mdi|tabler)-([a-z0-9-]+)/i)?.[1] ?? '').replace(/-\d+$/, '').replace(/-/g, ' ')
  // nameless neighbours, so "these two both just say button" can be said out loud
  const nameless = (s: Element) => s.matches('button, a[href], [role="button"]') && !words(s) && !s.getAttribute('aria-label') && !s.getAttribute('aria-labelledby') && !s.getAttribute('title') && !s.querySelector('img[alt]:not([alt=""]), svg title, [aria-label]')
  const silent = [...(this.parentElement?.children ?? [])].filter(nameless)
  // a name that stopped on a wrapper and never reached the part that gets focus
  let stranded = ''
  for (let a = this.parentElement, i = 0; a && i < 4 && !stranded; a = a.parentElement, i++) {
    if (a.matches('main, nav, form, section, body, dialog, [role="dialog"], [role="region"], [role="navigation"], [role="main"]')) break
    stranded = a.getAttribute('aria-label') ?? ''
  }
  // the visible words right before a box that aren't tied to it
  const prev = this.previousElementSibling ?? this.parentElement?.previousElementSibling ?? null
  const beside = prev && !prev.querySelector('input, select, textarea, button') ? words(prev).slice(0, 40) : ''
  return { near, icon, twins: silent.length, place: silent.indexOf(this) + 1, stranded, beside, html: this.outerHTML.replace(/\s+/g, ' ').slice(0, 110) }
}

/** Walk the tree in reading order: what's said, and which controls say nothing useful. */
async function walkTree(cdp: CDPSession): Promise<{ heard: string[]; controls: number; silent: { role: string; backend: number }[]; symbols: string[] }> {
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as unknown as { nodes: AXNode[] }
  const byId = new Map(nodes.map((n) => [n.nodeId, n]))
  const heard: string[] = []
  const silent: { role: string; backend: number }[] = []
  const symbols: string[] = []
  let controls = 0
  const visit = (id: string, parentName: string) => {
    const n = byId.get(id)
    if (!n) return
    const role = n.role?.value ?? ''
    const name = (n.name?.value ?? '').trim()
    let inside = parentName
    if (!n.ignored && role === 'StaticText') {
      if (name && !parentName.includes(name)) heard.push(name) // don't write a button's words down twice
    } else if (!n.ignored && !NOISE_ROLES.has(role)) {
      const control = CONTROL_ROLES[role]
      if (name || control) heard.push(`${control ?? role}${name ? ` "${name}"` : ' (no name)'}`)
      if (control) {
        controls++
        if (!name && n.backendDOMNodeId) silent.push({ role: control, backend: n.backendDOMNodeId })
        else if (name && !/[\p{L}\p{N}]/u.test(name)) symbols.push(`${control} "${name}"`)
      }
      if (name) inside = name
    }
    for (const c of n.childIds ?? []) visit(c, inside)
  }
  if (nodes[0]) visit(nodes[0].nodeId, '')
  return { heard, controls, silent, symbols }
}

// ─────────────────────────────── 🖱️ only answers to a mouse ───────────────────────────────

interface MouseOnly {
  words: string
  tag: string
  role: string
  problem: 'unreachable' | 'no-keys' | 'no-role' | 'hidden-box'
}

/**
 * Runs in the page with the DevTools command-line API, so it can see real
 * click listeners (getEventListeners), React's props and inline onclick alike.
 */
function findMouseOnly(getEventListeners: (el: Element) => Record<string, { listener: unknown }[]>): { found: MouseOnly[]; maybe: string[] } {
  const NATIVE = 'a[href], button, input, select, textarea, summary, label, option, audio, video, iframe, [contenteditable="true"]'
  // inside these, the arrow keys move between items, so tabindex="-1" on one of them is correct
  const ROVING = '[role="radio"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="treeitem"], [role="gridcell"]'
  const ROLES = `[role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="slider"], [role="combobox"], [role="textbox"], ${ROVING}`
  const words = (e: Element) => (e.getAttribute('aria-label') ?? (e as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim()

  // handlers nobody would miss: empty ones (React adds those itself), and "don't let this click go any further"
  const idle = (h: unknown) => typeof h !== 'function' || /^\s*(function\s*\w*\s*\([^)]*\)|\(?[^)=]*\)?\s*=>)\s*\{?\s*(\w+\.(stopPropagation|preventDefault)\(\)\s*[;,]?\s*)*\}?\s*$/.test(Function.prototype.toString.call(h))
  const handles = (el: Element, type: string, reactName: string): boolean => {
    const bag = el as unknown as Record<string, unknown>
    const react = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
    if (react) return !idle((bag[react] as Record<string, unknown> | undefined)?.[reactName])
    const direct = (getEventListeners(el)[type] ?? []).map((l) => l.listener)
    return [...direct, bag[`__${type}`]].some((h) => !idle(h)) // __click is Svelte 5's
  }
  const clicks = (el: Element) => handles(el, 'click', 'onClick')
  const keys = (el: Element) => handles(el, 'keydown', 'onKeyDown') || handles(el, 'keyup', 'onKeyUp') || handles(el, 'keypress', 'onKeyPress')
  const isAppRoot = (el: Element) => el === document.body || el === document.documentElement || Object.keys(el).some((k) => k.startsWith('__reactContainer$'))

  const found: MouseOnly[] = []
  const maybe = new Set<string>()
  // 📎 the "choose a photo" button that's really a <label>, with its file box set to display:none inside.
  // A click on the words opens it; Tab and screen readers skip the lot, because the only real control is hidden
  for (const label of document.querySelectorAll('label')) {
    const box = label.control as HTMLInputElement | null
    const seen = label.getBoundingClientRect()
    if (!box || box.disabled || seen.width === 0 || !label.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions) || box.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) continue
    if (label.closest('[data-mouse-extra-ok], [inert], [aria-hidden="true"]') || label.querySelector('button, a[href], [tabindex="0"]')) continue
    found.push({ words: words(label).slice(0, 60), tag: 'label', role: '', problem: 'hidden-box' })
  }
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    if (!(el instanceof HTMLElement) || el.matches(NATIVE) || isAppRoot(el)) continue
    if (el.closest('[data-mouse-extra-ok], [inert], [aria-hidden="true"]')) continue
    if (el.parentElement?.closest(`${NATIVE}, ${ROLES}`)) continue // the thing around it is the control
    const pointer = getComputedStyle(el).cursor === 'pointer'
    const clickable = clicks(el)
    if (!pointer && !clickable) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue
    const text = words(el)
    // the dark sheet behind a dialog closes it on a click; Escape does the same job
    if (r.width >= innerWidth * 0.8 && r.height >= innerHeight * 0.8 && (!text || el.querySelector('[role="dialog"], [role="alertdialog"], dialog'))) continue

    if (!clickable) {
      // a hand cursor with no listener of its own: one listener higher up may be doing the work
      if (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer') continue
      let higher = false
      for (let a = el.parentElement; a && !isAppRoot(a) && !higher; a = a.parentElement) higher = clicks(a)
      if (!higher) {
        if (text && el.tabIndex < 0 && !el.querySelector(`${NATIVE}, ${ROLES}`)) maybe.add(text.slice(0, 40))
        continue
      }
    }
    // a card that's clickable all over is fine if a real button or link inside it carries the card's own title
    const inside = [...el.querySelectorAll<HTMLElement>(`${NATIVE}, ${ROLES}`)].filter((c) => c.tabIndex >= 0 && c.tagName !== 'LABEL')
    const title = (el.querySelector('h1, h2, h3, h4, h5, h6, strong, b')?.textContent ?? (el.innerText ?? '').trim().split('\n')[0]).replace(/\s+/g, ' ').trim().toLowerCase()
    const carriesTitle = inside.some((c) => {
      const n = words(c).toLowerCase()
      return n.length > 1 && title.length > 1 && (n.includes(title) || title.startsWith(n))
    })
    if (carriesTitle) continue
    if (!pointer && inside.length) continue // a container listening for its children's clicks

    const one = { words: (text || el.id || el.className || el.tagName.toLowerCase()).slice(0, 60), tag: el.tagName.toLowerCase(), role: el.matches(ROLES) ? el.getAttribute('role')! : '' }
    if (el.tabIndex < 0) {
      if (!el.matches(ROVING)) found.push({ ...one, problem: 'unreachable' })
    } else if (!keys(el)) found.push({ ...one, problem: 'no-keys' })
    else if (!one.role) found.push({ ...one, problem: 'no-role' })
  }
  return { found, maybe: [...maybe] }
}

// ─────────────────────────────── 🔊 the check ───────────────────────────────

const DIALOG = '[role="dialog"]:visible, [role="alertdialog"]:visible, dialog[open]:visible'
const UNDO = /undo|put (it|them) back|restore/i

export async function screenReaderCheck(page: Page, opts: ScreenReaderOptions): Promise<ScreenReaderReport> {
  opts = opts ?? ({} as ScreenReaderOptions) // plain JavaScript can forget it; the guard below says so
  const report: ScreenReaderReport = { ...newReport(CHECK, resolvePlatforms(opts)), heard: [] }
  const add = (caseId: string, where: string, what: string, human: string) => report.findings.push({ check: CHECK, caseId, where, what, human })
  const skipped = (reason: string) => report.skipped.push({ check: CHECK, reason })
  const done = async () => (await finish(report, opts)) as ScreenReaderReport

  const front = CATALOGUE.find((c) => c.id === 'scanned-the-login-screen')!
  if (!appliesTo(front, report.platforms)) {
    skipped(`screen reader: not in profile ${report.platforms.join(' + ')} (applies to ${platformsOf(front).join(', ')}). A web check can't hear a native screen: use TalkBack or VoiceOver`)
    return done()
  }

  /** 🛑 not the real page: throw away anything counted so far, say why, and stop */
  const refuse = (reason: string, when = '') => {
    report.passed = 0
    add('scanned-the-login-screen', when || 'the page', 'not the real page, so nothing was counted', `I refused to pass this page${when ? ` (${when})` : ''}: ${reason} ${why('scanned-the-login-screen')} Fix: get the test onto the real page first (log in, wait for it), and point \`ready\` at something only that page shows.`)
    return done()
  }

  // ── 🚪 the guard, first and always ──
  const instead = await notReallyHere(page, opts.ready, opts)
  if (instead) return refuse(instead)

  let cdp: CDPSession
  try {
    cdp = await page.context().newCDPSession(page)
  } catch {
    throw new Error('screenReaderCheck needs Chromium: it reads the real accessibility tree through the DevTools protocol, which Firefox and WebKit do not offer. Run this one in a Chromium project.')
  }

  try {
    await cdp.send('Accessibility.enable')
    await page.addInitScript(installListener) // for pages that load from scratch
    await page.evaluate(installListener)

    // ── 🏷️ names, from the real tree ──
    const tree = await walkTree(cdp)
    report.heard = tree.heard
    for (const s of tree.silent) {
      const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: s.backend })
      const { result } = await cdp.send('Runtime.callFunctionOn', { objectId: object.objectId!, functionDeclaration: describeElement.toString(), returnByValue: true })
      const d = result.value as ReturnType<typeof describeElement>
      const near = d.near ? ` near "${d.near}"` : ''
      if (s.role === 'slider') {
        const lost = d.stranded ? `The name "${d.stranded}" is on a wrapper around it and never reaches the handle, which is the part that gets focus.` : 'Nothing gives it a name.'
        add('slider-name-lost', d.stranded ? `"${d.stranded}" slider` : `slider${near}`, d.html, `A slider${near} says only "slider" and a number. ${lost} Fix: put the aria-label on the element with role="slider" itself.`)
      } else if (PRESSABLE.has(s.role)) {
        const icon = d.icon ? ` Its icon is called "${d.icon}".` : ''
        const crowd = d.twins > 1 ? ` It's number ${d.place} of ${d.twins} side by side that all sound the same.` : ''
        add('icon-button-no-name', `${s.role}${near}${d.icon ? ` (${d.icon} icon)` : ''}`, d.html, `A ${s.role}${near} says only "${s.role}".${icon}${crowd} ${why('icon-button-no-name')} Fix: an aria-label that says what it does and to which one, like aria-label="Delete Tuesday's entry".`)
      } else {
        const loose = d.beside ? ` The words "${d.beside}" are beside it but not connected to it.` : ''
        add('labels', `${s.role}${d.beside ? ` after "${d.beside}"` : near}`, d.html, `A ${s.role}${near} has no name, so all anyone hears is "${s.role}, blank".${loose} Fix: <label for="…"> with the box's id, or an aria-label.`)
      }
    }
    if (!tree.controls) skipped('names: there are no buttons, links or boxes on this page')
    else if (!tree.silent.length) report.passed++
    if (tree.symbols.length) skipped(`names: ${tree.symbols.length} control(s) are named only with a symbol or emoji, which every screen reader says differently, or not at all. Give them words, or listen to them: ${[...new Set(tree.symbols)].slice(0, 5).join(', ')}`)
    const frames = page.frames().length - 1
    if (frames) skipped(`${frames} iframe(s) on this page were not looked inside`)

    // ── 🖱️ things only a mouse can use ──
    const scan = await cdp.send('Runtime.evaluate', { expression: `(${findMouseOnly.toString()})(getEventListeners)`, includeCommandLineAPI: true, returnByValue: true })
    if (scan.exceptionDetails) throw new Error(`screenReaderCheck couldn't look for mouse-only controls: ${scan.exceptionDetails.exception?.description ?? scan.exceptionDetails.text}`)
    const mouse = scan.result.value as ReturnType<typeof findMouseOnly>
    for (const m of mouse.found) {
      const thing = `"${m.words}"`
      const where = `${thing} (${m.tag})`
      if (m.problem === 'unreachable') add('mouse-only-card', where, m.role ? `role="${m.role}", but Tab can't reach it` : "a click handler on something Tab can't reach", `${thing} only answers to a mouse: Tab skips it${m.role ? '' : ', and nothing says it can be pressed'}. ${why('mouse-only-card')} Fix: make it a real <button> or <a href>, or put one inside it carrying its title.`)
      else if (m.problem === 'hidden-box') add('mouse-only-card', where, 'a <label> whose real control is display:none', `${thing} is a label around a box that's completely hidden, so Tab and screen readers never meet it: only a mouse or a tap works. Fix: hide the box from the eye, not from everyone (a visually-hidden class instead of display:none), or use a real <button> that opens it.`)
      else if (m.problem === 'no-keys') add('mouse-only-card', where, 'focusable and clickable, with no key handler', `Tab lands on ${thing}, but Enter and Space do nothing: only a mouse works. Fix: make it a real <button>, which answers to all three.`)
      else add('mouse-only-card', where, 'works by keyboard, but has no role', `Tab lands on ${thing}, but nothing says it's a button, so a screen reader reads the words and moves on. Fix: make it a real <button> or <a href>.`)
    }
    if (!mouse.found.length) report.passed++
    if (mouse.maybe.length) skipped(`mouse: ${mouse.maybe.length} thing(s) show a hand cursor, but no click handler could be found. Check these by hand: ${mouse.maybe.slice(0, 5).map((m) => `"${m}"`).join(', ')}`)

    // ── from here on, something gets pressed ──
    const listen = opts.listenFor ?? 1200
    const press = async (step: Step) => {
      if (typeof step !== 'string') return void (await step(page))
      const target = page.locator(step).first()
      await target.focus()
      const focused = await target.evaluate((el) => (el.getRootNode() as Document | ShadowRoot).activeElement === el)
      if (focused) await page.keyboard.press('Enter')
      else await target.click() // the keyboard can't get there (reported above); press it anyway, so the rest can be checked
    }
    const clearSaid = () => page.evaluate(() => void ((window as unknown as { __hedgehogSaid: unknown[] }).__hedgehogSaid.length = 0))
    const getSaid = () => page.evaluate(() => (window as unknown as { __hedgehogSaid?: Said[] }).__hedgehogSaid ?? [])
    const matches = (text: string, m: string | RegExp) => (typeof m === 'string' ? text.toLowerCase().includes(m.toLowerCase()) : new RegExp(m.source, m.flags.replace(/[gy]/g, '')).test(text))
    /** did we get logged out, or fall off the app, while pressing things? */
    const thrownOut = () => notReallyHere(page, async () => true, opts, false)

    // ── 🎨 picked, but only by colour ──
    if (!opts.choices?.length) skipped("choices: you didn't list any sets of options (`choices`), so nobody checked that a picked one says it's picked")
    for (const c of opts.choices ?? []) {
      const all = page.locator(c.options)
      const n = await all.count()
      if (n < 2) {
        add('selected-by-colour-only', c.name, `${n} option(s) match ${c.options}`, `I couldn't check "${c.name}": it needs at least two options, and I found ${n}. Fix the selector, or the page isn't in the state you think it is.`)
        continue
      }
      // clicked from script, so there's no hover or focus ring to mistake for "picked"
      const pick = async (i: number) => {
        await all.nth(i).evaluate((el) => (el as HTMLElement).click())
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
        await page.waitForTimeout(350)
      }
      const read = (i: number) =>
        all.nth(i).evaluate((el) => {
          const look = [el, ...el.children].map((e) => {
            const s = getComputedStyle(e)
            return [s.backgroundColor, s.backgroundImage, s.color, s.borderColor, s.borderWidth, s.boxShadow, s.fontWeight, s.opacity].join('|')
          })
          const native = (el.matches('input') ? el : el.querySelector('input')) as HTMLInputElement | null
          const words = (el as HTMLElement).innerText
          const state = ['aria-pressed', 'aria-checked', 'aria-selected', 'aria-current', 'aria-label'].map((a) => el.getAttribute(a))
          return { look: look.join('\n'), says: [...state, String(native?.checked ?? ''), words].join('|'), name: (el.getAttribute('aria-label') ?? words ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) }
        })
      await pick(0)
      const before = await read(1)
      await pick(1)
      const after = await read(1)
      if (before.says !== after.says) report.passed++
      else if (before.look !== after.look) add('selected-by-colour-only', `"${after.name}" in ${c.name}`, 'looks different once picked, but no aria-pressed, aria-checked, aria-selected or aria-current changed', `Picking "${after.name}" in ${c.name} changes how it looks and nothing else, so a screen reader can't say which one is on. ${why('selected-by-colour-only')} Fix: aria-pressed="true" on the picked one and "false" on the rest, or use real radio buttons.`)
      else skipped(`choices: picking "${after.name}" in ${c.name} changed nothing I could see or hear, so there was nothing to judge`)
      const out = await thrownOut()
      if (out) return refuse(out, `after picking in ${c.name}`)
    }

    // ── 📣 errors and saves: is it spoken, and only once? ──
    const listenTo = async (name: string, step: Step, message: string | RegExp | undefined, kind: 'error' | 'save') => {
      const caseId = kind === 'error' ? 'error-not-announced' : 'silent-save'
      const linesBefore = new Set(await page.evaluate(visibleLines))
      await clearSaid()
      await press(step)
      await page.waitForTimeout(listen)
      const said = await getSaid()
      const fresh = (await page.evaluate(visibleLines)).filter((l) => !linesBefore.has(l))
      // moving focus onto the message, or onto a box described by it, says it too
      const byFocus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        if (!el || el === document.body) return ''
        const ids = ['aria-describedby', 'aria-errormessage', 'aria-labelledby'].flatMap((a) => (el.getAttribute(a) ?? '').split(/\s+/)).filter(Boolean)
        const own = el.matches('input, select, textarea, button, a') ? '' : el.innerText
        return [...ids.map((id) => document.getElementById(id)?.innerText ?? ''), own].join(' ').replace(/\s+/g, ' ').trim()
      })
      const wanted = (t: string) => {
        if (message) return matches(t, message)
        if (fresh.some((l) => t.includes(l) || (t.length > 3 && l.includes(t)))) return true
        return t.length > 0 && (kind === 'save' || !fresh.length) // said, with nothing on screen to match it against
      }
      const heard = said.filter((s) => wanted(s.text))
      if (!heard.length && !(byFocus && fresh.length && wanted(byFocus))) {
        const shown = (message ? fresh.find((l) => matches(l, message)) : fresh[0])?.slice(0, 80)
        const fix = kind === 'error' ? 'role="alert" on the message, or move focus to the box with aria-describedby pointing at it' : 'put it in a role="status" region that is already on the page, or use your usual toast'
        if (shown) add(caseId, name, `"${shown}" appeared; no live region changed, and focus didn't move to it`, `${name}: "${shown}" appears on screen and nothing says it. ${why(caseId)} Fix: ${fix}.`)
        else add(caseId, name, 'nothing new appeared, and nothing was announced', `${name}: nothing appeared and nothing was said${message ? ` (I was waiting for ${message})` : ''}. ${why(caseId)} Fix: say what happened, in words. ${fix[0].toUpperCase()}${fix.slice(1)}.`)
        return
      }
      // the same words from two different regions is two voices saying one thing
      const twin = heard.find((a) => a.text.length > 3 && heard.some((b) => b.region !== a.region && b.text.includes(a.text)))
      if (twin) {
        const voices = new Set(heard.map((h) => h.region)).size
        add('said-twice', name, `the same message in ${voices} separate live regions`, `${name}: "${twin.text.slice(0, 80)}" is read out ${voices} times, once by each of ${voices} separate announcers. ${why('said-twice')} Fix: mount one toaster (one live region) for the whole app, and delete the other.`)
        return
      }
      if (heard.length && heard.every((h) => h.arrivedFull)) skipped(`${name}: "${heard[0].text.slice(0, 50)}" was announced by a region that arrived with the words already in it, and some screen readers miss those. Keep an empty region on the page and put the words into it`)
      report.passed++
    }
    if (!opts.errors?.length) skipped("errors: you didn't say how to cause one (`errors`), so nobody checked that errors are spoken")
    for (const e of opts.errors ?? []) {
      await listenTo(e.name, e.cause, e.message, 'error')
      const out = await thrownOut()
      if (out) return refuse(out, `after causing "${e.name}"`)
    }
    if (!opts.saves?.length) skipped("saves: you didn't list anything that saves (`saves`), so nobody checked that it says so, or says it only once")
    for (const s of opts.saves ?? []) {
      await listenTo(s.name, s.do, s.message, 'save')
      const out = await thrownOut()
      if (out) return refuse(out, `after "${s.name}"`)
    }

    // ── 🗑️ does Delete ask first? ──
    if (!opts.deletes?.length) skipped("deletes: you didn't point at a delete button (`deletes`), so nobody checked that it asks first")
    for (const d of opts.deletes ?? []) {
      let asked = false
      const onDialog = (box: { dismiss(): Promise<void> }) => {
        asked = true // the browser's own "are you sure?"; the answer is no
        void box.dismiss().catch(() => {})
      }
      page.on('dialog', onDialog)
      const had = await page.locator(DIALOG).count()
      const undos = () => page.getByRole('button', { name: UNDO }).count()
      const undosBefore = await undos()
      await clearSaid()
      await press(d.press)
      await page.waitForTimeout(listen)
      page.off('dialog', onDialog)
      const opened = (await page.locator(DIALOG).count()) > had
      const spoke = (await getSaid()).some((s) => /are you sure|\bundo\b|confirm|press again|can't be undone|\?\s*$/i.test(s.text))
      if (asked || opened || spoke || (await undos()) > undosBefore) report.passed++
      else add('delete-no-confirm', d.name, 'pressed once: no question, and no undo', `"${d.name}" goes through on one press: no "are you sure?", and no way to take it back. ${why('delete-no-confirm')} Fix: ask first, in a real dialog, or offer an Undo button and announce it.`)
      if (opened) {
        await page.keyboard.press('Escape')
        await page.waitForTimeout(350)
      }
      const out = await thrownOut()
      if (out) return refuse(out, `after "${d.name}"`)
    }

    // ── 🪟 where does focus go when a dialog opens and closes? ──
    if (!opts.dialogs?.length) skipped("dialogs: you didn't list any (`dialogs`), so nobody checked where focus goes when one closes")
    for (const d of opts.dialogs ?? []) {
      const had = await page.locator(DIALOG).count()
      await press(d.open)
      await page.waitForTimeout(500)
      if ((await page.locator(DIALOG).count()) <= had) {
        add('focus-lost-on-close', d.name, 'nothing with role="dialog", and no open <dialog>, appeared', `Opening "${d.name}" puts nothing on the page that calls itself a dialog, so a screen reader never says it opened. Fix: use <dialog>, or role="dialog" with aria-modal="true" and a name.`)
        continue
      }
      const wentIn = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"], [role="alertdialog"], dialog'))
      if (!wentIn) add('focus-lost-on-close', d.name, 'focus stayed outside the open dialog', `"${d.name}" opens, but focus stays on the page behind it, so the next Tab lands somewhere covered up. Fix: move focus into the dialog when it opens.`)
      if (d.close) await press(d.close)
      else await page.keyboard.press('Escape')
      await page.waitForTimeout(600)
      if ((await page.locator(DIALOG).count()) > had) {
        add('focus-lost-on-close', d.name, d.close ? 'still open after your close step' : 'still open after Escape', `"${d.name}" is still open after ${d.close ? 'the close step you gave' : 'Escape, which is the way out everybody tries first'}. Fix: close it on Escape.`)
        continue
      }
      const cameBack = await page.evaluate(() => !!document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement)
      if (!cameBack) add('focus-lost-on-close', d.name, 'after closing, focus is on <body>', `Closing "${d.name}" drops focus at the very top of the page. ${why('focus-lost-on-close')} Fix: remember what had focus when it opened, and give it back on close (if that thing is gone, focus the page's heading).`)
      if (wentIn && cameBack) report.passed++
      const out = await thrownOut()
      if (out) return refuse(out, `after closing "${d.name}"`)
    }

    // ── 🚶 moving to another page ──
    if (!opts.pages?.length) skipped("pages: you didn't list anywhere to go (`pages`), so nobody checked that moving between pages says so")
    for (const p of opts.pages ?? []) {
      const titleBefore = await page.title()
      await clearSaid()
      // remember what's here now, to tell a real page load from a redraw, and new things from old
      await page.evaluate(() => void ((window as unknown as { __hedgehogOld?: WeakSet<Element> }).__hedgehogOld = new WeakSet(document.querySelectorAll('*'))))
      await press(p.go)
      const lost = await notReallyHere(page, p.ready, opts)
      if (lost) return refuse(lost, `going to "${p.name}"`)
      await page.waitForTimeout(listen)
      const title = await page.title()
      const after = await page.evaluate(() => {
        const old = (window as unknown as { __hedgehogOld?: WeakSet<Element> }).__hedgehogOld
        const el = document.activeElement
        const onSomething = !!el && el !== document.body
        const isPlace = !!el?.matches('h1, h2, h3, [role="heading"], main, [role="main"], [role="region"], section, article')
        return { freshLoad: !old, focusSaysSo: onSomething && !!old && (isPlace || !old.has(el)) }
      })
      const spoke = (await getSaid()).length > 0
      const newTitle = title.trim() !== '' && title !== titleBefore
      if (spoke || after.focusSaysSo || (after.freshLoad && newTitle)) {
        report.passed++
        continue
      }
      const titleWords = !title.trim() ? 'There is no title at all' : newTitle ? `The title becomes "${title}", but without a real page load that usually isn't read out` : `The title is still "${title}"`
      add('silent-page-change', p.name, `${after.freshLoad ? 'a full page load' : 'the page was redrawn in place'}: no announcement, focus didn't move to the new page, title "${title}"`, `Going to "${p.name}" says nothing. ${titleWords}, and focus doesn't move. ${why('silent-page-change')} Fix: give every page its own title, and move focus to its heading (<h1 tabindex="-1">).`)
    }
  } finally {
    await cdp.detach().catch(() => {})
    try {
      await test.info().attach(`${CHECK}-what-is-heard.txt`, { body: report.heard.join('\n'), contentType: 'text/plain' })
    } catch {
      /* not inside a test; it's on the report */
    }
  }

  return done()
}

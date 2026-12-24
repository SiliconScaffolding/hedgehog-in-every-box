/**
 * 🔊 THE PROOF for screenReaderCheck, in four parts:
 *
 *   1. the broken app  → every planted bug is caught
 *   2. the fixed twin  → nothing is found, and every part really ran
 *   3. ONE bug at a time on the fixed app → that finding, and no other.
 *      This is what shows each check works on its own, and none of them is
 *      only going red because its neighbour did.
 *   4. the login, a spinner, an error, a blank page → REFUSED, never passed
 */
import { expect, test, type Page } from '@playwright/test'
import { CATALOGUE, hedgehog, type ScreenReaderOptions, type ScreenReaderReport } from '../src'

const web = hedgehog({ platforms: ['web-desktop'] })
const ids = (r: ScreenReaderReport) => [...new Set(r.findings.map((f) => f.caseId))].sort()

/** every part of the check, pointed at the reading log */
const everything: ScreenReaderOptions = {
  ready: '#rows',
  readyTimeout: 1500,
  listenFor: 400,
  choices: [{ name: 'How was it?', options: '.mood' }],
  errors: [{ name: 'Saving with no title', cause: '#save', message: /title first/ }],
  saves: [{ name: 'Saving a book', do: async (p) => { await p.locator('#book').fill('Emma'); await p.locator('#save').press('Enter') } }],
  deletes: [{ name: 'Delete The Hobbit', press: '#rows li:first-child .delete' }],
  dialogs: [{ name: 'Help', open: '#help' }],
  pages: [{ name: 'Your year', go: '#stats', ready: 'h1:has-text("Your year")' }],
  throwOnFindings: false,
}

/** the bugs from the audit that live on a page (the login-screen one is about the test, and has its own part below) */
const BUGS = ['mouse-only-card', 'icon-button-no-name', 'delete-no-confirm', 'focus-lost-on-close', 'silent-page-change', 'error-not-announced', 'silent-save', 'said-twice', 'selected-by-colour-only', 'slider-name-lost']

test('🔊 screen reader: PASSES the fixed app, and every part really ran', async ({ page }) => {
  await page.goto('/fixed-screen-reader.html')
  const r = await web.screenReaderCheck(page, everything)
  expect(r.findings).toEqual([])
  expect(r.skipped).toEqual([])
  expect(r.passed).toBe(8) // names, mouse, choices, errors, saves, deletes, dialogs, pages
  expect(r.heard).toContain('button "Delete The Hobbit"')
  expect(r.heard).toContain('slider "Pages read"')
})

test('🔊 screen reader: CATCHES the broken app, and says so in plain words', async ({ page }) => {
  await page.goto('/broken-screen-reader.html')
  const r = await web.screenReaderCheck(page, everything)
  // two toasters can't talk over each other while the save says nothing, so that one is proved on its own below
  expect(ids(r)).toEqual(BUGS.filter((b) => b !== 'said-twice').sort())
  const say = (id: string) => r.findings.filter((f) => f.caseId === id).map((f) => f.human)
  expect(say('icon-button-no-name')).toHaveLength(4)
  expect(say('icon-button-no-name')[1]).toBe(
    'A button near "The Hobbit" says only "button". Its icon is called "trash". It\'s number 2 of 2 side by side that all sound the same. A pencil and a bin are obvious if you can see them; by ear, Edit and Delete are "button, button", and one of them destroys something. Fix: an aria-label that says what it does and to which one, like aria-label="Delete Tuesday\'s entry".',
  )
  expect(say('mouse-only-card')[0]).toMatch(/^"Library books Due back soon" only answers to a mouse: Tab skips it/)
  expect(say('slider-name-lost')[0]).toContain('The name "Pages read" is on a wrapper around it and never reaches the handle')
  expect(say('error-not-announced')[0]).toContain('"Give the book a title first" appears on screen and nothing says it')
  // every message tells you what to do about it
  for (const f of r.findings) expect(f.human, f.caseId).toContain('Fix: ')
})

for (const id of BUGS) {
  test(`🔊 one bug at a time: only ${id}`, async ({ page }) => {
    await page.goto(`/broken-screen-reader.html?only=${id}`)
    const r = await web.screenReaderCheck(page, everything)
    expect(ids(r)).toEqual([id])
  })
}

test.describe('🚪 the guard: a page that never really loaded is REFUSED', () => {
  const cases: [state: string, says: RegExp][] = [
    ['login', /password box on screen, so this looks like the login page/],
    ['pin', /this looks like the login page/],
    ['loading', /still loading/],
    ['error', /looks like an error page/],
    ['blank', /the page is blank/],
  ]
  for (const [state, says] of cases) {
    // the worst case on purpose: `ready` is something these pages DO have, or that's always true
    for (const [how, ready] of [['ready is missing from it', '#rows'], ['ready matches it anyway', state === 'blank' ? async () => true : 'h1']] as const) {
      test(`${state}, when ${how}`, async ({ page }) => {
        await page.goto(`/fixed-screen-reader.html?state=${state}`)
        const r = await web.screenReaderCheck(page, { ready, readyTimeout: 300, throwOnFindings: false })
        expect(ids(r)).toEqual(['scanned-the-login-screen'])
        expect(r.findings[0].human).toMatch(says)
        expect(r.passed).toBe(0)
        // and without asking for the report, the test simply fails
        await expect(web.screenReaderCheck(page, { ready, readyTimeout: 300 })).rejects.toThrow(/I refused to pass this page/)
      })
    }
  }

  test('forgetting to say what the real page shows is refused too', async ({ page }) => {
    await page.goto('/fixed-screen-reader.html')
    const r = await web.screenReaderCheck(page, { throwOnFindings: false } as unknown as ScreenReaderOptions)
    expect(ids(r)).toEqual(['scanned-the-login-screen'])
    expect(r.findings[0].human).toContain("you didn't say what the real page shows")
  })

  test('getting logged out halfway through throws away everything counted so far', async ({ page }) => {
    await page.goto('/fixed-screen-reader.html')
    const kickedOut = async (p: Page) => void (await p.goto('/fixed-screen-reader.html?state=login'))
    const r = await web.screenReaderCheck(page, { ready: '#rows', readyTimeout: 500, listenFor: 200, pages: [{ name: 'Your year', go: kickedOut, ready: 'h1' }], throwOnFindings: false })
    expect(ids(r)).toEqual(['scanned-the-login-screen'])
    expect(r.passed).toBe(0)
  })

  test('a login page you MEAN to check can be checked', async ({ page }) => {
    await page.goto('/fixed-screen-reader.html?state=login')
    const r = await web.screenReaderCheck(page, { ready: 'h1', expectPassword: true })
    expect(r.passed).toBe(2) // names and mouse
  })
})

test('🔊 whatever you don\'t point it at is skipped with a reason, never passed', async ({ page }) => {
  await page.goto('/fixed-screen-reader.html')
  const r = await web.screenReaderCheck(page, { ready: '#rows' })
  expect(r.passed).toBe(2)
  for (const part of ['choices', 'errors', 'saves', 'deletes', 'dialogs', 'pages']) expect(r.skipped.some((s) => s.reason.startsWith(`${part}: `)), part).toBe(true)
})

test('🖱️ mouse-only: honest edges', async ({ page }) => {
  await page.setContent(`
    <h1>Edges</h1>
    <div id="real" style="width:200px">a box somebody listens to</div>
    <div onclick="event.stopPropagation()">just stops clicks going further</div>
    <div onclick="save()"><button>a container listening for its button</button></div>
    <div class="extra" data-mouse-extra-ok onclick="go()">an extra we mean</div>
    <div style="cursor:pointer">looks clickable, does nothing</div>
    <div tabindex="0" onclick="go()">focusable, but Enter does nothing</div>
    <div role="button" tabindex="-1" onclick="go()">calls itself a button, Tab skips it</div>
    <div role="tablist"><div role="tab" tabindex="0" onclick="go()" onkeydown="go()">One</div><div role="tab" tabindex="-1" onclick="go()">Two</div></div>
    <label>choose a photo<input type="file" style="display:none"></label>
    <label>choose another<input type="file" style="position:absolute;opacity:0"></label>
    <details><summary>more</summary><label>folded away <input type="checkbox"></label></details>
    <button><span onclick="go()">inside a real button</span></button>
    <div style="position:fixed;inset:0;pointer-events:none" onclick="close()"></div>
    <script>document.getElementById('real').addEventListener('click', () => alert('hi'))</script>`)
  const r = await web.screenReaderCheck(page, { ready: 'h1', throwOnFindings: false })
  expect(r.findings.map((f) => f.where)).toEqual(['"choose a photo" (label)', '"a box somebody listens to" (div)', '"focusable, but Enter does nothing" (div)', '"calls itself a button, Tab skips it" (div)'])
  expect(r.skipped.some((s) => s.reason.includes('"looks clickable, does nothing"'))).toBe(true)
})

test('👂 the listener: hears into shadow roots, ignores aria-live="off", and knows moving focus counts', async ({ page }) => {
  await page.setContent(`<h1>Ears</h1><button id="a">shadow</button><button id="b">off</button><button id="c">focus</button><div id="off" role="status" aria-live="off"></div><p id="m" tabindex="-1"></p><host-el></host-el>
    <script>
      const root = document.querySelector('host-el').attachShadow({ mode: 'open' }); root.innerHTML = '<p aria-live="polite"></p>'
      a.onclick = () => (root.firstChild.textContent = 'Saved in the shadows')
      b.onclick = () => (off.textContent = 'Saved, whispered to nobody')
      c.onclick = () => { m.textContent = 'Saved, and focus is on the words'; m.focus() }
    </script>`)
  const r = await web.screenReaderCheck(page, {
    ready: 'h1',
    listenFor: 300,
    saves: [{ name: 'shadow', do: '#a' }, { name: 'off', do: '#b' }, { name: 'focus', do: '#c' }],
    throwOnFindings: false,
  })
  expect(r.findings.map((f) => [f.where, f.caseId])).toEqual([['off', 'silent-save']])
})

test('🧭 a React Native profile skips it with a reason: a web check can\'t hear a native screen', async ({ page }) => {
  await page.setContent('<h1>Hi</h1>')
  const r = await hedgehog({ platforms: ['react-native'] }).screenReaderCheck(page, { ready: 'h1' })
  expect(r.passed).toBe(0)
  expect(r.skipped[0].reason).toMatch(/TalkBack or VoiceOver/)
})

test('📚 every bug in the proof is a real incident in the catalogue', () => {
  for (const id of [...BUGS, 'scanned-the-login-screen']) expect(CATALOGUE.find((c) => c.id === id)?.provenance.source, id).toBe('incident')
})

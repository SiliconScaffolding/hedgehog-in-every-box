/*
  🔊 One tiny app (a reading log), used by two pages:

    broken-screen-reader.html   every bug below is ON.  ?only=said-twice turns on just that one.
    fixed-screen-reader.html    every bug is OFF.

  Each bug is one `bug('…')` line, 🐛 on the broken side and ✅ on the fixed side, and each is a
  real thing a screen reader audit found in one of our own apps. The two pages LOOK the same.
  That's the point: you can't see any of these.

  ?state=login|pin|loading|blank|error shows what a test gets when it never reached the real page.
*/
const params = new URLSearchParams(location.search)
const only = params.get('only')
const bug = (id) => (only ? only === id : window.ALL_BUGS === true)
const $ = (sel, root = document) => root.querySelector(sel)
const app = $('#app')

const PENCIL = '<svg class="lucide lucide-pencil" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M2 14l3-1 8-8-2-2-8 8z" fill="currentColor"/></svg>'
const BIN = '<svg class="lucide lucide-trash-2" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M3 4h10l-1 11H4zM6 2h4v1H6z" fill="currentColor"/></svg>'

// ── the announcers: empty regions that are on the page from the start ──
// 🐛 said-twice: the toaster is mounted twice   ✅ once
const toasters = bug('said-twice') ? 2 : 1
for (let i = 0; i < toasters; i++) document.body.insertAdjacentHTML('beforeend', `<div class="toaster" role="status"></div>`)
const say = (text) => document.querySelectorAll('.toaster').forEach((t) => (t.textContent = text))

// ── dialogs: one helper, so the fix is in one place ──
function openDialog(title, body, buttons) {
  const opener = document.activeElement
  const d = document.createElement('div')
  d.className = 'scrim'
  d.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${title}" tabindex="-1"><h2>${title}</h2><p>${body}</p></div>`
  const close = () => {
    d.remove()
    // 🐛 focus-lost-on-close: nobody remembers where the person was   ✅ give focus back
    if (!bug('focus-lost-on-close')) (opener?.isConnected ? opener : $('h1'))?.focus()
  }
  for (const [name, then] of buttons) {
    const b = document.createElement('button')
    b.textContent = name
    b.onclick = () => (close(), then?.())
    $('.sheet', d).append(b)
  }
  d.addEventListener('keydown', (e) => e.key === 'Escape' && close())
  document.body.append(d)
  $('.sheet', d).focus()
}

// ── the pages ──
function goTo(name, draw) {
  draw()
  if (bug('silent-page-change')) return // 🐛 same title, focus left behind on nothing
  document.title = `${name} · Reading log` // ✅ the page says its name…
  $('h1').focus() // ✅ …and focus moves to it
}

function home() {
  // 🐛 mouse-only-card: a box with a click handler   ✅ a real button inside, carrying the title
  const card = (title, text) =>
    bug('mouse-only-card')
      ? `<div class="card" data-open="${title}"><h2>${title}</h2><p>${text}</p></div>`
      : `<div class="card" data-open="${title}"><h2><button class="plain">${title}</button></h2><p>${text}</p></div>`
  // 🐛 icon-button-no-name: two pictures   ✅ words that say what, and which one
  const row = (book) => {
    const label = (verb) => (bug('icon-button-no-name') ? '' : ` aria-label="${verb} ${book}"`)
    return `<li><span>${book}</span> <button class="edit"${label('Edit')}>${PENCIL}</button><button class="delete"${label('Delete')}>${BIN}</button></li>`
  }
  // 🐛 selected-by-colour-only: a class and nothing else   ✅ aria-pressed too
  const mood = (m, on) => `<button class="mood${on ? ' on' : ''}"${bug('selected-by-colour-only') ? '' : ` aria-pressed="${on}"`}>${m}</button>`
  // 🐛 slider-name-lost: the name stops at the wrapper   ✅ it's on the handle, which is what gets focus
  const lost = bug('slider-name-lost')
  app.innerHTML = `
    <main>
      <h1 tabindex="-1">Reading log</h1>
      <div class="cards">${card('Library books', 'Due back soon')}${card('Wish list', 'For later')}</div>
      <h2>This week</h2>
      <ul id="rows">${row('The Hobbit')}${row('Middlemarch')}</ul>
      <h2>How was it?</h2>
      <div id="moods" role="group" aria-label="How was it?">${mood('Lovely', true)}${mood('Fine', false)}${mood('Not for me', false)}</div>
      <div class="slider"${lost ? ' aria-label="Pages read"' : ''}><div class="thumb" role="slider" tabindex="0"${lost ? '' : ' aria-label="Pages read"'} aria-valuemin="0" aria-valuemax="50" aria-valuenow="5"></div></div>
      <form novalidate><label for="book">Book title</label> <input id="book"> <button id="save">Save</button><p id="err"></p></form>
      <button id="help">Help</button>
      <button id="stats">See the year</button>
    </main>`

  for (const c of document.querySelectorAll('.card')) c.addEventListener('click', () => say(`${c.dataset.open} opened`))
  $('#moods').onclick = (e) => {
    const picked = e.target.closest('button')
    if (!picked) return
    for (const b of document.querySelectorAll('.mood')) {
      b.classList.toggle('on', b === picked)
      if (!bug('selected-by-colour-only')) b.setAttribute('aria-pressed', String(b === picked))
    }
  }
  $('.thumb').onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
    if (step) e.target.setAttribute('aria-valuenow', String(Number(e.target.getAttribute('aria-valuenow')) + step))
  }
  $('#rows').onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const li = b.closest('li')
    const book = $('span', li).textContent
    if (b.className === 'edit') return openDialog(`Edit ${book}`, 'Change the title or the pages.', [['Done']])
    const gone = () => (li.remove(), say(`${book} deleted`))
    if (bug('delete-no-confirm')) return gone() // 🐛 one press and it's gone
    openDialog(`Delete ${book}?`, "This can't be undone.", [['Keep it'], ['Delete it', gone]]) // ✅ asks
  }
  $('form').onsubmit = (e) => {
    e.preventDefault()
    const err = $('#err')
    err.textContent = ''
    if (!$('#book').value.trim()) {
      if (!bug('error-not-announced')) err.setAttribute('role', 'alert') // ✅ spoken as it appears
      err.textContent = 'Give the book a title first' // 🐛 on its own, this is silent
      return
    }
    $('#book').value = ''
    if (!bug('silent-save')) say('Saved to your log') // ✅ said out loud   🐛 the box empties, and that's all
  }
  $('#help').onclick = () => openDialog('Help', 'Write down what you read.', [['Close']])
  $('#stats').onclick = () => goTo('Your year', year)
}

function year() {
  app.innerHTML = `<main><h1 tabindex="-1">Your year</h1><p>Twelve books so far.</p><button id="back">Back to the log</button></main>`
  $('#back').onclick = () => goTo('Reading log', home)
}

// ── what a test meets when it never got to the real page ──
const states = {
  login: '<main><h1>Reading log</h1><label>Password <input type="password"></label><button>Go</button></main>',
  pin: '<main><h1>Reading log</h1><p>Enter your PIN</p><button>1</button><button>2</button><button>3</button></main>',
  loading: '<main><h1>Reading log</h1><p>Loading…</p></main>',
  blank: '',
  error: '<main><h1>Reading log</h1><p>404: page not found</p></main>',
}
const state = params.get('state')
if (state) app.innerHTML = states[state]
else home()

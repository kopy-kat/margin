(() => {
  if (globalThis.__marginLoaded) return
  globalThis.__marginLoaded = true

  const STYLE = `
:host { all: initial; --ink: #111; --soft: #777; --faint: #bbb; --rule: #ececec; --twist: #c8322a }
* { box-sizing: border-box; margin: 0; font: 400 15px/1.6 margin-inter, system-ui, sans-serif; color: var(--ink);
  font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased }
[hidden] { display: none !important }
.layer { position: fixed; inset: 0; cursor: crosshair; z-index: 1 }
.pin { position: absolute; width: 20px; height: 20px; border-radius: 50%; background: var(--twist); color: #fff;
  font-size: 11px; font-weight: 500; line-height: 20px; text-align: center; cursor: pointer; z-index: 2;
  box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(0,0,0,.18) }
.pin.done { background: #fff; color: var(--soft); box-shadow: 0 0 0 1px var(--faint), 0 2px 6px rgba(0,0,0,.08) }
.pop, .bar { background: #fff; border-radius: 12px; z-index: 3; animation: in .15s ease-out;
  box-shadow: 0 0 0 1px rgba(0,0,0,.06), 0 8px 28px rgba(0,0,0,.10) }
.pop { position: absolute; width: 320px; padding: 14px 16px 12px }
.bar { position: fixed; right: 16px; bottom: 16px; padding: 8px 8px 8px 16px; display: flex; gap: 14px; align-items: center }
.ctx { color: var(--soft); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 6px }
textarea { display: block; width: 100%; min-height: 26px; max-height: 240px; border: 0; outline: none;
  resize: none; padding: 0; background: transparent; overflow-y: auto }
textarea::placeholder { color: var(--faint) }
.reply { color: var(--soft); margin-top: 8px }
.row { display: flex; gap: 14px; align-items: center; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--rule) }
.msg { margin-right: auto; color: var(--faint); font-size: 13px }
.msg.err { color: var(--twist) }
button { all: unset; font: inherit; font-size: 14px; color: var(--soft); cursor: pointer; border-radius: 8px; transition: background .15s, color .15s }
button:hover { color: var(--ink) }
button.primary { color: #fff; background: var(--ink); font-weight: 500; padding: 4px 12px }
button.primary:hover { background: #333 }
.bar button { padding: 4px 12px; background: #f4f4f4; color: var(--ink) }
.bar button:hover { background: #ececec }
@keyframes in { from { opacity: 0 } }
@media (prefers-reduced-motion: reduce) { .pop, .bar { animation: none } button { transition: none } }
`

  for (const weight of ['400', '500']) {
    fetch(chrome.runtime.getURL(`fonts/inter-${weight}.woff2`))
      .then((r) => r.arrayBuffer())
      .then((buf) => new FontFace('margin-inter', buf, { weight }).load())
      .then((face) => document.fonts.add(face))
      .catch(() => {})
  }

  const MARKS = new CSSStyleSheet()
  MARKS.replaceSync(`::highlight(margin-pick) { background-color: rgba(200, 50, 42, .14) }
::highlight(margin-del) { color: #777; text-decoration-line: line-through; text-decoration-color: #c8322a }`)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, MARKS]
  const deleted = new Highlight()
  CSS.highlights.set('margin-del', deleted)
  let inserted = []

  const pageUrl = () => location.href.split('#')[0]
  const ask = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ error: e.message }))
  const trusted = (fn) => (e) => e.isTrusted && fn(e)

  const host = document.createElement('div')
  host.dataset.margin = ''
  host.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647'
  document.documentElement.appendChild(host)
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>${STYLE}</style><div class="layer" hidden></div><div class="pins" hidden></div>
<div class="bar" hidden><span>Commenting</span><span class="msg"></span><button data-a="done">Done</button></div>`
  const layer = root.querySelector('.layer')
  const pins = root.querySelector('.pins')
  const bar = root.querySelector('.bar')
  const barMsg = bar.querySelector('.msg')

  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'keydown', 'keyup', 'keypress', 'input']) {
    root.addEventListener(type, (e) => e.stopPropagation())
  }

  let commenting = false
  let pop = null

  function closePop() {
    CSS.highlights.delete('margin-pick')
    pop?.remove()
    pop = null
  }

  function setCommenting(on) {
    commenting = on
    layer.hidden = !on
    pins.hidden = !on
    bar.hidden = !on
    if (on) refresh()
    else {
      closePop()
      clearMarks()
    }
  }

  function selectorOf(el) {
    const parts = []
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(el.id)}`)
        break
      }
      let i = 1
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) i++
      parts.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${i})`)
      el = el.parentElement
    }
    return parts.join(' > ')
  }

  function textAt(x, y) {
    const r = document.caretRangeFromPoint?.(x, y)
    const node = r?.startContainer
    if (!node || node.nodeType !== Node.TEXT_NODE) return ''
    const probe = document.createRange()
    probe.selectNodeContents(node)
    if (![...probe.getClientRects()].some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) return ''
    const start = Math.max(0, r.startOffset - 200)
    return node.textContent.slice(start, start + 400).replace(/\s+/g, ' ').trim()
  }

  function caretAt(x, y) {
    layer.style.pointerEvents = 'none'
    const r = document.caretRangeFromPoint?.(x, y)
    layer.style.pointerEvents = ''
    return r
  }

  function pickRange(x0, y0, x1, y1) {
    const a = caretAt(x0, y0)
    const b = caretAt(x1, y1)
    if (!a || !b) return null
    const [s, e] = a.compareBoundaryPoints(Range.START_TO_START, b) <= 0 ? [a, b] : [b, a]
    const r = document.createRange()
    r.setStart(s.startContainer, s.startOffset)
    r.setEnd(e.startContainer, e.startOffset)
    return r.toString().trim() ? r : null
  }

  function findRange(text, x, y) {
    if (!text || !document.body) return null
    const nodes = []
    const starts = []
    let all = ''
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest('[data-margin-ins], script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    })
    for (let n; (n = walk.nextNode()); ) {
      starts.push(all.length)
      nodes.push(n)
      all += n.data
    }
    const at = (i) => {
      let k = starts.length - 1
      while (starts[k] > i) k--
      return [nodes[k], i - starts[k]]
    }
    let best = null
    let bestD = Infinity
    for (let i = all.indexOf(text); i >= 0; i = all.indexOf(text, i + 1)) {
      const [sn, so] = at(i)
      const [en, eo] = at(i + text.length - 1)
      const r = document.createRange()
      r.setStart(sn, so)
      r.setEnd(en, eo + 1)
      const b = r.getBoundingClientRect()
      const d = Math.hypot(b.right + scrollX - x, b.bottom + scrollY - y)
      if (d < bestD) [best, bestD] = [r, d]
    }
    return best
  }

  function markSuggestion(n) {
    const r = findRange(n.quote, n.x, n.y)
    if (!r) return
    deleted.add(r)
    if (!n.replacement) return
    const span = document.createElement('span')
    span.dataset.marginIns = ''
    span.style.cssText = 'all:unset;color:#c8322a;text-decoration:underline;text-decoration-color:#c8322a'
    span.textContent = n.replacement
    const node = r.endContainer
    const tail = r.endOffset < node.length ? node.splitText(r.endOffset) : null
    node.after(span)
    inserted.push({ span, node, tail })
  }

  function clearMarks() {
    deleted.clear()
    for (const { span, node, tail } of inserted.reverse()) {
      span.remove()
      if (tail) {
        node.appendData(tail.data)
        tail.remove()
      }
    }
    inserted = []
  }

  const describe = (el) => (el ? el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') : '')

  function popAt(x, y, html) {
    closePop()
    pop = document.createElement('div')
    pop.className = 'pop'
    pop.innerHTML = html
    pop.style.left = `${Math.max(scrollX + 8, Math.min(x - 16, scrollX + innerWidth - 328))}px`
    pop.style.top = `${y + 16}px`
    root.appendChild(pop)
    if (pop.getBoundingClientRect().bottom > innerHeight - 8) pop.style.top = `${y - 16 - pop.offsetHeight}px`
    return pop
  }

  function openEditor(note, context, suggesting = false) {
    const p = popAt(note.x, note.y, `<div class="ctx"></div><textarea rows="1" placeholder="${suggesting ? 'Replacement text' : 'Note for Claude'}"></textarea>
<div class="row"><span class="msg">⌘↵ to save</span><button data-a="cancel">Cancel</button><button data-a="save" class="primary">Save</button></div>`)
    p.querySelector('.ctx').textContent = context
    const ta = p.querySelector('textarea')
    const msg = p.querySelector('.msg')
    const grow = () => {
      ta.style.height = 'auto'
      ta.style.height = `${ta.scrollHeight}px`
    }
    const save = async () => {
      const value = ta.value.trim()
      if (!suggesting && !value) return
      msg.textContent = 'Saving'
      const r = await ask({ type: 'add', ...note, ...(suggesting ? { replacement: value, comment: '' } : { comment: value }) })
      if (r?.error) {
        msg.className = 'msg err'
        msg.textContent = `Not saved: ${r.error}`
        return
      }
      closePop()
      refresh()
    }
    p.addEventListener('click', trusted((e) => {
      if (e.target.dataset.a === 'cancel') closePop()
      if (e.target.dataset.a === 'save') save()
    }))
    ta.addEventListener('input', grow)
    ta.addEventListener('keydown', trusted((e) => {
      if (e.key === 'Escape') closePop()
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
    }))
    setTimeout(() => {
      grow()
      ta.focus()
    }, 0)
  }

  function showNote(n) {
    const p = popAt(n.x, n.y, `<div class="c"></div><div class="reply"></div>
<div class="row"><span class="msg"></span><button data-a="delete">Delete</button><button data-a="close" class="primary">Close</button></div>`)
    p.querySelector('.c').textContent = n.replacement === undefined ? n.comment : `“${n.quote.replace(/\s+/g, ' ').trim()}” → “${n.replacement}”`
    p.querySelector('.reply').textContent = n.reply ? `Claude: ${n.reply}` : ''
    p.querySelector('.msg').textContent = n.status === 'resolved' ? 'Resolved' : 'Open'
    p.addEventListener('click', trusted(async (e) => {
      if (e.target.dataset.a === 'close') closePop()
      if (e.target.dataset.a === 'delete') {
        await ask({ type: 'delete', id: n.id })
        closePop()
        refresh()
      }
    }))
  }

  async function refresh() {
    const r = await ask({ type: 'list', url: pageUrl() })
    if (!commenting) return
    clearMarks()
    barMsg.className = r?.error ? 'msg err' : 'msg'
    barMsg.textContent = r?.error || 'Esc to stop'
    pins.replaceChildren()
    ;(r?.notes || []).forEach((n, i) => {
      const p = document.createElement('div')
      p.className = n.status === 'resolved' ? 'pin done' : 'pin'
      p.textContent = String(i + 1)
      p.style.left = `${n.x - 10}px`
      p.style.top = `${n.y - 10}px`
      p.addEventListener('click', trusted(() => showNote(n)))
      pins.appendChild(p)
      if (n.status === 'open' && n.replacement !== undefined) markSuggestion(n)
    })
  }

  let down = null
  let flow = 0
  layer.addEventListener('pointerdown', trusted((e) => {
    down = e.button === 0 && !pop ? { x: e.clientX, y: e.clientY } : null
  }))
  layer.addEventListener('pointermove', trusted((e) => {
    if (!down || !(e.buttons & 1)) return
    const r = pickRange(down.x, down.y, e.clientX, e.clientY)
    if (r) CSS.highlights.set('margin-pick', new Highlight(r))
    else CSS.highlights.delete('margin-pick')
  }))

  function wordRange(x, y) {
    const c = caretAt(x, y)
    const node = c?.startContainer
    if (node?.nodeType !== Node.TEXT_NODE) return null
    const word = /[\p{L}\p{N}'’_-]/u
    let a = c.startOffset
    let b = c.startOffset
    while (a > 0 && word.test(node.data[a - 1])) a--
    while (b < node.length && word.test(node.data[b])) b++
    if (a === b) return null
    const r = document.createRange()
    r.setStart(node, a)
    r.setEnd(node, b)
    return r
  }

  async function start(x, y, picked) {
    const my = ++flow
    closePop()
    if (picked) CSS.highlights.set('margin-pick', new Highlight(picked))
    layer.style.pointerEvents = 'none'
    const target = document.elementFromPoint(x, y)
    const quote = textAt(x, y) || target?.getAttribute('alt') || target?.getAttribute('aria-label') || ''
    layer.style.pointerEvents = ''
    const shot = await ask({ type: 'shot', x, y, dpr: devicePixelRatio })
    if (my !== flow) return
    const note = { url: pageUrl(), x: x + scrollX, y: y + scrollY, selector: target ? selectorOf(target) : '', shot: shot?.data || '' }
    if (picked) openEditor({ ...note, quote: picked.toString() }, `Replace “${picked.toString().replace(/\s+/g, ' ').trim()}”`, true)
    else openEditor({ ...note, quote: quote.slice(0, 400) }, quote ? `“${quote}”` : describe(target))
  }

  layer.addEventListener('click', trusted((e) => {
    if (e.detail > 1) return
    if (pop) return closePop()
    const picked = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 ? pickRange(down.x, down.y, e.clientX, e.clientY) : null
    down = null
    start(e.clientX, e.clientY, picked)
  }))

  layer.addEventListener('dblclick', trusted((e) => {
    const word = wordRange(e.clientX, e.clientY)
    if (word) start(e.clientX, e.clientY, word)
  }))

  bar.addEventListener('click', trusted((e) => e.target.dataset.a === 'done' && setCommenting(false)))

  addEventListener('keydown', trusted((e) => {
    if (e.key !== 'Escape' || !commenting) return
    if (pop) closePop()
    else setCommenting(false)
  }), { capture: true })

  addEventListener('focus', () => commenting && refresh())
  document.addEventListener('visibilitychange', () => commenting && document.visibilityState === 'visible' && refresh())

  chrome.runtime.onMessage.addListener((m) => m?.type === 'toggle' && setCommenting(!commenting))
})()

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

  const pageUrl = () => location.href.split('#')[0]
  const ask = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ error: e.message }))
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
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
    pop?.remove()
    pop = null
  }

  function setCommenting(on) {
    commenting = on
    layer.hidden = !on
    pins.hidden = !on
    bar.hidden = !on
    if (on) refresh()
    else closePop()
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

  function openEditor(note, context) {
    const p = popAt(note.x, note.y, `<div class="ctx"></div><textarea rows="1" placeholder="Note for Claude"></textarea>
<div class="row"><span class="msg">⌘↵ to save</span><button data-a="cancel">Cancel</button><button data-a="save" class="primary">Save</button></div>`)
    p.querySelector('.ctx').textContent = context
    const ta = p.querySelector('textarea')
    const msg = p.querySelector('.msg')
    const save = async () => {
      const comment = ta.value.trim()
      if (!comment) return
      msg.textContent = 'Saving'
      const r = await ask({ type: 'add', ...note, comment })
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
    ta.addEventListener('input', () => {
      ta.style.height = 'auto'
      ta.style.height = `${ta.scrollHeight}px`
    })
    ta.addEventListener('keydown', trusted((e) => {
      if (e.key === 'Escape') closePop()
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
    }))
    setTimeout(() => ta.focus(), 0)
  }

  function showNote(n) {
    const p = popAt(n.x, n.y, `<div class="c"></div><div class="reply"></div>
<div class="row"><span class="msg"></span><button data-a="delete">Delete</button><button data-a="close" class="primary">Close</button></div>`)
    p.querySelector('.c').textContent = n.comment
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
    })
  }

  let capturing = false
  layer.addEventListener('click', trusted(async (e) => {
    if (capturing) return
    if (pop) return closePop()
    const x = e.clientX
    const y = e.clientY
    layer.style.pointerEvents = 'none'
    const target = document.elementFromPoint(x, y)
    const quote = textAt(x, y) || target?.getAttribute('alt') || target?.getAttribute('aria-label') || ''
    layer.style.pointerEvents = ''
    capturing = true
    pins.style.visibility = bar.style.visibility = 'hidden'
    await frames()
    const shot = await ask({ type: 'shot', x, y, dpr: devicePixelRatio })
    pins.style.visibility = bar.style.visibility = ''
    capturing = false
    openEditor(
      { url: pageUrl(), x: x + scrollX, y: y + scrollY, selector: target ? selectorOf(target) : '', quote: quote.slice(0, 400), shot: shot?.data || '' },
      quote ? `“${quote}”` : describe(target),
    )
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

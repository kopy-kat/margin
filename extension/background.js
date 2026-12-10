const HOST = 'dev.margin.host'
const CROP = { w: 600, h: 400 }

async function inject(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
    return true
  } catch {
    return false
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!(await inject(tab.id))) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' })
    return
  }
  await chrome.tabs.sendMessage(tab.id, { type: 'toggle' })
})

async function shot(windowId, { x, y, dpr }) {
  const png = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
  const img = await createImageBitmap(await (await fetch(png)).blob())
  const w = Math.min(CROP.w * dpr, img.width)
  const h = Math.min(CROP.h * dpr, img.height)
  const sx = Math.max(0, Math.min(x * dpr - w / 2, img.width - w))
  const sy = Math.max(0, Math.min(y * dpr - h / 2, img.height - h))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h)
  ctx.strokeStyle = '#c8322a'
  ctx.lineWidth = 3 * dpr
  ctx.beginPath()
  ctx.arc(x * dpr - sx, y * dpr - sy, 14 * dpr, 0, Math.PI * 2)
  ctx.stroke()
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!sender.tab) return false
  const work =
    msg.type === 'shot'
      ? shot(sender.tab.windowId, msg).then((data) => ({ data }))
      : ['add', 'list', 'delete'].includes(msg.type)
        ? chrome.runtime.sendNativeMessage(HOST, msg)
        : Promise.resolve({ error: 'unknown message' })
  work.then(reply, (e) => reply({ error: e.message }))
  return true
})

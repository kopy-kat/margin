import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const MARGIN = new URL('../margin.mjs', import.meta.url).pathname
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

function native(dir, msg) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [MARGIN, 'chrome-extension://test/'], { env: { ...process.env, MARGIN_DIR: dir } })
    const out = []
    p.stdout.on('data', (c) => out.push(c))
    p.on('error', reject)
    p.on('close', () => {
      const buf = Buffer.concat(out)
      assert.equal(buf.readUInt32LE(0), buf.length - 4)
      resolve(JSON.parse(buf.subarray(4).toString('utf8')))
    })
    const body = Buffer.from(JSON.stringify(msg))
    const head = Buffer.alloc(4)
    head.writeUInt32LE(body.length)
    p.stdin.write(Buffer.concat([head, body]))
  })
}

test('native host: add then list over length-prefixed JSON', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'margin-'))
  const url = 'file:///x/page.html'
  const { id } = await native(dir, { type: 'add', url, x: 10, y: 20, selector: 'h1', quote: 'Hi', comment: 'Bigger', shot: PNG })
  assert.match(id, /^[0-9a-f-]{36}$/)
  const { notes } = await native(dir, { type: 'list', url })
  assert.deepEqual(notes, [{ id, x: 10, y: 20, quote: 'Hi', comment: 'Bigger', status: 'open' }])
})

test('native host: a suggested edit lists its quote and replacement', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'margin-'))
  const url = 'file:///x/page.html'
  const { id } = await native(dir, { type: 'add', url, x: 1, y: 2, selector: 'p', quote: 'old words', replacement: 'new words', comment: '' })
  const { notes } = await native(dir, { type: 'list', url })
  assert.deepEqual(notes, [{ id, x: 1, y: 2, quote: 'old words', comment: '', replacement: 'new words', status: 'open' }])
})

test('mcp: list_feedback scope, get_screenshot, resolve, claim', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'margin-'))
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'proj-')))
  const fileUrl = pathToFileURL(join(project, 'index.html')).href
  const { id } = await native(dir, { type: 'add', url: fileUrl, x: 1, y: 2, selector: 'p', quote: 'q', comment: 'in scope', shot: PNG })
  await native(dir, { type: 'add', url: 'http://localhost:9999/', x: 1, y: 2, selector: 'p', quote: '', comment: 'elsewhere' })
  await native(dir, { type: 'add', url: pathToFileURL(project + '2/index.html').href, x: 1, y: 2, selector: 'p', quote: '', comment: 'sibling dir' })

  const client = new Client({ name: 'test', version: '0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [MARGIN, 'mcp'], cwd: project, env: { ...process.env, MARGIN_DIR: dir } }))
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name).sort()
    assert.deepEqual(tools, ['claim', 'get_screenshot', 'list_feedback', 'resolve'])

    const list = await client.callTool({ name: 'list_feedback', arguments: {} })
    assert.equal(list.content[0].type, 'text')
    assert.match(list.content[0].text, /in scope/)
    assert.doesNotMatch(list.content[0].text, /Comment: (elsewhere|sibling dir)/)
    assert.match(list.content[0].text, /2 open note\(s\) outside/)

    const shot = await client.callTool({ name: 'get_screenshot', arguments: { id } })
    assert.deepEqual(shot.content, [{ type: 'image', data: PNG, mimeType: 'image/png' }])

    await native(dir, { type: 'add', url: fileUrl, x: 1, y: 2, selector: 'p', quote: 'Old  title', replacement: 'New title', comment: '' })
    assert.match((await client.callTool({ name: 'list_feedback', arguments: {} })).content[0].text, /Suggested edit, replace <page_content>Old title<\/page_content>\nwith: New title/)

    await client.callTool({ name: 'claim', arguments: { url_prefix: 'http://localhost:9999/' } })
    assert.match((await client.callTool({ name: 'list_feedback', arguments: {} })).content[0].text, /Comment: elsewhere/)

    await client.callTool({ name: 'resolve', arguments: { id, reply: 'done' } })
    const { notes } = await native(dir, { type: 'list', url: fileUrl })
    assert.equal(notes[0].status, 'resolved')
    assert.equal(notes[0].reply, 'done')
  } finally {
    await client.close()
  }
})

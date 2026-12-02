import { request as httpRequest } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configText, configWriter, ownersOverride, parseBoard, parseConfig, updateConfigText } from '../node/config'
import { DEFAULT_LAYOUT, type Layout } from '../src/model'
import { serve } from '../node/serve'
import { DemoEngine } from '../src/demo/engine'
import { resolveInside } from '../electron/protocol'

describe('the configuration file', () => {
  it('keeps what is well formed and drops the rest', () => {
    const config = parseConfig('owners:\n  - js2264\n  - "bad owner!"\ninclude:\n  - https://github.com/Bioconductor/Contributions\n  - nonsense\nexclude: oops\n')
    expect(config).toEqual({ owners: ['js2264'], include: ['Bioconductor/Contributions'], exclude: [], webhooks: 0 })
    expect(parseConfig(':::not yaml')).toEqual({ owners: [], include: [], exclude: [], webhooks: 0 })
  })

  it('writes what it reads back', () => {
    const config = { owners: ['js2264', 'koszullab'], include: ['open2c/cooler'], exclude: [], webhooks: 6 }
    expect(parseConfig(configText(config))).toEqual(config)
  })

  it('keeps the folder for working clones when it is a full path or one under ~, and only once asked for', () => {
    expect(parseConfig('clones: ~/Code/ght\n').clones).toBe('~/Code/ght')
    expect(parseConfig('clones: /Users/js/ght\n').clones).toBe('/Users/js/ght')
    expect(parseConfig('clones: relative/ght\n').clones).toBeUndefined()
    expect(parseConfig('clones: [1, 2]\n').clones).toBeUndefined()
    const config = { owners: ['js2264'], include: [], exclude: [], webhooks: 0, clones: '~/Code/ght' }
    expect(parseConfig(configText(config))).toEqual(config)
    // Written in place, with a comment kept; and taken out again when emptied.
    const before = '# mine\nowners: [js2264]\n'
    const set = updateConfigText(before, config, DEFAULT_LAYOUT)
    expect(set).toContain('# mine')
    expect(set).toContain('clones: ~/Code/ght')
    expect(updateConfigText(set, { ...config, clones: undefined }, DEFAULT_LAYOUT)).not.toContain('clones')
    expect(updateConfigText(before, { owners: ['js2264'], include: [], exclude: [], webhooks: 0 }, DEFAULT_LAYOUT)).not.toContain('clones')
  })

  it('forwards the webhooks of as many repositories as it says, within what ght allows', () => {
    expect(parseConfig('webhooks: 8\n').webhooks).toBe(8)
    expect(parseConfig('webhooks: 400\n').webhooks).toBe(20)
    expect(parseConfig('webhooks: -3\n').webhooks).toBe(0)
    expect(parseConfig('webhooks: lots\n').webhooks).toBe(0)
    expect(parseConfig('webhooks: 2.5\n').webhooks).toBe(0)
    // A file that never mentioned it is left without it until it is asked for.
    const before = 'owners: [js2264]\n'
    expect(updateConfigText(before, { owners: ['js2264'], include: [], exclude: [], webhooks: 0 }, DEFAULT_LAYOUT)).not.toContain('webhooks')
    expect(parseConfig(updateConfigText(before, { owners: ['js2264'], include: [], exclude: [], webhooks: 5 }, DEFAULT_LAYOUT)).webhooks).toBe(5)
    expect(parseConfig(updateConfigText('webhooks: 5\n', { owners: ['js2264'], include: [], exclude: [], webhooks: 0 }, DEFAULT_LAYOUT)).webhooks).toBe(0)
  })

  it('keeps the board beside the owners, and reads back what it writes', () => {
    const config = { owners: ['js2264'], include: [], exclude: [], webhooks: 0 }
    const layout: Layout = { ...DEFAULT_LAYOUT, order: ['meta:HiCverse', 'koszullab/metaTOR'], hidden: ['js2264/old'], metarepos: [{ name: 'HiCverse', repos: ['js2264/HiContacts', 'js2264/HiCool'], folded: true }], idleMonths: 3, maskedBranches: ['gh-pages', 'RELEASE_*'], maskBotBranches: false, branches: { 'js2264/HiContacts': { shown: ['RELEASE_3_22'], hidden: ['js/old'] } } }
    const text = configText(config, layout)
    expect(parseConfig(text)).toEqual(config)
    expect(parseBoard(text)).toEqual(layout)
    expect(parseBoard('board:\n  order: [nope nope]\n  idleMonths: -1\n')).toEqual(DEFAULT_LAYOUT)
  })

  it('changes its own keys in place, and keeps a person’s comments and keys', () => {
    const before = '# mine: keep this\nowners:\n  - js2264 # me\n\ntheme: dark\n'
    const layout: Layout = { ...DEFAULT_LAYOUT, order: ['js2264/ght'] }
    const after = updateConfigText(before, { owners: ['js2264', 'koszullab'], include: [], exclude: [] }, layout)
    expect(after).toContain('# mine: keep this')
    expect(after).toContain('theme: dark')
    expect(parseConfig(after).owners).toEqual(['js2264', 'koszullab'])
    expect(parseBoard(after).order).toEqual(['js2264/ght'])
    // A file that is not a map is written afresh.
    expect(parseBoard(updateConfigText(':::', { owners: [], include: [], exclude: [] }, layout)).order).toEqual(['js2264/ght'])
  })

  it('writes the last of a burst once, whole', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ght-config-'))
    const path = join(dir, 'config.yml')
    await writeFile(path, '# hand written\nowners: [js2264]\n')
    const write = configWriter(path, 10)
    for (const months of [1, 2, 3]) write({ owners: ['js2264'], include: [], exclude: [] }, { ...DEFAULT_LAYOUT, idleMonths: months })
    await new Promise((resolve) => setTimeout(resolve, 200))
    const text = await readFile(path, 'utf8')
    expect(parseBoard(text).idleMonths).toBe(3)
    expect(text).toContain('# hand written')
    await rm(dir, { recursive: true, force: true })
  })

  it('takes owners from the command line', () => {
    expect(ownersOverride(['serve', '--owner', 'js2264', '--owner', 'koszullab'])).toEqual(['js2264', 'koszullab'])
  })
})

describe('the desktop window’s scheme', () => {
  it('serves files under its root and nothing above it', () => {
    expect(resolveInside('/app/renderer', '/index.html')).toBe('/app/renderer/index.html')
    expect(resolveInside('/app/renderer', '/../main/main.cjs')).toBeNull()
    expect(resolveInside('/app/renderer', '/%2e%2e/secret')).toBeNull()
  })
})

describe('ght serve', () => {
  let close: (() => void) | null = null
  afterEach(() => {
    close?.()
    close = null
  })

  it('answers its own host, refuses another, and needs JSON to be told anything', async () => {
    const engine = new DemoEngine({ still: true })
    const port = 7600 + Math.floor(Math.random() * 300)
    const server = await serve({ engine, root: '/nonexistent', port })
    close = server.close
    const snapshot = await fetch(`http://127.0.0.1:${port}/api/snapshot`).then((response) => response.json())
    expect(snapshot.repos.length).toBeGreaterThan(10)
    // fetch drops a Host it is given (a forbidden header), so the rebound name
    // is sent the way a browser behind a rebound DNS name would send it.
    const rebound = await new Promise<number>((resolve, reject) => {
      const request = httpRequest({ host: '127.0.0.1', port, path: '/api/snapshot', headers: { host: `evil.example:${port}` } }, (response) => {
        response.resume()
        resolve(response.statusCode ?? 0)
      })
      request.on('error', reject)
      request.end()
    })
    expect(rebound).toBe(421)
    const form = await fetch(`http://127.0.0.1:${port}/api/refresh`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'key=a/b' })
    expect(form.status).toBe(415)
    const json = await fetch(`http://127.0.0.1:${port}/api/focus`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'js2264/ght' }) })
    expect(json.status).toBe(204)
    expect(json.headers.get('access-control-allow-origin')).toBeNull()
    const layout = { ...DEFAULT_LAYOUT, order: ['koszullab/metaTOR'], idleMonths: 2 }
    const configured = await fetch(`http://127.0.0.1:${port}/api/configure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ layout }) })
    expect(configured.status).toBe(204)
    expect(engine.snapshot().layout).toEqual(layout)
    const notAnObject = await fetch(`http://127.0.0.1:${port}/api/configure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[1, 2]' })
    expect(notAnObject.status).toBe(400)
    // An action is answered with what happened, and only when it says it is JSON.
    const acted = await fetch(`http://127.0.0.1:${port}/api/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'mark-all-read' }) })
    expect(acted.status).toBe(200)
    expect(await acted.json()).toMatchObject({ ok: true })
    expect(engine.snapshot().inbox.notices).toEqual([])
    const formAct = await fetch(`http://127.0.0.1:${port}/api/act`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"kind":"mark-all-read"}' })
    expect(formAct.status).toBe(415)
  })
})

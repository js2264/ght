import { request as httpRequest } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { configText, ownersOverride, parseConfig } from '../node/config'
import { serve } from '../node/serve'
import { DemoEngine } from '../src/demo/engine'
import { resolveInside } from '../electron/protocol'

describe('the configuration file', () => {
  it('keeps what is well formed and drops the rest', () => {
    const config = parseConfig('owners:\n  - js2264\n  - "bad owner!"\ninclude:\n  - https://github.com/Bioconductor/Contributions\n  - nonsense\nexclude: oops\n')
    expect(config).toEqual({ owners: ['js2264'], include: ['Bioconductor/Contributions'], exclude: [] })
    expect(parseConfig(':::not yaml')).toEqual({ owners: [], include: [], exclude: [] })
  })

  it('writes what it reads back', () => {
    const config = { owners: ['js2264', 'koszullab'], include: ['open2c/cooler'], exclude: [] }
    expect(parseConfig(configText(config))).toEqual(config)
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
  })
})

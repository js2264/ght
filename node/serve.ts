/**
 * `ght serve`: the engine behind a local HTTP server, for a browser tab
 * instead of the desktop window (SPECS §9.2).
 *
 *     GET  /api/snapshot   the state now
 *     GET  /api/events     every change, as server-sent events, starting with a whole snapshot
 *     POST /api/refresh    {"key": "owner/name" | null}
 *     POST /api/focus      {"key": "owner/name" | null}
 *     POST /api/configure  {"layout"?, "owners"?, "include"?, "exclude"?} — checked by the engine
 *     POST /api/act        an action (SPECS §3.8), checked by the engine; answers what happened
 *     GET  /…              the page (dist-server/app), any unknown path answered with index.html
 *
 * **Local only.** It listens on 127.0.0.1, and it answers only requests whose
 * `Host` is that address or `localhost` with its own port, which is what stops
 * a web page from reaching it through a DNS name rebound to 127.0.0.1. A POST
 * must say it is JSON, which no cross-site form can, and no response carries a
 * CORS header, so no other site's script can read one. Serving other machines
 * (the brief's option b) needs a login in front of it, and is not done here.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import type { EngineClient } from '../src/engine/client'
import type { Change } from '../src/model'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https://avatars.githubusercontent.com https://github.com",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
].join('; ')

export interface ServeOptions {
  engine: EngineClient
  root: string
  port: number
  log?(message: string): void
}

function allowedHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`
}

async function body(request: IncomingMessage, limit = 10_000): Promise<unknown> {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > limit) return null
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function keyOf(value: unknown): string | null {
  const key = typeof value === 'object' && value !== null ? (value as { key?: unknown }).key : null
  return typeof key === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(key) ? key : null
}

export function serve(options: ServeOptions): Promise<{ url: string; close(): void }> {
  const { engine, root, port } = options
  const clients = new Set<ServerResponse>()
  engine.subscribe((change: Change) => {
    const message = `event: change\ndata: ${JSON.stringify(change)}\n\n`
    for (const client of clients) client.write(message)
  })
  const keepAlive = setInterval(() => {
    for (const client of clients) client.write(': keep-alive\n\n')
  }, 25_000)

  const server = createServer((request, response) => {
    void (async () => {
      if (!allowedHost(request.headers.host, port)) {
        response.writeHead(421, { 'content-type': 'text/plain' }).end('Misdirected request')
        return
      }
      const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`)
      if (url.pathname === '/api/snapshot' && request.method === 'GET') {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(engine.snapshot()))
        return
      }
      if (url.pathname === '/api/events' && request.method === 'GET') {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
        response.write(`event: change\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: engine.snapshot() })}\n\n`)
        clients.add(response)
        request.on('close', () => clients.delete(response))
        return
      }
      if (url.pathname === '/api/configure' && request.method === 'POST') {
        if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
          response.writeHead(415).end()
          return
        }
        // A layout of a few hundred repositories and metarepos is tens of
        // kilobytes; anything far past that is not one.
        const patch = await body(request, 512_000)
        if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
          response.writeHead(400).end()
          return
        }
        engine.configure(patch)
        response.writeHead(204).end()
        return
      }
      if (url.pathname === '/api/act' && request.method === 'POST') {
        if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
          response.writeHead(415).end()
          return
        }
        // A workflow's ten inputs are the most an action carries.
        const action = await body(request, 128_000)
        const result = await engine.act(action as Parameters<EngineClient['act']>[0])
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result))
        return
      }
      if ((url.pathname === '/api/refresh' || url.pathname === '/api/focus') && request.method === 'POST') {
        if (!(request.headers['content-type'] ?? '').startsWith('application/json')) {
          response.writeHead(415).end()
          return
        }
        const key = keyOf(await body(request))
        if (url.pathname === '/api/refresh') engine.refresh(key ?? undefined)
        else engine.focus(key)
        response.writeHead(204).end()
        return
      }
      if (request.method !== 'GET') {
        response.writeHead(405).end()
        return
      }
      // The page: a file under the root, or index.html for anything else.
      const path = normalize(join(root, decodeURIComponent(url.pathname)))
      const inside = path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)
      const file = inside && extname(path) !== '' ? path : join(root, 'index.html')
      try {
        const data = await readFile(file)
        response.writeHead(200, {
          'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
          'content-security-policy': CSP,
          'x-content-type-options': 'nosniff',
          'cache-control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000, immutable',
        })
        response.end(data)
      } catch {
        response.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
      }
    })()
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${port}/`
      options.log?.(`ght is serving ${url}`)
      resolve({
        url,
        close: () => {
          clearInterval(keepAlive)
          for (const client of clients) client.end()
          server.close()
        },
      })
    })
  })
}

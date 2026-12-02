/**
 * Which source a page reads, decided once, at start (SPECS §2).
 *
 * - In the desktop window, the preload has put a bridge on `window` and the
 *   engine runs in the main process: the page mirrors it over IPC.
 * - In a page `ght serve` handed out, the engine runs in the server: the page
 *   mirrors it over `/api/snapshot` and the `/api/events` stream.
 * - Everywhere else — the site, its archived copies, its previews, a plain
 *   `npm run dev` — there is no engine to mirror. Signed in with a token kept
 *   in this browser (src/app/web.ts, SPECS §2.3), the engine runs in the page;
 *   otherwise there is nothing to show but the sign-in (`null`).
 * - The demo (SPECS §2.2) is the development page's only: `?demo`, or
 *   `?still` — the demo with its simulation stopped, and `?now=<ISO>` its
 *   clock fixed, for pictures that must come out the same twice. The site's
 *   build has no demo in it.
 */

import type { Action, ActionResult, Change, ConfigPatch, Snapshot } from '../model'
import { DEV_API, TARGET } from '../version'
import { fixClock } from '../clock'
import { DemoEngine } from '../demo/engine'
import { Mirror, type EngineClient } from '../engine/client'
import { normalizeLayout } from '../layout'
import { browserEngine, storedToken } from './web'

/**
 * A layout is applied to the page's copy at once, then sent: a drag lands
 * where it was dropped rather than a round trip later, and the engine's echo,
 * the same layout, changes nothing.
 */
function optimistic(mirror: Mirror, patch: ConfigPatch): void {
  if (patch.layout !== undefined) mirror.apply({ type: 'layout', layout: normalizeLayout(patch.layout) })
}

/** What electron/preload.ts puts on `window.ghtDesktop`. */
export interface DesktopBridge {
  platform: { electron: string; chrome: string; node: string; platform: string; arch: string }
  engine: {
    snapshot(): Promise<Snapshot>
    onChange(handler: (change: Change) => void): void
    refresh(key?: string): void
    focus(key: string | null): void
    configure(patch: ConfigPatch): void
    act(action: Action): Promise<ActionResult>
  }
  /** The system's folder dialog (SPECS §3.9): a path, or `null` when none was chosen. */
  chooseFolder?(): Promise<string | null>
}

/** An answer from the other side, read as untrusted: what an action says happened. */
function result(value: unknown): ActionResult {
  const body = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  return { ok: body['ok'] === true, message: typeof body['message'] === 'string' ? body['message'] : 'No answer.', ...(Array.isArray(body['inputs']) ? { inputs: body['inputs'] as ActionResult['inputs'] } : {}) }
}

declare global {
  interface Window {
    ghtDesktop?: DesktopBridge
  }
}

class DesktopClient implements EngineClient {
  readonly source = 'github' as const
  private readonly mirror = new Mirror('github')

  constructor(private readonly bridge: DesktopBridge) {
    bridge.engine.onChange((change) => this.mirror.apply(change))
    void bridge.engine.snapshot().then((snapshot) => this.mirror.apply({ type: 'snapshot', snapshot }))
  }

  snapshot(): Snapshot {
    return this.mirror.snapshot
  }

  subscribe(listener: (change: Change) => void): () => void {
    return this.mirror.subscribe(listener)
  }

  refresh(key?: string): void {
    this.bridge.engine.refresh(key)
  }

  focus(key: string | null): void {
    this.bridge.engine.focus(key)
  }

  configure(patch: ConfigPatch): void {
    optimistic(this.mirror, patch)
    this.bridge.engine.configure(patch)
  }

  async act(action: Action): Promise<ActionResult> {
    try {
      return result(await this.bridge.engine.act(action))
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
}

/**
 * A page served by `ght serve`: the snapshot over HTTP, then the stream.
 *
 * `EventSource` reconnects by itself when the server restarts, and the server
 * opens every connection with a whole snapshot, so a reconnect needs nothing
 * of its own. While it is down the status says so.
 */
class ServerClient implements EngineClient {
  readonly source = 'github' as const
  private readonly mirror = new Mirror('github')

  constructor() {
    const events = new EventSource('/api/events')
    events.addEventListener('change', (event) => {
      try {
        this.mirror.apply(JSON.parse((event as MessageEvent<string>).data) as Change)
      } catch {
        /* a malformed message is dropped; the next snapshot corrects it */
      }
    })
    events.addEventListener('error', () => {
      const status = this.mirror.snapshot.status
      if (status.state === 'offline') return
      this.mirror.apply({ type: 'status', status: { ...status, state: 'offline', message: 'The ght server stopped answering; reconnecting…' } })
    })
  }

  snapshot(): Snapshot {
    return this.mirror.snapshot
  }

  subscribe(listener: (change: Change) => void): () => void {
    return this.mirror.subscribe(listener)
  }

  refresh(key?: string): void {
    void fetch('/api/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: key ?? null }) })
  }

  focus(key: string | null): void {
    void fetch('/api/focus', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) })
  }

  configure(patch: ConfigPatch): void {
    optimistic(this.mirror, patch)
    void fetch('/api/configure', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
  }

  async act(action: Action): Promise<ActionResult> {
    try {
      const response = await fetch('/api/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) })
      return response.ok ? result(await response.json()) : { ok: false, message: `The ght server answered ${response.status}.` }
    } catch (error) {
      return { ok: false, message: `The ght server could not be reached: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
}

/** A desktop window whose preload did not run: says so, rather than passing the demo off as GitHub. */
class BrokenBridge implements EngineClient {
  readonly source = 'github' as const
  private readonly mirror = new Mirror('github')

  constructor() {
    const status = this.mirror.snapshot.status
    this.mirror.apply({ type: 'status', status: { ...status, state: 'offline', message: 'The window lost its bridge to the engine: quit ght and open it again.' } })
  }

  snapshot(): Snapshot {
    return this.mirror.snapshot
  }

  subscribe(listener: (change: Change) => void): () => void {
    return this.mirror.subscribe(listener)
  }

  refresh(): void {}

  focus(): void {}

  configure(): void {}

  act(): Promise<ActionResult> {
    return Promise.resolve({ ok: false, message: 'The window lost its bridge to the engine: quit ght and open it again.' })
  }
}

/** The demo, on the development page (`?demo`, `?still`, `?now=`). */
function startDemo(params: URLSearchParams): EngineClient {
  const at = params.get('now')
  if (at !== null && Number.isFinite(Date.parse(at))) fixClock(Date.parse(at))
  const demo = new DemoEngine({ still: params.has('still') })
  demo.start()
  return demo
}

/** The desktop app's folder dialog, or `null` where the page has none: a path is typed there. */
export function folderPicker(): (() => Promise<string | null>) | null {
  const bridge = TARGET === 'desktop' ? window.ghtDesktop : undefined
  return bridge?.chooseFolder === undefined ? null : () => bridge.chooseFolder?.() ?? Promise.resolve(null)
}

/** The page's engine, or `null` on the site with no token kept: the sign-in, then. */
export function connect(): EngineClient | null {
  if (TARGET === 'desktop') return window.ghtDesktop !== undefined ? new DesktopClient(window.ghtDesktop) : new BrokenBridge()
  if (TARGET === 'server' || DEV_API === 'server') return new ServerClient()
  const params = new URLSearchParams(window.location.search)
  // `import.meta.env.DEV` is false in every build: the demo is left out of the site's.
  if (import.meta.env.DEV && (params.has('demo') || params.has('still'))) return startDemo(params)
  const token = storedToken()
  if (token === null) return null
  const engine = browserEngine(token)
  engine.start()
  return engine
}

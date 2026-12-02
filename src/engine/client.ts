/**
 * What the views hold to get their data: one interface, three sources.
 *
 * - The **desktop** app's window asks the main process, which runs the engine
 *   with the `gh` login, through the preload's bridge (electron/preload.ts).
 * - A tab opened by **`ght serve`** asks the server over HTTP, and is told of
 *   changes on an event stream (node/serve.ts).
 * - The **site**, its archived copies and its previews have no engine to ask:
 *   GitHub Pages runs no process that could hold a token. They run the demo
 *   (src/demo/engine.ts), which makes the same shapes up (SPECS §2).
 *
 * The first two only *relay* an engine that runs elsewhere, so both are a
 * {@link Mirror}: the snapshot the engine sent once, kept current by applying
 * every change it sends after.
 */

import type { Action, ActionResult, Change, ConfigPatch, EngineStatus, Hooks, Inbox, Queues, RepoState, Snapshot } from '../model'
import { DEFAULT_LAYOUT } from '../model'

export interface EngineClient {
  /** Where the data comes from, for the status bar to say. */
  readonly source: 'github' | 'demo'
  /** The state now. Cheap: a reference, not a copy. */
  snapshot(): Snapshot
  /** Every change from now on. Returns the unsubscribe. */
  subscribe(listener: (change: Change) => void): () => void
  /** Ask about everything again now, or about one repository. */
  refresh(key?: string): void
  /** The repository the reader selected, which the engine polls as hot (SPECS §3.3); `null` for none. */
  focus(key: string | null): void
  /**
   * Change the configuration: the board's layout, the owners, the
   * repositories included and excluded (SPECS §3.4). The engine checks it,
   * keeps it — in the configuration file, or this browser for the demo — and
   * sends it back to every page as a `layout` change.
   */
  configure(patch: ConfigPatch): void
  /**
   * Do something on GitHub (SPECS §3.8) — re-run, cancel, start a workflow,
   * mark read, approve, merge — or ask what a manual workflow needs. The page
   * confirms first; the engine checks again, acts, and says what happened.
   */
  act(action: Action): Promise<ActionResult>
}

export const EMPTY_QUEUES: Queues = { review: [], elsewhere: [], loaded: false }

export const EMPTY_INBOX: Inbox = { notices: [], more: false, loaded: false, problem: null }

/** Webhooks as an engine that forwards none says them: off, until the configuration asks (SPECS §3.7). */
/** No folder for working clones chosen yet (SPECS §3.9). */
export const NO_CLONES: EngineStatus['clones'] = { able: false, folder: null, repos: [], absent: null }

export const NO_HOOKS: Hooks = { state: 'off', message: 'Not asked for: every change is heard at the next poll.', limit: 0, repos: [] }

export function emptyStatus(source: 'github' | 'demo'): EngineStatus {
  return {
    source,
    state: 'starting',
    message: source === 'demo' ? 'Recorded sample data.' : 'Connecting to GitHub…',
    me: null,
    owners: [],
    include: [],
    exclude: [],
    lastSync: null,
    rate: { core: null, graphql: null, search: null },
    hot: 0,
    configPath: '',
    hooks: NO_HOOKS,
    clones: NO_CLONES,
  }
}

export function emptySnapshot(source: 'github' | 'demo'): Snapshot {
  return { status: emptyStatus(source), repos: [], queues: EMPTY_QUEUES, layout: DEFAULT_LAYOUT, graph: null, inbox: EMPTY_INBOX, working: null }
}

/**
 * Apply one change to a snapshot, returning the next one.
 *
 * A new object at the top and a new `repos` array whenever a repository
 * changes, so a view can tell *something changed* by identity; the repository
 * states themselves are replaced whole, never patched, which is what keeps the
 * message format this small.
 */
export function applyChange(snapshot: Snapshot, change: Change): Snapshot {
  switch (change.type) {
    case 'snapshot':
      return change.snapshot
    case 'status':
      return { ...snapshot, status: change.status }
    case 'queues':
      return { ...snapshot, queues: change.queues }
    case 'layout':
      return { ...snapshot, layout: change.layout }
    case 'graph':
      return { ...snapshot, graph: change.graph }
    case 'inbox':
      return { ...snapshot, inbox: change.inbox }
    case 'working':
      return { ...snapshot, working: change.working }
    case 'drop':
      return { ...snapshot, repos: snapshot.repos.filter((state) => state.repo.key !== change.key) }
    case 'repo':
      return { ...snapshot, repos: upsert(snapshot.repos, change.state) }
  }
}

function upsert(repos: RepoState[], state: RepoState): RepoState[] {
  const at = repos.findIndex((held) => held.repo.key === state.repo.key)
  if (at < 0) return [...repos, state]
  const next = repos.slice()
  next[at] = state
  return next
}

/** A snapshot kept current from a stream of changes, and passed on to listeners. */
export class Mirror {
  private current: Snapshot
  private readonly listeners = new Set<(change: Change) => void>()

  constructor(source: 'github' | 'demo') {
    this.current = emptySnapshot(source)
  }

  get snapshot(): Snapshot {
    return this.current
  }

  apply(change: Change): void {
    this.current = applyChange(this.current, change)
    for (const listener of this.listeners) listener(change)
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}

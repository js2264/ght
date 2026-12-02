/**
 * Start the engine the way both hosts do — the desktop app's main process and
 * `ght serve`: read the token, read the configuration, and run.
 *
 * Without a token there is still an engine to talk to: it says why it is
 * signed out, and a refresh (`r`, or the toolbar's button) asks `gh` again, so
 * running `gh auth login` in a terminal and pressing `r` is enough — nothing
 * has to be restarted.
 */

import type { Action, ActionResult, Change, ConfigPatch, Snapshot } from '../src/model'
import { emptySnapshot, type EngineClient } from '../src/engine/client'
import { GitHubEngine, type Config } from '../src/engine/sync'
import { join } from 'node:path'
import { configText, configWriter, loadConfig, ownersOverride } from './config'
import { GitHistory, cacheDir } from './history'
import { WorkingClones } from './working'
import { GhForwarder } from './hooks'
import { readToken } from './token'
import { writeFile } from 'node:fs/promises'

export class Supervisor implements EngineClient {
  readonly source = 'github' as const
  private inner: GitHubEngine | null = null
  private state: Snapshot = emptySnapshot('github')
  private readonly listeners = new Set<(change: Change) => void>()
  private starting = false

  constructor(
    private readonly argv: string[],
    private readonly log: (message: string) => void = () => {},
  ) {}

  async start(): Promise<void> {
    if (this.starting || this.inner !== null) return
    this.starting = true
    try {
      const token = await readToken()
      const { config, layout, path, created } = await loadConfig((): Config => ({ owners: [], include: [], exclude: [] }))
      const override = ownersOverride(this.argv)
      const effective: Config = override.length > 0 ? { ...config, owners: override } : config
      const write = configWriter(path)
      // Owners given for one run (--owner, GHT_OWNERS) are that run's: the
      // file keeps its own, unless the settings changed them.
      const persist = (next: Config, board: typeof layout): void =>
        write(override.length > 0 && JSON.stringify(next.owners) === JSON.stringify(override) ? { ...next, owners: config.owners } : next, board)
      if (token.token === null) {
        this.emit({ type: 'status', status: { ...this.state.status, state: 'signed-out', message: token.source, configPath: path, owners: effective.owners } })
        return
      }
      this.log(`token from ${token.source}; configuration ${path}`)
      // The history-only clones live in ght's cache (SPECS §3.6): a cache a
      // system may empty, which costs a clone again and nothing else.
      const history = new GitHistory({ dir: join(cacheDir(), 'history'), token: token.token, log: this.log })
      // Webhooks, where the configuration asks for them (SPECS §3.7): through gh, with ght's token.
      const hooks = new GhForwarder({ token: token.token, log: this.log })
      // Working clones, in the folder the configuration names (SPECS §3.9).
      const working = new WorkingClones({ token: token.token, log: this.log })
      const engine = new GitHubEngine({ token: token.token, config: effective, layout, configPath: path, log: this.log, persist, history, hooks, working })
      this.inner = engine
      engine.subscribe((change) => {
        // A configuration written fresh names nobody: once GitHub has said who
        // is signed in, the file is written again with that login in it, so
        // what the reader opens to add an organisation already has the line.
        if (created && change.type === 'status' && change.status.me?.login && config.owners.length === 0) {
          config.owners = [change.status.me.login]
          void writeFile(path, configText(config, engine.snapshot().layout)).catch(() => {})
        }
        this.emit(change)
      })
      this.emit({ type: 'snapshot', snapshot: engine.snapshot() })
      engine.start()
    } finally {
      this.starting = false
    }
  }

  stop(): void {
    this.inner?.stop()
  }

  private emit(change: Change): void {
    if (change.type === 'snapshot') this.state = change.snapshot
    else if (change.type === 'status') this.state = { ...this.state, status: change.status }
    else this.state = this.inner?.snapshot() ?? this.state
    for (const listener of this.listeners) listener(change)
  }

  snapshot(): Snapshot {
    return this.inner?.snapshot() ?? this.state
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  refresh(key?: string): void {
    if (this.inner === null) {
      void this.start()
      return
    }
    this.inner.refresh(key)
  }

  focus(key: string | null): void {
    this.inner?.focus(key)
  }

  configure(patch: ConfigPatch): void {
    this.inner?.configure(patch)
  }

  act(action: Action): Promise<ActionResult> {
    return this.inner === null ? Promise.resolve({ ok: false, message: 'ght is not signed in to GitHub: run gh auth login, then refresh.' }) : this.inner.act(action)
  }
}

/**
 * Start the engine the way both hosts do — the desktop app's main process and
 * `ght serve`: read the token, read the configuration, and run.
 *
 * Without a token there is still an engine to talk to: it says why it is
 * signed out, and a refresh (`r`, or the toolbar's button) asks `gh` again, so
 * running `gh auth login` in a terminal and pressing `r` is enough — nothing
 * has to be restarted.
 */

import type { Change, Snapshot } from '../src/model'
import { emptySnapshot, type EngineClient } from '../src/engine/client'
import { GitHubEngine, type Config } from '../src/engine/sync'
import { configText, loadConfig, ownersOverride } from './config'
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
      const { config, path, created } = await loadConfig((): Config => ({ owners: [], include: [], exclude: [] }))
      const override = ownersOverride(this.argv)
      const effective: Config = override.length > 0 ? { ...config, owners: override } : config
      if (token.token === null) {
        this.emit({ type: 'status', status: { ...this.state.status, state: 'signed-out', message: token.source, configPath: path, owners: effective.owners } })
        return
      }
      this.log(`token from ${token.source}; configuration ${path}`)
      const engine = new GitHubEngine({ token: token.token, config: effective, configPath: path, log: this.log })
      this.inner = engine
      engine.subscribe((change) => {
        // A configuration written fresh names nobody: once GitHub has said who
        // is signed in, the file is written again with that login in it, so
        // what the reader opens to add an organisation already has the line.
        if (created && change.type === 'status' && change.status.me?.login && config.owners.length === 0) {
          config.owners = [change.status.me.login]
          void writeFile(path, configText(config)).catch(() => {})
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
}

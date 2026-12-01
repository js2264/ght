/**
 * Webhook forwarding through gh (SPECS §3.7): one `gh webhook forward` per
 * repository whose events ght is to hear as they happen.
 *
 * gh's webhook extension (`gh extension install cli/gh-webhook`) puts a
 * webhook on a repository you administer, connects to GitHub's forwarding
 * service, and — given no `--url` — writes each delivery's payload to its
 * standard output. So ght opens no port and runs no server for it: the
 * payloads come up the pipe, and only from the process ght started.
 *
 * The token is ght's own, given to gh in its environment (never on its command
 * line). Each forward runs in a process group of its own, so that stopping it
 * stops the extension gh started too; one that stops by itself is started
 * again after a pause that grows each time it fails.
 */

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { dirname, delimiter } from 'node:path'
import { HOOK_EVENTS, splitPayloads, type Forwarder, type HookListener } from '../src/engine/hooks'
import { findTool } from './token'

export interface GhForwarderOptions {
  token: string
  /** The gh to run; found as the token's is (node/token.ts) when not given. */
  gh?: string
  log?(message: string): void
  /** How long to wait before a forward that stopped is started again, the n-th time in a row, in ms. */
  backoff?(attempt: number): number
}

interface Forward {
  key: string
  child: ChildProcess | null
  /** What came up the pipe and is not yet a whole payload. */
  buffer: string
  /** Failures in a row: how long the next pause is. */
  attempts: number
  startedAt: number
  timer: ReturnType<typeof setTimeout> | null
  /** The last line the forwarder wrote to its standard error: why it stopped, when it did. */
  said: string
  stopping: boolean
}

/** Pauses before a stopped forward is tried again: half a minute, then longer, then every half hour. */
const PAUSES = [30_000, 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000]
/** A forward that ran this long before it stopped was working: its next pause starts short again. */
const WORKED = 10 * 60_000
/** GitHub caps a payload at 25 MB: more than that unfinished is not one. */
const MOST = 25 * 1024 * 1024

export class GhForwarder implements Forwarder {
  private readonly forwards = new Map<string, Forward>()
  private readonly listeners: HookListener[] = []
  private gh: string | null

  constructor(private readonly options: GhForwarderOptions) {
    this.gh = options.gh ?? null
  }

  private env(): NodeJS.ProcessEnv {
    const gh = this.gh ?? ''
    return {
      ...process.env,
      GH_TOKEN: this.options.token,
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
      GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
      NO_COLOR: '1',
      // An app opened from the Dock has a short PATH: gh's own directory is on it for the extension.
      PATH: [dirname(gh), process.env.PATH ?? ''].filter((part) => part !== '' && part !== '.').join(delimiter),
    }
  }

  async available(): Promise<string | null> {
    if (this.gh === null) this.gh = await findTool('gh')
    const gh = this.gh
    if (gh === null) return 'gh is not installed, or not where ght can find it: webhooks are forwarded through it.'
    const listed = await new Promise<string | null>((resolve) => {
      execFile(gh, ['extension', 'list'], { env: this.env(), timeout: 15_000 }, (error, stdout) => resolve(error === null ? String(stdout) : null))
    })
    if (listed === null) return 'gh could not list its extensions, so ght cannot tell whether its webhook extension is there.'
    if (!/gh-webhook|^gh webhook\b|^webhook\b/m.test(listed)) return 'gh’s webhook extension is not installed: run gh extension install cli/gh-webhook, then refresh.'
    return null
  }

  listen(listener: HookListener): void {
    this.listeners.push(listener)
  }

  watch(keys: string[]): void {
    const wanted = new Set(keys)
    for (const [key, forward] of this.forwards) {
      if (wanted.has(key)) continue
      this.forwards.delete(key)
      this.end(forward)
    }
    for (const key of keys) {
      if (this.forwards.has(key)) continue
      const forward: Forward = { key, child: null, buffer: '', attempts: 0, startedAt: 0, timer: null, said: '', stopping: false }
      this.forwards.set(key, forward)
      this.begin(forward)
    }
  }

  stop(): void {
    for (const forward of this.forwards.values()) this.end(forward)
    this.forwards.clear()
  }

  private say(key: string, state: 'starting' | 'live' | 'failed', message: string): void {
    for (const listener of this.listeners) listener.state(key, state, message)
  }

  private begin(forward: Forward): void {
    const gh = this.gh
    forward.timer = null
    if (gh === null || forward.stopping) return
    const { key } = forward
    forward.buffer = ''
    forward.said = ''
    forward.startedAt = Date.now()
    this.say(key, 'starting', '')
    let child: ChildProcess
    try {
      child = spawn(gh, ['webhook', 'forward', `--repo=${key}`, `--events=${HOOK_EVENTS.join(',')}`], {
        env: this.env(),
        stdio: ['ignore', 'pipe', 'pipe'],
        // A group of its own, so that stopping it stops the extension gh runs as well.
        detached: process.platform !== 'win32',
      })
    } catch (error) {
      this.stopped(forward, error instanceof Error ? error.message : String(error))
      return
    }
    forward.child = child
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      const { values, rest } = splitPayloads(forward.buffer + chunk)
      forward.buffer = rest.length > MOST ? '' : rest
      for (const value of values) {
        let payload: unknown
        try {
          payload = JSON.parse(value)
        } catch {
          continue
        }
        for (const listener of this.listeners) listener.event(key, payload)
      }
    })
    let line = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (line + chunk).split(/\r?\n/)
      line = lines.pop() ?? ''
      for (const text of lines.map((each) => each.trim()).filter((each) => each !== '')) {
        if (text.startsWith('Forwarding Webhook events')) {
          forward.attempts = 0
          this.say(key, 'live', '')
        } else if (!text.startsWith('[LOG]')) {
          forward.said = text.replace(/^Error:\s*/, '')
          this.options.log?.(`webhooks ${key}: ${text}`)
        }
      }
    })
    child.on('error', (error) => this.stopped(forward, error.message))
    child.on('exit', (code, signal) => this.stopped(forward, forward.said || `gh webhook forward stopped (${signal ?? `exit ${code ?? '?'}`}).`))
  }

  /** A forward ended without being asked to: said, and tried again after a pause. */
  private stopped(forward: Forward, why: string): void {
    if (forward.child === null && forward.timer !== null) return
    forward.child = null
    if (forward.stopping || this.forwards.get(forward.key) !== forward) return
    if (Date.now() - forward.startedAt >= WORKED) forward.attempts = 0
    const pause = this.options.backoff?.(forward.attempts) ?? PAUSES[Math.min(forward.attempts, PAUSES.length - 1)] ?? PAUSES[0] ?? 30_000
    forward.attempts += 1
    this.say(forward.key, 'failed', why)
    forward.timer = setTimeout(() => this.begin(forward), pause)
  }

  private end(forward: Forward): void {
    forward.stopping = true
    if (forward.timer !== null) clearTimeout(forward.timer)
    forward.timer = null
    const child = forward.child
    forward.child = null
    if (child === null || child.exitCode !== null || child.pid === undefined) return
    const pid = child.pid
    const kill = (signal: NodeJS.Signals): void => {
      try {
        if (process.platform === 'win32') child.kill(signal)
        else process.kill(-pid, signal)
      } catch {
        /* gone already */
      }
    }
    kill('SIGTERM')
    // gh webhook forward stops at once on a signal; one that does not is made to.
    const hard = setTimeout(() => kill('SIGKILL'), 3000)
    hard.unref?.()
    child.once('exit', () => clearTimeout(hard))
  }
}

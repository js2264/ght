/**
 * Running git, for the history clones (node/history.ts) and the working
 * clones (node/working.ts) alike.
 *
 * git runs with nothing of the user's configuration and nothing interactive:
 * no global or system file (a `url.insteadOf` there could turn the URL into
 * SSH and ask for a passphrase; the system file on a Mac names the keychain),
 * no prompt, no credential helper, no editor. The token goes to github.com
 * only, as an HTTP header set in git's environment — never on a command line,
 * never written into a clone. Arguments are given to git as a list, never to
 * a shell.
 */

import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { executable, findTool } from './token'

const SECOND = 1000
/** git 2.33: configuration from the environment (`GIT_CONFIG_COUNT`, 2.31) and `rev-list --no-commit-header`. */
const NEEDS = [2, 33]

/**
 * Where git is, or `null`. On a Mac, `/usr/bin/git` is a stand-in that asks
 * to install the developer tools when they are not there, so it is used only
 * when they are, and then by its real path.
 */
export async function findGit(): Promise<string | null> {
  if (process.platform === 'darwin') {
    const found = await findTool('git', (path) => path === '/usr/bin/git')
    if (found !== null) return found
    for (const path of ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git']) {
      if (await executable(path)) return path
    }
    return null
  }
  return findTool('git')
}

export interface Ran {
  code: number
  stdout: string
  stderr: string
}

export interface RunOptions {
  timeout: number
  /** Run inside this directory. */
  cwd?: string
  stdin?: string
  stderr?(chunk: string): void
  /** More of the environment: an author, an editor. */
  env?: Record<string, string>
  /** What git writes, as text (the default) or as base64, for the bytes of an image. */
  encoding?: 'utf8' | 'base64'
}

/** git, found once, and the environment every one of its runs gets. */
export class Git {
  private found: Promise<{ path: string } | { reason: string }> | null = null

  constructor(
    private readonly options: {
      /** The token to reach GitHub with; sent to github.com only. */
      token: string | null
      /** The git to run; found on first use otherwise. */
      git?: string
      /** Clones come from somewhere else than GitHub (a test's): no token is sent anywhere. */
      local?: boolean
      /** What the history or the working clones need git for, in the refusal when it is missing. */
      purpose: string
    },
  ) {}

  /** git's path, or why there is none. */
  locate(): Promise<{ path: string } | { reason: string }> {
    this.found ??= (async () => {
      const path = this.options.git ?? (await findGit())
      if (path === null) return { reason: `git is not installed, or not where ght can find it: ${this.options.purpose} needs it (xcode-select --install, or brew install git).` }
      const answer = await this.spawn(path, ['--version'], { timeout: 10 * SECOND }).catch(() => null)
      const version = /git version (\d+)\.(\d+)/.exec(answer?.stdout ?? '')
      if (version === null) return { reason: `${path} did not say which git it is.` }
      const [major, minor] = [Number(version[1]), Number(version[2])]
      if (major < (NEEDS[0] ?? 2) || (major === NEEDS[0] && minor < (NEEDS[1] ?? 0))) return { reason: `git ${major}.${minor} is too old for ${this.options.purpose}: it needs ${NEEDS.join('.')} or newer.` }
      return { path }
    })()
    return this.found
  }

  /** Run git, found first; a missing git is thrown, in a sentence. */
  async run(args: string[], options: RunOptions): Promise<Ran> {
    const git = await this.locate()
    if ('reason' in git) throw new Error(git.reason)
    return this.spawn(git.path, args, options)
  }

  /** The environment every git runs in (see the file's header). */
  env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: process.env['HOME'] ?? homedir(),
      LANG: 'C',
      LC_ALL: 'C',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
      // Nothing waits for a person: a merge takes its message, a continue its prepared one.
      GIT_EDITOR: 'true',
      GIT_SEQUENCE_EDITOR: 'true',
      GIT_MERGE_AUTOEDIT: 'no',
    }
    for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'GIT_SSL_CAINFO', 'SSL_CERT_FILE']) {
      const value = process.env[name]
      if (value !== undefined) env[name] = value
    }
    const settings: Array<[string, string]> = [['credential.helper', '']]
    if (this.options.token !== null && this.options.local !== true) {
      const basic = Buffer.from(`x-access-token:${this.options.token}`).toString('base64')
      settings.push(['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`])
    }
    env['GIT_CONFIG_COUNT'] = String(settings.length)
    for (const [index, [key, value]] of settings.entries()) {
      env[`GIT_CONFIG_KEY_${index}`] = key
      env[`GIT_CONFIG_VALUE_${index}`] = value
    }
    return { ...env, ...extra }
  }

  private spawn(git: string, args: string[], options: RunOptions): Promise<Ran> {
    return new Promise((resolve, reject) => {
      const child = spawn(git, args, { env: this.env(options.env), cwd: options.cwd, stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
      let stdout = ''
      const bytes: Buffer[] = []
      let stderr = ''
      const timer = setTimeout(() => child.kill('SIGTERM'), options.timeout)
      if (options.encoding !== 'base64') child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string | Buffer) => {
        if (typeof chunk === 'string') stdout += chunk
        else bytes.push(chunk)
      })
      child.stderr?.on('data', (chunk: string) => {
        stderr += chunk
        options.stderr?.(chunk)
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({ code: code ?? -1, stdout: options.encoding === 'base64' ? Buffer.concat(bytes).toString('base64') : stdout, stderr })
      })
      if (child.stdin !== null) {
        // A git that exits before reading closes the pipe: that is its answer, not a fault.
        child.stdin.on('error', () => {})
        child.stdin.end(options.stdin)
      }
    })
  }
}

/** The last line git wrote, which is the one that says what went wrong; the token is never in it. */
export function lastLine(text: string): string {
  const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line !== '')
  return (lines[lines.length - 1] ?? 'no reason given').replace(/^(fatal|error): /, '')
}

/** One limit on how many git processes run at once, and one operation per repository at a time. */
export class Queue {
  private running = 0
  private readonly waiting: Array<() => void> = []
  private readonly chains = new Map<string, Promise<unknown>>()

  constructor(private readonly atOnce: number) {}

  /** Run `work` after the last one asked for the same repository, and within the limit. */
  for<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.chains.get(key) ?? Promise.resolve()
    const next = before.catch(() => undefined).then(() => this.limited(work))
    this.chains.set(key, next)
    return next
  }

  private async limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= this.atOnce) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.running += 1
    try {
      return await work()
    } finally {
      this.running -= 1
      this.waiting.shift()?.()
    }
  }
}

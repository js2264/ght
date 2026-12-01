/**
 * The history-only clones the Tree column draws from (SPECS §3.6).
 *
 * One bare clone per repository, of its commits alone (`--filter=tree:0`:
 * no file, no directory, a few megabytes for years of history), in ght's
 * cache directory — never in a working copy of yours. The first time a
 * repository is selected it is cloned; every time after, it is fetched, which
 * costs what changed. Its branches, its tags and the heads of its open pull
 * requests are kept; `git log` over all of them is the graph.
 *
 * git runs with nothing of the user's configuration and nothing interactive:
 * no global or system file (a `url.insteadOf` there could turn the URL into
 * SSH and ask for a passphrase; the system file on a Mac names the keychain),
 * no prompt, no credential helper, no lazy fetch. The token goes to
 * github.com only, as an HTTP header set in git's environment — never on a
 * command line, never written into the clone.
 */

import { spawn } from 'node:child_process'
import { access, mkdir, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { GraphCommit, RefHead } from '../src/model'
import { LOG_FORMAT, REF_FORMAT, parseLog, parseRefHeads, refName, refsBySha, type HistoryRead, type HistoryStore } from '../src/engine/history'
import { executable, findTool } from './token'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** git 2.33: configuration from the environment (`GIT_CONFIG_COUNT`, 2.31) and `rev-list --no-commit-header`. */
const NEEDS = [2, 33]
/** At most this many git processes at once, whatever the number of repositories. */
const AT_ONCE = 2

/** ght's cache directory: `~/Library/Caches/ght` on a Mac, `$XDG_CACHE_HOME/ght` elsewhere, or `GHT_CACHE`. */
export function cacheDir(): string {
  const named = process.env['GHT_CACHE']
  if (named !== undefined && named !== '') return named
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ght')
  const xdg = process.env['XDG_CACHE_HOME']
  return join(xdg !== undefined && xdg !== '' ? xdg : join(homedir(), '.cache'), 'ght')
}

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

interface Ran {
  code: number
  stdout: string
  stderr: string
}

export interface GitHistoryOptions {
  /** Where the clones are kept. */
  dir: string
  /** The token to read private repositories with; sent to github.com only. */
  token: string | null
  /** Where a repository is cloned from: GitHub, unless a test says otherwise. */
  remote?(key: string): string
  /** The git to run; found on first use otherwise. */
  git?: string
  log?(message: string): void
}

export class GitHistory implements HistoryStore {
  private git: Promise<{ path: string } | { reason: string }> | null = null
  private running = 0
  private readonly waiting: Array<() => void> = []
  /** One operation per repository at a time: a second asks after the first. */
  private readonly chains = new Map<string, Promise<unknown>>()

  constructor(private readonly options: GitHistoryOptions) {}

  async available(): Promise<string | null> {
    const git = await this.findGit()
    return 'reason' in git ? git.reason : null
  }

  async has(key: string): Promise<boolean> {
    try {
      await access(join(this.where(key), 'HEAD'))
      return true
    } catch {
      return false
    }
  }

  read(key: string, options: HistoryRead): Promise<{ commits: GraphCommit[]; truncated: boolean; refs: RefHead[] }> {
    const before = this.chains.get(key) ?? Promise.resolve()
    const next = before.catch(() => undefined).then(() => this.limited(() => this.readNow(key, options)))
    this.chains.set(key, next)
    return next
  }

  // ---- the work -----------------------------------------------------------

  private where(key: string): string {
    const [owner, name] = key.split('/')
    if (owner === undefined || name === undefined || !/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name) || name === '.' || name === '..') {
      throw new Error(`Not a repository: ${key}`)
    }
    return join(this.options.dir, owner, `${name}.git`)
  }

  private remote(key: string): string {
    return this.options.remote?.(key) ?? `https://github.com/${key}.git`
  }

  private async readNow(key: string, options: HistoryRead): Promise<{ commits: GraphCommit[]; truncated: boolean; refs: RefHead[] }> {
    const git = await this.findGit()
    if ('reason' in git) throw new Error(git.reason)
    const dir = this.where(key)
    const cloned = await this.has(key)
    if (!cloned) await this.clone(git.path, key, dir, options)
    else if (options.fetch !== false) await this.fetch(git.path, dir, options.pulls)
    const limit = Math.max(1, Math.floor(options.limit))
    const listed = await this.run(git.path, ['--git-dir', dir, 'for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads/', 'refs/tags/', 'refs/pull/'], { timeout: 30 * SECOND })
    if (listed.code !== 0) throw new Error(`The refs could not be read: ${lastLine(listed.stderr)}`)
    const refs = parseRefHeads(listed.stdout)
    // The refs drawn, given to rev-list on its standard input: a fork can
    // have thousands, more than a command line holds. Tags draw nothing of
    // their own; they mark what the branches bring.
    const drawn = options.choose?.(refs) ?? refs
    const roots = drawn.filter((ref) => ref.kind !== 'tag' || options.choose === undefined)
    // A repository with no commit yet, or nothing chosen, has nothing to draw.
    if (roots.length === 0) return { commits: [], truncated: false, refs }
    const answer = await this.run(git.path, ['--git-dir', dir, 'rev-list', '--stdin', '--date-order', '--no-commit-header', `--max-count=${limit + 1}`, `--format=${LOG_FORMAT}`], { timeout: 30 * SECOND, stdin: `${roots.map(refName).join('\n')}\n` })
    if (answer.code !== 0) throw new Error(`The history could not be read: ${lastLine(answer.stderr)}`)
    const chips = refsBySha([...drawn.filter((ref) => ref.kind !== 'tag'), ...refs.filter((ref) => ref.kind === 'tag')])
    const commits = parseLog(answer.stdout, chips)
    return { commits: commits.slice(0, limit), truncated: commits.length > limit, refs }
  }

  private async clone(git: string, key: string, dir: string, options: HistoryRead): Promise<void> {
    const parent = join(dir, '..')
    await mkdir(parent, { recursive: true })
    // Cloned beside its place and moved in whole, so a clone cut short is never taken for one.
    const partial = `${dir}.partial-${process.pid}`
    await rm(partial, { recursive: true, force: true })
    const progress = (chunk: string): void => {
      const matches = [...chunk.matchAll(/Receiving objects:\s+(\d+)%/g)]
      const last = matches[matches.length - 1]
      if (last !== undefined) options.progress?.(Number(last[1]) / 100)
    }
    options.progress?.(null)
    const answer = await this.run(git, ['clone', '--bare', '--filter=tree:0', '--progress', this.remote(key), partial], { timeout: 10 * MINUTE, stderr: progress })
    if (answer.code !== 0) {
      await rm(partial, { recursive: true, force: true })
      throw new Error(`The history could not be cloned: ${lastLine(answer.stderr)}`)
    }
    await rename(partial, dir)
    if (options.pulls.length > 0) await this.fetch(git, dir, options.pulls)
  }

  private async fetch(git: string, dir: string, pulls: number[]): Promise<void> {
    const specs = ['+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*']
    const heads = pulls.filter((number) => Number.isInteger(number) && number > 0).map((number) => `+refs/pull/${number}/head:refs/pull/${number}/head`)
    // `origin`, the remote the clone was made from: a partial clone fetches
    // with a filter from that remote only.
    const base = ['--git-dir', dir, 'fetch', '--prune', '--filter=tree:0', '--no-write-fetch-head', '--quiet', 'origin']
    let answer = await this.run(git, [...base, ...specs, ...heads], { timeout: 5 * MINUTE })
    // A pull request closed since the list was read has no head to fetch any
    // more on some hosts: the branches and tags still are.
    if (answer.code !== 0 && heads.length > 0) answer = await this.run(git, [...base, ...specs], { timeout: 5 * MINUTE })
    if (answer.code !== 0) throw new Error(`The history could not be fetched: ${lastLine(answer.stderr)}`)
    // The heads of pull requests no longer open are let go.
    const listed = await this.run(git, ['--git-dir', dir, 'for-each-ref', '--format=%(refname)', 'refs/pull/'], { timeout: 30 * SECOND })
    const wanted = new Set(pulls.map((number) => `refs/pull/${number}/head`))
    const stale = listed.stdout.split('\n').filter((ref) => ref !== '' && !wanted.has(ref))
    if (stale.length > 0) await this.run(git, ['--git-dir', dir, 'update-ref', '--stdin'], { timeout: 30 * SECOND, stdin: stale.map((ref) => `delete ${ref}\n`).join('') })
  }

  // ---- running git ----------------------------------------------------------

  private findGit(): Promise<{ path: string } | { reason: string }> {
    this.git ??= (async () => {
      const path = this.options.git ?? (await findGit())
      if (path === null) return { reason: 'git is not installed, or not where ght can find it: the history needs it (xcode-select --install, or brew install git).' }
      const answer = await this.run(path, ['--version'], { timeout: 10 * SECOND }).catch(() => null)
      const version = /git version (\d+)\.(\d+)/.exec(answer?.stdout ?? '')
      if (version === null) return { reason: `${path} did not say which git it is.` }
      const [major, minor] = [Number(version[1]), Number(version[2])]
      if (major < (NEEDS[0] ?? 2) || (major === NEEDS[0] && minor < (NEEDS[1] ?? 0))) return { reason: `git ${major}.${minor} is too old for the history: it needs ${NEEDS.join('.')} or newer.` }
      return { path }
    })()
    return this.git
  }

  /** The environment every git runs in (see the file's header). */
  private env(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env['PATH'] ?? '/usr/bin:/bin',
      HOME: process.env['HOME'] ?? homedir(),
      LANG: 'C',
      LC_ALL: 'C',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
    }
    for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'GIT_SSL_CAINFO', 'SSL_CERT_FILE']) {
      const value = process.env[name]
      if (value !== undefined) env[name] = value
    }
    const settings: Array<[string, string]> = [['credential.helper', '']]
    if (this.options.token !== null && this.options.remote === undefined) {
      const basic = Buffer.from(`x-access-token:${this.options.token}`).toString('base64')
      settings.push(['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`])
    }
    env['GIT_CONFIG_COUNT'] = String(settings.length)
    for (const [index, [key, value]] of settings.entries()) {
      env[`GIT_CONFIG_KEY_${index}`] = key
      env[`GIT_CONFIG_VALUE_${index}`] = value
    }
    return env
  }

  private run(git: string, args: string[], options: { timeout: number; stdin?: string; stderr?(chunk: string): void }): Promise<Ran> {
    return new Promise((resolve, reject) => {
      const child = spawn(git, args, { env: this.env(), stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => child.kill('SIGTERM'), options.timeout)
      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk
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
        resolve({ code: code ?? -1, stdout, stderr })
      })
      if (child.stdin !== null) {
        // A git that exits before reading closes the pipe: that is its answer, not a fault.
        child.stdin.on('error', () => {})
        child.stdin.end(options.stdin)
      }
    })
  }

  private async limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.running += 1
    try {
      return await work()
    } finally {
      this.running -= 1
      this.waiting.shift()?.()
    }
  }
}

/** The last line git wrote, which is the one that says what went wrong; the token is never in it. */
function lastLine(text: string): string {
  const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line !== '')
  return (lines[lines.length - 1] ?? 'no reason given').replace(/^(fatal|error): /, '')
}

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
 * git runs as node/git.ts runs it: nothing of the user's configuration,
 * nothing interactive, no lazy fetch, the token to github.com only, as an
 * HTTP header in git's environment.
 */

import { access, mkdir, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { GraphCommit, RefHead } from '../src/model'
import { LOG_FORMAT, REF_FORMAT, parseLog, parseRefHeads, refName, refsBySha, type HistoryRead, type HistoryStore } from '../src/engine/history'
import { Git, Queue, lastLine, type Ran, type RunOptions } from './git'

const SECOND = 1000
const MINUTE = 60 * SECOND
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
  private readonly git: Git
  /** One operation per repository at a time, and two gits at most. */
  private readonly queue = new Queue(AT_ONCE)

  constructor(private readonly options: GitHistoryOptions) {
    this.git = new Git({ token: options.token, ...(options.git === undefined ? {} : { git: options.git }), local: options.remote !== undefined, purpose: 'the history' })
  }

  async available(): Promise<string | null> {
    const git = await this.git.locate()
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
    return this.queue.for(key, () => this.readNow(key, options))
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
    const git = await this.git.locate()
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

  private run(_git: string, args: string[], options: RunOptions): Promise<Ran> {
    return this.git.run(args, options)
  }
}

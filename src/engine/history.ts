/**
 * A repository's history, read from a clone of ght's own (SPECS §3.6): what
 * the engine asks of it, and how `git log`'s answer is read.
 *
 * The clone is the host's business — the desktop app's main process and
 * `ght serve` run git (node/history.ts) — so the engine holds only this
 * interface, and the demo, which has no git, draws a history of its own.
 */

import type { GraphCommit, GraphRef, RefHead } from '../model'

export interface HistoryRead {
  /** The open pull requests whose heads to fetch with the branches and tags. */
  pulls: number[]
  /** How many commits to read, newest first. */
  limit: number
  /** Clone or fetch first (the default); `false` reads what the clone holds, as when only the branches drawn changed. */
  fetch?: boolean
  /**
   * Which refs to draw, given every one with the author of its newest commit:
   * the commits read are those of the refs chosen, and a chip is drawn for
   * those refs and for every tag. Every ref, when not given.
   */
  choose?(refs: RefHead[]): RefHead[]
  /** How far a first clone has come, 0 to 1, or `null` when git does not say. */
  progress?(fraction: number | null): void
}

export interface HistoryStore {
  /** `null` when histories can be read here, or why they cannot, in a sentence. */
  available(): Promise<string | null>
  /** Whether a repository has been cloned already: the first read clones, the next ones fetch. */
  has(key: string): Promise<boolean>
  /** Clone or fetch a repository's history, and read it: the commits drawn, and every ref. */
  read(key: string, options: HistoryRead): Promise<{ commits: GraphCommit[]; truncated: boolean; refs: RefHead[] }>
}

/** What separates fields and records in the `git rev-list` format below. */
const FIELD = '\u0000'
const RECORD = '\u001e'

/**
 * The format the commits are read in: the commit, its parents, its author's
 * name (never the email), the commit date, and the subject, last because only
 * it can hold anything. Read with `git rev-list`, not `git log`: in a clone
 * without trees, `git log` reads each commit's tree even when it prints
 * nothing of it, and fails.
 */
export const LOG_FORMAT = '%H%x00%P%x00%an%x00%cI%x00%s%x1e'

/**
 * The format the refs are read in, with `git for-each-ref`: what each points
 * at, and its author and date — the peeled commit's for an annotated tag —
 * separated by NUL, since an author's name has spaces.
 */
export const REF_FORMAT = '%(objectname)%00%(*objectname)%00%(refname)%00%(authorname)%00%(*authorname)%00%(committerdate:iso-strict)%00%(*committerdate:iso-strict)'

/** A ref's full name as a chip of the graph: a branch, a tag or a pull request; `null` for anything else. */
export function refOf(name: string): GraphRef | null {
  const pull = /^refs\/pull\/(\d+)\/head$/.exec(name)
  if (pull !== null) return { kind: 'pull', name: pull[1] ?? '' }
  if (name.startsWith('refs/heads/')) return { kind: 'branch', name: name.slice('refs/heads/'.length) }
  if (name.startsWith('refs/tags/')) return { kind: 'tag', name: name.slice('refs/tags/'.length) }
  return null
}

/** A ref's full name again: what `git rev-list --stdin` is given. */
export function refName(ref: GraphRef): string {
  return ref.kind === 'pull' ? `refs/pull/${ref.name}/head` : ref.kind === 'tag' ? `refs/tags/${ref.name}` : `refs/heads/${ref.name}`
}

/** `git for-each-ref` in {@link REF_FORMAT}, as the refs and the commits they point at. */
export function parseRefHeads(output: string): RefHead[] {
  const heads: RefHead[] = []
  for (const line of output.split('\n')) {
    const [object, peeled, name, author, peeledAuthor, date, peeledDate] = line.split('\u0000')
    if (object === undefined || name === undefined) continue
    const ref = refOf(name)
    if (ref === null) continue
    const tagged = peeled !== undefined && peeled !== ''
    heads.push({ ...ref, sha: tagged ? peeled : object, author: (tagged ? peeledAuthor : author) ?? '', date: (tagged ? peeledDate : date) ?? '' })
  }
  return heads
}

/** The refs pointing at each commit, for its chips. */
export function refsBySha(heads: RefHead[]): Map<string, GraphRef[]> {
  const refs = new Map<string, GraphRef[]>()
  for (const head of heads) refs.set(head.sha, [...(refs.get(head.sha) ?? []), { kind: head.kind, name: head.name }])
  return refs
}

/** `git rev-list` in {@link LOG_FORMAT}, as commits, with the refs that point at them. A record that is not whole is left out. */
export function parseLog(output: string, refs: Map<string, GraphRef[]> = new Map()): GraphCommit[] {
  const commits: GraphCommit[] = []
  for (const record of output.split(RECORD)) {
    const fields = record.replace(/^\n/, '').split(FIELD)
    if (fields.length < 5) continue
    const [sha, parents, author, date, ...subject] = fields
    if (sha === undefined || !/^[0-9a-f]{40,64}$/.test(sha)) continue
    commits.push({
      sha,
      parents: (parents ?? '').split(' ').filter((parent) => parent !== ''),
      author: author ?? '',
      date: date ?? '',
      refs: refs.get(sha) ?? [],
      subject: subject.join(' '),
    })
  }
  return commits
}

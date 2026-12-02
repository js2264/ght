/**
 * The activity feed (SPECS §6.3): what happened lately on the board, newest
 * first, read off what the engine already holds — the commits each branch
 * lists, with their checks; the pull requests opened and closed; the
 * workflows that failed, or pass again after failing; the latest release;
 * what the registries published.
 *
 * It asks GitHub nothing of its own, so it costs nothing, and it never says
 * what a card does not: what the cards learn, it learns at the same moment —
 * at once where webhooks are forwarded (SPECS §3.7), at the next poll
 * elsewhere. What is off the board is out of it, and so are the branches the
 * history leaves out by default (§3.6): Dependabot's, a published site's.
 *
 * Pure, over a snapshot: the demo's feed moves as its simulation does, and a
 * test reads it off a made-up board.
 */

import type { Commit, JobState, Layout, Person, Registry, RepoState, Run, Snapshot } from './model'
import { judgeBranch } from './branches'
import { isOnBoard } from './layout'

export type FeedKind = 'push' | 'opened' | 'merged' | 'closed' | 'checks' | 'release' | 'package' | 'issue-opened' | 'issue-closed'

export interface FeedItem {
  /** What happened to what: the same across redraws, so a row is kept. */
  id: string
  kind: FeedKind
  repo: string
  /** When it happened. */
  at: string
  /** Who did it, where the data says: a commit's author, a pull request's, a run's actor. */
  who: Person | null
  /** What it is: a commit's headline, a pull request's title, a release, a version. */
  title: string
  /** The workflows of a run item, by name. */
  detail: string | null
  url: string
  /** The branch a push or a run was on. */
  branch: string | null
  /** A pull request's number. */
  number: number | null
  /** How many: the commits of a push, the workflows of a run item. */
  count: number
  /** A push's newest commit's checks; a run item's outcome: `failed`, or `done` when it passes again. */
  state: JobState | null
  /** Where a package was published. */
  registry: Registry | null
}

/** How far back the feed goes, in days. */
export const FEED_DAYS = 7
/** How many items it holds at most. */
export const FEED_MOST = 120
const DAY = 24 * 60 * 60 * 1000
/** Commits by one person on one branch this close together read as one push. */
const PUSH_GAP = 30 * 60 * 1000

const authorOf = (commit: Commit): string => commit.author.login ?? commit.author.name

/** A pull request a commit merged, by the words GitHub's own merges write: `Title (#12)`, `Merge pull request #12 from …`. */
function mergedPull(headline: string): number | null {
  const match = /\(#(\d+)\)$/.exec(headline.trim()) ?? /^Merge pull request #(\d+) /.exec(headline)
  return match === null ? null : Number(match[1])
}

function itemsOf(state: RepoState, layout: Layout): FeedItem[] {
  const { repo } = state
  const items: FeedItem[] = []
  const base = { repo: repo.key, who: null, detail: null, branch: null, number: null, count: 1, state: null, registry: null }
  const hidden = (branch: string, author: string): boolean => judgeBranch(branch, author, repo.key, repo.defaultBranch, layout).hiddenBy !== null
  // The bot rule is about who made a branch's newest commit, as the history judges it, not who started a run on it.
  const heads = new Map(state.branches.map((branch) => [branch.name, branch.commits[0] === undefined ? '' : authorOf(branch.commits[0])]))
  const merged = new Set(state.closed.filter((pull) => pull.state === 'merged').map((pull) => pull.number))

  // Pushes: the default branch first, then each branch the history draws, as
  // far down as its commits are its own; a run of commits by one person,
  // close together, is one item. The commit a merge made is the merge's item.
  const seen = new Set<string>()
  const branches = [...state.branches].sort((a, b) => Number(b.name === repo.defaultBranch) - Number(a.name === repo.defaultBranch))
  for (const branch of branches) {
    const head = branch.commits[0]
    if (head === undefined || hidden(branch.name, authorOf(head))) continue
    let group: Commit[] = []
    const flush = (): void => {
      const newest = group[0]
      if (newest !== undefined) items.push({ ...base, id: `push:${repo.key}:${branch.name}:${newest.sha}`, kind: 'push', at: newest.date, who: newest.author, title: newest.headline, url: newest.url, branch: branch.name, count: group.length, state: newest.checks })
      group = []
    }
    for (const commit of branch.commits) {
      if (seen.has(commit.sha)) break
      seen.add(commit.sha)
      const pull = mergedPull(commit.headline)
      if (pull !== null && merged.has(pull)) {
        flush()
        continue
      }
      const last = group[group.length - 1]
      if (last === undefined || authorOf(last) !== authorOf(commit) || Date.parse(last.date) - Date.parse(commit.date) > PUSH_GAP) flush()
      group.push(commit)
    }
    flush()
  }

  // Pull requests: opened, and merged or closed.
  for (const pull of [...state.pulls, ...state.closed]) {
    if (hidden(pull.head, pull.author.login ?? pull.author.name)) continue
    items.push({ ...base, id: `opened:${repo.key}#${pull.number}`, kind: 'opened', at: pull.createdAt, who: pull.author, title: pull.title, url: pull.url, branch: pull.head, number: pull.number })
    if (pull.state !== 'open' && pull.closedAt !== null) {
      items.push({ ...base, id: `${pull.state}:${repo.key}#${pull.number}`, kind: pull.state === 'merged' ? 'merged' : 'closed', at: pull.closedAt, who: pull.author, title: pull.title, url: pull.url, branch: pull.head, number: pull.number })
    }
  }

  // Runs: a workflow that failed, and one that passes again after failing.
  // A pass is news only then — otherwise it is on its push's ring — and a run
  // skipped or cancelled decided nothing. The workflows of one commit that
  // failed together are one item.
  const byFlow = new Map<string, Run[]>()
  for (const run of state.runs) {
    if ((run.state !== 'done' && run.state !== 'failed') || hidden(run.branch, heads.get(run.branch) ?? '')) continue
    const key = `${run.workflowId}:${run.branch}`
    byFlow.set(key, [...(byFlow.get(key) ?? []), run])
  }
  const news = new Map<string, Run[]>()
  for (const runs of byFlow.values()) {
    runs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    for (const [index, run] of runs.entries()) {
      if (run.state !== 'failed' && runs[index + 1]?.state !== 'failed') continue
      const key = `${run.sha}:${run.branch}:${run.state}`
      news.set(key, [...(news.get(key) ?? []), run])
    }
  }
  for (const [key, runs] of news) {
    const newest = runs.reduce((best, run) => (run.updatedAt > best.updatedAt ? run : best))
    const names = [...new Set(runs.map((run) => run.name))]
    items.push({ ...base, id: `checks:${repo.key}:${key}`, kind: 'checks', at: newest.updatedAt, who: newest.actor, title: newest.title, detail: names.join(', '), url: newest.url, branch: newest.branch, count: names.length, state: newest.state })
  }

  // Issues opened, and closed with their reason.
  for (const issue of [...state.issues, ...state.closedIssues]) {
    items.push({ ...base, id: `issue-opened:${repo.key}#${issue.number}`, kind: 'issue-opened', at: issue.createdAt, who: issue.author, title: issue.title, url: issue.url, number: issue.number })
    if (issue.state === 'closed' && issue.closedAt !== null) items.push({ ...base, id: `issue-closed:${repo.key}#${issue.number}`, kind: 'issue-closed', at: issue.closedAt, who: issue.author, title: issue.title, detail: issue.reason, url: issue.url, number: issue.number })
  }

  // The releases published, or the latest before they were read; and what the registries publish.
  const releases = state.loaded.releases ? state.releases.filter((release) => !release.draft) : state.info?.release === null || state.info?.release === undefined ? [] : [state.info.release]
  for (const release of releases) items.push({ ...base, id: `release:${repo.key}:${release.tag}`, kind: 'release', at: release.publishedAt, title: release.name || release.tag, url: release.url })
  for (const pkg of state.packages) {
    if (pkg.version === null || pkg.publishedAt === null) continue
    items.push({ ...base, id: `package:${pkg.registry}:${pkg.name}:${pkg.version}`, kind: 'package', at: pkg.publishedAt, title: `${pkg.name} ${pkg.version}`, url: pkg.url, registry: pkg.registry })
  }
  return items.filter((item) => item.at !== '')
}

/** Each repository's items, worked out again only when its state or the branch rules changed. */
const made = new WeakMap<RepoState, { layout: Layout; items: FeedItem[] }>()

/** What happened on the board in the last {@link FEED_DAYS} days, newest first, {@link FEED_MOST} at most. */
export function feedOf(snapshot: Pick<Snapshot, 'repos' | 'layout'>, at: number): FeedItem[] {
  const since = new Date(at - FEED_DAYS * DAY).toISOString()
  const out: FeedItem[] = []
  for (const state of snapshot.repos) {
    if (!isOnBoard(state, snapshot.layout, at)) continue
    let held = made.get(state)
    if (held === undefined || held.layout !== snapshot.layout) {
      held = { layout: snapshot.layout, items: itemsOf(state, snapshot.layout) }
      made.set(state, held)
    }
    for (const item of held.items) if (item.at >= since) out.push(item)
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1)).slice(0, FEED_MOST)
}

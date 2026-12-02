/**
 * The demo's issues and releases (SPECS §2.2, §5.6, §5.7): made up on the
 * demo's public repositories and agreeing with the rest of its board — as
 * many open issues as the Repository column counts, the latest release the
 * one it names, and the commits since it the ones the default branch lists
 * after it. Sample text, like everything else in the demo.
 *
 * Deterministic per repository, so a picture comes out the same twice.
 */

import type { Issue, Label, Person, Release, RepoState, Unreleased } from '../model'
import { COLLABORATOR, OWNER, STUDENT, rng } from './data'

const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

const iso = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

function seedOf(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const BUG: Label = { name: 'bug', color: 'd73a4a' }
const ENHANCEMENT: Label = { name: 'enhancement', color: 'a2eeef' }
const DOCS: Label = { name: 'documentation', color: '0075ca' }
const QUESTION: Label = { name: 'question', color: 'd876e3' }

/** A reader of the repository, not one of its people: their login says so. */
const USER: Person = { login: 'a-user', name: 'a-user', avatar: null, url: 'https://github.com/a-user', bot: false }

const TOPICS: Array<[string, Label[]]> = [
  ['Crash on an empty input file', [BUG]],
  ['Document the defaults of every option', [DOCS]],
  ['Support the newest Python', [ENHANCEMENT]],
  ['Wrong order of the output columns', [BUG]],
  ['How to run it on a cluster?', [QUESTION]],
  ['Add a progress bar to long reads', [ENHANCEMENT]],
  ['The tutorial link is broken', [DOCS, BUG]],
  ['Memory grows with the number of samples', [BUG]],
  ['Expose the cache directory as an option', [ENHANCEMENT]],
  ['Warn when the index is older than the data', [ENHANCEMENT]],
]

/** Open issues, as many as the facts count, and a few closed lately. */
export function demoIssues(state: RepoState, now: number): { open: Issue[]; closed: Issue[] } {
  const random = rng(seedOf(`issues:${state.repo.key}`))
  const people = [USER, COLLABORATOR, STUDENT, OWNER]
  const count = state.info?.issues ?? 0
  const make = (index: number, open: boolean): Issue => {
    const [title, labels] = TOPICS[(index + Math.floor(random() * TOPICS.length)) % TOPICS.length] as [string, Label[]]
    const created = now - (2 + random() * 200) * DAY
    const updated = Math.min(now - 20 * 60 * 1000, created + random() * (now - created))
    const number = 12 + Math.floor(random() * 180) + index * 3
    const author = people[Math.floor(random() * people.length)] as Person
    return {
      repo: state.repo.key,
      number,
      title,
      url: `${state.repo.url}/issues/${number}`,
      author,
      state: open ? 'open' : 'closed',
      reason: open ? null : random() < 0.75 ? 'completed' : 'not_planned',
      createdAt: iso(created),
      updatedAt: iso(open ? updated : now - (3 + random() * 300) * HOUR),
      closedAt: open ? null : iso(now - (3 + random() * 300) * HOUR),
      comments: Math.floor(random() * 6),
      labels,
      assignees: random() < 0.4 ? [OWNER] : [],
    }
  }
  const open = Array.from({ length: count }, (_, index) => make(index, true)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  const closed = state.repo.archived ? [] : Array.from({ length: Math.floor(random() * 3) }, (_, index) => make(count + index, false))
  // Numbers are unique in a repository: a made-up clash is moved along.
  const seen = new Set<number>()
  for (const issue of [...open, ...closed]) {
    while (seen.has(issue.number)) {
      issue.number += 1
      issue.url = `${state.repo.url}/issues/${issue.number}`
    }
    seen.add(issue.number)
  }
  return { open, closed: closed.sort((a, b) => ((a.closedAt ?? '') < (b.closedAt ?? '') ? 1 : -1)) }
}

/** The version before another — `v1.4.2` → `v1.4.0`, `v1.4.0` → `v1.3.0`, `v1.0.0` → `v0.9.0` — or `null` before `0.0.0`. */
function before(tag: string): string | null {
  const match = /^(v?)(\d+)\.(\d+)\.(\d+)$/.exec(tag)
  if (match === null) return null
  const [, v, major, minor, patch] = match.map((part, index) => (index === 1 ? part : Number(part))) as [string, string, number, number, number]
  if (patch > 0) return `${v}${major}.${minor}.0`
  if (minor > 0) return `${v}${major}.${minor - 1}.0`
  if (major > 0) return `${v}${major - 1}.9.0`
  return null
}

/** The latest releases — the one the facts name first — and the commits on the default branch since it. */
export function demoReleases(state: RepoState, now: number): { releases: Release[]; unreleased: Unreleased | null } {
  const latest = state.info?.release ?? null
  if (latest === null) return { releases: [], unreleased: null }
  const random = rng(seedOf(`releases:${state.repo.key}`))
  const releases: Release[] = [latest]
  let at = Date.parse(latest.publishedAt)
  let tag = before(latest.tag)
  for (let step = 1; tag !== null && step < Math.min(5, state.info?.releases ?? 1); step += 1) {
    at -= (20 + random() * 120) * DAY
    releases.push({ tag, name: tag, publishedAt: iso(at), url: `${state.repo.url}/releases/tag/${tag}`, prerelease: false, draft: false })
    tag = before(tag)
  }
  // The commits the default branch lists after the release; past those it lists, a few more.
  const head = state.branches.find((branch) => branch.name === state.repo.defaultBranch)
  const listed = head?.commits.filter((commit) => commit.date > latest.publishedAt).length ?? 0
  const commits = listed === (head?.commits.length ?? 0) && listed > 0 ? listed + Math.floor(random() * 30) : listed
  const unreleased: Unreleased = { tag: latest.tag, commits, url: `${state.repo.url}/compare/${latest.tag}...${state.repo.defaultBranch}` }
  void now
  return { releases, unreleased }
}

/**
 * How often each part of each repository is asked about (SPECS §3.3).
 *
 * The budget is GitHub's: 5,000 REST requests and 5,000 GraphQL points an hour
 * for a `gh` login. What makes polling forty repositories every few seconds
 * affordable inside it is that every poll here is *conditional* — it sends the
 * ETag of the last answer, and GitHub answers an unchanged list with a 304 that
 * does not count against the budget. So the cost of a poll is paid only when
 * something changed, and the cadence below is a statement about latency, not
 * about spending.
 *
 * Even so, a 304 is a round trip, and forty repositories nobody has touched
 * since 2019 do not need one every minute. So a repository's cadence follows
 * how recently it moved, its **tier**:
 *
 * - **hot** — a workflow is running or queued in it, or it is the one the
 *   reader has selected: the run strip is a clock, and it should tick.
 * - **active** — something happened in the last week.
 * - **warm** — in the last three months.
 * - **cold** — longer ago, or archived.
 *
 * Pure functions, so the rules are tested rather than watched.
 */

import type { RepoState } from '../model'
import { isMoving } from './states'

export type Tier = 'hot' | 'active' | 'warm' | 'cold'

/** What is polled about a repository, each on its own clock. */
export type Part = 'branches' | 'pulls' | 'runs' | 'jobs' | 'workflows' | 'issues' | 'releases'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * Milliseconds between two polls of one part of one repository.
 *
 * `runs` is the fastest because it is the part that moves by itself — a run's
 * jobs finish whether or not anybody pushes — and `jobs` (a running run's own
 * job list) only exists while one is running. `workflows`, the list of
 * workflow files, changes when a file is added, which is rare enough that half
 * an hour is generous even for a hot repository.
 */
export const INTERVALS: Record<Tier, Record<Part, number>> = {
  hot: { branches: 15 * SECOND, pulls: 30 * SECOND, runs: 10 * SECOND, jobs: 10 * SECOND, workflows: 30 * MINUTE, issues: MINUTE, releases: 5 * MINUTE },
  active: { branches: MINUTE, pulls: MINUTE, runs: MINUTE, jobs: 30 * SECOND, workflows: 30 * MINUTE, issues: 2 * MINUTE, releases: 10 * MINUTE },
  warm: { branches: 5 * MINUTE, pulls: 5 * MINUTE, runs: 5 * MINUTE, jobs: MINUTE, workflows: HOUR, issues: 10 * MINUTE, releases: HOUR },
  cold: { branches: 30 * MINUTE, pulls: 30 * MINUTE, runs: 30 * MINUTE, jobs: 5 * MINUTE, workflows: 6 * HOUR, issues: HOUR, releases: 6 * HOUR },
}

/** How long a repository stays *active* and *warm* after it last moved. */
export const ACTIVE_FOR = 7 * DAY
export const WARM_FOR = 90 * DAY

/** The tier of a repository now. */
export function tierOf(state: RepoState, now: number, focused: boolean): Tier {
  if (focused) return 'hot'
  if (state.repo.archived) return 'cold'
  if (state.runs.some((run) => isMoving(run.state))) return 'hot'
  const since = now - Date.parse(state.activity || state.repo.pushedAt || '1970-01-01T00:00:00Z')
  if (since <= ACTIVE_FOR) return 'active'
  if (since <= WARM_FOR) return 'warm'
  return 'cold'
}

/**
 * How much slower to poll, from what is left of a budget.
 *
 * A quarter left is no reason to change anything. Below it every interval
 * doubles, below a tenth it is six times as long, and below two per cent
 * nothing is asked until the bucket refills: a 304 costs nothing, but a 200
 * still does, and the engine cannot know in advance which it will get.
 */
export function budgetFactor(remaining: number, limit: number): number {
  if (!(limit > 0)) return 1
  const share = remaining / limit
  if (share > 0.25) return 1
  if (share > 0.1) return 2
  if (share > 0.02) return 6
  return Number.POSITIVE_INFINITY
}

/**
 * A fixed offset into each interval for one repository, so that forty
 * repositories discovered at once do not all poll in the same second forever.
 * Up to a fifth of the interval, decided by the key alone: the same
 * repository is offset the same way on every run, which keeps a test honest.
 */
export function jitter(key: string, interval: number): number {
  let hash = 2166136261
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return Math.floor(((hash >>> 0) / 0xffffffff) * interval * 0.2)
}

/** When a part is next due, from when it was last asked, or `Infinity` while the budget is spent. */
export function nextDue(last: number, key: string, tier: Tier, part: Part, factor: number): number {
  if (!Number.isFinite(factor)) return Number.POSITIVE_INFINITY
  const interval = INTERVALS[tier][part] * factor
  return last + interval + jitter(key, interval)
}

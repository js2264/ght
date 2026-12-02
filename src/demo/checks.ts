/**
 * The demo's checks (SPECS §2.2, §5.1): how many of a commit's checks are
 * fine, agreeing with its ring, and the checks themselves when a ring is
 * pointed at — made up from the repository's own workflows, a job or two of
 * each, as many as the counts say.
 */

import type { CheckCounts, CheckItem, JobState, RepoState } from '../model'

/** The counts a ring's state agrees with, out of a repository's checks. */
export function demoCounts(checks: JobState, total: number): CheckCounts | null {
  if (checks === 'never') return null
  const all = Math.max(1, total)
  if (checks === 'done' || checks === 'bypassed') return { ok: all, total: all }
  if (checks === 'failed') return { ok: Math.max(0, all - 1), total: all }
  // Running or queued: the last ones are still going.
  return { ok: Math.max(0, all - Math.min(2, all)), total: all }
}

/** How many checks a repository's commits carry: a job or two per workflow that runs on a push. */
export function checksOf(workflows: number): number {
  return Math.max(1, Math.min(7, workflows + 1))
}

const JOBS = ['test (3.12)', 'test (3.11)', 'lint', 'build', 'docs', 'coverage', 'package']

/** A commit's checks, one by one, as many as its counts say; `null` for a commit the demo does not know. */
export function demoChecks(state: RepoState, sha: string): CheckItem[] | null {
  const commit = state.branches.flatMap((branch) => branch.commits).find((each) => each.sha === sha)
  const pull = state.pulls.find((each) => each.headSha === sha)
  const checks = commit?.checks ?? pull?.checks
  const counts = commit?.counts ?? pull?.counts ?? null
  if (checks === undefined || counts === null) return null
  const workflows = state.workflows.map((flow) => flow.name)
  return Array.from({ length: counts.total }, (_, index): CheckItem => {
    const workflow = workflows[index % Math.max(1, workflows.length)] ?? 'CI'
    const job = JOBS[index % JOBS.length] ?? 'build'
    const going: JobState = checks === 'failed' ? 'failed' : checks === 'stale' ? 'stale' : checks === 'queued' ? 'queued' : 'running'
    return { name: job, workflow, state: index < counts.ok ? 'done' : going, url: `${state.repo.url}/actions` }
  })
}

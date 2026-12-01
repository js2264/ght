/**
 * The demo's inbox and its webhooks (SPECS §2.2, §6.3), made up on the demo's
 * public repositories and agreeing with the board: the reviews asked of you
 * are the queue's, a workflow that failed on a default branch is there as a
 * run of yours, the newest Dependabot pull requests as threads of
 * repositories you watch. The issues are sample text, like everything else.
 */

import type { Hooks, Inbox, Notice, Pull, Queues, RepoState, Run } from '../model'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

function iso(at: number): string {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

let made = 0

/** A thread id of the demo's own: numbers, as GitHub's are. */
function threadId(): string {
  made += 1
  return String(9_000_000_000 + made)
}

/** A pull request as a notification. */
export function pullNotice(pull: Pull, reason: Notice['reason']): Notice {
  return { id: threadId(), repo: pull.repo, kind: 'pull', reason, title: pull.title, url: pull.url, number: pull.number, updatedAt: pull.updatedAt }
}

/** A workflow that failed on a branch, as GitHub words it. */
export function runNotice(state: RepoState, run: Run): Notice {
  return { id: threadId(), repo: state.repo.key, kind: 'run', reason: 'ci', title: `${run.name} workflow run failed for ${run.branch} branch`, url: `${state.repo.url}/actions`, number: null, updatedAt: run.updatedAt }
}

/** Threads that are not on any card: issues, made up. */
const ISSUES: Array<{ repo: string; number: number; title: string; reason: Notice['reason']; ago: number }> = [
  { repo: 'koszullab/chromosight', number: 187, title: 'Loops called twice on a matrix with gaps', reason: 'mention', ago: 50 },
  { repo: 'js2264/HiContacts', number: 112, title: 'Plot the scalogram of a single chromosome', reason: 'assign', ago: 26 * 60 },
  { repo: 'koszullab/hicstuff', number: 298, title: 'Document the iterative alignment mode', reason: 'comment', ago: 3 * 24 * 60 },
]

export function demoInbox(now: number, repos: RepoState[], queues: Queues): Inbox {
  const notices: Notice[] = []
  for (const pull of queues.review) notices.push(pullNotice(pull, 'review'))
  for (const issue of ISSUES) {
    const url = `https://github.com/${issue.repo}/issues/${issue.number}`
    notices.push({ id: threadId(), repo: issue.repo, kind: 'issue', reason: issue.reason, title: issue.title, url, number: issue.number, updatedAt: iso(now - issue.ago * MINUTE) })
  }
  // Your own pull request upstream, answered.
  const upstream = queues.elsewhere[0]
  if (upstream !== undefined) notices.push(pullNotice({ ...upstream, updatedAt: iso(now - 7 * HOUR) }, 'author'))
  for (const state of repos) {
    const run = state.runs.find((each) => each.branch === state.repo.defaultBranch && each.state !== 'running' && each.state !== 'queued')
    if (run?.state === 'failed') notices.push(runNotice(state, run))
  }
  const bots = repos
    .flatMap((state) => state.pulls.filter((pull) => pull.author.bot))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 2)
  for (const pull of bots) notices.push(pullNotice(pull, 'subscribed'))
  return { notices: sortNotices(notices), more: false, loaded: true, problem: null }
}

export function sortNotices(notices: Notice[]): Notice[] {
  return notices.slice().sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
}

/**
 * Webhooks, as the desktop app forwards them where you administer the
 * repository (SPECS §3.7): the demo hears nothing, so it says it is a sample.
 */
export function demoHooks(repos: RepoState[]): Hooks {
  const limit = 4
  const forwarded = repos
    .filter((state) => state.repo.admin && !state.repo.archived)
    .sort((a, b) => (a.activity < b.activity ? 1 : -1))
    .slice(0, limit)
  return {
    state: 'on',
    message: 'A sample: in the desktop app and ght serve, the events of the repositories you administer arrive as they happen, through gh webhook forward.',
    limit,
    repos: forwarded.map((state) => ({ key: state.repo.key, state: 'live', lastEvent: state.activity, message: '' })),
  }
}

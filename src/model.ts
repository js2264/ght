/**
 * What ght knows about the repositories it tracks, in one shape for every
 * source.
 *
 * The engine that talks to GitHub (src/engine/sync.ts), the demo that makes
 * the same shapes up (src/demo/engine.ts) and every view read these types and
 * nothing else, so a card cannot tell which of the two it is drawing — which
 * is what lets the site, the previews and the tests run the views on recorded
 * data (SPECS §2).
 *
 * Plain data only: no classes, no `Date`s, nothing a structured clone or a
 * `JSON.stringify` changes. A snapshot crosses the Electron IPC boundary and
 * an HTTP stream as it is.
 *
 * Times are ISO 8601 strings, compared as strings: GitHub writes them all in
 * UTC with a `Z`, so lexical order is time order.
 */

/** Somebody who did something: an author, an actor, a reviewer. */
export interface Person {
  /** GitHub login, or `null` for a commit whose email matches no account. */
  login: string | null
  /** What to print: the login, or the git author name when there is none. */
  name: string
  /** Avatar URL, or `null` to draw a monogram. */
  avatar: string | null
  /** Profile URL, or `null` when there is no account to link to. */
  url: string | null
  /** A bot (Dependabot, GitHub Actions, pre-commit.ci…): drawn and folded as one. */
  bot: boolean
}

/**
 * The state of a run, a commit's checks or a pull request's checks, in
 * chromokit's words (`--cx-state-*`, `.cx-ring`, `.cx-state`).
 *
 * GitHub has a status and a conclusion; a reader has one question, *what is it
 * doing*, and these are its answers. src/engine/states.ts is the one place
 * GitHub's words become these, and the only place a new GitHub conclusion has
 * to be taught.
 */
export type JobState = 'running' | 'queued' | 'done' | 'failed' | 'stale' | 'bypassed' | 'never'

export interface Repo {
  /** `owner/name`: the key everything else is filed under. */
  key: string
  owner: string
  name: string
  url: string
  description: string
  private: boolean
  fork: boolean
  /** The repository this one is a fork of, as `owner/name`, when it is one. */
  parent: string | null
  archived: boolean
  defaultBranch: string
  /** The last push to any branch. */
  pushedAt: string
  language: string | null
  stars: number
}

export interface Commit {
  sha: string
  /** The first line of the message. */
  headline: string
  author: Person
  date: string
  url: string
  /** The combined state of its checks, `never` when it has none. */
  checks: JobState
}

export interface Branch {
  name: string
  sha: string
  /** The date of the commit the branch points at: how recently it moved. */
  date: string
  /** Commits on this branch and not on the default one; `null` when unknown. */
  ahead: number | null
  /** Commits on the default branch and not on this one; `null` when unknown. */
  behind: number | null
  /** The latest commits, newest first: what the Commits card lists for it. */
  commits: Commit[]
}

export type ReviewState = 'approved' | 'changes' | 'required' | 'none'

export interface Label {
  name: string
  /** GitHub's own hex, without the `#`: the label's colour, as its repository chose it. */
  color: string
}

export interface Pull {
  /** `owner/name` of the repository the pull request is in. */
  repo: string
  number: number
  title: string
  url: string
  author: Person
  /** Open, or one of the recently closed ones a card shows greyed (SPECS §5.2). */
  state: 'open' | 'closed' | 'merged'
  /** When it was closed or merged; `null` while open. */
  closedAt: string | null
  draft: boolean
  createdAt: string
  updatedAt: string
  head: string
  base: string
  review: ReviewState
  checks: JobState
  /** `false` when GitHub says it conflicts with its base, `null` while it is computing. */
  mergeable: boolean | null
  additions: number
  deletions: number
  comments: number
  labels: Label[]
}

export interface Run {
  id: number
  workflowId: number
  /** The workflow's name, as the run reports it. */
  name: string
  /** The run's own title: the commit headline or the pull request title. */
  title: string
  number: number
  attempt: number
  state: JobState
  /** GitHub's event: `push`, `pull_request`, `schedule`, `workflow_dispatch`… */
  event: string
  branch: string
  sha: string
  actor: Person
  createdAt: string
  updatedAt: string
  /** When the current attempt started running, which a running run's clock counts from. */
  startedAt: string
  url: string
  /** Jobs done and in all, while a run is running and its jobs have been read. */
  jobs: { done: number; total: number; failed: number } | null
}

export interface Workflow {
  id: number
  name: string
  /** `.github/workflows/<file>`. */
  path: string
  url: string
  /** `false` for a workflow somebody disabled. */
  active: boolean
}

/** Everything ght holds about one repository. */
export interface RepoState {
  repo: Repo
  /** Branches, most recently moved first, the default branch among them. */
  branches: Branch[]
  /** Open pull requests, most recently updated first. */
  pulls: Pull[]
  /** The few most recently closed or merged, newest first: drawn greyed unless *only open* (SPECS §5.2). */
  closed: Pull[]
  workflows: Workflow[]
  /** The latest runs of every workflow, newest first. */
  runs: Run[]
  /**
   * When anything last happened: the latest of the last push, the last
   * update to an open pull request and the last update to a run. The drawer
   * and the board sort by it (SPECS §4.1).
   */
  activity: string
  /** What could not be read, in a sentence each, for the card to say. */
  problems: string[]
  /** Whether each part has been read at least once; a card says *reading…* until it has. */
  loaded: { branches: boolean; pulls: boolean; runs: boolean }
}

/** One of the two queues a maintainer works from (SPECS §5.2). */
export interface Queues {
  /** Open pull requests anywhere on GitHub that ask for your review. */
  review: Pull[]
  /** Your own open pull requests in repositories ght does not track. */
  elsewhere: Pull[]
  loaded: boolean
}

/** A rate-limit bucket, as GitHub's headers report it. */
export interface Budget {
  limit: number
  remaining: number
  /** When the bucket refills, ISO. */
  reset: string
}

export interface EngineStatus {
  /** Where the data comes from: GitHub through `gh`, or the recorded demo. */
  source: 'github' | 'demo'
  /**
   * `starting` until the first discovery has answered; `live` while every
   * poll answers; `degraded` while the budget is low or some requests fail;
   * `offline` when GitHub cannot be reached; `signed-out` when `gh` has no
   * token to give.
   */
  state: 'starting' | 'live' | 'degraded' | 'offline' | 'signed-out'
  /** One sentence on the state, for the status bar's panel. */
  message: string
  me: Person | null
  /** The owners whose repositories are tracked, in the order the config names them. */
  owners: string[]
  /** Repositories the configuration adds by name, and leaves out (SPECS §3.4). */
  include: string[]
  exclude: string[]
  lastSync: string | null
  rate: { core: Budget | null; graphql: Budget | null; search: Budget | null }
  /** Repositories being polled fast right now: running workflows, or the one selected. */
  hot: number
  /** Where the configuration lives, for the status bar to name; empty in the demo. */
  configPath: string
}

/**
 * Related repositories gathered in one frame on the board (SPECS §5.5): one
 * project's packages, an app and its documentation. A repository is in one
 * metarepo at most. The name is its identity, in the configuration and in the
 * board's order (`meta:<name>`).
 */
export interface Metarepo {
  name: string
  repos: string[]
  /** Folded into one summary card rather than a frame of cards. */
  folded: boolean
}

/**
 * The board as the reader arranged it (SPECS §5.5), kept in the configuration
 * file beside the owners, and the same in every view.
 */
export interface Layout {
  /**
   * The board's order: repository keys and `meta:<name>` entries. A repository
   * named here is on the board whatever its age; one not named follows the
   * default rule ({@link idleMonths}) and is placed after, by activity.
   */
  order: string[]
  /** Repositories the reader took off the board. Still tracked, polled as cold. */
  hidden: string[]
  metarepos: Metarepo[]
  /** A repository not placed by hand is on the board if it moved in this many months; 0 is always. */
  idleMonths: number
}

/** What the page may change about the configuration (SPECS §3.4). */
export interface ConfigPatch {
  layout?: Layout
  owners?: string[]
  include?: string[]
  exclude?: string[]
}

export interface Snapshot {
  status: EngineStatus
  repos: RepoState[]
  queues: Queues
  layout: Layout
}

/** What changes, one message at a time, after the first snapshot. */
export type Change =
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'repo'; state: RepoState }
  | { type: 'drop'; key: string }
  | { type: 'queues'; queues: Queues }
  | { type: 'status'; status: EngineStatus }
  | { type: 'layout'; layout: Layout }

export const DEFAULT_LAYOUT: Layout = { order: [], hidden: [], metarepos: [], idleMonths: 6 }

/** The person to draw when a source gives nobody. */
export const NOBODY: Person = { login: null, name: 'unknown', avatar: null, url: null, bot: false }

/**
 * A well-formed `owner/name`: GitHub's owner (letters, digits, hyphens) and a
 * repository name (and dots and underscores, but never `.` or `..`, which a
 * URL would read as a path).
 */
export const REPO_KEY = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/

/** `owner/name`. */
export function repoKey(owner: string, name: string): string {
  return `${owner}/${name}`
}

/** The latest of some ISO times, or `''` for none. */
export function latest(...times: Array<string | null | undefined>): string {
  let best = ''
  for (const time of times) if (typeof time === 'string' && time > best) best = time
  return best
}

/** The activity of a repository from its parts (SPECS §4.1). */
export function activityOf(state: Pick<RepoState, 'repo' | 'pulls' | 'runs' | 'branches'>): string {
  return latest(
    state.repo.pushedAt,
    state.branches[0]?.date,
    ...state.pulls.map((pull) => pull.updatedAt),
    state.runs[0]?.updatedAt,
  )
}

/** An empty state for a repository that has been discovered and not yet read. */
export function emptyState(repo: Repo): RepoState {
  return {
    repo,
    branches: [],
    pulls: [],
    closed: [],
    workflows: [],
    runs: [],
    activity: repo.pushedAt,
    problems: [],
    loaded: { branches: false, pulls: false, runs: false },
  }
}

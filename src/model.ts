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
  /** You administer it: its events can be forwarded to ght as they happen (SPECS §3.7). */
  admin: boolean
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
  /** How many of its checks are fine of how many, `null` when unknown (SPECS §5.1). */
  counts: CheckCounts | null
}

/**
 * How many of a commit's checks are fine — passed, skipped or neutral, as
 * GitHub's own summary counts them — of how many there are.
 */
export interface CheckCounts {
  ok: number
  total: number
}

/** One check of a commit (SPECS §5.1): a workflow's job, or a status another service set. */
export interface CheckItem {
  name: string
  /** The workflow it is a job of, when it is one. */
  workflow: string | null
  state: JobState
  url: string | null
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
  /** How many of its head's checks are fine of how many, `null` when unknown. */
  counts: CheckCounts | null
  /** Its head commit: whose checks a hover lists. `''` when unknown. */
  headSha: string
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

/** A licence, as GitHub reads it from the repository's files. */
export interface Licence {
  /** The SPDX identifier (`MIT`, `GPL-3.0`), or `null` for one GitHub could not name. */
  spdx: string | null
  name: string
}

/** A release on GitHub. */
export interface Release {
  tag: string
  name: string
  /** When it was published; a draft's creation, until it is. */
  publishedAt: string
  url: string
  prerelease: boolean
  /** Not published yet: visible to those who can push. */
  draft: boolean
}

/** An issue (SPECS §5.6): open, or one of the recently closed a card shows greyed. */
export interface Issue {
  /** `owner/name` of the repository it is in. */
  repo: string
  number: number
  title: string
  url: string
  author: Person
  state: 'open' | 'closed'
  /** Why it was closed, in GitHub's words; `null` while open. */
  reason: 'completed' | 'not_planned' | 'duplicate' | null
  createdAt: string
  updatedAt: string
  closedAt: string | null
  comments: number
  labels: Label[]
  assignees: Person[]
}

/** What the default branch holds that the latest release does not (SPECS §5.7). */
export interface Unreleased {
  /** The latest release's tag, compared with the default branch. */
  tag: string
  /** Commits on the default branch since it. */
  commits: number
  /** The comparison, on GitHub. */
  url: string
}

/**
 * What GitHub says of a repository beyond its activity (SPECS §6.2): the
 * Repository column's facts. Read with one GraphQL query, again only when the
 * repository was pushed to since (§3.2).
 */
export interface RepoInfo {
  homepage: string | null
  topics: string[]
  licence: Licence | null
  /** Languages by share of the code, biggest first, the shares adding up to one. */
  languages: Array<{ name: string; share: number }>
  watchers: number
  forks: number
  /** Open issues. */
  issues: number
  /** Commits on the default branch, or `null` on an empty repository. */
  commits: number | null
  createdAt: string
  /** Kilobytes, as GitHub counts them. */
  size: number
  release: Release | null
  releases: number
  tags: number
  /** The packages the repository's own files say it publishes (§3.5). */
  packages: PackageRef[]
  /** How its pull requests may be merged, as its settings allow. */
  mergeMethods: MergeMethod[]
  /** The repository's last push when this was read: read again once it moves. */
  pushedAt: string
}

/** How a pull request is merged: a merge commit, squashed into one, or rebased onto the base. */
export type MergeMethod = 'merge' | 'squash' | 'rebase'

/** A manual workflow's input, as its file declares it under `on.workflow_dispatch.inputs`. */
export interface WorkflowInput {
  name: string
  description: string
  required: boolean
  type: 'string' | 'boolean' | 'choice' | 'number' | 'environment'
  /** The default, as a string; `''` for none. */
  default: string
  /** A choice's options. */
  options: string[]
}

/**
 * Something the reader asks ght to do on GitHub (SPECS §3.8), confirmed on
 * the page first and done by the engine — or a question one needs answered
 * first: which inputs a manual workflow asks for.
 */
export type Action =
  | { kind: 'rerun-failed'; repo: string; run: number }
  | { kind: 'cancel-run'; repo: string; run: number }
  | { kind: 'workflow-inputs'; repo: string; workflow: number }
  | { kind: 'checks'; repo: string; sha: string }
  | { kind: 'dispatch'; repo: string; workflow: number; ref: string; inputs: Record<string, string> }
  | { kind: 'mark-read'; thread: string }
  | { kind: 'mark-all-read' }
  | { kind: 'approve'; repo: string; pull: number; body: string }
  | { kind: 'merge'; repo: string; pull: number; method: MergeMethod }
  | { kind: 'commit'; repo: string; sha: string }
  | { kind: 'diff'; repo: string; sha: string; path: string }
  | { kind: 'blob'; repo: string; ref: string; path: string }
  | { kind: 'git'; repo: string; git: GitOp }

/**
 * What a working clone can be asked to do (SPECS §3.9): each one git command,
 * or two, run by the engine's host in the clone. The page confirms the ones
 * that reach GitHub or cannot be taken back; the engine checks every one
 * again (src/engine/working.ts) and never pushes with force.
 */
export type GitOp =
  | { op: 'clone' }
  | { op: 'remove' }
  | { op: 'fetch' }
  | { op: 'pull' }
  | { op: 'push'; branch: string }
  | { op: 'switch'; branch: string }
  | { op: 'checkout'; sha: string }
  | { op: 'branch-create'; name: string; at: string; switch: boolean }
  | { op: 'branch-rename'; from: string; to: string }
  | { op: 'branch-delete'; name: string; force: boolean }
  | { op: 'branch-delete-remote'; name: string }
  | { op: 'merge'; ref: string }
  | { op: 'cherry-pick'; sha: string }
  | { op: 'revert'; sha: string }
  | { op: 'abort' }
  | { op: 'continue' }
  | { op: 'resolve'; paths: string[]; side: 'ours' | 'theirs' }
  | { op: 'tag-create'; name: string; at: string; message: string }
  | { op: 'tag-delete'; name: string }
  | { op: 'tag-push'; name: string }
  | { op: 'reset'; to: string; mode: 'soft' | 'mixed' | 'hard' }
  | { op: 'stash'; message: string }
  | { op: 'stash-apply'; index: number; drop: boolean }
  | { op: 'stash-drop'; index: number }
  | { op: 'stage'; paths: string[] }
  | { op: 'unstage'; paths: string[] }
  | { op: 'discard'; paths: string[] }
  | { op: 'commit'; message: string }

/** One file of a commit, as GitHub lists it: what changed, and by how much. */
export interface CommitFile {
  path: string
  /** Renamed from, for a rename. */
  from: string | null
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed' | 'unchanged'
  additions: number
  deletions: number
}

/** Everything known of one commit, read when it is chosen in the full-window Tree (SPECS §6.6). */
export interface CommitDetail {
  sha: string
  /** The whole message: the subject, then the body. */
  message: string
  author: Person
  /** When it was written, and when committed, which differ after a rebase or a cherry-pick. */
  authoredAt: string
  committedAt: string
  parents: string[]
  files: CommitFile[]
  /** More files than could be listed: past GitHub's three thousand. */
  more: boolean
  additions: number
  deletions: number
  url: string
  /** Where it was read: the working clone, which has every commit made there, or GitHub. */
  source: 'clone' | 'github'
  /** What it is compared with: its first parent, or `null` for a first commit. */
  base: string | null
}

/** One file's change in a commit, as the diff browser draws it (SPECS §6.7). */
export interface FileDiff {
  path: string
  from: string | null
  status: CommitFile['status']
  /** The unified diff's hunks, from the first `@@`; `null` when there is none to show. */
  patch: string | null
  binary: boolean
  /** The source would not give it whole: GitHub leaves a file's patch out past its limits. */
  tooLarge: boolean
  additions: number
  deletions: number
}

/** A file as it is at a commit: the lines a diff leaves out, or an image shown before and after. */
export interface FileBlob {
  path: string
  ref: string
  /** Its text, or `null`: binary, or too large to read. */
  text: string | null
  binary: boolean
  size: number
  tooLarge: boolean
  /** An image, as a data URL. */
  image: string | null
}

export interface ActionResult {
  ok: boolean
  /** What happened, or why not, in a sentence. */
  message: string
  /** For `workflow-inputs`: what the workflow asks for. */
  inputs?: WorkflowInput[]
  /** For `checks`: a commit's checks, one by one. */
  checks?: CheckItem[]
  /** For `commit`: everything known of it. */
  commit?: CommitDetail
  /** For `diff`: one file's change. */
  diff?: FileDiff
  /** For `blob`: a file at a commit. */
  blob?: FileBlob
}

/** Where a package is published: the three registries ght reads (SPECS §3.5). */
export type Registry = 'pypi' | 'bioconductor' | 'bioconda'

export interface PackageRef {
  registry: Registry
  /** The name on that registry: `metator`, `HiContacts`, `bioconductor-hicontacts`. */
  name: string
}

/** A build on Bioconductor's build machines, in the badge's words. */
export type BuildState = 'ok' | 'warnings' | 'error' | 'timeout' | 'unknown'

/** What a registry says of one package. */
export interface PackageInfo extends PackageRef {
  /** The package's page on the registry. */
  url: string
  /** What the registry serves: PyPI's and bioconda's latest version, Bioconductor's release. */
  version: string | null
  /** When that version was published, where the registry says. */
  publishedAt: string | null
  /** Downloads, over the period the registry counts them in. */
  downloads: { count: number; period: 'last month' | 'all time'; label: string } | null
  /** Bioconductor's devel version. */
  devel: string | null
  /** Bioconductor's builds of the release and of devel. */
  build: { release: BuildState; devel: BuildState } | null
  /** Bioconductor: `1005 / 2521` by downloads, and how many years the package has been in. */
  rank: string | null
  years: number | null
  /** PyPI: the Pythons it installs on (`>=3.10`). */
  requires: string | null
  /** What could not be read, in a sentence; the rest is still drawn. */
  problem: string | null
  /** When the registry was last asked. */
  checkedAt: string
}

/** A name that points at a commit of the history graph. */
export interface GraphRef {
  /** `remote`: a working clone's copy of a branch on GitHub (`origin/<name>`), drawn where it differs from the branch here. */
  kind: 'branch' | 'tag' | 'pull' | 'remote'
  /** The branch or tag name, or the pull request's number. */
  name: string
}

/** A ref of a history clone and the commit it points at, as the engine reads them before choosing what to draw. */
export interface RefHead extends GraphRef {
  sha: string
  /** The author of the commit it points at, as git has it. */
  author: string
  date: string
}

/**
 * A branch of the selected repository's history, and whether the graph draws
 * it (SPECS §3.6): every branch is listed, drawn or not, so that one click
 * shows or hides it.
 */
export interface GraphBranch {
  name: string
  sha: string
  author: string
  date: string
  /** The repository's default branch: always drawn. */
  isDefault: boolean
  /**
   * Why it is not drawn — a pattern of the board's, a bot's newest commit, or
   * a hand — or `null` when it is.
   */
  hiddenBy: 'pattern' | 'bot' | 'hand' | null
  /** The rule that would hide it — a pattern, or `bot` — whether or not it is hidden. */
  rule: string | null
  /** Drawn by hand over that rule. */
  shownByHand: boolean
}

/** One commit of a repository's history, as `git log` reads it from ght's own clone (SPECS §3.6). */
export interface GraphCommit {
  sha: string
  parents: string[]
  subject: string
  /** The author's name as git has it: no login, no email. */
  author: string
  /** When it was committed: the order the graph is drawn in. */
  date: string
  refs: GraphRef[]
}

/**
 * The history of the selected repository (SPECS §3.6, §6.2): every branch,
 * tag and open pull request, newest first, from a history-only clone the
 * engine keeps.
 */
export interface Graph {
  key: string
  /**
   * `cloning` the first time, `fetching` when an older copy is being brought
   * up to date (its commits are drawn meanwhile), `ready`, `failed`, or
   * `unavailable` when there is no git to clone with.
   */
  state: 'cloning' | 'fetching' | 'ready' | 'failed' | 'unavailable'
  /** A sentence on the state, for the column to say. */
  message: string
  /** Newest first, every commit after its children: those of the branches drawn. */
  commits: GraphCommit[]
  /** Every branch, drawn or not, and why. */
  branches: GraphBranch[]
  /** More history exists than was read. */
  truncated: boolean
  /** While cloning, how far: 0 to 1, or `null` when git does not say. */
  progress: number | null
  /** When the clone was last brought up to date. */
  fetchedAt: string | null
}

/** How a file of a working clone differs, on one side: in the index (staged) or in the working tree. */
export type FileState = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'typechange' | 'untracked'

/** A file of a working clone that differs from its HEAD, from its index, or both (SPECS §3.9). */
export interface WorkingFile {
  path: string
  /** Renamed or copied from. */
  from: string | null
  /** What is staged for the next commit, or `null`. */
  staged: FileState | null
  /** What is changed and not staged, or `null`; an untracked file is `untracked` here. */
  unstaged: FileState | null
  /** Changed on both sides of a merge, a cherry-pick or a revert: to resolve, then stage. */
  conflicted: boolean
}

/** A local branch of a working clone. */
export interface WorkingBranch {
  name: string
  sha: string
  /** The branch it follows on GitHub (`origin/<name>`), or `null`. */
  upstream: string | null
  ahead: number
  behind: number
  /** It followed a branch GitHub no longer has. */
  gone: boolean
}

export interface WorkingStash {
  index: number
  message: string
  date: string
}

/**
 * The selected repository's working clone (SPECS §3.9): a full clone in the
 * folder the reader chose, where ght switches, makes and deletes branches,
 * merges, cherry-picks, reverts, tags, resets, stashes, stages and commits,
 * fetches, pulls and pushes.
 */
export interface Working {
  key: string
  /** Where it is, or would be, on this machine. */
  path: string
  /**
   * `absent`: none made yet; `cloning`; `ready`; `busy` while an operation
   * runs; `failed` when it could not be read; `unavailable` when this engine
   * keeps none (no folder chosen, no git, a browser tab), `message` says why.
   */
  state: 'absent' | 'cloning' | 'ready' | 'busy' | 'failed' | 'unavailable'
  message: string
  /** The branch checked out, or `null` when HEAD is a commit of its own (detached). */
  branch: string | null
  head: string | null
  /** What the branch checked out follows on GitHub, and how far apart they are. */
  upstream: { name: string; ahead: number; behind: number; gone: boolean } | null
  branches: WorkingBranch[]
  /** The branches GitHub has, as the last fetch saw them, by name. */
  remote: string[]
  tags: string[]
  files: WorkingFile[]
  /** Files changed beyond the ones listed: a clone with thousands lists the first. */
  moreFiles: number
  stashes: WorkingStash[]
  /** A merge, cherry-pick or revert stopped on conflicts — or a rebase begun outside ght — waiting to go on or be abandoned. */
  operation: { kind: 'merge' | 'cherry-pick' | 'revert' | 'rebase'; what: string } | null
  /** The clone's history: its branches, GitHub's as last fetched, and its tags, newest first. */
  commits: GraphCommit[]
  truncated: boolean
  /** While cloning, how far: 0 to 1, or `null` when git does not say. */
  progress: number | null
  readAt: string | null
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
  /** What GitHub says beyond the activity, once read; `null` until then. */
  info: RepoInfo | null
  /** What the registries say of the packages {@link RepoInfo.packages} names. */
  packages: PackageInfo[]
  /** Open issues, most recently updated first (SPECS §5.6). */
  issues: Issue[]
  /** The few most recently closed, newest first: drawn greyed unless *only open*. */
  closedIssues: Issue[]
  /** The latest releases, newest first, drafts among them for those who can push (SPECS §5.7). */
  releases: Release[]
  /** What the default branch holds since the latest release; `null` with none, or not read yet. */
  unreleased: Unreleased | null
  /** What could not be read, in a sentence each, for the card to say. */
  problems: string[]
  /** Whether each part has been read at least once; a card says *reading…* until it has. */
  loaded: { branches: boolean; pulls: boolean; runs: boolean; issues: boolean; releases: boolean }
}

/** One of the two queues a maintainer works from (SPECS §5.2). */
export interface Queues {
  /** Open pull requests anywhere on GitHub that ask for your review. */
  review: Pull[]
  /** Your own open pull requests in repositories ght does not track. */
  elsewhere: Pull[]
  loaded: boolean
}

/** What a notification is about. */
export type NoticeKind = 'pull' | 'issue' | 'release' | 'commit' | 'discussion' | 'run' | 'alert' | 'other'

/**
 * Why GitHub told you, in ght's words for its `reason`: a review asked of
 * you, a mention (of you or of a team of yours), an assignment, a thread you
 * opened, commented in or changed, a run of yours, one you watch or
 * subscribed to, an invitation, a security alert, a deployment awaiting your
 * approval.
 */
export type NoticeReason = 'review' | 'mention' | 'team' | 'assign' | 'author' | 'comment' | 'state' | 'ci' | 'subscribed' | 'manual' | 'invitation' | 'security' | 'approval' | 'other'

/** One unread notification of yours (SPECS §6.3): a thread on GitHub, where something happened. */
export interface Notice {
  /** GitHub's id for the thread. */
  id: string
  /** `owner/name` of the repository it is in, tracked or not. */
  repo: string
  kind: NoticeKind
  reason: NoticeReason
  title: string
  /** Where it is on GitHub: a pull request or an issue at its latest comment, a commit, a release, the runs. */
  url: string
  /** A pull request's or an issue's number. */
  number: number | null
  updatedAt: string
}

/** Your unread notifications, as GitHub's inbox holds them (SPECS §3.2, §6.3). */
export interface Inbox {
  /** Newest first. */
  notices: Notice[]
  /** More are unread than were read: the rest are on GitHub. */
  more: boolean
  /** Whether it has been read at least once. */
  loaded: boolean
  /** Why it could not be read, in a sentence; `null` when it was. */
  problem: string | null
}

/** One repository whose events ght asked `gh webhook forward` for (SPECS §3.7). */
export interface HookRepo {
  key: string
  /** `starting` until GitHub says the webhook is live; `failed` when it stopped, with why, until it is tried again. */
  state: 'starting' | 'live' | 'failed'
  /** When its last event arrived. */
  lastEvent: string | null
  /** What went wrong, in the forwarder's words, or `''`. */
  message: string
}

/** Webhook forwarding, as the status bar says it (SPECS §3.7). */
export interface Hooks {
  /** `off` when the configuration asks for none, `unavailable` when it cannot be done here, `on` otherwise. */
  state: 'off' | 'unavailable' | 'on'
  /** A sentence on the state: why it is unavailable, or what it does. */
  message: string
  /** How many repositories the configuration allows at most. */
  limit: number
  /** Each repository forwarded, the most recently active first. */
  repos: HookRepo[]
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
  /** Webhook forwarding: which repositories' events arrive as they happen (SPECS §3.7). */
  hooks: Hooks
  /**
   * Working clones (SPECS §3.9): whether this engine can keep any (a browser
   * tab cannot run git), the folder they are made in, the repositories that
   * have one there, and why none can be made now.
   */
  clones: { able: boolean; folder: string | null; repos: string[]; absent: string | null }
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
  /**
   * Branches the history leaves out unless shown by hand (SPECS §3.6): name
   * patterns, `*` standing for any run of characters, case ignored.
   */
  maskedBranches: string[]
  /** Leave out, too, a branch whose newest commit a bot made. */
  maskBotBranches: boolean
  /** Branches shown or hidden by hand, per repository, over the two rules above. */
  branches: Record<string, BranchChoice>
}

/** One repository's branches shown or hidden by hand. */
export interface BranchChoice {
  shown: string[]
  hidden: string[]
}

/**
 * The branches no reader of a history needs by default: published sites,
 * Bioconductor's release branches, and the branches bots and release tools
 * open and delete on their own.
 */
export const DEFAULT_MASKED_BRANCHES = [
  'gh-pages',
  'pages',
  'pages-archive',
  'RELEASE_*',
  'dependabot/*',
  'renovate/*',
  'pre-commit-ci*',
  'release-please--*',
  'changeset-release/*',
  'create-pull-request/*',
  'gh-readonly-queue/*',
  'snyk-*',
]

/** What the page may change about the configuration (SPECS §3.4). */
export interface ConfigPatch {
  layout?: Layout
  owners?: string[]
  include?: string[]
  exclude?: string[]
  /** How many of the repositories you administer have their events forwarded; 0: none (SPECS §3.7). */
  webhooks?: number
  /** The folder working clones are made in (SPECS §3.9): absolute, or under `~`; empty to have none. */
  clones?: string
}

export interface Snapshot {
  status: EngineStatus
  repos: RepoState[]
  queues: Queues
  layout: Layout
  /** The selected repository's history, while one is selected (SPECS §3.6). */
  graph: Graph | null
  /** Your unread notifications (SPECS §6.3). */
  inbox: Inbox
  /** The selected repository's working clone, or why there is none (SPECS §3.9). */
  working: Working | null
}

/** What changes, one message at a time, after the first snapshot. */
export type Change =
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'repo'; state: RepoState }
  | { type: 'drop'; key: string }
  | { type: 'queues'; queues: Queues }
  | { type: 'status'; status: EngineStatus }
  | { type: 'layout'; layout: Layout }
  | { type: 'graph'; graph: Graph | null }
  | { type: 'inbox'; inbox: Inbox }
  | { type: 'working'; working: Working | null }

export const DEFAULT_LAYOUT: Layout = { order: [], hidden: [], metarepos: [], idleMonths: 6, maskedBranches: DEFAULT_MASKED_BRANCHES, maskBotBranches: true, branches: {} }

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
    info: null,
    packages: [],
    issues: [],
    closedIssues: [],
    releases: [],
    unreleased: null,
    problems: [],
    loaded: { branches: false, pulls: false, runs: false, issues: false, releases: false },
  }
}

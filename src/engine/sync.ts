/**
 * The engine: what the desktop app's main process and `ght serve` run with a
 * `gh` token, and what keeps every card current (SPECS §3).
 *
 * **Discovery** lists the repositories of every owner the configuration names
 * (your own login by default), plus the ones it includes by name, less the
 * ones it excludes, every ten minutes.
 *
 * **Polling** asks about each part of each repository — its branches, its
 * open pull requests, its runs, a running run's jobs, its workflow files — on
 * that part's own clock, set by how recently the repository moved
 * (src/engine/schedule.ts). Every poll is a conditional REST request, free
 * when nothing changed; only a change sends the GraphQL query that reads the
 * detail. A run that starts or finishes marks its repository's commits and
 * pull requests stale, because their check rollups moved with it.
 *
 * **Everything is published as changes** (src/model.ts `Change`): a repository
 * whose state moved is sent whole, and the status — live, the budget, the
 * last sync — on its own. The engine never sends a diff it would have to get
 * right; the view rebuilds one card.
 */

import type { Action, ActionResult, Budget, Change, CommitDetail, CommitFile, ConfigPatch, EngineStatus, GitOp, Graph, GraphBranch, HookRepo, Hooks, Layout, PackageInfo, Person, Pull, Queues, Repo, RepoState, Snapshot, Working } from '../model'
import { REPO_KEY, activityOf, emptyState, repoKey } from '../model'
import { isOnBoard, normalizeLayout } from '../layout'
import { NO_HOOKS, applyChange, emptySnapshot, type EngineClient } from './client'
import { GitHub, GitHubError, type Resource } from './github'
import type { HistoryStore } from './history'
import { MAX_HOOKS, hookNews, type Forwarder } from './hooks'
import { checkAction } from './actions'
import { WORKFLOW_FILE_QUERY, dispatchInputs } from './workflows'
import { CHECKS_QUERY, INFO_QUERY, PULLS_QUERY, REFS_QUERY, UNRELEASED_QUERY, graphChecks, graphBranches, graphInfo, graphPulls, graphUnreleased, restCommit, restCommitFiles, restIssues, restJobs, restNotices, restPerson, restReleases, restRepo, restRuns, restWorkflows, searchPull } from './map'
import { MOST_BLOB, REACHES_GITHUB, readBlob, type Identity, type WorkingStore } from './working'
import { imageType } from '../diff'
import { Registries } from './registries'
import { drawsRef, judgeBranches, maskSignature } from '../branches'
import { budgetFactor, nextDue, tierOf, type Part } from './schedule'
import { isMoving } from './states'

export interface Config {
  /** Owners whose repositories are tracked; empty means the signed-in user alone. */
  owners: string[]
  /** More repositories, by `owner/name`, from owners not tracked whole. */
  include: string[]
  /** Repositories left out, by `owner/name`. */
  exclude: string[]
  /** How many of the repositories you administer have their webhooks forwarded; 0 or none: no forwarding (SPECS §3.7). */
  webhooks?: number
  /** The folder working clones are made in (SPECS §3.9): absolute, or under `~`; none until chosen. */
  clones?: string
}

export interface EngineOptions {
  token: string
  config: Config
  /** The board as the configuration file arranged it. */
  layout?: Layout
  configPath?: string
  fetch?: typeof fetch
  log?(message: string): void
  /** Keep a changed configuration: the host writes the file (node/start.ts). */
  persist?(config: Config, layout: Layout): void
  /** The history-only clones the Tree column draws from (SPECS §3.6); none, and the column says why. */
  history?: HistoryStore
  /** The package registries (SPECS §3.5); made with {@link fetch} when not given. */
  registries?: Registries
  /** Webhook forwarding (SPECS §3.7); none, and every change waits for its poll. */
  hooks?: Forwarder
  /** Running in a browser tab, signed in with a token (SPECS §2.3): requests a cross-origin preflight lets through. */
  browser?: boolean
  /** Why this engine forwards no webhooks, when it cannot: said where the configuration asks for some. */
  hooksAbsent?: string
  /** Working clones (SPECS §3.9): the host runs git in them; none, and `workingAbsent` says why. */
  working?: WorkingStore
  workingAbsent?: string
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const DISCOVERY_EVERY = 10 * MINUTE
const QUEUES_EVERY = 2 * MINUTE
/** The inbox, at most this often: GitHub's `X-Poll-Interval` may ask for longer. */
const INBOX_EVERY = MINUTE
/** An inbox GitHub would not show is asked for again this much later. */
const INBOX_REFUSED = 10 * MINUTE
const CONCURRENCY = 4
const PARTS: Part[] = ['branches', 'pulls', 'runs', 'jobs', 'workflows', 'issues', 'releases']
const BRANCHES = 12
const HISTORY = 10
const HOUR = 60 * MINUTE
/** How many commits of the selected repository's history are drawn. */
const GRAPH_COMMITS = 300
/** A selection held this long is cloned or fetched: walking the board with `j` clones nothing on the way. */
const GRAPH_AFTER = 400
/** The selected repository's working clone is read again this often while it is selected: its files change outside ght. */
const WORKING_EVERY = 10 * SECOND
/** A folder for working clones as the configuration may name one: absolute, or under `~`. */
const FOLDER = /^(?:\/|~\/|~$)[^\u0000\n\r]{0,1023}$/

/** A failed read of a repository's info is tried again after this long. */
const INFO_RETRY = 10 * MINUTE
/** How often the registries are asked about a repository's packages, by how lately it moved; the selected one, a quarter of an hour. */
const PACKAGES_EVERY = { hot: HOUR, active: HOUR, warm: 6 * HOUR, cold: 6 * HOUR, focused: 15 * MINUTE }
/** Registry requests at once: other services, asked politely. */
const REGISTRY_AT_ONCE = 2

/** Everything the engine reads about a repository on a clock: GitHub's parts, its info, its packages. */
type Task = Part | 'info' | 'packages'

const id = (key: string, part: Task): string => `${key}\u0000${part}`

export class GitHubEngine implements EngineClient {
  readonly source = 'github' as const
  private state: Snapshot
  private readonly listeners = new Set<(change: Change) => void>()
  private readonly github: GitHub
  /** When each part of each repository was last asked about; 0 is *now*. */
  private readonly last = new Map<string, number>()
  private readonly busy = new Set<string>()
  /** Repositories whose commits' or pull requests' checks moved with a run. */
  private readonly stale = { branches: new Set<string>(), pulls: new Set<string>() }
  private readonly ownerKinds = new Map<string, 'org' | 'user'>()
  private readonly registries: Registries
  private running = 0
  private registryRunning = 0
  /**
   * The selected repository's history: a read waiting for the selection to
   * settle, the repositories being read — each on its own, so a long first
   * clone does not hold up the next selection — and those asked for again
   * while being read.
   */
  private graphTimer: ReturnType<typeof setTimeout> | null = null
  private readonly graphReading = new Set<string>()
  private readonly graphOwed = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private focused: string | null = null
  private discoveredAt = 0
  private discovering = false
  private queuesAt = 0
  private inboxAt = 0
  private inboxEvery = INBOX_EVERY
  /** What each repository's commits since its latest release were last counted against: the tag and the default branch's head. */
  private readonly compared = new Map<string, string>()
  /** Repositories whose info a webhook said moved (a release, a tag): read again whether or not they were pushed to. */
  private readonly infoOwed = new Set<string>()
  /** Whether webhooks can be forwarded here: unknown until asked, then `null` or why not. */
  private hookReason: string | null | undefined = undefined
  /** The selected repository's working clone (SPECS §3.9): when it was last read, a read under way, one owed, an operation running. */
  private workingAt = 0
  private workingReading = false
  private workingOwed = false
  private workingOp: { key: string; message: string } | null = null
  /** The repositories that have a working clone in the folder. */
  private readonly cloned = new Set<string>()
  /** The files GitHub listed for the last commits read, with their patches, for the diffs asked of them next. */
  private readonly commitFiles = new Map<string, Array<CommitFile & { patch: string | null }>>()
  private hookChecking = false
  private pausedUntil = 0
  private statusQueued = false
  /**
   * What is wrong right now, a sentence each, or `''`. The status is derived
   * from all of them at once ({@link recompute}), so that recovering from one
   * — the budget refilling — cannot report *live* over another that still
   * holds, such as an organisation that refused to be listed.
   */
  private readonly trouble = { signedOut: '', offline: '', rate: '', budget: '', owners: '' }

  constructor(private readonly options: EngineOptions) {
    this.github = new GitHub({ token: options.token, browser: options.browser === true, ...(options.fetch === undefined ? {} : { fetch: options.fetch }), onRate: (resource, budget) => this.onRate(resource, budget) })
    this.registries = options.registries ?? new Registries(options.fetch === undefined ? {} : { fetch: options.fetch })
    const empty = emptySnapshot('github')
    this.state = {
      ...empty,
      status: { ...empty.status, configPath: options.configPath ?? '', owners: options.config.owners, include: options.config.include, exclude: options.config.exclude, hooks: { ...NO_HOOKS, limit: hookLimit(options.config) }, clones: { able: false, folder: null, repos: [], absent: null } },
      layout: normalizeLayout(options.layout ?? empty.layout),
    }
    options.hooks?.listen({ event: (key, payload) => this.onHook(key, payload), state: (key, state, message) => this.onHookState(key, state, message) })
    this.state.status.clones = this.clonesStatus()
  }

  /**
   * Take a change of configuration from a page (SPECS §3.4): checked here,
   * whatever the page checked, then sent to every page and handed to the host
   * to write. New owners or lists mean a fresh discovery, now.
   */
  configure(patch: ConfigPatch): void {
    const config = this.options.config
    // What the page sends is checked as the file is (node/config.ts): an
    // entry that is not well formed is dropped, the rest kept.
    const list = (value: unknown, read: (item: string) => string | null): string[] | null =>
      Array.isArray(value) ? [...new Set(value.map((item) => (typeof item === 'string' ? read(item) : null)).filter((item): item is string => item !== null))] : null
    const owners = list(patch.owners, (item) => (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(item.trim()) ? item.trim() : null))
    const include = list(patch.include, parseRepoKey)
    const exclude = list(patch.exclude, parseRepoKey)
    const webhooks = typeof patch.webhooks === 'number' && Number.isInteger(patch.webhooks) ? Math.min(MAX_HOOKS, Math.max(0, patch.webhooks)) : null
    let rediscover = false
    if (owners !== null && JSON.stringify(owners) !== JSON.stringify(config.owners)) {
      config.owners = owners
      rediscover = true
    }
    if (include !== null && JSON.stringify(include) !== JSON.stringify(config.include)) {
      config.include = include
      rediscover = true
    }
    if (exclude !== null && JSON.stringify(exclude) !== JSON.stringify(config.exclude)) {
      config.exclude = exclude
      rediscover = true
    }
    if (patch.layout !== undefined) {
      const before = this.state.layout
      this.publish({ type: 'layout', layout: normalizeLayout(patch.layout) })
      // Branches shown or hidden: the selected history is read again from
      // the clone, without fetching (SPECS §3.6).
      const key = this.focused
      if (key !== null && this.state.graph?.key === key && maskSignature(before, key) !== maskSignature(this.state.layout, key)) void this.readGraph(key, false)
    }
    if (rediscover) {
      this.discoveredAt = 0
      this.setStatus({ owners: config.owners.length > 0 ? config.owners : this.state.status.owners, include: config.include, exclude: config.exclude })
    }
    if (webhooks !== null && webhooks !== hookLimit(config)) config.webhooks = webhooks
    // The folder for working clones: absolute or under ~, or empty for none.
    if (typeof patch.clones === 'string') {
      const folder = patch.clones.trim()
      if ((folder === '' || FOLDER.test(folder)) && folder !== (config.clones ?? '')) {
        if (folder === '') delete config.clones
        else config.clones = folder
        this.cloned.clear()
        this.setStatus({ clones: this.clonesStatus() })
        void this.scanClones()
        if (this.focused !== null) void this.readWorking(this.focused)
      }
    }
    // What is on the board, or how many may be forwarded, may have moved.
    if (webhooks !== null || patch.layout !== undefined) this.pickHooks()
    this.options.persist?.(config, this.state.layout)
  }

  start(): void {
    if (this.timer !== null) return
    void this.discover()
    this.timer = setInterval(() => this.tick(), SECOND)
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    this.options.hooks?.stop()
  }

  snapshot(): Snapshot {
    return this.state
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  refresh(key?: string): void {
    const keys = key === undefined ? this.state.repos.map((state) => state.repo.key) : [key]
    for (const each of keys) for (const part of [...PARTS, 'packages'] as Task[]) this.last.set(id(each, part), 0)
    if (key === undefined) {
      this.discoveredAt = 0
      this.queuesAt = 0
      this.inboxAt = 0
      // gh's webhook extension may have been installed since: asked again.
      if (this.hookReason !== null) this.hookReason = undefined
      if (this.pausedUntil !== Number.POSITIVE_INFINITY) this.pausedUntil = 0
    }
    if (this.focused !== null && keys.includes(this.focused)) {
      this.followGraph(false)
      void this.readWorking(this.focused)
    }
  }

  focus(key: string | null): void {
    const moved = key !== this.focused
    this.focused = key
    if (key !== null) for (const part of ['runs', 'jobs'] as Part[]) this.last.set(id(key, part), 0)
    this.setStatus({})
    if (moved) {
      this.followGraph(true)
      // Another repository's clone is never shown for this one, even for the moment a read takes.
      if (this.state.working !== null) this.publish({ type: 'working', working: null })
      if (key !== null) void this.readWorking(key)
    }
  }

  // ---- the actions (SPECS §3.8) -----------------------------------------------

  /**
   * Do what the page asked, once it was confirmed there: checked here first
   * (src/engine/actions.ts), whatever the page checked; then one request to
   * GitHub; then the parts it moved are polled at once. What the cards say
   * comes from GitHub, as ever, never from the action.
   */
  async act(value: unknown): Promise<ActionResult> {
    const action = checkAction(value, (key) => this.get(key) !== undefined)
    if (typeof action === 'string') return { ok: false, message: action }
    if (action.kind === 'git') return this.git(action.repo, action.git)
    try {
      return await this.perform(action)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.options.log?.(`${action.kind}: ${message}`)
      return { ok: false, message: `GitHub said no: ${message}` }
    }
  }

  private async perform(action: Action): Promise<ActionResult> {
    // A part polled now, or once GitHub has had a moment to act.
    const poll = (key: string, part: Part, after = 0): void => {
      if (after === 0) this.last.set(id(key, part), 0)
      else setTimeout(() => this.last.set(id(key, part), 0), after)
    }
    switch (action.kind) {
      case 'rerun-failed':
      case 'cancel-run': {
        const run = this.get(action.repo)?.runs.find((each) => each.id === action.run)
        const name = run === undefined ? `Run ${action.run}` : `${run.name} #${run.number}`
        await this.github.write('POST', `/repos/${action.repo}/actions/runs/${action.run}/${action.kind === 'cancel-run' ? 'cancel' : 'rerun-failed-jobs'}`)
        poll(action.repo, 'runs')
        poll(action.repo, 'runs', 4000)
        return { ok: true, message: action.kind === 'cancel-run' ? `${name} is being cancelled.` : `The failed jobs of ${name} are running again.` }
      }
      case 'commit': {
        // Questions too (SPECS §3.10): a commit, whole — from the working clone when it has it, unpushed ones too, else from GitHub.
        const local = await this.cloneWith(action.repo, action.sha)
        if (local !== null) return { ok: true, message: '', commit: await local.store.show(local.folder, action.repo, action.sha, this.get(action.repo)?.repo.url ?? `https://github.com/${action.repo}`) }
        return { ok: true, message: '', commit: (await this.githubCommit(action.repo, action.sha)).detail }
      }
      case 'diff': {
        const local = await this.cloneWith(action.repo, action.sha)
        if (local !== null) return { ok: true, message: '', diff: await local.store.diff(local.folder, action.repo, action.sha, action.path) }
        const files = this.commitFiles.get(`${action.repo}@${action.sha}`) ?? (await this.githubCommit(action.repo, action.sha)).files
        const file = files.find((each) => each.path === action.path)
        if (file === undefined) return { ok: false, message: `${action.path} is not among the files GitHub lists for that commit.` }
        // GitHub leaves a patch out for a binary file, a rename with nothing changed, and a diff past its limits.
        const changes = file.additions + file.deletions
        return { ok: true, message: '', diff: { path: file.path, from: file.from, status: file.status, patch: file.patch, binary: file.patch === null && changes === 0 && file.status !== 'renamed', tooLarge: file.patch === null && changes > 0, additions: file.additions, deletions: file.deletions } }
      }
      case 'blob': {
        const local = await this.cloneWith(action.repo, action.ref)
        if (local !== null) return { ok: true, message: '', blob: await local.store.blob(local.folder, action.repo, action.ref, action.path) }
        const answer = await this.github.get<Record<string, unknown>>(`/repos/${action.repo}/contents/${action.path.split('/').map(encodeURIComponent).join('/')}?ref=${action.ref}`)
        const data = typeof answer.data === 'object' && answer.data !== null && !Array.isArray(answer.data) ? answer.data : {}
        if (data['type'] !== 'file') return { ok: false, message: `${action.path} is not a file at that commit.` }
        const size = Number(data['size']) || 0
        // Past a megabyte GitHub sends no content here; past ght's own limit it is not read.
        const content = typeof data['content'] === 'string' && data['encoding'] === 'base64' && data['content'] !== '' ? data['content'].replace(/\s+/g, '') : null
        if (content === null || size > MOST_BLOB) return { ok: true, message: '', blob: { path: action.path, ref: action.ref, text: null, binary: false, size, tooLarge: true, image: null } }
        return { ok: true, message: '', blob: readBlob(action.path, action.ref, content, size, imageType(action.path)) }
      }
      case 'git':
        return this.git(action.repo, action.git)
      case 'checks': {
        // A question, not an action: a commit's checks, for the hover over its ring.
        const [owner, name] = action.repo.split('/')
        return { ok: true, message: '', checks: graphChecks(await this.github.graphql<unknown>(CHECKS_QUERY, { owner, name, oid: action.sha })) }
      }
      case 'workflow-inputs': {
        const flow = this.get(action.repo)?.workflows.find((each) => each.id === action.workflow)
        if (flow === undefined) return { ok: false, message: 'ght does not know that workflow.' }
        const [owner, name] = action.repo.split('/')
        const data = (await this.github.graphql<{ repository?: { object?: { text?: unknown } | null } | null }>(WORKFLOW_FILE_QUERY, { owner, name, expression: `HEAD:${flow.path}` })) ?? {}
        const text = data.repository?.object?.text
        if (typeof text !== 'string') return { ok: false, message: `${flow.path} could not be read on the default branch.` }
        const inputs = dispatchInputs(text)
        return inputs === null ? { ok: false, message: `${flow.name} cannot be started by hand: its file has no workflow_dispatch.` } : { ok: true, message: '', inputs }
      }
      case 'dispatch': {
        const flow = this.get(action.repo)?.workflows.find((each) => each.id === action.workflow)
        await this.github.write('POST', `/repos/${action.repo}/actions/workflows/${action.workflow}/dispatches`, { ref: action.ref, inputs: action.inputs })
        // The run is made a moment after GitHub answers.
        poll(action.repo, 'runs', 3000)
        poll(action.repo, 'runs', 10_000)
        return { ok: true, message: `${flow?.name ?? 'The workflow'} is starting on ${action.ref}.` }
      }
      case 'mark-read': {
        await this.github.write('PATCH', `/notifications/threads/${action.thread}`)
        const inbox = this.state.inbox
        this.publish({ type: 'inbox', inbox: { ...inbox, notices: inbox.notices.filter((notice) => notice.id !== action.thread) } })
        return { ok: true, message: 'Marked read.' }
      }
      case 'mark-all-read': {
        await this.github.write('PUT', '/notifications', { last_read_at: new Date().toISOString(), read: true })
        this.publish({ type: 'inbox', inbox: { ...this.state.inbox, notices: [], more: false } })
        setTimeout(() => {
          this.inboxAt = 0
        }, 5000)
        return { ok: true, message: 'Every notification is marked read.' }
      }
      case 'approve': {
        await this.github.write('POST', `/repos/${action.repo}/pulls/${action.pull}/reviews`, action.body.trim() === '' ? { event: 'APPROVE' } : { event: 'APPROVE', body: action.body })
        this.stale.pulls.add(action.repo)
        poll(action.repo, 'pulls')
        return { ok: true, message: `#${action.pull} is approved.` }
      }
      case 'merge': {
        await this.github.write('PUT', `/repos/${action.repo}/pulls/${action.pull}/merge`, { merge_method: action.method })
        this.stale.pulls.add(action.repo)
        this.stale.branches.add(action.repo)
        poll(action.repo, 'pulls')
        poll(action.repo, 'branches')
        poll(action.repo, 'runs', 3000)
        return { ok: true, message: `#${action.pull} is merged${action.method === 'squash' ? ', squashed' : action.method === 'rebase' ? ', rebased' : ''}.` }
      }
    }
  }

  // ---- publishing -----------------------------------------------------------

  private publish(change: Change): void {
    this.state = applyChange(this.state, change)
    for (const listener of this.listeners) listener(change)
  }

  private get(key: string): RepoState | undefined {
    return this.state.repos.find((state) => state.repo.key === key)
  }

  private update(key: string, change: (state: RepoState) => RepoState): void {
    const state = this.get(key)
    if (state === undefined) return
    const next = change(state)
    next.activity = activityOf(next)
    this.publish({ type: 'repo', state: next })
  }

  /** Merge into the status and send it, at most once a tick: rate headers arrive with every response. */
  private setStatus(patch: Partial<EngineStatus>): void {
    this.state = { ...this.state, status: { ...this.state.status, ...patch } }
    if (this.statusQueued) return
    this.statusQueued = true
    setTimeout(() => {
      this.statusQueued = false
      const now = Date.now()
      const hot = this.state.repos.filter((state) => tierOf(state, now, state.repo.key === this.focused) === 'hot').length
      this.publish({ type: 'status', status: { ...this.state.status, hot } })
    }, 250)
  }

  private onRate(resource: Resource, budget: Budget): void {
    this.setStatus({ rate: { ...this.state.status.rate, [resource]: budget } })
  }

  /** A request answered: GitHub is reachable and not refusing, so those two troubles are over. */
  private synced(): void {
    const status = this.state.status
    const cleared = this.trouble.offline !== '' || this.trouble.rate !== ''
    this.trouble.offline = ''
    this.trouble.rate = ''
    if (!cleared && status.state !== 'starting' && status.lastSync !== null && Date.now() - Date.parse(status.lastSync) < SECOND) return
    this.setStatus({ lastSync: new Date().toISOString() })
    this.recompute()
  }

  /** The state and its sentence, from every trouble at once, the gravest first. */
  private recompute(): void {
    const { signedOut, offline, rate, budget, owners } = this.trouble
    if (signedOut !== '') this.setStatus({ state: 'signed-out', message: signedOut })
    else if (offline !== '') this.setStatus({ state: 'offline', message: offline })
    else if (rate !== '' || budget !== '' || owners !== '') this.setStatus({ state: 'degraded', message: [rate, budget, owners].filter((line) => line !== '').join(' ') })
    else if (this.state.status.me !== null) this.setStatus({ state: 'live', message: this.liveMessage() })
  }

  private liveMessage(): string {
    const login = this.state.status.me?.login ?? 'you'
    return `Signed in to GitHub as ${login} through gh. Every poll is conditional: an unchanged answer costs nothing.`
  }

  // ---- the clock ------------------------------------------------------------

  /** How much slower to go, from the worse of the two budgets that polling spends. */
  private factor(): number {
    const { core, graphql } = this.state.status.rate
    return Math.max(core === null ? 1 : budgetFactor(core.remaining, core.limit), graphql === null ? 1 : budgetFactor(graphql.remaining, graphql.limit))
  }

  private tick(): void {
    const now = Date.now()
    if (now < this.pausedUntil) return
    if (this.discoveredAt === 0 || now - this.discoveredAt > DISCOVERY_EVERY) {
      if (!this.discovering) void this.discover()
      if (this.discoveredAt === 0) return
    }
    if (now - this.queuesAt > QUEUES_EVERY) void this.queues()
    if (now - this.inboxAt > this.inboxEvery) void this.inbox()
    const working = this.state.working
    if (working !== null && working.key === this.focused && working.state === 'ready' && now - this.workingAt > WORKING_EVERY) void this.readWorking(working.key)

    const factor = this.factor()
    if (!Number.isFinite(factor)) {
      const { core, graphql } = this.state.status.rate
      const spent = [core, graphql].filter((bucket): bucket is Budget => bucket !== null && bucket.remaining / Math.max(1, bucket.limit) <= 0.02)
      const until = Math.max(...spent.map((bucket) => Date.parse(bucket.reset)), now + MINUTE)
      this.pausedUntil = until
      this.trouble.budget = `The hourly budget is nearly spent: polling waits until ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`
      this.recompute()
      return
    }
    if (this.trouble.budget !== '') {
      this.trouble.budget = ''
      this.recompute()
    }

    const due: Array<{ at: number; activity: string; key: string; part: Part }> = []
    for (const state of this.state.repos) {
      const key = state.repo.key
      // A repository the reader took off the board is still tracked — the
      // drawer lists it, a click puts it back — but polled as cold.
      const tier = this.state.layout.hidden.includes(key) && key !== this.focused ? 'cold' : tierOf(state, now, key === this.focused)
      for (const part of PARTS) {
        if (part === 'jobs' && !state.runs.some((run) => run.state === 'running')) continue
        if (state.repo.archived && part !== 'branches') continue
        const which = id(key, part)
        if (this.busy.has(which)) continue
        const last = this.last.get(which) ?? 0
        const at = last === 0 ? 0 : nextDue(last, key, tier, part, factor)
        if (at <= now) due.push({ at, activity: state.activity, key, part })
      }
    }
    due.sort((a, b) => a.at - b.at || (a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : 0))
    for (const task of due) {
      if (this.running >= CONCURRENCY) break
      void this.run(task.key, task.part)
    }

    // Then, with what concurrency is left, what is read on change rather than
    // on a clock: a repository's info, once it was pushed to since it was
    // read (SPECS §3.2); and, on a slow clock of their own, its packages.
    const later = [...this.state.repos].sort((a, b) => (a.repo.key === this.focused ? -1 : b.repo.key === this.focused ? 1 : a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : 0))
    for (const state of later) {
      const key = state.repo.key
      if (this.running < CONCURRENCY && !this.busy.has(id(key, 'info')) && (state.info === null || state.info.pushedAt !== state.repo.pushedAt || this.infoOwed.has(key))) {
        const last = this.last.get(id(key, 'info')) ?? 0
        if (last === 0 || now - last >= INFO_RETRY) void this.run(key, 'info')
      }
      if (this.registryRunning < REGISTRY_AT_ONCE && state.info !== null && state.info.packages.length > 0 && !this.busy.has(id(key, 'packages'))) {
        const last = this.last.get(id(key, 'packages')) ?? 0
        const every = key === this.focused ? PACKAGES_EVERY.focused : PACKAGES_EVERY[tierOf(state, now, false)]
        if (last === 0 || now - last >= every) void this.runPackages(key)
      }
    }
  }

  private async run(key: string, part: Part | 'info'): Promise<void> {
    const which = id(key, part)
    this.busy.add(which)
    this.running += 1
    this.last.set(which, Date.now())
    // A webhook that says the info moved again while it is read owes another read.
    const owed = part === 'info' && this.infoOwed.delete(key)
    try {
      if (part === 'branches') await this.branches(key)
      else if (part === 'pulls') await this.pulls(key)
      else if (part === 'runs') await this.runs(key)
      else if (part === 'jobs') await this.jobs(key)
      else if (part === 'info') await this.info(key)
      else if (part === 'issues') await this.issues(key)
      else if (part === 'releases') await this.releases(key)
      else await this.workflows(key)
      this.synced()
      // The info is read again on the next push, not on a clock: only a
      // failure holds it back, for INFO_RETRY.
      if (part === 'info') this.last.set(which, 0)
      else this.clearProblem(key, part)
    } catch (error) {
      if (owed) this.infoOwed.add(key)
      if (part === 'info') this.infoFailed(error, key)
      else this.fail(error, key, part)
    } finally {
      this.busy.delete(which)
      this.running -= 1
    }
  }

  /** The packages of one repository, from the registries: not GitHub, so on a budget of their own. */
  private async runPackages(key: string): Promise<void> {
    const which = id(key, 'packages')
    this.busy.add(which)
    this.registryRunning += 1
    this.last.set(which, Date.now())
    try {
      await this.packages(key)
    } finally {
      this.busy.delete(which)
      this.registryRunning -= 1
    }
  }

  private fail(error: unknown, key: string | null, part: Part | 'discovery' | 'queues' | 'inbox'): void {
    const problem = error instanceof GitHubError ? error : new GitHubError(error instanceof Error ? error.message : String(error), -1)
    this.options.log?.(`${key ?? ''} ${part}: ${problem.message}`)
    if (problem.isAuth) {
      this.pausedUntil = Number.POSITIVE_INFINITY
      this.trouble.signedOut = problem.message
      this.recompute()
      return
    }
    if (problem.isRateLimit) {
      this.pausedUntil = problem.retryAt ?? Date.now() + MINUTE
      this.trouble.rate = `${problem.message} Polling resumes at ${new Date(this.pausedUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`
      this.recompute()
      return
    }
    if (problem.isOffline) {
      this.pausedUntil = Date.now() + 15 * SECOND
      this.trouble.offline = `${problem.message} Trying again every fifteen seconds.`
      this.recompute()
      return
    }
    if (key === null) return
    // The detail behind a part failed, not its list: the next poll's list may
    // well be a free 304, which must not read as *nothing to do* — so the
    // detail stays owed until it has been read.
    if (part === 'branches') this.stale.branches.add(key)
    if (part === 'pulls') this.stale.pulls.add(key)
    // A repository that refuses one part — Actions turned off, a branch list on
    // an empty repository — says so on its card, and is asked again on its
    // tier's clock like everything else.
    const words = { ...PART_WORDS, discovery: '', queues: '', inbox: '' }[part]
    this.update(key, (state) => ({
      ...state,
      loaded: {
        branches: state.loaded.branches || part === 'branches',
        pulls: state.loaded.pulls || part === 'pulls',
        runs: state.loaded.runs || part === 'runs' || part === 'workflows',
        issues: state.loaded.issues || part === 'issues',
        releases: state.loaded.releases || part === 'releases',
      },
      problems: [...state.problems.filter((line) => !line.startsWith(words)), `${words} could not be read: ${problem.message}`],
    }))
  }

  private clearProblem(key: string, part: Part): void {
    const words = PART_WORDS[part]
    const state = this.get(key)
    if (state === undefined || !state.problems.some((line) => line.startsWith(words))) return
    this.update(key, (current) => ({ ...current, problems: current.problems.filter((line) => !line.startsWith(words)) }))
  }

  // ---- discovery --------------------------------------------------------------

  private async discover(): Promise<void> {
    this.discovering = true
    try {
      let me = this.state.status.me
      if (me === null) {
        me = restPerson((await this.github.get<unknown>('/user')).data)
        this.setStatus({ me, message: this.liveMessage() })
      }
      const owners = this.options.config.owners.length > 0 ? this.options.config.owners : [me.login ?? '']
      const found: Repo[] = []
      // One owner that cannot be listed — an organisation that restricts what
      // an OAuth app may see, a login misspelt in the configuration — costs
      // that owner's cards and a line in the status, not every other owner's.
      const refused: string[] = []
      for (const owner of owners.filter((name) => name !== '')) {
        try {
          const path = await this.ownerPath(owner, me)
          const answer = await this.github.getAll<unknown>(path)
          for (const item of answer.data) {
            const repo = restRepo(item)
            if (repo !== null && repo.owner.toLowerCase() === owner.toLowerCase()) found.push(repo)
          }
        } catch (error) {
          if (error instanceof GitHubError && (error.isAuth || error.isOffline || error.isRateLimit)) throw error
          refused.push(`${owner} (${error instanceof Error ? error.message : String(error)})`)
        }
      }
      for (const key of this.options.config.include) {
        if (found.some((repo) => repo.key.toLowerCase() === key.toLowerCase())) continue
        try {
          const repo = restRepo((await this.github.get<unknown>(`/repos/${key}`)).data)
          if (repo !== null) found.push(repo)
        } catch (error) {
          this.options.log?.(`include ${key}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      const excluded = new Set(this.options.config.exclude.map((key) => key.toLowerCase()))
      const repos = found.filter((repo) => !excluded.has(repo.key.toLowerCase()))
      const keys = new Set(repos.map((repo) => repo.key))
      for (const repo of repos) {
        const held = this.get(repo.key)
        if (held === undefined) {
          this.publish({ type: 'repo', state: emptyState(repo) })
          continue
        }
        const merged: Repo = { ...repo, parent: repo.parent ?? held.repo.parent }
        if (JSON.stringify(merged) !== JSON.stringify(held.repo)) this.update(repo.key, (state) => ({ ...state, repo: merged }))
      }
      for (const state of this.state.repos) if (!keys.has(state.repo.key)) this.publish({ type: 'drop', key: state.repo.key })
      // A selection made before its repository was known — a reload on
      // `#commits/owner/name` — has its history read now.
      if (this.focused !== null && keys.has(this.focused) && this.state.graph === null) this.followGraph(true)
      this.discoveredAt = Date.now()
      this.trouble.owners = refused.length === 0 ? '' : `Could not list the repositories of ${refused.join('; ')}.`
      this.setStatus({ owners, me, lastSync: new Date().toISOString() })
      // Which of them have a working clone already, made earlier or by hand.
      void this.scanClones()
      this.recompute()
      this.pickHooks()
    } catch (error) {
      // Asked again in half a minute rather than in ten.
      this.discoveredAt = this.discoveredAt === 0 ? 0 : Date.now() - DISCOVERY_EVERY + 30 * SECOND
      this.fail(error, null, 'discovery')
      if (this.discoveredAt === 0 && this.state.status.state === 'starting') this.pausedUntil = Math.max(this.pausedUntil, Date.now() + 30 * SECOND)
    } finally {
      this.discovering = false
    }
  }

  /** The list of an owner's repositories: yours with private ones, an organisation's, or another user's public ones. */
  private async ownerPath(owner: string, me: Person): Promise<string> {
    if (me.login !== null && owner.toLowerCase() === me.login.toLowerCase()) return '/user/repos?affiliation=owner&per_page=100&sort=pushed'
    let kind = this.ownerKinds.get(owner)
    if (kind === undefined) {
      const user = (await this.github.get<{ type?: string }>(`/users/${encodeURIComponent(owner)}`)).data
      kind = user.type === 'Organization' ? 'org' : 'user'
      this.ownerKinds.set(owner, kind)
    }
    return kind === 'org' ? `/orgs/${encodeURIComponent(owner)}/repos?type=all&per_page=100&sort=pushed` : `/users/${encodeURIComponent(owner)}/repos?type=owner&per_page=100&sort=pushed`
  }

  private async queues(): Promise<void> {
    this.queuesAt = Date.now()
    try {
      const search = async (query: string): Promise<unknown[]> => {
        const answer = await this.github.get<{ items?: unknown[] }>(`/search/issues?q=${encodeURIComponent(query)}&per_page=40&sort=updated`)
        return answer.data.items ?? []
      }
      const tracked = new Set(this.state.repos.map((state) => state.repo.key))
      const review = (await search('is:pr is:open archived:false review-requested:@me')).map(searchPull).filter((pull) => pull !== null)
      const mine = (await search('is:pr is:open archived:false author:@me')).map(searchPull).filter((pull) => pull !== null)
      const queues: Queues = { review, elsewhere: mine.filter((pull) => !tracked.has(pull.repo)), loaded: true }
      this.publish({ type: 'queues', queues })
    } catch (error) {
      this.fail(error, null, 'queues')
    }
  }

  /**
   * Your unread notifications (SPECS §3.2): one conditional request, free when
   * nothing changed, no more often than GitHub's `X-Poll-Interval` says.
   */
  private async inbox(): Promise<void> {
    this.inboxAt = Date.now()
    try {
      const answer = await this.github.get<unknown>('/notifications?per_page=50')
      this.inboxEvery = Math.max(INBOX_EVERY, (answer.poll ?? 0) * SECOND)
      const held = this.state.inbox
      if (!answer.changed && held.loaded && held.problem === null) return
      const inbox = { notices: restNotices(answer.data), more: answer.next !== null, loaded: true, problem: null }
      if (JSON.stringify(inbox) !== JSON.stringify(held)) this.publish({ type: 'inbox', inbox })
    } catch (error) {
      const problem = error instanceof GitHubError ? error : new GitHubError(error instanceof Error ? error.message : String(error), -1)
      if (problem.isAuth || problem.isRateLimit || problem.isOffline) {
        this.fail(problem, null, 'inbox')
        return
      }
      // A token GitHub shows no notifications to — a fine-grained one, an
      // app's — costs the inbox and nothing else.
      this.options.log?.(`inbox: ${problem.message}`)
      this.inboxEvery = INBOX_REFUSED
      const why = problem.status === 403 || problem.status === 404 ? `GitHub shows notifications only to gh's own sign-in, or to a classic token with the notifications scope (${problem.message}).` : `Your notifications could not be read: ${problem.message}`
      this.publish({ type: 'inbox', inbox: { ...this.state.inbox, loaded: true, problem: why } })
    }
  }

  // ---- webhooks (SPECS §3.7) ----------------------------------------------------

  /**
   * Choose the repositories whose webhooks are forwarded: those you
   * administer, on the board and not archived, the most recently active
   * first, as many as the configuration allows. Chosen again after each
   * discovery and whenever the board or the number changes.
   */
  private pickHooks(): void {
    const forwarder = this.options.hooks
    const limit = hookLimit(this.options.config)
    const set = (hooks: Omit<Hooks, 'limit'>): void => this.setStatus({ hooks: { ...hooks, limit } })
    if (limit === 0) {
      forwarder?.watch([])
      set({ ...NO_HOOKS, repos: [] })
      return
    }
    if (forwarder === undefined) {
      set({ state: 'unavailable', message: this.options.hooksAbsent ?? 'This engine forwards no webhooks.', repos: [] })
      return
    }
    if (this.hookReason === undefined) {
      // Whether gh and its webhook extension are here: asked once, and again on a refresh.
      if (!this.hookChecking) {
        this.hookChecking = true
        set({ state: 'on', message: 'Looking for gh’s webhook extension…', repos: [] })
        void forwarder
          .available()
          .then(
            (reason) => {
              this.hookReason = reason
            },
            (error: unknown) => {
              this.hookReason = error instanceof Error ? error.message : String(error)
            },
          )
          .finally(() => {
            this.hookChecking = false
            this.pickHooks()
          })
      }
      return
    }
    if (this.hookReason !== null) {
      forwarder.watch([])
      set({ state: 'unavailable', message: this.hookReason, repos: [] })
      return
    }
    const now = Date.now()
    const keys = this.state.repos
      .filter((state) => state.repo.admin && !state.repo.archived && isOnBoard(state, this.state.layout, now))
      .sort((a, b) => (a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : 0))
      .slice(0, limit)
      .map((state) => state.repo.key)
    forwarder.watch(keys)
    const held = new Map(this.state.status.hooks.repos.map((repo) => [repo.key, repo]))
    set({
      state: 'on',
      message: keys.length === 0 ? 'You administer none of the repositories on the board.' : `The events of the ${keys.length === 1 ? 'repository' : `${keys.length} repositories`} you administer that moved most recently arrive as they happen; the others wait for their poll.`,
      repos: keys.map((key) => held.get(key) ?? { key, state: 'starting', lastEvent: null, message: '' }),
    })
  }

  private onHookState(key: string, state: HookRepo['state'], message: string): void {
    const hooks = this.state.status.hooks
    if (!hooks.repos.some((repo) => repo.key === key)) return
    this.setStatus({ hooks: { ...hooks, repos: hooks.repos.map((repo) => (repo.key === key ? { ...repo, state, message } : repo)) } })
  }

  /** A delivery: the parts it says moved are polled now, and what only a detail holds is read even on a 304. */
  private onHook(key: string, payload: unknown): void {
    const news = hookNews(payload)
    if (news === null || news.key.toLowerCase() !== key.toLowerCase() || this.get(key) === undefined) return
    const hooks = this.state.status.hooks
    const at = new Date().toISOString()
    this.setStatus({ hooks: { ...hooks, repos: hooks.repos.map((repo) => (repo.key === key ? { ...repo, state: 'live', lastEvent: at, message: '' } : repo)) } })
    for (const part of news.stale) this.stale[part].add(key)
    for (const part of news.parts) {
      if (part === 'info') this.infoOwed.add(key)
      else this.last.set(id(key, part), 0)
    }
  }

  // ---- the parts ------------------------------------------------------------

  private async branches(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    let changed = true
    try {
      changed = (await this.github.get<unknown[]>(`/repos/${key}/branches?per_page=100`)).changed
    } catch (error) {
      // An empty repository answers 404 or 409 here: no branch, which is a state, not a fault.
      if (error instanceof GitHubError && (error.status === 404 || error.status === 409)) {
        this.update(key, (current) => ({ ...current, branches: [], loaded: { ...current.loaded, branches: true } }))
        return
      }
      throw error
    }
    if (!changed && state.loaded.branches && !this.stale.branches.has(key)) return
    this.stale.branches.delete(key)
    const [owner, name] = key.split('/')
    const data = await this.github.graphql<unknown>(REFS_QUERY, { owner, name, default: state.repo.defaultBranch, branches: BRANCHES, history: HISTORY })
    const { branches, parent } = graphBranches(data, state.repo.defaultBranch)
    this.update(key, (current) => ({
      ...current,
      repo: parent === null ? current.repo : { ...current.repo, parent },
      branches: branches.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
      loaded: { ...current.loaded, branches: true },
    }))
    // The branches moved: the selected repository's history is fetched again.
    if (key === this.focused && state.loaded.branches) this.followGraph(false)
    // The default branch moved: what it holds since the latest release is counted again.
    const head = (list: typeof branches): string | undefined => list.find((branch) => branch.name === state.repo.defaultBranch)?.sha
    if (state.loaded.releases && head(branches) !== head(state.branches)) this.last.set(id(key, 'releases'), 0)
  }

  private async pulls(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    const answer = await this.github.get<unknown[]>(`/repos/${key}/pulls?state=open&per_page=50&sort=updated&direction=desc`)
    if (!answer.changed && state.loaded.pulls && !this.stale.pulls.has(key)) return
    this.stale.pulls.delete(key)
    const [owner, name] = key.split('/')
    // Asked even when nothing is open: the list emptying is a pull request
    // closing, and the closed ones are drawn too (SPECS §5.2).
    const { open, closed } = graphPulls(await this.github.graphql<unknown>(PULLS_QUERY, { owner, name }), key)
    const heads = (pulls: Pull[]): string => pulls.map((pull) => pull.number).join(',')
    this.update(key, (current) => ({ ...current, pulls: open, closed, loaded: { ...current.loaded, pulls: true } }))
    // A pull request opened or closed: its head joins or leaves the history.
    if (key === this.focused && state.loaded.pulls && heads(open) !== heads(state.pulls)) this.followGraph(false)
  }

  /**
   * Open issues, and the few closed most recently (SPECS §5.6): two
   * conditional lists, free when nothing moved. GitHub lists pull requests as
   * issues too; they are left out. A repository with issues turned off has
   * none, which is a state, not a fault.
   */
  private async issues(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    let open: { data: unknown; changed: boolean }
    let closed: { data: unknown; changed: boolean }
    try {
      open = await this.github.get<unknown>(`/repos/${key}/issues?state=open&per_page=50&sort=updated&direction=desc`)
      closed = await this.github.get<unknown>(`/repos/${key}/issues?state=closed&per_page=10&sort=updated&direction=desc`)
    } catch (error) {
      if (error instanceof GitHubError && (error.status === 410 || error.status === 404)) {
        this.update(key, (current) => ({ ...current, issues: [], closedIssues: [], loaded: { ...current.loaded, issues: true } }))
        return
      }
      throw error
    }
    if (!open.changed && !closed.changed && state.loaded.issues) return
    this.update(key, (current) => ({ ...current, issues: restIssues(open.data, key), closedIssues: restIssues(closed.data, key).slice(0, 6), loaded: { ...current.loaded, issues: true } }))
  }

  /**
   * The latest releases, conditional like every list (SPECS §5.7); and what
   * the default branch holds since the latest published one — one small
   * GraphQL comparison, sent again only when that release or the branch's
   * head moved.
   */
  private async releases(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    const answer = await this.github.get<unknown>(`/repos/${key}/releases?per_page=6`)
    const releases = answer.changed || !state.loaded.releases ? restReleases(answer.data, state.repo.url) : state.releases
    const latest = releases.find((release) => !release.draft && !release.prerelease) ?? releases.find((release) => !release.draft) ?? null
    let unreleased = state.unreleased
    if (latest === null) unreleased = null
    else {
      const head = this.get(key)?.branches.find((branch) => branch.name === state.repo.defaultBranch)?.sha ?? ''
      const mark = `${latest.tag}@${head}`
      if (this.compared.get(key) !== mark) {
        const [owner, name] = key.split('/')
        unreleased = graphUnreleased(await this.github.graphql<unknown>(UNRELEASED_QUERY, { owner, name, tag: `refs/tags/${latest.tag}`, head: state.repo.defaultBranch }), state.repo.url, latest.tag, state.repo.defaultBranch)
        this.compared.set(key, mark)
      }
    }
    if (!answer.changed && state.loaded.releases && JSON.stringify(unreleased) === JSON.stringify(state.unreleased)) return
    this.update(key, (current) => ({ ...current, releases, unreleased, loaded: { ...current.loaded, releases: true } }))
  }

  /** What GitHub says beyond the activity, and which packages the files name (SPECS §3.2, §3.5). */
  private async info(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    const [owner, name] = key.split('/')
    const info = graphInfo(await this.github.graphql<unknown>(INFO_QUERY, { owner, name }), state.repo)
    const before = JSON.stringify(state.info?.packages ?? [])
    this.update(key, (current) => ({
      ...current,
      info,
      // Packages the files no longer name are let go; new ones are asked about now.
      packages: current.packages.filter((known) => info.packages.some((ref) => ref.registry === known.registry && ref.name === known.name)),
      problems: current.problems.filter((line) => !line.startsWith('The facts')),
    }))
    if (JSON.stringify(info.packages) !== before) this.last.set(id(key, 'packages'), 0)
  }

  private infoFailed(error: unknown, key: string): void {
    const problem = error instanceof GitHubError ? error : new GitHubError(error instanceof Error ? error.message : String(error), -1)
    // A refused token, the budget or the network are the engine's to handle;
    // anything else costs this repository its facts until the retry.
    if (problem.isAuth || problem.isRateLimit || problem.isOffline) {
      this.fail(error, key, 'branches')
      return
    }
    this.options.log?.(`${key} info: ${problem.message}`)
    this.update(key, (current) => ({ ...current, problems: [...current.problems.filter((line) => !line.startsWith('The facts')), `The facts could not be read: ${problem.message}`] }))
  }

  /** What the registries say of the packages the repository's files name. */
  private async packages(key: string): Promise<void> {
    const state = this.get(key)
    if (state?.info === null || state?.info === undefined) return
    const found: PackageInfo[] = []
    for (const ref of state.info.packages) {
      const before = state.packages.find((known) => known.registry === ref.registry && known.name === ref.name)
      try {
        const info = await this.registries.read(ref)
        if (info !== null) found.push(info)
      } catch (error) {
        // A registry that cannot be reached keeps what it said last, and says so.
        const message = error instanceof Error ? error.message : String(error)
        this.options.log?.(`${key} ${ref.registry} ${ref.name}: ${message}`)
        if (before !== undefined) found.push({ ...before, problem: `Could not be asked again: ${message}` })
      }
    }
    const order = { pypi: 0, bioconductor: 1, bioconda: 2 }
    found.sort((a, b) => order[a.registry] - order[b.registry])
    if (JSON.stringify(found.map((each) => ({ ...each, checkedAt: '' }))) === JSON.stringify(state.packages.map((each) => ({ ...each, checkedAt: '' })))) return
    this.update(key, (current) => ({ ...current, packages: found }))
  }

  // ---- the history (SPECS §3.6) ---------------------------------------------------

  /**
   * Read the selected repository's history: after a moment when the
   * selection just changed (so that walking the board clones nothing on the
   * way), at once when it moved. A new selection is said at once, so the
   * column never shows another repository's history.
   */
  private followGraph(selected: boolean): void {
    const key = this.focused
    if (key === null || this.get(key) === undefined) {
      if (this.state.graph !== null) this.publish({ type: 'graph', graph: null })
      return
    }
    if (selected && this.state.graph?.key !== key) {
      this.publish({ type: 'graph', graph: { key, state: 'fetching', message: 'Reading the history…', commits: [], branches: [], truncated: false, progress: null, fetchedAt: null } })
    }
    if (this.graphTimer !== null) clearTimeout(this.graphTimer)
    this.graphTimer = setTimeout(
      () => {
        this.graphTimer = null
        void this.readGraph(key)
      },
      selected ? GRAPH_AFTER : 0,
    )
  }

  private publishGraph(graph: Graph): void {
    if (this.focused === graph.key) this.publish({ type: 'graph', graph })
  }

  /** Clone or fetch the selected repository's history (or, with `fetch` false, only read it again), and send it. */
  private async readGraph(key: string, fetch = true): Promise<void> {
    if (this.focused !== key) return
    if (this.graphReading.has(key)) {
      this.graphOwed.add(key)
      return
    }
    this.graphReading.add(key)
    const previous = this.state.graph?.key === key ? this.state.graph : null
    const base: Graph = { key, state: 'fetching', message: '', commits: previous?.commits ?? [], branches: previous?.branches ?? [], truncated: previous?.truncated ?? false, progress: null, fetchedAt: previous?.fetchedAt ?? null }
    try {
      const history = this.options.history
      const reason = history === undefined ? 'This engine keeps no history.' : await history.available()
      if (history === undefined || reason !== null) {
        this.publishGraph({ ...base, state: 'unavailable', message: reason ?? '' })
        return
      }
      const state = this.get(key)
      if (state === undefined) return
      const cloned = await history.has(key)
      const reading: Graph = cloned ? { ...base, state: 'fetching', message: 'Bringing the history up to date…' } : { ...base, state: 'cloning', message: `Cloning the history of ${key} — its commits only, once.` }
      // Reading again what the clone holds takes milliseconds: not worth saying.
      if (fetch || !cloned) this.publishGraph(reading)
      let shown = -1
      let branches: GraphBranch[] = []
      const answer = await history.read(key, {
        pulls: state.pulls.map((pull) => pull.number),
        limit: GRAPH_COMMITS,
        fetch,
        // The branches judged against the layout as it is when they are read:
        // hidden ones, and their pull requests, bring no commit of their own.
        choose: (refs) => {
          branches = judgeBranches(refs, key, state.repo.defaultBranch, this.state.layout)
          return refs.filter((ref) => drawsRef(ref, branches, state.pulls))
        },
        progress: (fraction) => {
          // git says how far every few milliseconds; the page hears it every tenth.
          const step = fraction === null ? -1 : Math.floor(fraction * 10)
          if (step === shown) return
          shown = step
          this.publishGraph({ ...reading, progress: fraction })
        },
      })
      this.publishGraph({ key, state: 'ready', message: '', commits: answer.commits, branches, truncated: answer.truncated, progress: null, fetchedAt: fetch || !cloned ? new Date().toISOString() : (previous?.fetchedAt ?? null) })
    } catch (error) {
      this.options.log?.(`${key} history: ${error instanceof Error ? error.message : String(error)}`)
      this.publishGraph({ ...base, state: 'failed', message: error instanceof Error ? error.message : String(error) })
    } finally {
      this.graphReading.delete(key)
      if (this.graphOwed.delete(key) && this.focused === key) void this.readGraph(key)
    }
  }

  // ---- a commit, read whole (SPECS §3.10) -----------------------------------------------

  /** The working clone that has a commit, if one does: the commit is read there, unpushed ones too. */
  private async cloneWith(key: string, sha: string): Promise<{ store: WorkingStore; folder: string } | null> {
    const store = this.options.working
    const folder = this.clonesFolder()
    if (store === undefined || folder === null || this.workingReason() !== null) return null
    return (await store.hasCommit(folder, key, sha).catch(() => false)) ? { store, folder } : null
  }

  /**
   * A commit as GitHub lists it: three hundred files a page, page after page
   * up to the three thousand GitHub lists at most, each with its patch where
   * GitHub gives one. The pages are conditional, as every GET is, and the files
   * are kept for the last commits read, for the diffs asked of them next.
   */
  private async githubCommit(key: string, sha: string): Promise<{ detail: CommitDetail; files: Array<CommitFile & { patch: string | null }> }> {
    const url = this.get(key)?.repo.url ?? `https://github.com/${key}`
    let next: string | null = `/repos/${key}/commits/${sha}`
    let first: unknown = null
    const files: Array<CommitFile & { patch: string | null }> = []
    for (let page = 0; next !== null && page < 10; page += 1) {
      const answer: { data: unknown; next: string | null } = await this.github.get<unknown>(next)
      if (first === null) first = answer.data
      files.push(...restCommitFiles(answer.data))
      next = answer.next
    }
    const detail = restCommit(first, url)
    if (detail === null) throw new Error('GitHub did not say what that commit is.')
    const held = `${key}@${detail.sha}`
    this.commitFiles.delete(held)
    this.commitFiles.set(held, files)
    for (const old of this.commitFiles.keys()) if (this.commitFiles.size > 24) this.commitFiles.delete(old)
    return { detail: { ...detail, files: files.map(({ patch: _patch, ...file }) => file), more: next !== null }, files }
  }

  // ---- working clones (SPECS §3.9) --------------------------------------------------

  /** The folder working clones are made in, or `null`: none chosen. */
  private clonesFolder(): string | null {
    const folder = this.options.config.clones?.trim() ?? ''
    return folder === '' ? null : folder
  }

  /** Why no working clone can be made here, or `null`. */
  private workingReason(): string | null {
    if (this.options.working === undefined) return this.options.workingAbsent ?? 'This engine keeps no working clones.'
    if (this.clonesFolder() === null) return 'Choose a folder for working clones in Settings: ght makes them there, one per repository.'
    return null
  }

  private clonesStatus(): EngineStatus['clones'] {
    return { able: this.options.working !== undefined, folder: this.clonesFolder(), repos: [...this.cloned].sort(), absent: this.workingReason() }
  }

  /** Which tracked repositories have a clone in the folder: asked after discovery, and when the folder changes. */
  private async scanClones(): Promise<void> {
    const store = this.options.working
    const folder = this.clonesFolder()
    if (store === undefined || folder === null) return
    const found = new Set<string>()
    for (const state of this.state.repos) if (await store.has(folder, state.repo.key).catch(() => false)) found.add(state.repo.key)
    if (folder !== this.clonesFolder()) return
    if ([...found].sort().join() === [...this.cloned].sort().join()) return
    this.cloned.clear()
    for (const key of found) this.cloned.add(key)
    this.setStatus({ clones: this.clonesStatus() })
  }

  private noteCloned(key: string, has: boolean): void {
    if (this.cloned.has(key) === has) return
    if (has) this.cloned.add(key)
    else this.cloned.delete(key)
    this.setStatus({ clones: this.clonesStatus() })
  }

  private bareWorking(key: string, state: Working['state'], message: string, path = ''): Working {
    return { key, path, state, message, branch: null, head: null, upstream: null, branches: [], remote: [], tags: [], files: [], moreFiles: 0, stashes: [], operation: null, commits: [], truncated: false, progress: null, readAt: null }
  }

  private publishWorking(working: Working): void {
    if (working.key !== this.focused) return
    // While an operation runs, what is read says so.
    const op = this.workingOp
    this.publish({ type: 'working', working: op !== null && op.key === working.key && working.state === 'ready' ? { ...working, state: 'busy', message: op.message } : working })
  }

  /** Who a commit is by when the reader's own git names nobody: their GitHub login. */
  private identity(): Identity | null {
    const me = this.state.status.me
    if (me?.login === null || me?.login === undefined) return null
    return { name: me.name === '' || me.name === me.login ? me.login : me.name, email: `${me.login}@users.noreply.github.com` }
  }

  /** Read the selected repository's working clone, if there is one, and send it. */
  private async readWorking(key: string): Promise<void> {
    if (this.focused !== key) return
    if (this.workingReading) {
      this.workingOwed = true
      return
    }
    this.workingReading = true
    this.workingAt = Date.now()
    const store = this.options.working
    const folder = this.clonesFolder()
    let path = ''
    try {
      const reason = this.workingReason() ?? (await store?.available()) ?? null
      if (store === undefined || folder === null || reason !== null) {
        this.publishWorking(this.bareWorking(key, 'unavailable', reason ?? ''))
        return
      }
      path = store.where(folder, key)
      if (!(await store.has(folder, key))) {
        this.noteCloned(key, false)
        this.publishWorking(this.bareWorking(key, 'absent', `No working clone of ${key} yet: one would be made at ${path}.`, path))
        return
      }
      this.noteCloned(key, true)
      const state = this.get(key)
      const read = await store.read(folder, key, {
        limit: GRAPH_COMMITS,
        // GitHub's branches as the clone fetched them, judged by the board's rule as the history's are.
        choose: (remote) => {
          if (state === undefined) return remote
          const judged = judgeBranches(remote.map((ref) => ({ ...ref, kind: 'branch' as const })), key, state.repo.defaultBranch, this.state.layout)
          return remote.filter((ref) => judged.find((branch) => branch.name === ref.name)?.hiddenBy === null)
        },
      })
      this.publishWorking({ key, path, state: 'ready', message: '', ...read, progress: null, readAt: new Date().toISOString() })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.options.log?.(`${key} working clone: ${message}`)
      this.publishWorking(this.bareWorking(key, 'failed', message, path))
    } finally {
      this.workingReading = false
      if (this.workingOwed) {
        this.workingOwed = false
        if (this.focused !== null) void this.readWorking(this.focused)
      }
    }
  }

  /**
   * Do a git operation in a repository's working clone (SPECS §3.9), checked
   * already (src/engine/working.ts): make or delete the clone, or one
   * operation in it; then read it again. What reaches GitHub has GitHub
   * polled again, and the history fetched.
   */
  private async git(key: string, op: GitOp): Promise<ActionResult> {
    const store = this.options.working
    const folder = this.clonesFolder()
    const reason = this.workingReason()
    const state = this.get(key)
    if (store === undefined || folder === null || reason !== null || state === undefined) return { ok: false, message: reason ?? `${key} is not a repository ght tracks.` }
    const path = store.where(folder, key)
    this.workingOp = { key, message: BUSY_WORDS[op.op] }
    const shown = this.state.working
    if (shown !== null && shown.key === key && op.op !== 'clone') this.publishWorking({ ...shown, state: 'ready' })
    try {
      let message: string
      if (op.op === 'clone') {
        const cloning = this.bareWorking(key, 'cloning', `Cloning ${key} into ${path}…`, path)
        this.publishWorking(cloning)
        let step = -1
        await store.clone(folder, key, (fraction) => {
          const now = fraction === null ? -1 : Math.floor(fraction * 10)
          if (now === step) return
          step = now
          this.publishWorking({ ...cloning, progress: fraction })
        })
        this.noteCloned(key, true)
        message = `Cloned ${key} into ${path}.`
      } else if (op.op === 'remove') {
        await store.remove(folder, key)
        this.noteCloned(key, false)
        message = `Deleted the working clone of ${key}, every file of it.`
      } else {
        message = await store.run(folder, key, op, { defaultBranch: state.repo.defaultBranch, identity: this.identity() })
      }
      if (REACHES_GITHUB.has(op.op)) {
        for (const part of ['branches', 'pulls', 'releases'] as Part[]) this.last.set(id(key, part), 0)
        this.stale.branches.add(key)
        if (this.focused === key) this.followGraph(false)
      }
      return { ok: true, message }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.options.log?.(`${key} ${op.op}: ${message}`)
      return { ok: false, message }
    } finally {
      this.workingOp = null
      if (this.focused === key) void this.readWorking(key)
    }
  }

  private async runs(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    const answer = await this.github.get<unknown>(`/repos/${key}/actions/runs?per_page=40`)
    if (!answer.changed && state.loaded.runs) return
    const previous = new Map(state.runs.map((run) => [run.id, run]))
    const runs = restRuns(answer.data).map((run) => (isMoving(run.state) ? { ...run, jobs: previous.get(run.id)?.jobs ?? null } : run))
    // A run that began or ended moved a check rollup: the commit it ran on,
    // and the pull request whose head that commit is, are read again.
    const moved = runs.some((run) => {
      const before = previous.get(run.id)
      return before === undefined ? state.loaded.runs : isMoving(before.state) !== isMoving(run.state)
    })
    if (moved) {
      this.stale.branches.add(key)
      this.stale.pulls.add(key)
      this.last.set(id(key, 'branches'), 0)
      if (state.pulls.length > 0) this.last.set(id(key, 'pulls'), 0)
    }
    if (runs.some((run) => run.state === 'running')) this.last.set(id(key, 'jobs'), 0)
    this.update(key, (current) => ({ ...current, runs, loaded: { ...current.loaded, runs: true } }))
  }

  private async jobs(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    const going = state.runs.filter((run) => run.state === 'running').slice(0, 4)
    const counts = new Map<number, { done: number; total: number; failed: number }>()
    for (const run of going) {
      const answer = await this.github.get<unknown>(`/repos/${key}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`)
      counts.set(run.id, restJobs(answer.data))
    }
    if (counts.size === 0) return
    this.update(key, (current) => ({ ...current, runs: current.runs.map((run) => (counts.has(run.id) ? { ...run, jobs: counts.get(run.id) ?? null } : run)) }))
  }

  private async workflows(key: string): Promise<void> {
    const state = this.get(key)
    if (state === undefined) return
    const answer = await this.github.get<unknown>(`/repos/${key}/actions/workflows?per_page=100`)
    if (!answer.changed && state.workflows.length > 0) return
    this.update(key, (current) => ({ ...current, workflows: restWorkflows(answer.data, current.repo.url) }))
  }
}

/** `owner/name` of a GitHub URL or of an `owner/name` string; `null` for anything else. */
export function parseRepoKey(text: string): string | null {
  const match = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(text.trim())
  const key = match === null ? null : repoKey(match[1] ?? '', match[2] ?? '')
  return key !== null && REPO_KEY.test(key) ? key : null
}

/** How many repositories the configuration lets forward, within what ght allows. */
function hookLimit(config: Config): number {
  const limit = config.webhooks ?? 0
  return Number.isInteger(limit) ? Math.min(MAX_HOOKS, Math.max(0, limit)) : 0
}

/** What the full-window Tree says while an operation runs. */
const BUSY_WORDS: Record<GitOp['op'], string> = {
  clone: 'Cloning…',
  remove: 'Deleting the clone…',
  fetch: 'Fetching from GitHub…',
  pull: 'Pulling from GitHub…',
  push: 'Pushing to GitHub…',
  switch: 'Switching branch…',
  checkout: 'Checking out…',
  'branch-create': 'Making the branch…',
  'branch-rename': 'Renaming the branch…',
  'branch-delete': 'Deleting the branch…',
  'branch-delete-remote': 'Deleting the branch on GitHub…',
  merge: 'Merging…',
  'cherry-pick': 'Cherry-picking…',
  revert: 'Reverting…',
  abort: 'Aborting…',
  continue: 'Continuing…',
  resolve: 'Resolving…',
  'tag-create': 'Tagging…',
  'tag-delete': 'Deleting the tag…',
  'tag-push': 'Pushing the tag…',
  reset: 'Resetting…',
  stash: 'Stashing…',
  'stash-apply': 'Applying the stash…',
  'stash-drop': 'Dropping the stash…',
  stage: 'Staging…',
  unstage: 'Unstaging…',
  discard: 'Discarding…',
  commit: 'Committing…',
}

/** How a card says which part could not be read. */
const PART_WORDS: Record<Part, string> = {
  branches: 'The branches',
  pulls: 'The pull requests',
  runs: 'The runs',
  jobs: 'The jobs',
  workflows: 'The workflows',
  issues: 'The issues',
  releases: 'The releases',
}

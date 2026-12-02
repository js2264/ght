/**
 * The demo engine: the recorded dataset of src/demo/data.ts, kept moving.
 *
 * What the site, its archived copies and its previews run (SPECS §2.2). It
 * answers the same interface as the engine that talks to GitHub and sends the
 * same changes, so every view, the status bar and the drawer are exercised
 * exactly as they are on the desktop — runs tick through their jobs and finish,
 * a push lands on a branch and starts its workflows, Dependabot opens a pull
 * request, a review arrives. The simulation is seeded, so it plays the same way
 * from the same start.
 *
 * `still` stops it and fixes the clock, for the gallery and the tests, whose
 * pictures must come out the same twice.
 */

import type { EngineClient } from '../engine/client'
import type { Action, ActionResult, Change, ConfigPatch, EngineStatus, Graph, JobState, Layout, Notice, Pull, RepoState, Run, Snapshot, WorkflowInput } from '../model'
import { DEFAULT_LAYOUT, activityOf } from '../model'
import { normalizeLayout } from '../layout'
import { drawnHistory, drawsRef, judgeBranches, maskSignature } from '../branches'
import { now } from '../clock'
import { demoQueues, demoRepos, DEPENDABOT, OWNER, rng, sha } from './data'
import { demoGraph } from './graph'
import { demoHooks, demoInbox, pullNotice, runNotice, sortNotices } from './inbox'
import { checksOf, demoChecks, demoCounts } from './checks'
import { DemoClones } from './working'

/** Where the demo keeps the board's layout: this browser, as the site has no file to write. */
const LAYOUT_KEY = 'ght:demo:layout'

/**
 * The demo's board as it first opens: two metarepos, one open as a frame and
 * one folded into its summary card, so the preview shows both shapes.
 */
export const DEMO_LAYOUT: Layout = {
  ...DEFAULT_LAYOUT,
  order: ['meta:chromosomix', 'koszullab/metaTOR', 'meta:HiCverse'],
  hidden: [],
  metarepos: [
    { name: 'chromosomix', repos: ['js2264/chromosomix', 'js2264/chromokit'], folded: false },
    { name: 'HiCverse', repos: ['js2264/HiCExperiment', 'js2264/HiContacts', 'js2264/HiCool', 'js2264/OHCA'], folded: true },
  ],
  idleMonths: 6,
}

/** The page's storage, where there is one: the demo also runs in Node, under `ght serve`'s tests. */
function storage(): { getItem(key: string): string | null; setItem(key: string, value: string): void } | undefined {
  return (globalThis as { localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void } }).localStorage
}

function readLayout(fresh: boolean): Layout {
  if (fresh) return DEMO_LAYOUT
  try {
    const raw = storage()?.getItem(LAYOUT_KEY) ?? null
    return raw === null ? DEMO_LAYOUT : normalizeLayout(JSON.parse(raw))
  } catch {
    return DEMO_LAYOUT
  }
}

const TICK = 1500

/** One array, so a status sent every tick does not look like a new list of owners. */
const OWNERS = ['js2264', 'koszullab']

export interface DemoOptions {
  /** Do not simulate: the dataset as it was made, for pictures and tests. */
  still?: boolean
  seed?: number
}

function iso(at: number): string {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export class DemoEngine implements EngineClient {
  readonly source = 'demo' as const

  private state: Snapshot
  private readonly listeners = new Set<(change: Change) => void>()
  private readonly random: () => number
  private timer: ReturnType<typeof setInterval> | null = null
  private ticks = 0
  private focused: string | null = null
  private graphTimer: ReturnType<typeof setTimeout> | null = null
  /** The repositories whose made-up history was "cloned" already, this visit. */
  private readonly cloned = new Set<string>()
  private nextPull = 900
  /** The made-up working clones (src/demo/working.ts). */
  private readonly clones: DemoClones

  constructor(private readonly options: DemoOptions = {}) {
    const at = now()
    this.random = rng((options.seed ?? 2264) + 1)
    const repos = demoRepos(at, options.seed)
    const queues = demoQueues(at)
    this.clones = new DemoClones(repos, now)
    this.state = {
      status: this.status(repos, at),
      repos,
      queues,
      // A still demo is a picture, and a picture must not depend on what an
      // earlier visit to this browser arranged.
      layout: readLayout(options.still === true),
      graph: null,
      inbox: demoInbox(at, repos, queues),
      working: null,
    }
  }

  configure(patch: ConfigPatch): void {
    if (patch.layout !== undefined) {
      const layout = normalizeLayout(patch.layout)
      if (this.options.still !== true) {
        try {
          storage()?.setItem(LAYOUT_KEY, JSON.stringify(layout))
        } catch {
          /* kept for this visit */
        }
      }
      const before = this.state.layout
      this.publish({ type: 'layout', layout })
      // Branches shown or hidden: the selected history is drawn again.
      if (this.focused !== null && this.state.graph?.key === this.focused && maskSignature(before, this.focused) !== maskSignature(layout, this.focused)) {
        this.cloned.add(this.focused)
        this.followGraph()
      }
    }
    if (patch.owners !== undefined) this.publish({ type: 'status', status: { ...this.state.status, owners: patch.owners } })
    if (typeof patch.clones === 'string' && patch.clones.trim() !== '') {
      this.clones.folder = patch.clones.trim()
      this.publish({ type: 'status', status: this.status(this.state.repos, now()) })
    }
    // A folder or a rule for branches moved: the selected clone is drawn again.
    if (patch.layout !== undefined || patch.clones !== undefined) this.followWorking()
  }

  /** The selected repository's working clone, made up (src/demo/working.ts). */
  private followWorking(): void {
    const state = this.focused === null ? undefined : this.state.repos.find((each) => each.repo.key === this.focused)
    this.publish({ type: 'working', working: state === undefined ? null : this.clones.working(state, this.state.layout) })
  }

  /**
   * The actions (SPECS §2.2, §3.8): nothing is asked of GitHub — the board
   * does what GitHub would have done, and the answer says it is a sample.
   */
  act(action: Action): Promise<ActionResult> {
    const stamp = iso(now())
    const sample = (message: string, extra: Partial<ActionResult> = {}): Promise<ActionResult> => Promise.resolve({ ok: true, message: `${message} A sample: the demo asks GitHub nothing.`, ...extra })
    const refuse = (message: string): Promise<ActionResult> => Promise.resolve({ ok: false, message })
    const state = 'repo' in action ? this.state.repos.find((each) => each.repo.key === action.repo) : undefined
    if ('repo' in action && state === undefined) return refuse(`${action.repo} is not a repository ght tracks.`)
    const change = (next: RepoState): void => {
      next.activity = activityOf(next)
      this.publish({ type: 'repo', state: next })
    }
    switch (action.kind) {
      case 'rerun-failed':
      case 'cancel-run': {
        if (state === undefined) return refuse('No repository was named.')
        const run = state.runs.find((each) => each.id === action.run)
        if (run === undefined) return refuse('That run is not one ght knows.')
        const moved: Run =
          action.kind === 'cancel-run'
            ? { ...run, state: 'bypassed', updatedAt: stamp, jobs: null }
            : { ...run, state: 'queued', attempt: run.attempt + 1, updatedAt: stamp, startedAt: stamp, jobs: { done: 0, total: run.jobs?.total ?? 3, failed: 0 } }
        change({ ...state, runs: state.runs.map((each) => (each.id === run.id ? moved : each)) })
        return sample(action.kind === 'cancel-run' ? `${run.name} #${run.number} is cancelled.` : `The failed jobs of ${run.name} #${run.number} are running again.`)
      }
      case 'commit': {
        const commit = state === undefined ? null : this.clones.detail(state, action.sha)
        return commit === null ? refuse('ght does not know that commit.') : Promise.resolve({ ok: true, message: '', commit })
      }
      case 'diff': {
        const diff = state === undefined ? null : this.clones.diff(state, action.sha, action.path)
        return diff === null ? refuse(`${action.path} did not change in that commit.`) : Promise.resolve({ ok: true, message: '', diff })
      }
      case 'blob': {
        const blob = state === undefined ? null : this.clones.blob(state, action.ref, action.path)
        return blob === null ? refuse(`${action.path} is not in that commit.`) : Promise.resolve({ ok: true, message: '', blob })
      }
      case 'git': {
        if (state === undefined) return refuse('No repository was named.')
        try {
          const message = this.clones.run(state, action.git)
          this.publish({ type: 'status', status: this.status(this.state.repos, now()) })
          if (this.focused === action.repo) this.followWorking()
          return Promise.resolve({ ok: true, message: `${message} A sample: the demo runs no git.` })
        } catch (error) {
          return refuse(error instanceof Error ? error.message : String(error))
        }
      }
      case 'checks': {
        const checks = state === undefined ? null : demoChecks(state, action.sha)
        return checks === null ? refuse('ght does not know that commit.') : Promise.resolve({ ok: true, message: '', checks })
      }
      case 'workflow-inputs': {
        const flow = state?.workflows.find((each) => each.id === action.workflow)
        if (flow === undefined) return refuse('ght does not know that workflow.')
        // The demo's checks run on pushes only; its other workflows can be started by hand.
        if (/test|ci|check|lint/i.test(flow.name)) return refuse(`${flow.name} cannot be started by hand: its file has no workflow_dispatch.`)
        const inputs: WorkflowInput[] = /release/i.test(flow.name)
          ? [
              { name: 'version', description: 'The version to release, as 1.2.3', required: true, type: 'string', default: '', options: [] },
              { name: 'channel', description: 'Where to publish it', required: false, type: 'choice', default: 'pypi', options: ['pypi', 'testpypi'] },
              { name: 'dry-run', description: 'Build everything, publish nothing', required: false, type: 'boolean', default: 'true', options: [] },
            ]
          : []
        return Promise.resolve({ ok: true, message: '', inputs })
      }
      case 'dispatch': {
        if (state === undefined) return refuse('No repository was named.')
        const flow = state.workflows.find((each) => each.id === action.workflow)
        if (flow === undefined) return refuse('ght does not know that workflow.')
        const previous = state.runs.find((run) => run.workflowId === flow.id)
        const id = 30_000_000_000 + Math.floor(this.random() * 1e9)
        const run: Run = { id, workflowId: flow.id, name: flow.name, title: `${flow.name} by hand`, number: (previous?.number ?? 0) + 1, attempt: 1, state: 'queued', event: 'workflow_dispatch', branch: action.ref, sha: sha(this.random), actor: OWNER, createdAt: stamp, updatedAt: stamp, startedAt: stamp, url: `${state.repo.url}/actions/runs/${id}`, jobs: { done: 0, total: previous?.jobs?.total ?? 2, failed: 0 } }
        change({ ...state, runs: [run, ...state.runs].slice(0, 40) })
        return sample(`${flow.name} is starting on ${action.ref}.`)
      }
      case 'mark-read':
        this.publish({ type: 'inbox', inbox: { ...this.state.inbox, notices: this.state.inbox.notices.filter((notice) => notice.id !== action.thread) } })
        return sample('Marked read.')
      case 'mark-all-read':
        this.publish({ type: 'inbox', inbox: { ...this.state.inbox, notices: [], more: false } })
        return sample('Every notification is marked read.')
      case 'approve': {
        if (state === undefined) return refuse('No repository was named.')
        if (!state.pulls.some((pull) => pull.number === action.pull)) return refuse('That pull request is not open.')
        change({ ...state, pulls: state.pulls.map((pull) => (pull.number === action.pull ? { ...pull, review: 'approved', updatedAt: stamp } : pull)) })
        return sample(`#${action.pull} is approved.`)
      }
      case 'merge': {
        if (state === undefined) return refuse('No repository was named.')
        const pull = state.pulls.find((each) => each.number === action.pull)
        if (pull === undefined) return refuse('That pull request is not open.')
        if (pull.mergeable === false) return refuse(`#${pull.number} conflicts with ${pull.base}: GitHub would not merge it.`)
        const merged: Pull = { ...pull, state: 'merged', closedAt: stamp, updatedAt: stamp }
        change({ ...state, pulls: state.pulls.filter((each) => each !== pull), closed: [merged, ...state.closed].slice(0, 6) })
        return sample(`#${pull.number} is merged${action.method === 'squash' ? ', squashed' : action.method === 'rebase' ? ', rebased' : ''}.`)
      }
    }
  }

  /** Start the simulation. Nothing happens in a still demo. */
  start(): void {
    if (this.options.still === true || this.timer !== null) return
    this.timer = setInterval(() => this.tick(), TICK)
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  snapshot(): Snapshot {
    return this.state
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  refresh(): void {
    this.publish({ type: 'status', status: this.status(this.state.repos, now()) })
  }

  focus(key: string | null): void {
    const moved = key !== this.focused
    this.focused = key
    this.publish({ type: 'status', status: this.status(this.state.repos, now()) })
    if (moved) {
      this.followGraph()
      this.followWorking()
    }
  }

  /**
   * The selected repository's history, made up (src/demo/graph.ts). A still
   * demo draws it at once; a moving one clones it first, the first time, the
   * way the desktop app does, so the column's every state is seen.
   */
  private followGraph(): void {
    if (this.graphTimer !== null) clearTimeout(this.graphTimer)
    this.graphTimer = null
    const key = this.focused
    const state = key === null ? undefined : this.state.repos.find((each) => each.repo.key === key)
    if (key === null || state === undefined) {
      if (this.state.graph !== null) this.publish({ type: 'graph', graph: null })
      return
    }
    // The same rule as the desktop app's (src/branches.ts), on a history made up whole.
    const { commits, truncated, refs } = demoGraph(state)
    const branches = judgeBranches(refs, key, state.repo.defaultBranch, this.state.layout)
    const drawn = refs.filter((ref) => drawsRef(ref, branches, state.pulls))
    const ready: Graph = { key, state: 'ready', message: '', commits: drawnHistory(commits, drawn), branches, truncated, progress: null, fetchedAt: new Date(now()).toISOString() }
    if (this.options.still === true || this.cloned.has(key)) {
      this.publish({ type: 'graph', graph: ready })
      return
    }
    const steps = [0, 0.18, 0.46, 0.83, 1]
    const step = (index: number): void => {
      if (this.focused !== key) return
      const progress = steps[index]
      if (progress === undefined) {
        this.cloned.add(key)
        this.publish({ type: 'graph', graph: ready })
        return
      }
      this.publish({ type: 'graph', graph: { ...ready, state: 'cloning', message: `Cloning the history of ${key} — its commits only, once.`, commits: [], progress } })
      this.graphTimer = setTimeout(() => step(index + 1), 260)
    }
    step(0)
  }

  private status(repos: RepoState[], at: number): EngineStatus {
    const hot = repos.filter((state) => state.repo.key === this.focused || state.runs.some((run) => run.state === 'running' || run.state === 'queued')).length
    return {
      source: 'demo',
      state: 'live',
      message: 'Sample data: real repository names, made-up activity. Nothing is asked of GitHub.',
      me: OWNER,
      owners: OWNERS,
      include: [],
      exclude: [],
      lastSync: iso(at),
      rate: { core: null, graphql: null, search: null },
      hot,
      configPath: '',
      hooks: demoHooks(repos),
      clones: { able: true, folder: this.clones.folder, repos: this.clones.repos(), absent: null },
    }
  }

  private publish(change: Change): void {
    switch (change.type) {
      case 'repo': {
        const at = this.state.repos.findIndex((state) => state.repo.key === change.state.repo.key)
        const repos = this.state.repos.slice()
        if (at < 0) repos.push(change.state)
        else repos[at] = change.state
        this.state = { ...this.state, repos }
        break
      }
      case 'status':
        this.state = { ...this.state, status: change.status }
        break
      case 'queues':
        this.state = { ...this.state, queues: change.queues }
        break
      case 'layout':
        this.state = { ...this.state, layout: change.layout }
        break
      case 'graph':
        this.state = { ...this.state, graph: change.graph }
        break
      case 'inbox':
        this.state = { ...this.state, inbox: change.inbox }
        break
      case 'working':
        this.state = { ...this.state, working: change.working }
        break
      default:
        break
    }
    for (const listener of this.listeners) listener(change)
  }

  /** One step of the simulation. */
  private tick(): void {
    this.ticks += 1
    const at = now()
    const changed = new Set<string>()

    for (const state of this.state.repos) {
      const next = this.advanceRuns(state, at)
      if (next !== state) {
        this.publish({ type: 'repo', state: next })
        changed.add(next.repo.key)
        // A workflow of yours that failed on the default branch is in your inbox.
        for (const run of next.runs) {
          const before = state.runs.find((each) => each.id === run.id)
          if (run.state === 'failed' && before !== undefined && before.state !== 'failed' && run.branch === next.repo.defaultBranch) this.notify(runNotice(next, run))
        }
      }
    }

    // Every twenty seconds or so something new happens somewhere.
    if (this.ticks % 13 === 0) {
      const next = this.push(at)
      if (next !== null) {
        this.publish({ type: 'repo', state: next })
        changed.add(next.repo.key)
      }
    }
    if (this.ticks % 29 === 0) {
      const next = this.pullEvent(at)
      if (next !== null) {
        this.publish({ type: 'repo', state: next })
        changed.add(next.repo.key)
        const opened = next.pulls[0]
        if (opened !== undefined && opened.author.bot && opened.createdAt === iso(at)) this.notify(pullNotice(opened, 'subscribed'))
      }
    }
    // Now and then a notification is read on GitHub, and leaves the inbox; a
    // review asked of you stays until it is given.
    if (this.ticks % 37 === 0) {
      const notices = this.state.inbox.notices
      const read = [...notices].reverse().find((notice) => notice.reason !== 'review')
      if (read !== undefined) this.publish({ type: 'inbox', inbox: { ...this.state.inbox, notices: notices.filter((notice) => notice !== read) } })
    }

    if (changed.size > 0 || this.ticks % 4 === 0) {
      this.publish({ type: 'status', status: this.status(this.state.repos, at) })
    }
  }

  /** A new notification, at the top of the inbox. */
  private notify(notice: Notice): void {
    this.publish({ type: 'inbox', inbox: { ...this.state.inbox, notices: sortNotices([notice, ...this.state.inbox.notices]).slice(0, 50) } })
  }

  /** Move a repository's queued and running runs one step on. */
  private advanceRuns(state: RepoState, at: number): RepoState {
    if (!state.runs.some((run) => run.state === 'running' || run.state === 'queued')) return state
    let moved = false
    const runs = state.runs.map((run): Run => {
      if (run.state === 'queued') {
        if (this.random() > 0.4) return run
        moved = true
        return { ...run, state: 'running', startedAt: iso(at), updatedAt: iso(at), jobs: { done: 0, total: run.jobs?.total ?? 3, failed: 0 } }
      }
      if (run.state !== 'running') return run
      if (this.random() > 0.3) return run
      moved = true
      const jobs = run.jobs ?? { done: 0, total: 3, failed: 0 }
      const done = Math.min(jobs.total, jobs.done + 1)
      const failed = jobs.failed + (this.random() < 0.06 ? 1 : 0)
      if (done < jobs.total) return { ...run, updatedAt: iso(at), jobs: { done, total: jobs.total, failed } }
      const outcome: JobState = failed > 0 ? 'failed' : 'done'
      return { ...run, state: outcome, updatedAt: iso(at), jobs: null }
    })
    if (!moved) return state
    const next: RepoState = { ...state, runs }
    next.branches = this.syncHeadChecks(next)
    next.pulls = next.pulls.map((pull) => {
      const run = runs.find((candidate) => candidate.branch === pull.head)
      return run === undefined ? pull : { ...pull, checks: run.state }
    })
    next.activity = activityOf(next)
    return next
  }

  /** The default branch's newest commit carries the state of its newest push run. */
  private syncHeadChecks(state: RepoState): RepoState['branches'] {
    return state.branches.map((branch) => {
      const run = state.runs.find((candidate) => candidate.branch === branch.name)
      const head = branch.commits[0]
      if (run === undefined || head === undefined || head.checks === run.state) return branch
      return { ...branch, commits: [{ ...head, checks: run.state, counts: demoCounts(run.state, head.counts?.total ?? checksOf(state.workflows.length)) }, ...branch.commits.slice(1)] }
    })
  }

  /** A push to a recently active repository: a commit, and its workflows queued. */
  private push(at: number): RepoState | null {
    const candidates = this.state.repos.filter((state) => !state.repo.archived && state.workflows.length > 0)
    const state = candidates[Math.floor(this.random() * Math.min(candidates.length, 6))]
    if (state === undefined) return null
    const target = state.branches.find((branch) => branch.name !== state.repo.defaultBranch && !branch.name.startsWith('dependabot')) ?? state.branches[0]
    if (target === undefined) return null
    const hash = sha(this.random)
    const headline = PUSHES[Math.floor(this.random() * PUSHES.length)] ?? 'Tidy up'
    const commit = {
      sha: hash,
      headline,
      author: OWNER,
      date: iso(at),
      url: `${state.repo.url}/commit/${hash}`,
      checks: 'queued' as JobState,
      counts: demoCounts('queued', checksOf(state.workflows.length)),
    }
    const branches = state.branches
      .map((branch) =>
        branch.name === target.name
          ? { ...branch, sha: hash, date: iso(at), ahead: branch.name === state.repo.defaultBranch ? 0 : (branch.ahead ?? 0) + 1, commits: [commit, ...branch.commits].slice(0, 12) }
          : branch.name === state.repo.defaultBranch || target.name !== state.repo.defaultBranch
            ? branch
            : { ...branch, behind: (branch.behind ?? 0) + 1 },
      )
      .sort((a, b) => (a.date < b.date ? 1 : -1))
    const fresh: Run[] = state.workflows
      .filter((flow) => /test|ci|check/i.test(flow.name))
      .map((flow) => {
        const id = 20_000_000_000 + Math.floor(this.random() * 1e9)
        const previous = state.runs.find((run) => run.workflowId === flow.id)
        return {
          id,
          workflowId: flow.id,
          name: flow.name,
          title: headline,
          number: (previous?.number ?? 0) + 1,
          attempt: 1,
          state: 'queued',
          event: 'push',
          branch: target.name,
          sha: hash,
          actor: OWNER,
          createdAt: iso(at),
          updatedAt: iso(at),
          startedAt: iso(at),
          url: `${state.repo.url}/actions/runs/${id}`,
          jobs: { done: 0, total: previous?.jobs?.total ?? 4, failed: 0 },
        }
      })
    const next: RepoState = {
      ...state,
      repo: { ...state.repo, pushedAt: iso(at) },
      branches,
      runs: [...fresh, ...state.runs].slice(0, 40),
    }
    next.activity = activityOf(next)
    return next
  }

  /** Something happens to a pull request: Dependabot opens one, or a review lands. */
  private pullEvent(at: number): RepoState | null {
    const withPulls = this.state.repos.filter((state) => state.pulls.some((pull) => pull.review === 'required' && !pull.author.bot))
    if (this.random() < 0.5 && withPulls.length > 0) {
      const state = withPulls[Math.floor(this.random() * withPulls.length)]
      if (state === undefined) return null
      const pulls = state.pulls.map((pull): Pull => (pull.review === 'required' && !pull.author.bot ? { ...pull, review: 'approved', updatedAt: iso(at) } : pull))
      const next = { ...state, pulls: pulls.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)) }
      next.activity = activityOf(next)
      return next
    }
    const candidates = this.state.repos.filter((state) => state.workflows.length > 0 && !state.repo.archived)
    const state = candidates[Math.floor(this.random() * candidates.length)]
    if (state === undefined) return null
    const [what, from, to] = BUMPS[Math.floor(this.random() * BUMPS.length)] ?? ['actions/checkout', '6', '7']
    this.nextPull += 1
    const number = Math.max(this.nextPull, ...state.pulls.map((pull) => pull.number + 1))
    const pull: Pull = {
      repo: state.repo.key,
      number,
      title: `Bump ${what} from ${from} to ${to}`,
      url: `${state.repo.url}/pull/${number}`,
      author: DEPENDABOT,
      state: 'open',
      closedAt: null,
      draft: false,
      createdAt: iso(at),
      updatedAt: iso(at),
      head: `dependabot/github_actions/${what.replace(/[^a-z0-9]+/gi, '-')}-${to}`,
      base: state.repo.defaultBranch,
      review: 'required',
      checks: 'running',
      counts: demoCounts('running', checksOf(state.workflows.length)),
      headSha: sha(this.random),
      mergeable: true,
      additions: 2,
      deletions: 2,
      comments: 0,
      labels: [{ name: 'dependencies', color: '0366d6' }],
    }
    const next: RepoState = { ...state, pulls: [pull, ...state.pulls] }
    next.activity = activityOf(next)
    return next
  }
}

const PUSHES = [
  'Fix the empty state of a filtered table',
  'Docs: say what the default does',
  'Tests: the case a reader hit on Friday',
  'Speed up the first read of a large file',
  'Name the column after what it holds',
  'Refuse a range that ends before it starts',
]

const BUMPS: Array<[string, string, string]> = [
  ['actions/setup-node', '6', '7'],
  ['actions/setup-python', '6', '7'],
  ['astral-sh/setup-uv', '6', '7'],
  ['codecov/codecov-action', '5', '6'],
]

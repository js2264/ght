/**
 * What the top bar of each view sets (SPECS §5.4), and how the board is laid
 * out from it and from the reader's arrangement (SPECS §5.5).
 *
 * One set of settings per view, because each view asks its own question of
 * the same board: the pull requests view leaves out the repositories with
 * nothing to show, the Actions view can keep to the failing ones. They are
 * preferences, kept in `localStorage` per view, as chromosomix keeps a
 * column's fold.
 *
 * **The order is the reader's** (`your order`): the layout's order, the same in
 * every view, with metarepos as frames. The other orders — most recent first,
 * by name, failing first — rearrange the board for a while without touching
 * that order, and a frame moves as one card in them.
 */

import type { Issue, Layout, Metarepo, Pull, Registry, RepoState } from '../../model'
import { STATE_RANK, worst } from '../../engine/states'
import { boardEntries, members } from '../../layout'
import { readPref, writePref } from '../dom'

export type View = 'commits' | 'pulls' | 'actions' | 'issues' | 'releases'

/** Every view, in the order the switch and the keys give them. */
export const VIEWS: View[] = ['commits', 'pulls', 'actions', 'issues', 'releases']

/** The registries a view can be narrowed to, in the order their toggles stand. */
export const REGISTRIES: Registry[] = ['pypi', 'bioconductor', 'bioconda']

export type Sort = 'manual' | 'activity' | 'name' | 'failing'

export interface Filters {
  /** An owner's login, or `''` for every owner. */
  owner: string
  /** Only the repositories with a package on one of these registries; none: every repository (SPECS §5.4). */
  registries: Registry[]
  /** Words a repository's name or description must contain. Not stored: a search is for now. */
  query: string
  forks: boolean
  sort: Sort
  compact: boolean
  /** Commits: leave the bots' commits out of the lists. */
  hideBots: boolean
  /** Commits: the strip of other recently moved branches under the list. */
  branches: boolean
  /** Pull requests: only the open ones; off adds the recently closed and merged, greyed. */
  openOnly: boolean
  /** Pull requests: only the ones you opened. */
  mine: boolean
  drafts: boolean
  /** Pull requests: Dependabot's and the other bots' folded into one line per repository. */
  foldBots: boolean
  /** Actions: leave the repositories with no workflow off the board. */
  onlyWithRuns: boolean
  /** Actions: only the repositories whose default branch is failing. */
  failing: boolean
  /** Actions: only the default branch's runs, no section for the other branches. */
  defaultOnly: boolean
  /** Issues: leave the repositories with no issue to show off the board. */
  onlyWithIssues: boolean
  /** Releases: leave off the repositories that never released, on GitHub or on a registry. */
  onlyReleased: boolean
  /** Releases: only the repositories whose default branch moved since their latest release. */
  unreleased: boolean
}

const BASE: Filters = {
  owner: '',
  registries: [],
  query: '',
  forks: true,
  sort: 'manual',
  compact: false,
  hideBots: false,
  branches: true,
  openOnly: false,
  mine: false,
  drafts: true,
  foldBots: true,
  onlyWithRuns: true,
  failing: false,
  defaultOnly: false,
  onlyWithIssues: true,
  onlyReleased: true,
  unreleased: false,
}

export const DEFAULTS: Record<View, Filters> = { commits: { ...BASE }, pulls: { ...BASE }, actions: { ...BASE }, issues: { ...BASE }, releases: { ...BASE } }

/** How far back a closed or merged pull request is still shown, greyed. */
export const CLOSED_FOR = 14 * 24 * 60 * 60 * 1000

const KEY = (view: View): string => `ght:filters:${view}`

export function loadFilters(view: View): Filters {
  const raw = readPref(KEY(view))
  if (raw === null) return { ...DEFAULTS[view] }
  try {
    const parsed = JSON.parse(raw) as Partial<Filters>
    const out: Filters = { ...DEFAULTS[view] }
    for (const key of Object.keys(out) as Array<keyof Filters>) {
      const value = parsed[key]
      if (key === 'query') continue
      if (key === 'registries') {
        out.registries = Array.isArray(value) ? REGISTRIES.filter((registry) => (value as unknown[]).includes(registry)) : []
        continue
      }
      if (typeof value === typeof out[key]) (out as unknown as Record<string, unknown>)[key] = value
    }
    if (!['manual', 'activity', 'name', 'failing'].includes(out.sort)) out.sort = 'manual'
    return out
  } catch {
    return { ...DEFAULTS[view] }
  }
}

export function saveFilters(view: View, filters: Filters): void {
  const { query: _query, ...kept } = filters
  writePref(KEY(view), JSON.stringify(kept))
}

/** The worst state on a repository's default branch: its newest commit's checks and its workflows' latest default-branch runs. */
export function health(state: RepoState): ReturnType<typeof worst> {
  const head = state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits[0]?.checks ?? 'never'
  const latest = new Map<number, RepoState['runs'][number]>()
  for (const run of state.runs) if (run.branch === state.repo.defaultBranch && !latest.has(run.workflowId)) latest.set(run.workflowId, run)
  return worst([head, ...[...latest.values()].map((run) => run.state)])
}

/** The pull requests a card shows in the pull requests view, open and closed. */
export function pullsShown(state: RepoState, filters: Filters, me: string | null, at: number): { open: Pull[]; closed: Pull[] } {
  const mine = (pull: Pull): boolean => !filters.mine || (me !== null && pull.author.login === me)
  const open = state.pulls.filter((pull) => (filters.drafts || !pull.draft) && mine(pull))
  const closed = filters.openOnly ? [] : state.closed.filter((pull) => mine(pull) && pull.closedAt !== null && at - Date.parse(pull.closedAt) <= CLOSED_FOR)
  return { open, closed }
}

/** Whether a repository passes a view's filters — not whether it is on the board, which the layout says. */
/** The issues a card shows in the issues view: the open ones, and the recently closed unless *only open*; *mine*, those you opened or are assigned. */
export function issuesShown(state: RepoState, filters: Filters, me: string | null, at: number): { open: Issue[]; closed: Issue[] } {
  const mine = (issue: Issue): boolean => !filters.mine || (me !== null && (issue.author.login === me || issue.assignees.some((person) => person.login === me)))
  const open = state.issues.filter(mine)
  const closed = filters.openOnly ? [] : state.closedIssues.filter((issue) => mine(issue) && issue.closedAt !== null && at - Date.parse(issue.closedAt) <= CLOSED_FOR)
  return { open, closed }
}

export function passes(state: RepoState, view: View, filters: Filters, me: string | null, at: number): boolean {
  const repo = state.repo
  if (filters.owner !== '' && repo.owner !== filters.owner) return false
  if (filters.registries.length > 0 && !state.packages.some((pkg) => filters.registries.includes(pkg.registry))) return false
  if (!filters.forks && repo.fork) return false
  const query = filters.query.trim().toLowerCase()
  if (query !== '' && !`${repo.key} ${repo.description}`.toLowerCase().includes(query)) return false
  if (view === 'pulls' && state.loaded.pulls) {
    const { open, closed } = pullsShown(state, filters, me, at)
    if (open.length === 0 && closed.length === 0) return false
  }
  if (view === 'actions' && state.loaded.runs) {
    if (filters.onlyWithRuns && state.runs.length === 0 && state.workflows.length === 0) return false
    if (filters.failing && health(state) !== 'failed') return false
  }
  if (view === 'issues' && state.loaded.issues && filters.onlyWithIssues) {
    const { open, closed } = issuesShown(state, filters, me, at)
    if (open.length === 0 && closed.length === 0) return false
  }
  if (view === 'releases' && state.loaded.releases) {
    if (filters.onlyReleased && state.releases.length === 0 && state.packages.length === 0) return false
    if (filters.unreleased && (state.unreleased === null || state.unreleased.commits === 0)) return false
  }
  return true
}

export type BoardItem = { kind: 'repo'; state: RepoState } | { kind: 'meta'; meta: Metarepo; members: RepoState[] }

export function itemKey(item: BoardItem): string {
  return item.kind === 'repo' ? item.state.repo.key : `meta:${item.meta.name}`
}

function activity(item: BoardItem): string {
  return item.kind === 'repo' ? item.state.activity : item.members.reduce((best, state) => (state.activity > best ? state.activity : best), '')
}

function itemHealth(item: BoardItem): number {
  return item.kind === 'repo' ? STATE_RANK[health(item.state)] : Math.max(-1, ...item.members.map((state) => STATE_RANK[health(state)]))
}

function itemName(item: BoardItem): string {
  return item.kind === 'repo' ? item.state.repo.name : item.meta.name
}

/**
 * The board of a view: the layout's entries, each repository through the
 * view's filters, each metarepo with the members that pass (and gone if none
 * does), in the order the top bar asks for.
 */
export function arrange(repos: RepoState[], layout: Layout, view: View, filters: Filters, me: string | null, at: number): BoardItem[] {
  const byKey = new Map(repos.map((state) => [state.repo.key, state]))
  const items: BoardItem[] = []
  for (const entry of boardEntries(repos, layout, at)) {
    if (entry.kind === 'repo') {
      const state = byKey.get(entry.key)
      if (state !== undefined && passes(state, view, filters, me, at)) items.push({ kind: 'repo', state })
      continue
    }
    const meta = layout.metarepos.find((each) => each.name === entry.name)
    if (meta === undefined) continue
    const shown = members(meta, repos, layout).filter((state) => passes(state, view, filters, me, at))
    // An empty frame stands only where nothing narrows the board: it is
    // where repositories are dropped, and a filter should not make it look
    // like one that has nothing in it.
    const narrowed = filters.owner !== '' || filters.registries.length > 0 || filters.query !== '' || !filters.forks || view !== 'commits'
    if (shown.length === 0 && narrowed) continue
    items.push({ kind: 'meta', meta, members: shown })
  }
  const byActivity = (a: BoardItem, b: BoardItem): number => (activity(a) < activity(b) ? 1 : activity(a) > activity(b) ? -1 : itemKey(a).localeCompare(itemKey(b)))
  switch (filters.sort) {
    case 'activity':
      return items.sort(byActivity)
    case 'name':
      return items.sort((a, b) => itemName(a).localeCompare(itemName(b), 'en', { sensitivity: 'base' }) || itemKey(a).localeCompare(itemKey(b)))
    case 'failing':
      return items.sort((a, b) => itemHealth(b) - itemHealth(a) || byActivity(a, b))
    default:
      return items
  }
}

/** Every repository the board shows, frames opened, in the board's order: what j and k walk. */
export function shownRepos(items: BoardItem[]): RepoState[] {
  return items.flatMap((item) => (item.kind === 'repo' ? [item.state] : item.meta.folded ? [] : item.members))
}

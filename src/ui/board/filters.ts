/**
 * What the top bar of each view sets (SPECS §5.4): which cards are on the
 * board, in what order, and how much each one says.
 *
 * One set of settings per view, because each view asks its own question of
 * the same board: the pull requests view hides the repositories with none
 * open, the Actions view can sort the red ones first. They are preferences,
 * kept in `localStorage` per view, as chromosomix keeps a column's fold.
 *
 * The **order** of the board is one order for all three views (the brief's
 * "one hand-arranged board shared by C, P and A"): until step 2 makes it
 * draggable it is the order of activity, newest first, and the sorts here are
 * a view's temporary rearrangement of it.
 */

import type { RepoState } from '../../model'
import { STATE_RANK, worst } from '../../engine/states'
import { readPref, writePref } from '../dom'

export type View = 'commits' | 'pulls' | 'actions'

export type Sort = 'activity' | 'name' | 'failing'

export interface Filters {
  /** An owner's login, or `''` for every owner. */
  owner: string
  /** Words a repository's name or description must contain. Not stored: a search is for now. */
  query: string
  forks: boolean
  archived: boolean
  sort: Sort
  compact: boolean
  /** Commits: leave the bots' commits out of the lists. */
  hideBots: boolean
  /** Commits: the strip of other recently moved branches under the list. */
  branches: boolean
  /** Pull requests: leave the repositories with nothing open off the board. */
  onlyWithPulls: boolean
  drafts: boolean
  /** Pull requests: Dependabot's and the other bots' folded into one line per repository. */
  foldBots: boolean
  /** Actions: leave the repositories with no workflow off the board. */
  onlyWithRuns: boolean
  /** Actions: only the default branch's runs, no section for the other branches. */
  defaultOnly: boolean
}

export const DEFAULTS: Record<View, Filters> = {
  commits: { owner: '', query: '', forks: true, archived: false, sort: 'activity', compact: false, hideBots: false, branches: true, onlyWithPulls: false, drafts: true, foldBots: true, onlyWithRuns: false, defaultOnly: false },
  pulls: { owner: '', query: '', forks: true, archived: false, sort: 'activity', compact: false, hideBots: false, branches: true, onlyWithPulls: true, drafts: true, foldBots: true, onlyWithRuns: false, defaultOnly: false },
  actions: { owner: '', query: '', forks: true, archived: false, sort: 'activity', compact: false, hideBots: false, branches: true, onlyWithPulls: false, drafts: true, foldBots: true, onlyWithRuns: true, defaultOnly: false },
}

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
      if (typeof value === typeof out[key]) (out as unknown as Record<string, unknown>)[key] = value
    }
    if (!['activity', 'name', 'failing'].includes(out.sort)) out.sort = 'activity'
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

/** The cards on the board for a view: filtered, then ordered. */
export function visible(repos: RepoState[], view: View, filters: Filters): RepoState[] {
  const query = filters.query.trim().toLowerCase()
  const shown = repos.filter((state) => {
    const repo = state.repo
    if (filters.owner !== '' && repo.owner !== filters.owner) return false
    if (!filters.forks && repo.fork) return false
    if (!filters.archived && repo.archived) return false
    if (query !== '' && !`${repo.key} ${repo.description}`.toLowerCase().includes(query)) return false
    if (view === 'pulls' && filters.onlyWithPulls && state.loaded.pulls && state.pulls.filter((pull) => filters.drafts || !pull.draft).length === 0) return false
    if (view === 'actions' && filters.onlyWithRuns && state.loaded.runs && state.runs.length === 0) return false
    return true
  })
  const byActivity = (a: RepoState, b: RepoState): number => (a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : a.repo.key.localeCompare(b.repo.key))
  switch (filters.sort) {
    case 'name':
      return shown.sort((a, b) => a.repo.name.localeCompare(b.repo.name, 'en', { sensitivity: 'base' }) || a.repo.owner.localeCompare(b.repo.owner))
    case 'failing':
      return shown.sort((a, b) => STATE_RANK[health(b)] - STATE_RANK[health(a)] || byActivity(a, b))
    default:
      return shown.sort(byActivity)
  }
}

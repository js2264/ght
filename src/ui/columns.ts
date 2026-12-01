/**
 * What the four columns hold (SPECS §6.2).
 *
 * - **1 — Triage**: what needs you, across every repository on the board, as
 *   one list to work down.
 * - **2 — Health**: every repository on the board on one line.
 * - **3 — Tree**: the selected repository's history as a graph — every
 *   branch, tag and open pull request — from the clone the engine keeps
 *   (src/ui/graph.ts); its branches against the default one while that is
 *   being read, or where it cannot be; a metarepo's commits merged into one
 *   timeline.
 * - **4 — Repository**: everything ght knows of the selected repository
 *   (src/ui/repository.ts), or a metarepo's summary.
 *
 * A row that names a repository carries `data-pick`, and a click on it (not on
 * one of its links) selects that repository and brings its card into view;
 * the app listens once per column (src/app/App.ts).
 */

import type { Graph, JobState, Layout, Metarepo, Person, Pull, RepoState, Snapshot } from '../model'
import { now } from '../clock'
import { STATE_RANK, STATE_WORDS, isMoving, worst } from '../engine/states'
import { isOnBoard } from '../layout'
import { el, link, readPref } from './dom'
import { icon, type IconName } from './icons'
import { avatar, num, ring } from './marks'
import { timeAgo } from './time'
import { cloningView, graphView } from './graph'
import { BUILD_STATE, behind } from './repository'
import { pathOf, shortSha } from './board/cards'
import { health } from './board/filters'

const DAY = 24 * 60 * 60 * 1000
const QUIET_FOR = 30 * DAY

function nothingSelected(what: string): HTMLElement {
  return el('div', { class: 'column-empty' }, icon('folder-git-2', { size: 22, class: 'muted' }), el('p', { text: `Select a card to see its ${what}.` }), el('p', { class: 'hint', text: 'Click one, or move along the board with j and k.' }))
}

function onBoard(snapshot: Snapshot): RepoState[] {
  const at = now()
  return snapshot.repos.filter((state) => isOnBoard(state, snapshot.layout, at))
}

// ---- 4: a metarepo --------------------------------------------------------------

/** 4, for a metarepo: its members and what they add up to. */
export function metaColumn(meta: Metarepo, members: RepoState[]): HTMLElement[] {
  const pulls = members.reduce((sum, state) => sum + state.pulls.length, 0)
  const running = members.reduce((sum, state) => sum + state.runs.filter((run) => isMoving(run.state)).length, 0)
  const failing = members.filter((state) => health(state) === 'failed').length
  const worstNow = worst(members.map((state) => health(state)))
  return [
    el(
      'section',
      { class: 'column-card', attrs: { 'data-morph': `meta:${meta.name}` } },
      el('h3', { class: 'column-card-title' }, icon('layers', { size: 16, class: 'meta-mark' }), ` ${meta.name}`),
      el(
        'dl',
        { class: 'cx-kv column-kv' },
        el('dt', { text: 'repositories' }),
        el('dd', { text: num(meta.repos.length) }),
        el('dt', { text: 'health' }),
        el('dd', {}, el('span', { class: 'kv-state' }, ring(worstNow), STATE_WORDS[worstNow])),
        el('dt', { text: 'open PRs' }),
        el('dd', { text: num(pulls) }),
        el('dt', { text: 'running' }),
        el('dd', { text: num(running) }),
        el('dt', { text: 'failing' }),
        el('dd', { text: num(failing) }),
      ),
    ),
    el('section', { class: 'column-card' }, el('h3', { class: 'column-card-head', text: 'members' }), healthTable(members, 'worst')),
  ]
}

// ---- 3: the tree --------------------------------------------------------------

/**
 * 3: the selected repository's history (src/ui/graph.ts) once it has been
 * read; while it is first cloned, or where it cannot be — no git, a clone
 * that failed — what the engine says, over the branches as their cards read
 * them.
 */
export function treeColumn(state: RepoState | null, graph: Graph | null, layout: Layout): HTMLElement[] {
  if (state === null) return [nothingSelected('history')]
  const mine = graph !== null && graph.key === state.repo.key ? graph : null
  // Drawn as soon as there is anything: a history with every branch hidden
  // still has its bar, to show one again.
  if (mine !== null && (mine.commits.length > 0 || mine.branches.length > 1)) return [graphView(state, mine, layout)]
  const note =
    mine === null || mine.state === 'fetching' || mine.state === 'cloning'
      ? cloningView(state, mine ?? { key: state.repo.key, state: 'fetching', message: 'Reading the history…', commits: [], branches: [], truncated: false, progress: null, fetchedAt: null })
      : el('p', { class: 'graph-problem', attrs: { 'data-morph': 'graph-problem' } }, icon('triangle-exclamation-point', { size: 12 }), mine.state === 'ready' ? 'This repository has no commit yet.' : mine.message)
  return [note, ...branchList(state)]
}

/** The branches against the default one, as the cards read them. */
function branchList(state: RepoState): HTMLElement[] {
  const repo = state.repo
  if (!state.loaded.branches) return [el('p', { class: 'card-empty is-reading', text: 'Reading the branches…' })]
  return [
    el(
      'section',
      { class: 'column-card', attrs: { 'data-morph': `tree:${repo.key}` } },
      el('h3', { class: 'column-card-head' }, `${repo.name} · ${state.branches.length} branch${state.branches.length === 1 ? '' : 'es'}`),
      el(
        'ol',
        { class: 'tree-list' },
        ...state.branches.map((branch) => {
          const isDefault = branch.name === repo.defaultBranch
          const head = branch.commits[0]
          return el(
            'li',
            { class: `tree-row${isDefault ? ' is-default' : ''}`, attrs: { 'data-key': `branch:${branch.name}` } },
            el('span', { class: 'tree-rail', attrs: { 'aria-hidden': 'true' } }, el('span', { class: 'tree-node' })),
            el(
              'div',
              { class: 'tree-text' },
              el(
                'div',
                { class: 'tree-line' },
                link(isDefault ? `${repo.url}/tree/${pathOf(branch.name)}` : `${repo.url}/compare/${pathOf(repo.defaultBranch)}...${pathOf(branch.name)}`, { class: 'tree-branch', text: branch.name }),
                isDefault ? el('span', { class: 'cx-chip', text: 'default' }) : el('span', { class: 'tree-counts', title: `${branch.ahead ?? '?'} ahead of ${repo.defaultBranch}, ${branch.behind ?? '?'} behind` }, `↑${branch.ahead ?? '?'} ↓${branch.behind ?? '?'}`),
              ),
              head === undefined ? null : el('div', { class: 'tree-head' }, ring(head.checks), link(head.url, { class: 'tree-commit', text: head.headline, title: head.headline }), timeAgo(branch.date, 'row-time')),
            ),
          )
        }),
      ),
    ),
  ]
}

/** 3, for a metarepo: every member's default-branch commits, merged into one timeline. */
export function metaTreeColumn(meta: Metarepo, members: RepoState[]): HTMLElement[] {
  const commits = members
    .flatMap((state) => (state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits ?? []).map((commit) => ({ commit, state })))
    .sort((a, b) => (a.commit.date < b.commit.date ? 1 : a.commit.date > b.commit.date ? -1 : 0))
    .slice(0, 40)
  return [
    el(
      'section',
      { class: 'column-card', attrs: { 'data-morph': `timeline:${meta.name}` } },
      el('h3', { class: 'column-card-head' }, `${meta.name} · one timeline`),
      commits.length === 0
        ? el('p', { class: 'card-empty', text: 'No commit read yet.' })
        : el(
            'ol',
            { class: 'timeline' },
            ...commits.map(({ commit, state }) =>
              el(
                'li',
                { class: 'timeline-row', attrs: { 'data-key': commit.sha, 'data-pick': state.repo.key } },
                ring(commit.checks, `Checks: ${STATE_WORDS[commit.checks]}`),
                el('span', { class: 'pick-text' }, el('span', { class: 'pick-repo', text: state.repo.name }), link(commit.url, { class: 'pick-title', text: commit.headline, title: `${shortSha(commit.sha)} · ${commit.headline}` })),
                timeAgo(commit.date, 'row-time'),
              ),
            ),
          ),
    ),
    el('p', { class: 'hint column-note', text: 'The default branches of every repository in the metarepo, newest first.' }),
  ]
}

// ---- 1: triage -------------------------------------------------------------------

interface TriageRow {
  repo: string
  title: string
  href: string
  state: JobState | null
  when: string
  person: Person | null
  note: string
}

function section(title: string, mark: IconName, rows: TriageRow[], explain: string): HTMLElement | null {
  if (rows.length === 0) return null
  return el(
    'section',
    { class: 'column-card triage-section', attrs: { 'data-morph': `triage:${title}` } },
    el('h3', { class: 'column-card-head' }, icon(mark, { size: 13 }), ` ${title} `, el('span', { class: 'cx-count', text: String(rows.length) })),
    el('p', { class: 'triage-explain', text: explain }),
    el(
      'ol',
      { class: 'triage-list' },
      ...rows.slice(0, 12).map((row) =>
        el(
          'li',
          { class: 'triage-row', attrs: { 'data-pick': row.repo, 'data-key': `${row.repo}|${row.href}` } },
          row.state === null ? (row.person === null ? el('span') : avatar(row.person, 16)) : ring(row.state),
          el('span', { class: 'pick-text' }, el('span', { class: 'pick-repo', text: row.repo.split('/')[1] ?? row.repo }), link(row.href, { class: 'pick-title', text: row.title, title: row.title })),
          el('span', { class: 'triage-note' }, row.note === '' ? null : el('span', { text: row.note }), row.when === '' ? null : timeAgo(row.when, 'row-time')),
        ),
      ),
    ),
  )
}

export function triageColumn(snapshot: Snapshot): HTMLElement[] {
  const at = now()
  const me = snapshot.status.me?.login ?? null
  const board = onBoard(snapshot)
  const pullRow = (pull: Pull, note = ''): TriageRow => ({ repo: pull.repo, title: `#${pull.number} ${pull.title}`, href: pull.url, state: pull.checks === 'never' ? null : pull.checks, when: pull.updatedAt, person: pull.author, note })

  const failing: TriageRow[] = []
  for (const state of board) {
    if (health(state) !== 'failed') continue
    const latest = new Map<number, RepoState['runs'][number]>()
    for (const run of state.runs) if (run.branch === state.repo.defaultBranch && !latest.has(run.workflowId)) latest.set(run.workflowId, run)
    const red = [...latest.values()].filter((run) => run.state === 'failed')
    const head = state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits[0]
    failing.push({
      repo: state.repo.key,
      title: red.length > 0 ? red.map((run) => run.name).join(', ') : (head?.headline ?? 'checks failing'),
      href: red[0]?.url ?? head?.url ?? `${state.repo.url}/actions`,
      state: 'failed',
      when: red[0]?.updatedAt ?? head?.date ?? '',
      person: null,
      note: '',
    })
  }

  const mine = board.flatMap((state) => state.pulls).filter((pull) => me !== null && pull.author.login === me)
  const changes = mine.filter((pull) => pull.review === 'changes').map((pull) => pullRow(pull, 'changes requested'))
  const ready = mine.filter((pull) => pull.review === 'approved' && pull.checks === 'done' && pull.mergeable !== false).map((pull) => pullRow(pull, 'approved, green'))
  const bots = board.flatMap((state) => state.pulls).filter((pull) => pull.author.bot && pull.checks === 'done' && pull.mergeable !== false).map((pull) => pullRow(pull, 'green'))
  const quietPulls = mine.filter((pull) => at - Date.parse(pull.updatedAt) > QUIET_FOR).map((pull) => pullRow(pull, 'quiet'))
  const quietBranches: TriageRow[] = board.flatMap((state) =>
    state.branches
      .filter((branch) => branch.name !== state.repo.defaultBranch && (branch.ahead ?? 0) > 0 && at - Date.parse(branch.date) > QUIET_FOR && !branch.name.startsWith('dependabot/'))
      .map((branch) => ({ repo: state.repo.key, title: branch.name, href: `${state.repo.url}/compare/${pathOf(state.repo.defaultBranch)}...${pathOf(branch.name)}`, state: null, when: branch.date, person: null, note: `↑${branch.ahead}` })),
  )

  // The registries: a Bioconductor build that fails, a release not served yet.
  const builds: TriageRow[] = []
  const lagging: TriageRow[] = []
  for (const state of board) {
    for (const pkg of state.packages) {
      if (pkg.registry === 'bioconductor' && pkg.build !== null) {
        for (const which of ['release', 'devel'] as const) {
          const word = pkg.build[which]
          if (word !== 'error' && word !== 'timeout') continue
          builds.push({ repo: state.repo.key, title: `${which} ${which === 'release' ? (pkg.version ?? '') : (pkg.devel ?? '')}: build ${word}`, href: `https://bioconductor.org/checkResults/${which}/bioc-LATEST/${encodeURIComponent(pkg.name)}/`, state: BUILD_STATE[word], when: pkg.checkedAt, person: null, note: '' })
        }
      }
      const release = state.info?.release ?? null
      const tag = behind(release, pkg)
      if (tag !== null && release !== null && at - Date.parse(release.publishedAt) > DAY) {
        lagging.push({ repo: state.repo.key, title: `${tag} not on ${pkg.registry === 'pypi' ? 'PyPI' : 'bioconda'}: it serves ${pkg.version ?? 'nothing'}`, href: pkg.url, state: null, when: release.publishedAt, person: null, note: 'released' })
      }
    }
  }

  const parts = [
    section('failing on the default branch', 'circle-exclamation-point', failing, 'The latest run of a workflow on the default branch failed.'),
    section('Bioconductor builds failing', 'package', builds, 'The build machines could not build or check a package.'),
    section('reviews asked of you', 'user-check', snapshot.queues.review.map((pull) => pullRow(pull)), 'Anywhere on GitHub, not only on the board.'),
    section('changes requested on yours', 'pencil', changes, 'A reviewer asked for changes.'),
    section('yours, ready to merge', 'circle-check', ready, 'Approved, checks passed, no conflict.'),
    section('Dependabot, green', 'bot', bots, 'Checks passed: a press of merge each.'),
    section('released, not yet published', 'hourglass', lagging, 'A release on GitHub more than a day old that PyPI or bioconda does not serve yet.'),
    section('gone quiet', 'hourglass', [...quietPulls, ...quietBranches], 'Your pull requests and branches untouched for a month.'),
  ].filter((part): part is HTMLElement => part !== null)

  if (parts.length === 0) {
    return [el('div', { class: 'column-empty', attrs: { 'data-morph': 'triage-empty' } }, icon('list-checks', { size: 22, class: 'muted' }), el('p', { text: 'Nothing needs you.' }), el('p', { class: 'hint', text: 'Failing default branches and builds, reviews, changes asked for, green pull requests and releases not yet published appear here.' }))]
  }
  return parts
}

// ---- 2: health ------------------------------------------------------------------------

export type HealthSort = 'worst' | 'name' | 'activity'

export const HEALTH_SORT_KEY = 'ght:health:sort'

export function readHealthSort(): HealthSort {
  const raw = readPref(HEALTH_SORT_KEY)
  return raw === 'name' || raw === 'activity' ? raw : 'worst'
}

function healthTable(states: RepoState[], sort: HealthSort): HTMLElement {
  const rows = states.slice().sort((a, b) => {
    if (sort === 'name') return a.repo.name.localeCompare(b.repo.name, 'en', { sensitivity: 'base' })
    if (sort === 'activity') return a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : 0
    return STATE_RANK[health(b)] - STATE_RANK[health(a)] || (a.activity < b.activity ? 1 : -1)
  })
  // A count is drawn only when there is something to count: a column of
  // zeros is noise, and the name needs the room.
  const count = (n: number, mark: IconName, title: string, extra = ''): HTMLElement =>
    n === 0 ? el('span', { class: 'health-num' }) : el('span', { class: `health-num${extra}`, title }, icon(mark, { size: 11 }), String(n))
  return el(
    'ol',
    { class: 'health-list' },
    ...rows.map((state) => {
      const people = state.pulls.filter((pull) => !pull.author.bot).length
      const bots = state.pulls.length - people
      const running = state.runs.filter((run) => isMoving(run.state)).length
      const now0 = health(state)
      return el(
        'li',
        { class: 'health-row', attrs: { 'data-pick': state.repo.key, 'data-key': state.repo.key, title: `${state.repo.key}: ${STATE_WORDS[now0]}` } },
        ring(now0),
        el('span', { class: 'health-name', text: state.repo.name }),
        count(people, 'git-pull-request', `${people} open pull request${people === 1 ? '' : 's'} by people`),
        count(bots, 'bot', `${bots} by bots`),
        count(running, 'circle-play', `${running} workflow run${running === 1 ? '' : 's'} going`, ' is-running'),
        timeAgo(state.activity, 'row-time'),
      )
    }),
  )
}

export function healthColumn(snapshot: Snapshot, sort: HealthSort): HTMLElement[] {
  const board = onBoard(snapshot)
  const off = snapshot.repos.length - board.length
  const counts = { failed: 0, running: 0, done: 0 }
  for (const state of board) {
    const now0 = health(state)
    if (now0 === 'failed') counts.failed += 1
    else if (now0 === 'running' || now0 === 'queued') counts.running += 1
    else if (now0 === 'done') counts.done += 1
  }
  const sortButton = (value: HealthSort, text: string): HTMLElement => el('button', { type: 'button', text, attrs: { 'aria-pressed': String(sort === value), 'data-health-sort': value } })
  return [
    el(
      'section',
      { class: 'column-card', attrs: { 'data-morph': 'health' } },
      el(
        'div',
        { class: 'health-head' },
        el('span', { class: 'health-sum' }, ring('failed'), ` ${counts.failed} failing `, ring('running'), ` ${counts.running} running `, ring('done'), ` ${counts.done} passing`),
        el('div', { class: 'cx-segmented health-sort', attrs: { role: 'group', 'aria-label': 'Order' } }, sortButton('worst', 'worst'), sortButton('name', 'name'), sortButton('activity', 'recent')),
      ),
      board.length === 0 ? el('p', { class: 'card-empty', text: 'No repository is on the board.' }) : healthTable(board, sort),
      off > 0 ? el('p', { class: 'hint', text: `${off} tracked repositor${off === 1 ? 'y is' : 'ies are'} off the board and not counted.` }) : null,
    ),
  ]
}

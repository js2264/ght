/**
 * The Tree column's history graph (SPECS §6.2): the selected repository's
 * commits, newest first, every branch, tag and open pull request among them.
 *
 * One SVG draws the lanes (src/graph.ts lays them out) behind a list of
 * rows, one per commit, at the same height: what points at the commit as
 * chips — a branch, a tag, a pull request — its subject, its checks where the
 * engine read them, who wrote it and when. Every name links to GitHub.
 *
 * A lane's colour is one of chromokit's plot series, which are for telling
 * lines apart and mean nothing else; a commit's state is its ring, as
 * everywhere (`.cx-ring`), never a colour.
 */

import type { Graph, GraphCommit, GraphRef, JobState, RepoState } from '../model'
import { layoutGraph, SERIES } from '../graph'
import { el, link } from './dom'
import { icon } from './icons'
import { num, ring } from './marks'
import { exact, timeAgo } from './time'
import { pathOf, shortSha } from './board/cards'

/** Height of a row and width of a lane, in CSS pixels: the SVG and the list are drawn to the same grid. */
const ROW = 26
const LANE = 14
const PAD = 10

const NS = 'http://www.w3.org/2000/svg'

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
  return node
}

const x = (lane: number): number => PAD + lane * LANE
const y = (row: number): number => row * ROW + ROW / 2
const series = (color: number): string => `var(--cx-series-${(color % SERIES) + 1})`

/** The checks the engine read for the commits on its cards, by sha: the graph's rings. */
function checksBySha(state: RepoState): Map<string, JobState> {
  const checks = new Map<string, JobState>()
  for (const branch of state.branches) for (const commit of branch.commits) if (commit.checks !== 'never') checks.set(commit.sha, commit.checks)
  return checks
}

function chip(ref: GraphRef, state: RepoState): HTMLElement {
  const repo = state.repo
  if (ref.kind === 'pull') {
    const pull = state.pulls.find((each) => String(each.number) === ref.name)
    return link(`${repo.url}/pull/${ref.name}`, { class: 'graph-ref is-pull', title: pull === undefined ? `Pull request #${ref.name}` : `#${ref.name} ${pull.title}` }, icon('git-pull-request', { size: 11 }), `#${ref.name}`)
  }
  if (ref.kind === 'tag') return link(`${repo.url}/releases/tag/${pathOf(ref.name)}`, { class: 'graph-ref is-tag', title: `Tag ${ref.name}` }, icon('tag', { size: 11 }), ref.name)
  const isDefault = ref.name === repo.defaultBranch
  return link(isDefault ? `${repo.url}/tree/${pathOf(ref.name)}` : `${repo.url}/compare/${pathOf(repo.defaultBranch)}...${pathOf(ref.name)}`, { class: `graph-ref is-branch${isDefault ? ' is-default' : ''}`, title: isDefault ? `${ref.name}, the default branch` : `Branch ${ref.name}: compare with ${repo.defaultBranch}` }, icon('git-branch', { size: 11 }), ref.name)
}

/** The order chips stand in: the default branch, other branches, pull requests, tags. */
function rank(ref: GraphRef, defaultBranch: string): number {
  if (ref.kind === 'branch') return ref.name === defaultBranch ? 0 : 1
  return ref.kind === 'pull' ? 2 : 3
}

/** At most this many chips on a row; the rest are counted, and named in the count's tooltip. */
const CHIPS = 2

function row(commit: GraphCommit, state: RepoState, checks: Map<string, JobState>): HTMLElement {
  const refs = [...commit.refs].sort((a, b) => rank(a, state.repo.defaultBranch) - rank(b, state.repo.defaultBranch))
  const rest = refs.slice(CHIPS)
  const known = checks.get(commit.sha)
  return el(
    'li',
    { class: `graph-row${commit.parents.length > 1 ? ' is-merge' : ''}`, attrs: { 'data-key': commit.sha } },
    el(
      'span',
      { class: 'graph-refs' },
      ...refs.slice(0, CHIPS).map((ref) => chip(ref, state)),
      rest.length === 0 ? null : el('span', { class: 'graph-ref is-more', text: `+${rest.length}`, title: rest.map((ref) => (ref.kind === 'pull' ? `#${ref.name}` : ref.name)).join(', ') }),
    ),
    known === undefined ? null : ring(known, `Checks: ${known}`, 'graph-ring'),
    link(`${state.repo.url}/commit/${commit.sha}`, { class: 'graph-subject', text: commit.subject, title: `${shortSha(commit.sha)} · ${commit.subject}` }),
    el('span', { class: 'graph-who', text: commit.author, title: commit.author }),
    el('span', { class: 'graph-when', title: exact(commit.date) }, timeAgo(commit.date)),
  )
}

/** The lanes, as one SVG the height of the list. */
function lanes(commits: GraphCommit[]): { node: SVGSVGElement; width: number } {
  const layout = layoutGraph(commits)
  const width = PAD * 2 + Math.max(0, layout.width - 1) * LANE
  const height = commits.length * ROW
  const node = svg('svg', { class: 'graph-lanes', width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' })
  const lines = svg('g', { class: 'graph-lines' })
  const dots = svg('g', { class: 'graph-dots' })
  for (const [index, line] of layout.rows.entries()) {
    for (const segment of line.segments) {
      const [x1, y1, x2, y2] = [x(segment.from), y(index), x(segment.to), y(index + 1)]
      const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${y1 + ROW * 0.55} ${x2} ${y2 - ROW * 0.55} ${x2} ${y2}`
      lines.appendChild(svg('path', { d, stroke: series(segment.color) }))
    }
    const merge = line.commit.parents.length > 1
    dots.appendChild(svg('circle', { cx: x(line.lane), cy: y(index), r: merge ? 3.5 : 4.5, fill: merge ? 'var(--cx-bg-raised)' : series(line.color), stroke: series(line.color), class: merge ? 'is-merge' : '' }))
  }
  node.append(lines, dots)
  return { node, width }
}

/** The graph of a repository's history, with a line that says what it holds. */
export function graphView(state: RepoState, graph: Graph): HTMLElement {
  const commits = graph.commits
  const checks = checksBySha(state)
  const { node, width } = lanes(commits)
  const branches = new Set(commits.flatMap((commit) => commit.refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.name))).size
  const tags = commits.reduce((sum, commit) => sum + commit.refs.filter((ref) => ref.kind === 'tag').length, 0)
  const pulls = commits.reduce((sum, commit) => sum + commit.refs.filter((ref) => ref.kind === 'pull').length, 0)
  const parts = [`${num(commits.length)} commit${commits.length === 1 ? '' : 's'}`, `${branches} branch${branches === 1 ? '' : 'es'}`, ...(pulls > 0 ? [`${pulls} PR${pulls === 1 ? '' : 's'}`] : []), ...(tags > 0 ? [`${tags} tag${tags === 1 ? '' : 's'}`] : [])]
  return el(
    'section',
    { class: 'column-card graph-card', attrs: { 'data-morph': `graph:${state.repo.key}` } },
    el(
      'h3',
      { class: 'column-card-head graph-head', title: state.repo.key },
      el('span', { text: parts.join(' · ') }),
      graph.state === 'fetching'
        ? el('span', { class: 'graph-busy', title: 'Bringing the history up to date' }, icon('loader-circle', { size: 12 }))
        : graph.fetchedAt === null
          ? null
          : el('span', { class: 'graph-fetched', title: `The history was fetched ${exact(graph.fetchedAt)}` }, icon('clock', { size: 11 }), timeAgo(graph.fetchedAt)),
    ),
    graph.state === 'failed' ? el('p', { class: 'graph-problem' }, icon('triangle-exclamation-point', { size: 12 }), graph.message) : null,
    el('div', { class: 'graph', attrs: { style: `--graph-lanes: ${width}px; --graph-row: ${ROW}px` } }, node, el('ol', { class: 'graph-rows' }, ...commits.map((commit) => row(commit, state, checks)))),
    graph.truncated ? el('p', { class: 'hint graph-more' }, `The newest ${num(commits.length)}. The rest is on `, link(`${state.repo.url}/commits/${pathOf(state.repo.defaultBranch)}`, { text: 'GitHub' }), '.') : null,
  )
}

/** While the history is first cloned: what is happening, and how far. */
export function cloningView(state: RepoState, graph: Graph): HTMLElement {
  const progress = graph.progress
  return el(
    'section',
    { class: 'column-card graph-cloning', attrs: { 'data-morph': `cloning:${state.repo.key}` } },
    el('h3', { class: 'column-card-head' }, icon('loader-circle', { size: 13, class: 'graph-spin' }), ` ${graph.state === 'cloning' ? 'cloning the history' : 'reading the history'}`),
    el('p', { class: 'hint', text: graph.message || 'Reading the history…' }),
    el(
      'div',
      { class: `cx-progress${progress === null ? ' cx-progress--indeterminate' : ''}`, attrs: { role: 'progressbar', 'aria-label': 'Cloning', ...(progress === null ? {} : { 'aria-valuenow': String(Math.round(progress * 100)), 'aria-valuemin': '0', 'aria-valuemax': '100' }) } },
      el('div', { class: 'cx-progress__fill', attrs: progress === null ? {} : { style: `width: ${Math.max(4, Math.round(progress * 100))}%` } }),
    ),
  )
}

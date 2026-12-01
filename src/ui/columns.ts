/**
 * What the four columns hold (SPECS §6.2).
 *
 * `3` and `4` follow the selected card. `4`, **Repository**, is everything ght
 * knows about it at a glance, with the way to each part of it on GitHub; step 3
 * widens it to everything GitHub, PyPI, Bioconductor and bioconda say. `3`,
 * **Tree**, lists its branches against the default one; step 3 makes it the
 * full commit graph, drawn from a local history-only clone.
 *
 * `1` and `2` are reserved by the brief for panels not yet decided. Each
 * carries the suggestion it is held for, so the column says what it would be
 * rather than nothing: an empty column is worse than none, and a placeholder
 * that names its intended content is a proposal a reader can answer.
 */

import type { RepoState, Snapshot } from '../model'
import { STATE_WORDS, isMoving } from '../engine/states'
import { el, link } from './dom'
import { icon, type IconName } from './icons'
import { num, ring } from './marks'
import { exact, timeAgo } from './time'
import { pathOf } from './board/cards'
import { health } from './board/filters'

function nothingSelected(what: string): HTMLElement {
  return el('div', { class: 'column-empty' }, icon('folder-git-2', { size: 22, class: 'muted' }), el('p', { text: `Select a card to see its ${what}.` }), el('p', { class: 'hint', text: 'Click one, or move along the board with j and k.' }))
}

/** Column 4: the selected repository. */
export function repositoryColumn(state: RepoState | null): HTMLElement[] {
  if (state === null) return [nothingSelected('details')]
  const repo = state.repo
  const running = state.runs.filter((run) => isMoving(run.state)).length
  const state0 = health(state)
  const rows: Array<[string, string | HTMLElement]> = [
    ['default branch', link(`${repo.url}/tree/${pathOf(repo.defaultBranch)}`, { text: repo.defaultBranch, class: 'mono' })],
    ['health', el('span', { class: 'kv-state' }, ring(state0), STATE_WORDS[state0])],
    ['visibility', repo.private ? 'private' : 'public'],
    ...(repo.fork ? [['fork of', repo.parent === null ? 'unknown' : link(`https://github.com/${repo.parent}`, { text: repo.parent })] as [string, HTMLElement | string]] : []),
    ...(repo.archived ? [['archived', 'yes: read-only'] as [string, string]] : []),
    ['language', repo.language ?? '—'],
    ['stars', num(repo.stars)],
    ['last push', el('span', { title: exact(repo.pushedAt) }, timeAgo(repo.pushedAt))],
    ['branches', num(state.branches.length)],
    ['open PRs', num(state.pulls.length)],
    ['workflows', num(state.workflows.length)],
    ['running', num(running)],
  ]
  const go = (href: string, name: IconName, text: string): HTMLElement => link(href, { class: 'go-link' }, icon(name, { size: 14 }), el('span', { text }), icon('arrow-up-right', { size: 12, class: 'go-out' }))
  return [
    el(
      'section',
      { class: 'column-card' },
      el('h3', { class: 'column-card-title' }, link(repo.url, { text: repo.key })),
      repo.description === '' ? null : el('p', { class: 'column-lede', text: repo.description }),
      el('dl', { class: 'cx-kv column-kv' }, ...rows.flatMap(([key, value]) => [el('dt', { text: key }), el('dd', {}, value)])),
    ),
    el(
      'section',
      { class: 'column-card' },
      el('h3', { class: 'column-card-head', text: 'on GitHub' }),
      el(
        'nav',
        { class: 'go-list' },
        go(repo.url, 'github', 'code'),
        go(`${repo.url}/commits/${pathOf(repo.defaultBranch)}`, 'git-commit-horizontal', 'commits'),
        go(`${repo.url}/branches`, 'git-branch', 'branches'),
        go(`${repo.url}/pulls`, 'git-pull-request', 'pull requests'),
        go(`${repo.url}/actions`, 'circle-play', 'actions'),
        go(`${repo.url}/issues`, 'circle-exclamation-point', 'issues'),
        go(`${repo.url}/releases`, 'tag', 'releases'),
        go(`${repo.url}/settings`, 'sliders-horizontal', 'settings'),
      ),
    ),
    el('p', { class: 'hint column-note', text: 'Step 3 fills this column with everything GitHub, PyPI, Bioconductor and bioconda say about the repository.' }),
  ]
}

/** Column 3: the selected repository's branches, against the default one. */
export function treeColumn(state: RepoState | null): HTMLElement[] {
  if (state === null) return [nothingSelected('branches')]
  const repo = state.repo
  if (!state.loaded.branches) return [el('p', { class: 'card-empty is-reading', text: 'Reading the branches…' })]
  return [
    el(
      'section',
      { class: 'column-card' },
      el('h3', { class: 'column-card-head' }, `${repo.name} · ${state.branches.length} branch${state.branches.length === 1 ? '' : 'es'}`),
      el(
        'ol',
        { class: 'tree-list' },
        ...state.branches.map((branch) => {
          const isDefault = branch.name === repo.defaultBranch
          const head = branch.commits[0]
          return el(
            'li',
            { class: `tree-row${isDefault ? ' is-default' : ''}` },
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
    el('p', { class: 'hint column-note', text: 'Step 3 draws the full commit graph here: every branch, tag and pull request, from a local history-only clone.' }),
  ]
}

/** Columns 1 and 2: reserved, each holding the suggestion it is kept for. */
export function reservedColumn(which: 1 | 2, snapshot: Snapshot): HTMLElement[] {
  if (which === 1) {
    const failing = snapshot.repos.filter((state) => health(state) === 'failed').length
    const reviews = snapshot.queues.review.length
    const changes = snapshot.repos.reduce((sum, state) => sum + state.pulls.filter((pull) => pull.review === 'changes' && pull.author.login === snapshot.status.me?.login).length, 0)
    return [
      el(
        'section',
        { class: 'column-card is-reserved' },
        el('h3', { class: 'column-card-head', text: 'reserved · suggested: triage' }),
        el('p', { class: 'column-lede', text: 'What needs you, across every repository, as one list to work down.' }),
        el(
          'ul',
          { class: 'reserved-list' },
          el('li', {}, el('strong', { text: num(failing) }), ' default branches failing'),
          el('li', {}, el('strong', { text: num(reviews) }), ' reviews asked of you'),
          el('li', {}, el('strong', { text: num(changes) }), ' of your pull requests with changes requested'),
          el('li', {}, 'green Dependabot pull requests, ready to merge'),
          el('li', {}, 'pull requests and branches gone quiet for a month'),
        ),
        el('p', { class: 'hint', text: 'Not built yet: say if this is what 1 should hold.' }),
      ),
    ]
  }
  return [
    el(
      'section',
      { class: 'column-card is-reserved' },
      el('h3', { class: 'column-card-head', text: 'reserved · suggested: health' }),
      el('p', { class: 'column-lede', text: 'Every repository on one line: its default branch’s checks, open pull requests, Dependabot’s, stale branches, the age of its last release.' }),
      el(
        'ol',
        { class: 'reserved-health' },
        ...snapshot.repos
          .slice()
          .sort((a, b) => (a.activity < b.activity ? 1 : -1))
          .slice(0, 12)
          .map((state) => el('li', {}, ring(health(state)), el('span', { class: 'mono', text: state.repo.name }), el('span', { class: 'cx-count', text: String(state.pulls.length) }))),
      ),
      el('p', { class: 'hint', text: 'A sketch, not built yet: say if this is what 2 should hold.' }),
    ),
  ]
}

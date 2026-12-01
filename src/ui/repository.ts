/**
 * Column 4, the Repository column (SPECS §6.2): everything ght knows of the
 * selected repository — what GitHub says beyond its activity, and what PyPI,
 * Bioconductor and bioconda say of the packages it publishes — and the way to
 * each part of it on GitHub.
 *
 * Each colour still means one thing: a build or a check is a ring with its
 * word; the languages' bar is drawn in the plot series, which are for telling
 * things apart; a release a registry has not caught up with is said in words,
 * in the warning ink.
 */

import type { BuildState, JobState, PackageInfo, Release, RepoState, Snapshot } from '../model'
import { now } from '../clock'
import { STATE_WORDS, isMoving } from '../engine/states'
import { isOnBoard, metarepoOf } from '../layout'
import { SERIES } from '../graph'
import { el, link } from './dom'
import { icon, type IconName } from './icons'
import { num, ring } from './marks'
import { exact, timeAgo } from './time'
import { pathOf } from './board/cards'
import { health } from './board/filters'

const DAY = 24 * 60 * 60 * 1000

export const REGISTRY_NAMES: Record<PackageInfo['registry'], string> = { pypi: 'PyPI', bioconductor: 'Bioconductor', bioconda: 'bioconda' }

/** A Bioconductor build, as a ring: a build is a job like any other. */
export const BUILD_STATE: Record<BuildState, JobState> = { ok: 'done', warnings: 'stale', error: 'failed', timeout: 'failed', unknown: 'never' }

/** The numbers of a version (`v1.4.0`, `1.4.0rc1` → `[1, 4, 0]`), or `null` for one that is not numbered. */
function numbers(version: string): number[] | null {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(version.trim())
  return match === null ? null : (match[1] ?? '').split('.').map(Number)
}

/** Whether `a` is a later version than `b`, by their numbers; `false` when either is not numbered. */
export function newer(a: string, b: string): boolean {
  const left = numbers(a)
  const right = numbers(b)
  if (left === null || right === null) return false
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return false
}

/**
 * The release a registry has not caught up with: GitHub's latest, when it is
 * a later version than what PyPI or bioconda serves. Bioconductor numbers its
 * own versions, so it is never compared.
 */
export function behind(release: Release | null, pkg: PackageInfo): string | null {
  if (release === null || release.prerelease || pkg.registry === 'bioconductor' || pkg.version === null) return null
  return newer(release.tag, pkg.version) ? release.tag : null
}

function size(kilobytes: number): string {
  if (kilobytes < 1024) return `${num(kilobytes)} kB`
  const megabytes = kilobytes / 1024
  return megabytes < 1024 ? `${megabytes.toFixed(megabytes < 10 ? 1 : 0)} MB` : `${(megabytes / 1024).toFixed(1)} GB`
}

function fact(name: IconName, value: string, word: string, href: string | null): HTMLElement {
  const body = [icon(name, { size: 14, class: 'repo-number-mark' }), el('span', { class: 'repo-number-value', text: value }), el('span', { class: 'repo-number-word', text: word })]
  return href === null ? el('span', { class: 'repo-number' }, ...body) : link(href, { class: 'repo-number' }, ...body)
}

function nothingSelected(): HTMLElement {
  return el('div', { class: 'column-empty' }, icon('folder-git-2', { size: 22, class: 'muted' }), el('p', { text: 'Select a card to see its details.' }), el('p', { class: 'hint', text: 'Click one, or move along the board with j and k.' }))
}

/** A package, as a registry says it. */
function packageCard(pkg: PackageInfo, release: Release | null, at: number): HTMLElement {
  const rows: Array<[string, string | HTMLElement]> = []
  if (pkg.registry === 'bioconductor') {
    const build = pkg.build
    if (pkg.version !== null) rows.push(['release', el('span', { class: 'kv-state' }, build === null ? null : ring(BUILD_STATE[build.release], `Release build: ${build.release}`), `${pkg.version}${build === null ? '' : ` · build ${build.release}`}`)])
    if (pkg.devel !== null) rows.push(['devel', el('span', { class: 'kv-state' }, build === null ? null : ring(BUILD_STATE[build.devel], `Devel build: ${build.devel}`), `${pkg.devel}${build === null ? '' : ` · build ${build.devel}`}`)])
    if (pkg.years !== null) rows.push(['in Bioconductor', `${pkg.years} year${pkg.years === 1 ? '' : 's'}`])
    if (pkg.rank !== null) rows.push(['download rank', pkg.rank])
  } else {
    if (pkg.version !== null) rows.push(['version', pkg.version])
    if (pkg.requires !== null) rows.push(['Python', pkg.requires])
  }
  if (pkg.publishedAt !== null) rows.push(['published', el('span', { title: exact(pkg.publishedAt) }, timeAgo(pkg.publishedAt))])
  if (pkg.downloads !== null) rows.push(['downloads', `${num(pkg.downloads.count)} ${pkg.downloads.label}`])
  const lag = behind(release, pkg)
  const stale = lag !== null && release !== null && at - Date.parse(release.publishedAt) > DAY
  return el(
    'section',
    { class: `package package-${pkg.registry}`, attrs: { 'data-key': `${pkg.registry}:${pkg.name}` } },
    el('h4', { class: 'package-head' }, icon('package', { size: 14, class: 'package-mark' }), el('span', { class: 'package-registry', text: REGISTRY_NAMES[pkg.registry] }), link(pkg.url, { class: 'package-name', text: pkg.name, title: `${pkg.name} on ${REGISTRY_NAMES[pkg.registry]}` })),
    el('dl', { class: 'cx-kv column-kv package-kv' }, ...rows.flatMap(([key, value]) => [el('dt', { text: key }), el('dd', {}, value)])),
    lag === null ? null : el('p', { class: `package-lag${stale ? ' is-late' : ''}` }, icon('hourglass', { size: 12 }), `GitHub released ${lag}; ${REGISTRY_NAMES[pkg.registry]} serves ${pkg.version ?? 'nothing yet'}.`),
    pkg.problem === null ? null : el('p', { class: 'package-problem' }, icon('triangle-exclamation-point', { size: 12 }), pkg.problem),
  )
}

export function repositoryColumn(state: RepoState | null, snapshot: Snapshot): HTMLElement[] {
  if (state === null) return [nothingSelected()]
  const repo = state.repo
  const info = state.info
  const at = now()
  const running = state.runs.filter((run) => isMoving(run.state)).length
  const healthNow = health(state)
  const meta = metarepoOf(snapshot.layout, repo.key)
  const rows: Array<[string, string | HTMLElement]> = [
    ['default branch', link(`${repo.url}/tree/${pathOf(repo.defaultBranch)}`, { text: repo.defaultBranch, class: 'mono' })],
    ['health', el('span', { class: 'kv-state' }, ring(healthNow), STATE_WORDS[healthNow])],
    ['visibility', repo.private ? 'private' : 'public'],
    ...(repo.fork ? [['fork of', repo.parent === null ? 'unknown' : link(`https://github.com/${repo.parent}`, { text: repo.parent })] as [string, HTMLElement | string]] : []),
    ...(repo.archived ? [['archived', 'yes: read-only'] as [string, string]] : []),
    ...(meta === undefined ? [] : [['metarepo', meta.name] as [string, string]]),
    ['board', isOnBoard(state, snapshot.layout, at) ? 'on it' : 'off it (the drawer puts it back)'],
    ...(info?.licence === null || info === null ? [] : [['licence', info.licence.spdx ?? info.licence.name] as [string, string]]),
    ['last push', el('span', { title: exact(repo.pushedAt) }, timeAgo(repo.pushedAt))],
    ...(info === null || info.createdAt === '' ? [] : [['created', el('span', { title: exact(info.createdAt) }, timeAgo(info.createdAt))] as [string, HTMLElement]]),
    ...(info === null || info.size === 0 ? [] : [['size', size(info.size)] as [string, string]]),
    ['running', num(running)],
  ]

  const head = el(
    'section',
    { class: 'column-card', attrs: { 'data-morph': `repo:${repo.key}` } },
    el('h3', { class: 'column-card-title' }, link(repo.url, { text: repo.key })),
    repo.description === '' ? null : el('p', { class: 'column-lede', text: repo.description }),
    info === null || (info.homepage === null && info.topics.length === 0)
      ? null
      : el(
          'div',
          { class: 'repo-topics' },
          info.homepage === null ? null : link(info.homepage, { class: 'repo-homepage', title: info.homepage }, icon('globe', { size: 12 }), info.homepage.replace(/^https?:\/\//, '').replace(/\/$/, '')),
          ...info.topics.map((topic) => link(`https://github.com/topics/${encodeURIComponent(topic)}`, { class: 'cx-chip repo-topic', text: topic })),
        ),
    el('dl', { class: 'cx-kv column-kv' }, ...rows.flatMap(([key, value]) => [el('dt', { text: key }), el('dd', {}, value)])),
  )

  const numbers =
    info === null
      ? el('section', { class: 'column-card' }, el('p', { class: 'card-empty is-reading', text: 'Reading what GitHub says of it…' }))
      : el(
          'section',
          { class: 'column-card', attrs: { 'data-morph': 'numbers' } },
          el(
            'div',
            { class: 'repo-numbers' },
            fact('star', num(repo.stars), 'stars', `${repo.url}/stargazers`),
            fact('eye', num(info.watchers), 'watching', `${repo.url}/watchers`),
            fact('git-fork', num(info.forks), 'forks', `${repo.url}/forks`),
            fact('circle-dot', num(info.issues), 'open issues', `${repo.url}/issues`),
            fact('git-pull-request', num(state.pulls.length), 'open PRs', `${repo.url}/pulls`),
            fact('git-commit-horizontal', info.commits === null ? '—' : num(info.commits), 'commits', `${repo.url}/commits/${pathOf(repo.defaultBranch)}`),
            fact('tag', num(info.releases), 'releases', `${repo.url}/releases`),
            fact('hard-drive', num(info.tags), 'tags', `${repo.url}/tags`),
          ),
          info.languages.length === 0
            ? null
            : el(
                'div',
                { class: 'languages' },
                el('div', { class: 'languages-bar', attrs: { role: 'img', 'aria-label': info.languages.map((language) => `${language.name} ${Math.round(language.share * 100)}%`).join(', ') } }, ...info.languages.map((language, index) => el('span', { attrs: { style: `flex-grow: ${language.share}; background: var(--cx-series-${(index % SERIES) + 1})`, title: `${language.name} ${(language.share * 100).toFixed(1)}%` } }))),
                el(
                  'ul',
                  { class: 'languages-list' },
                  ...info.languages.map((language, index) =>
                    el('li', { attrs: { 'data-key': language.name } }, el('span', { class: 'languages-dot', attrs: { style: `background: var(--cx-series-${(index % SERIES) + 1})` } }), language.name, el('span', { class: 'languages-share', text: `${language.share >= 0.1 ? Math.round(language.share * 100) : (language.share * 100).toFixed(1)}%` })),
                  ),
                ),
              ),
          info.release === null
            ? null
            : el(
                'p',
                { class: 'repo-release' },
                icon('tag', { size: 13 }),
                ' latest release ',
                link(info.release.url, { class: 'repo-release-tag', text: info.release.tag, title: info.release.name }),
                info.release.prerelease ? el('span', { class: 'cx-chip', text: 'pre-release' }) : null,
                ' ',
                el('span', { title: exact(info.release.publishedAt) }, timeAgo(info.release.publishedAt)),
              ),
        )

  const packages =
    info === null || info.packages.length === 0
      ? null
      : el(
          'section',
          { class: 'column-card packages', attrs: { 'data-morph': 'packages' } },
          el('h3', { class: 'column-card-head', text: 'published as' }),
          state.packages.length === 0
            ? el('p', { class: 'card-empty is-reading', text: `Asking ${[...new Set(info.packages.map((ref) => REGISTRY_NAMES[ref.registry]))].join(', ')}…` })
            : el('div', { class: 'package-list' }, ...state.packages.map((pkg) => packageCard(pkg, info.release, at))),
        )

  const go = (href: string, name: IconName, text: string): HTMLElement => link(href, { class: 'go-link' }, icon(name, { size: 14 }), el('span', { text }), icon('arrow-up-right', { size: 12, class: 'go-out' }))
  return [
    head,
    numbers,
    packages,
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
  ].filter((part): part is HTMLElement => part !== null)
}

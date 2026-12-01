/**
 * The bar across the foot of the window (SPECS §6.3).
 *
 * One line, always, as chromosomix's: each item is the shortest true form of
 * its number, and keeps the rest in a panel it opens on hover. On the left,
 * what is being looked at — where the data comes from and whether it is live;
 * on the right, the instruments — what is moving, the API budget, the build.
 *
 * The inbox and the activity feed join it in step 4 (SPECS §11).
 */

import type { Snapshot } from '../model'
import { isMoving } from '../engine/states'
import { buildLine } from '../version'
import { el } from './dom'
import { icon, type IconName } from './icons'
import { num } from './marks'
import { exact, timeAgo } from './time'
import { setChildren } from './morph'

function item(name: IconName, key: string, value: HTMLElement | string, pop: HTMLElement | null, extra = ''): HTMLElement {
  const node = el(
    'div',
    { class: `status-item${extra === '' ? '' : ` ${extra}`}`, attrs: pop === null ? {} : { tabindex: '0' } },
    icon(name, { size: 13, class: 'status-icon' }),
    el('span', { class: 'status-key', text: key }),
    typeof value === 'string' ? el('span', { class: 'status-value', text: value }) : value,
  )
  if (pop !== null) node.appendChild(el('div', { class: 'status-pop', attrs: { role: 'tooltip' } }, pop))
  return node
}

function kv(rows: Array<[string, string | HTMLElement]>): HTMLElement {
  return el('dl', { class: 'cx-kv' }, ...rows.flatMap(([key, value]) => [el('dt', { text: key }), el('dd', {}, value)]))
}

export class StatusBar {
  readonly el = el('footer', { class: 'app-foot', attrs: { role: 'contentinfo' } })

  update(snapshot: Snapshot): void {
    const { status, repos } = snapshot
    const running = repos.reduce((sum, state) => sum + state.runs.filter((run) => isMoving(run.state)).length, 0)
    const failing = repos.filter((state) => state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits[0]?.checks === 'failed').length
    const pulls = repos.reduce((sum, state) => sum + state.pulls.length, 0)

    const live = status.state === 'live'
    const word =
      status.source === 'demo'
        ? 'sample data'
        : { starting: 'connecting', live: 'live', degraded: 'degraded', offline: 'offline', 'signed-out': 'signed out' }[status.state]
    const connection = item(
      status.source === 'demo' ? 'zap' : live ? 'radio' : status.state === 'offline' ? 'wifi-off' : 'plug',
      status.source === 'demo' ? 'demo' : 'github',
      el('span', { class: 'status-value' }, el('span', { class: `status-dot is-${status.source === 'demo' ? 'demo' : status.state}`, attrs: { 'aria-hidden': 'true' } }), word),
      el(
        'div',
        {},
        el('p', { class: 'status-pop-lead', text: status.message }),
        kv([
          ['signed in as', status.me?.login ?? '—'],
          ['owners', status.owners.join(', ') || '—'],
          ...(status.configPath === '' ? [] : [['configuration', status.configPath] as [string, string]]),
        ]),
      ),
      `status-connection is-${status.source === 'demo' ? 'demo' : status.state}`,
    )

    const synced = item(
      'refresh-cw',
      'synced',
      status.lastSync === null ? el('span', { class: 'status-value', text: 'not yet' }) : timeAgo(status.lastSync, 'status-value'),
      status.lastSync === null
        ? null
        : el(
            'div',
            {},
            el('p', { class: 'status-pop-lead', text: 'When the engine last heard from GitHub.' }),
            kv([
              ['at', exact(status.lastSync)],
              ['polled fast', `${status.hot} repositor${status.hot === 1 ? 'y' : 'ies'} with a workflow running or selected`],
            ]),
            el('p', { class: 'hint', text: 'An unchanged answer costs nothing: every poll is conditional, and GitHub answers 304.' }),
          ),
    )

    const moving = item('circle-play', 'running', num(running), null, running > 0 ? 'is-running' : '')
    const red = item('circle-exclamation-point', 'failing', num(failing), null, failing > 0 ? 'is-failing' : '')
    const open = item('git-pull-request', 'open PRs', num(pulls), null)
    const tracked = item('folder-git-2', 'repos', num(repos.length), null)

    const buckets = [
      ['core', status.rate.core],
      ['graphql', status.rate.graphql],
      ['search', status.rate.search],
    ] as const
    const core = status.rate.core
    const budget = item(
      'gauge',
      'budget',
      core === null ? '—' : `${num(core.remaining)}/${num(core.limit)}`,
      el(
        'div',
        {},
        el('p', { class: 'status-pop-lead', text: status.source === 'demo' ? 'The demo asks GitHub nothing, so it spends no budget.' : 'What is left of each of GitHub’s hourly budgets.' }),
        kv(buckets.map(([name, bucket]) => [name, bucket === null ? '—' : `${num(bucket.remaining)} of ${num(bucket.limit)}, refills ${exact(bucket.reset)}`])),
      ),
      core !== null && core.remaining / Math.max(1, core.limit) < 0.1 ? 'is-low' : '',
    )

    const build = item('tag', 'build', buildLine(), null, 'status-build')

    // By morph, so the panel under the pointer stays open through the
    // updates that arrive while it is read (SPECS §6.5).
    setChildren(
      this.el,
      el('div', { class: 'status-group' }, connection, synced),
      el('div', { class: 'status-group status-instruments' }, moving, red, open, tracked, budget, build),
    )
  }
}

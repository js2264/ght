/**
 * The bar across the foot of the window (SPECS §6.3).
 *
 * One line, always, as chromosomix's: each item is the shortest true form of
 * its number, and keeps the rest in a panel it opens on hover. On the left,
 * what is being looked at — where the data comes from and whether it is live,
 * and the newest thing that happened on the board; on the right, the
 * instruments — your inbox, what is moving, the webhooks, the API budget, the
 * build.
 *
 * Two of them are lists to work through rather than numbers to glance at,
 * so they open a panel on a click or a key rather than on hover, and it
 * stays open until Escape, a click elsewhere, or the same key again: the
 * **inbox** (`n`) and the **activity** feed (`f`) (src/ui/sheets.ts).
 */

import type { Snapshot } from '../model'
import { now } from '../clock'
import { feedOf } from '../feed'
import { isMoving } from '../engine/states'
import { buildLine } from '../version'
import { KEYS } from './commands'
import { el } from './dom'
import { icon, type IconName } from './icons'
import { withKey } from './keys'
import { num } from './marks'
import { exact, timeAgo } from './time'
import { setChildren } from './morph'
import { feedSheet, feedShort, inboxSheet } from './sheets'

/** The status bar's panels that stay open: the inbox and the activity feed. */
export type Sheet = 'inbox' | 'feed'

export interface StatusBarOptions {
  /** A repository named in a panel: select it on the board. */
  onPick(key: string): void
}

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
  private open: Sheet | null = null
  private snapshot: Snapshot | null = null

  constructor(private readonly options: StatusBarOptions) {
    this.el.addEventListener('click', (event) => {
      const target = event.target as HTMLElement
      const toggle = target.closest<HTMLElement>('[data-sheet]')
      if (toggle !== null) {
        this.toggle(toggle.dataset['sheet'] === 'feed' ? 'feed' : 'inbox', false)
        return
      }
      if (target.closest('[data-close]') !== null) {
        this.setOpen(null, true)
        return
      }
      if (target.closest('a') !== null) return
      const pick = target.closest<HTMLElement>('[data-pick]')
      if (pick !== null) this.options.onPick(pick.dataset['pick'] ?? '')
    })
    // Escape closes a panel and does nothing else: the drawer and the
    // selection, which Escape also lets go of, wait for the next one.
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.open === null || event.defaultPrevented) return
      event.preventDefault()
      this.setOpen(null, true)
    })
    // A click anywhere but in the panel or on a toggle puts it down.
    document.addEventListener('pointerdown', (event) => {
      if (this.open === null || !(event.target instanceof Element)) return
      if (event.target.closest('.status-sheet, [data-sheet]') !== null) return
      this.setOpen(null, false)
    })
  }

  /** The panel open now, if any. */
  get sheet(): Sheet | null {
    return this.open
  }

  /** Open a panel, or close it if it is the one open; from a key, the keyboard goes into it. */
  toggle(sheet: Sheet, focus = true): void {
    this.setOpen(this.open === sheet ? null : sheet, focus)
  }

  private setOpen(sheet: Sheet | null, focus: boolean): void {
    const was = this.open
    this.open = sheet
    if (this.snapshot !== null) this.update(this.snapshot)
    if (!focus) return
    if (sheet !== null) this.el.querySelector<HTMLElement>('.status-sheet')?.focus()
    else if (was !== null) this.el.querySelector<HTMLElement>(`[data-sheet="${was}"]`)?.focus()
  }

  update(snapshot: Snapshot): void {
    this.snapshot = snapshot
    const { status, repos } = snapshot
    const running = repos.reduce((sum, state) => sum + state.runs.filter((run) => isMoving(run.state)).length, 0)
    const failing = repos.filter((state) => state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits[0]?.checks === 'failed').length
    const pulls = repos.reduce((sum, state) => sum + state.pulls.length, 0)
    const demo = status.source === 'demo'

    const live = status.state === 'live'
    const word = demo ? 'sample data' : { starting: 'connecting', live: 'live', degraded: 'degraded', offline: 'offline', 'signed-out': 'signed out' }[status.state]
    const connection = item(
      demo ? 'zap' : live ? 'radio' : status.state === 'offline' ? 'wifi-off' : 'plug',
      demo ? 'demo' : 'github',
      el('span', { class: 'status-value' }, el('span', { class: `status-dot is-${demo ? 'demo' : status.state}`, attrs: { 'aria-hidden': 'true' } }), word),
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
      `status-connection is-${demo ? 'demo' : status.state}`,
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
      'status-synced',
    )

    // The newest thing that happened on the board, as a ticker; the feed behind it.
    const feed = feedOf(snapshot, now())
    const newest = feed[0]
    const activity = this.toggleButton(
      'feed',
      'activity',
      'activity',
      newest === undefined
        ? el('span', { class: 'status-value', text: 'quiet' })
        : el(
            'span',
            { class: 'status-value status-ticker', dataset: { key: newest.id } },
            el('span', { class: 'status-ticker-repo', text: newest.repo.split('/')[1] ?? newest.repo }),
            el('span', { class: 'status-ticker-text', text: feedShort(newest) }),
            timeAgo(newest.at, 'status-ticker-time'),
          ),
      withKey('What happened on the board lately', KEYS.feed),
      'status-feed',
    )

    const inbox = snapshot.inbox
    const unread = inbox.notices.length
    const reviews = inbox.notices.filter((notice) => notice.reason === 'review').length
    const inboxTitle = inbox.problem ?? (unread === 0 ? 'Your notifications: nothing unread' : `Your unread notifications${reviews > 0 ? `: ${reviews} asking for your review` : ''}`)
    const inboxItem = this.toggleButton(
      'inbox',
      'inbox',
      'inbox',
      !inbox.loaded ? '…' : inbox.problem !== null && unread === 0 ? '—' : `${num(unread)}${inbox.more ? '+' : ''}`,
      withKey(inboxTitle, KEYS.inbox),
      `status-inbox${unread > 0 ? ' has-news' : ''}${reviews > 0 ? ' has-reviews' : ''}${inbox.problem !== null ? ' is-low' : ''}`,
    )

    const moving = item('circle-play', 'running', num(running), null, running > 0 ? 'is-running' : '')
    const red = item('circle-exclamation-point', 'failing', num(failing), null, failing > 0 ? 'is-failing' : '')
    const open = item('git-pull-request', 'open PRs', num(pulls), null, 'status-pulls')
    const tracked = item('folder-git-2', 'repos', num(repos.length), null, 'status-repos')

    // Webhooks: which repositories' events arrive as they happen (SPECS §3.7).
    const hooks = status.hooks
    const forwarded = hooks.repos.filter((repo) => repo.state === 'live').length
    const hookWords = { starting: 'starting', live: 'live', failed: 'stopped' } as const
    const instant = item(
      'webhook',
      'instant',
      hooks.state === 'off' ? 'off' : hooks.state === 'unavailable' ? '—' : `${num(forwarded)}/${num(hooks.repos.length)}`,
      el(
        'div',
        {},
        el('p', { class: 'status-pop-lead', text: hooks.message }),
        hooks.repos.length === 0
          ? null
          : el(
              'ul',
              { class: 'hook-list' },
              ...hooks.repos.map((repo) =>
                el(
                  'li',
                  { class: `hook-row is-${repo.state}`, dataset: { key: repo.key } },
                  el('span', { class: 'hook-repo', text: repo.key }),
                  el('span', { class: 'hook-state' }, hookWords[repo.state], repo.lastEvent === null ? null : el('span', { class: 'hook-last' }, ' · last event ', timeAgo(repo.lastEvent))),
                  repo.message === '' ? null : el('span', { class: 'hook-message', text: repo.message }),
                ),
              ),
            ),
        hooks.state === 'off' && !demo
          ? el('p', { class: 'hint', text: 'Settings (,) → instant updates: how many of the repositories you administer have their events forwarded, through gh webhook forward.' })
          : null,
      ),
      `status-instant${hooks.state === 'unavailable' || hooks.repos.some((repo) => repo.state === 'failed') ? ' is-low' : forwarded > 0 ? ' is-on' : ''}`,
    )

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
        el('p', { class: 'status-pop-lead', text: demo ? 'The demo asks GitHub nothing, so it spends no budget.' : 'What is left of each of GitHub’s hourly budgets.' }),
        kv(buckets.map(([name, bucket]) => [name, bucket === null ? '—' : `${num(bucket.remaining)} of ${num(bucket.limit)}, refills ${exact(bucket.reset)}`])),
      ),
      `status-budget${core !== null && core.remaining / Math.max(1, core.limit) < 0.1 ? ' is-low' : ''}`,
    )

    const build = item('tag', 'build', buildLine(), null, 'status-build')

    const tracking = new Set(repos.map((state) => state.repo.key))
    const sheet =
      this.open === null
        ? null
        : el(
            'section',
            {
              class: `status-sheet is-${this.open}`,
              id: 'status-sheet',
              dataset: { morph: this.open },
              attrs: { tabindex: '-1', role: 'region', 'aria-label': this.open === 'inbox' ? 'Inbox' : 'Activity' },
            },
            ...(this.open === 'inbox' ? inboxSheet(snapshot, tracking) : feedSheet(feed, tracking, demo)),
          )

    // By morph, so the panel under the pointer stays open, and a list keeps
    // its scroll, through the updates that arrive while it is read (SPECS §6.5).
    setChildren(
      this.el,
      el('div', { class: 'status-group status-where' }, connection, synced, activity),
      el('div', { class: 'status-group status-instruments' }, inboxItem, moving, red, open, tracked, instant, budget, build),
      ...(sheet === null ? [] : [sheet]),
    )
  }

  /** A status item that opens a panel. */
  private toggleButton(sheet: Sheet, name: IconName, key: string, value: HTMLElement | string, title: string, extra: string): HTMLElement {
    const open = this.open === sheet
    return el(
      'button',
      {
        class: `status-item status-toggle ${extra}${open ? ' is-open' : ''}`,
        type: 'button',
        title,
        dataset: { sheet },
        attrs: { 'aria-expanded': String(open), ...(open ? { 'aria-controls': 'status-sheet' } : {}) },
      },
      icon(name, { size: 13, class: 'status-icon' }),
      el('span', { class: 'status-key', text: key }),
      typeof value === 'string' ? el('span', { class: 'status-value', text: value }) : value,
    )
  }
}

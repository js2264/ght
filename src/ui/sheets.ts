/**
 * The status bar's two panels (SPECS §6.3): the **inbox** — your unread
 * notifications, as GitHub's inbox holds them — and the **activity** feed —
 * what happened lately on the board (src/feed.ts).
 *
 * Lists to read down and leave by a link: every title goes to GitHub, where
 * reading a notification marks it read (marking it from here is step 5's); a
 * repository ght tracks is named by a button that selects it on the board.
 * Each row carries the key of what it shows, so an update morphs the list in
 * place and the reader's scroll stays where it was (SPECS §6.5).
 */

import type { Notice, NoticeKind, NoticeReason, Snapshot } from '../model'
import type { FeedItem } from '../feed'
import { FEED_DAYS } from '../feed'
import { now } from '../clock'
import { STATE_WORDS } from '../engine/states'
import { el, link, type Child } from './dom'
import { icon, type IconName } from './icons'
import { ring } from './marks'
import { actButton } from './board/cards'
import { REGISTRY_NAMES } from './repository'
import { timeAgo } from './time'

/** What each kind of notification is, as an icon and in a word. */
export const NOTICE_KINDS: Record<NoticeKind, { icon: IconName; word: string }> = {
  pull: { icon: 'git-pull-request', word: 'pull request' },
  issue: { icon: 'circle-dot', word: 'issue' },
  release: { icon: 'tag', word: 'release' },
  commit: { icon: 'git-commit-horizontal', word: 'commit' },
  discussion: { icon: 'messages-square', word: 'discussion' },
  run: { icon: 'circle-play', word: 'workflow run' },
  alert: { icon: 'shield-exclamation-point', word: 'security alert' },
  other: { icon: 'bell', word: 'notification' },
}

/** Why GitHub told you, in a few words. */
export const REASON_WORDS: Record<NoticeReason, string> = {
  review: 'review requested',
  mention: 'mentioned',
  team: 'team mentioned',
  assign: 'assigned',
  author: 'your thread',
  comment: 'you commented',
  state: 'you changed it',
  ci: 'your run',
  subscribed: 'watching',
  manual: 'subscribed',
  invitation: 'invitation',
  security: 'security',
  approval: 'approval requested',
  other: 'notification',
}

/** A repository named in a row: a button that selects it when ght tracks it, its name otherwise. */
function repoName(key: string, tracked: Set<string>): HTMLElement {
  const name = key.split('/')[1] ?? key
  return tracked.has(key)
    ? el('button', { class: 'sheet-repo', type: 'button', text: name, title: `${key}: select it on the board`, dataset: { pick: key } })
    : el('span', { class: 'sheet-repo is-elsewhere', text: key, title: `${key}: not tracked by ght` })
}

function head(title: string, lead: string, ...extra: Child[]): HTMLElement {
  return el(
    'header',
    { class: 'sheet-head' },
    el('h2', { class: 'sheet-title', text: title }),
    el('span', { class: 'sheet-lead', text: lead }),
    ...extra,
    el('button', { class: 'btn btn-icon sheet-close', type: 'button', title: 'Close (Esc)', attrs: { 'aria-label': 'Close' }, dataset: { close: '' } }, icon('x', { size: 14 })),
  )
}

export function noticeRow(notice: Notice, tracked: Set<string>): HTMLElement {
  const kind = NOTICE_KINDS[notice.kind]
  return el(
    'li',
    { class: `sheet-row inbox-row is-${notice.reason}`, dataset: { key: notice.id } },
    el('span', { class: 'sheet-mark', title: kind.word, attrs: { 'aria-label': kind.word } }, icon(kind.icon, { size: 15 })),
    el(
      'div',
      { class: 'sheet-main' },
      link(notice.url, { class: 'sheet-link', text: notice.title, title: `${notice.title}: on GitHub` }),
      el(
        'div',
        { class: 'sheet-meta' },
        repoName(notice.repo, tracked),
        notice.number === null ? null : el('span', { class: 'sheet-number', text: `#${notice.number}` }),
        el('span', { class: 'sheet-reason', text: REASON_WORDS[notice.reason] }),
      ),
    ),
    timeAgo(notice.updatedAt, 'sheet-time'),
    el('span', { class: 'row-acts' }, actButton('mark-read', 'check', 'Mark read (click twice)', { thread: notice.id })),
  )
}

/** The inbox: your unread notifications, newest first. */
export function inboxSheet(snapshot: Snapshot, tracked: Set<string>): Child[] {
  const inbox = snapshot.inbox
  const notices = inbox.notices
  const reviews = notices.filter((notice) => notice.reason === 'review').length
  const lead = !inbox.loaded ? 'reading…' : notices.length === 0 ? 'nothing unread' : `${notices.length}${inbox.more ? '+' : ''} unread${reviews > 0 ? `, ${reviews} asking for your review` : ''}`
  const demo = snapshot.status.source === 'demo'
  return [
    head(
      'Inbox',
      lead,
      notices.length === 0 ? null : el('button', { class: 'btn sheet-all', type: 'button', title: 'Mark every notification read…', dataset: { act: 'mark-all-read' } }, icon('check-check', { size: 13 }), 'mark all read'),
      link('https://github.com/notifications', { class: 'sheet-out', text: 'on GitHub', title: 'Your inbox on GitHub' }),
    ),
    inbox.problem === null ? null : el('p', { class: 'sheet-note is-problem', text: inbox.problem }),
    demo ? el('p', { class: 'sheet-note', text: 'Sample notifications, made up on the demo’s repositories.' }) : null,
    !inbox.loaded
      ? el('p', { class: 'sheet-empty', text: 'Reading your notifications…' })
      : notices.length === 0
        ? inbox.problem === null
          ? el('p', { class: 'sheet-empty', text: 'Nothing unread: GitHub’s inbox is empty.' })
          : null
        : el('ol', { class: 'sheet-list' }, ...notices.map((notice) => noticeRow(notice, tracked))),
    inbox.more ? el('p', { class: 'sheet-foot' }, 'More are unread than are listed: ', link('https://github.com/notifications', { text: 'the rest are on GitHub' }), '.') : null,
  ]
}

const FEED_MARKS: Record<Exclude<FeedItem['kind'], 'checks'>, { icon: IconName; word: string }> = {
  push: { icon: 'git-commit-horizontal', word: 'commits' },
  opened: { icon: 'git-pull-request', word: 'opened' },
  merged: { icon: 'git-merge', word: 'merged' },
  closed: { icon: 'git-pull-request-closed', word: 'closed' },
  release: { icon: 'tag', word: 'release' },
  package: { icon: 'package', word: 'published' },
  'issue-opened': { icon: 'circle-dot', word: 'issue opened' },
  'issue-closed': { icon: 'circle-check', word: 'issue closed' },
}

const commits = (count: number): string => (count === 1 ? 'a commit' : `${count} commits`)

/** What happened, in a few words: the status bar's ticker. */
export function feedShort(item: FeedItem): string {
  switch (item.kind) {
    case 'push':
      return `${commits(item.count)} to ${item.branch ?? '?'}`
    case 'opened':
    case 'merged':
    case 'closed':
      return `#${item.number ?? '?'} ${item.kind}`
    case 'checks':
      return `${item.detail ?? 'a workflow'} ${item.state === 'failed' ? 'failed' : 'passing again'} on ${item.branch ?? '?'}`
    case 'release':
      return `${item.title} released`
    case 'package':
      return `${item.title} on ${item.registry === null ? 'a registry' : REGISTRY_NAMES[item.registry]}`
    case 'issue-opened':
      return `issue #${item.number ?? '?'} opened`
    case 'issue-closed':
      return `issue #${item.number ?? '?'} closed`
  }
}

/** Who did it, by login. */
function who(item: FeedItem): HTMLElement | null {
  const person = item.who
  if (person === null) return null
  const name = person.login ?? person.name
  return person.url === null ? el('span', { class: 'feed-who', text: name }) : link(person.url, { class: 'feed-who', text: name, title: `${name} on GitHub` })
}

const branch = (name: string | null): HTMLElement => el('code', { class: 'feed-branch', text: name ?? '?' })

/** What happened, as a sentence: who, what, where. */
function sentence(item: FeedItem): Child[] {
  switch (item.kind) {
    case 'push':
      return [who(item), ` pushed ${commits(item.count)} to `, branch(item.branch)]
    case 'opened':
      return [who(item), ` opened #${item.number ?? '?'}`]
    case 'merged':
    case 'closed':
      return [`#${item.number ?? '?'} by `, who(item), ` ${item.kind}`]
    case 'checks':
      return [el('span', { class: 'feed-flows', text: item.detail ?? 'a workflow' }), ` ${item.state === 'failed' ? 'failed' : 'passing again'} on `, branch(item.branch)]
    case 'release':
      return ['released']
    case 'package':
      return [`on ${item.registry === null ? 'a registry' : REGISTRY_NAMES[item.registry]}`]
    case 'issue-opened':
      return [who(item), ` opened issue #${item.number ?? '?'}`]
    case 'issue-closed':
      return [`issue #${item.number ?? '?'} closed`, item.detail === 'not_planned' ? ', not planned' : item.detail === 'duplicate' ? ', a duplicate' : '']
  }
}

export function feedRow(item: FeedItem, tracked: Set<string>): HTMLElement {
  const mark =
    item.kind === 'checks'
      ? ring(item.state ?? 'never', STATE_WORDS[item.state ?? 'never'], 'sheet-ring')
      : el('span', { class: `sheet-mark is-${item.kind}`, title: FEED_MARKS[item.kind].word, attrs: { 'aria-label': FEED_MARKS[item.kind].word } }, icon(FEED_MARKS[item.kind].icon, { size: 15 }))
  return el(
    'li',
    { class: `sheet-row feed-row is-${item.kind}`, dataset: { key: item.id } },
    el('span', { class: 'sheet-mark-slot' }, mark),
    el(
      'div',
      { class: 'sheet-main' },
      el('div', { class: 'feed-sentence' }, repoName(item.repo, tracked), el('span', { class: 'feed-words' }, ...sentence(item))),
      // A push says its newest commit's checks, as a commit row of a card does.
      el(
        'div',
        { class: 'feed-what' },
        item.kind === 'push' && item.state !== null && item.state !== 'never' ? ring(item.state, `checks ${STATE_WORDS[item.state]}`, 'feed-ring') : null,
        link(item.url, { class: 'sheet-link', text: item.title, title: `${item.title}: on GitHub` }),
      ),
    ),
    timeAgo(item.at, 'sheet-time'),
  )
}

/** The day an instant falls on, as a reader names it: today, yesterday, Monday 30 Nov. */
function dayOf(iso: string, at: number): string {
  const day = new Date(iso).toDateString()
  if (day === new Date(at).toDateString()) return 'today'
  if (day === new Date(at - 24 * 60 * 60 * 1000).toDateString()) return 'yesterday'
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })
}

/** The activity feed: what happened on the board, newest first, a heading for each day. */
export function feedSheet(feed: FeedItem[], tracked: Set<string>, demo: boolean): Child[] {
  const at = now()
  const days: Array<{ day: string; items: FeedItem[] }> = []
  for (const item of feed) {
    const day = dayOf(item.at, at)
    const last = days[days.length - 1]
    if (last !== undefined && last.day === day) last.items.push(item)
    else days.push({ day, items: [item] })
  }
  return [
    head('Activity', `the board, the last ${FEED_DAYS} days`),
    demo ? el('p', { class: 'sheet-note', text: 'Made up, like the rest of the demo: it moves as the sample data does.' }) : null,
    feed.length === 0
      ? el('p', { class: 'sheet-empty', text: `Nothing happened on the board in the last ${FEED_DAYS} days.` })
      : el(
          'div',
          { class: 'sheet-list' },
          ...days.map(({ day, items }) => el('section', { class: 'sheet-day', dataset: { key: day } }, el('h3', { class: 'sheet-day-head', text: day }), el('ol', { class: 'sheet-rows' }, ...items.map((item) => feedRow(item, tracked))))),
        ),
  ]
}

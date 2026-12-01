/**
 * The repository drawer, on the backslash (SPECS §6.1).
 *
 * A **drawer**, not a column, in chromosomix's sense of the two words: a
 * column is in the layout and the board gives way to it; a drawer **floats
 * over** the body with a shadow to say so, is dragged by the edge that faces
 * the board, puts itself down on Escape, and takes neither the keyboard nor a
 * click outside itself.
 *
 * It lists every tracked repository, **one section per owner** in the order
 * the configuration names them, the most recently active first in each — and
 * it is where the board is **chosen**: a click on a row puts that repository
 * on the board or takes it off, a tick showing which, and each owner has *all*
 * and *none*. A repository off the board is still tracked and still listed,
 * dimmed. The crosshair at a row's end opens the repository in the Tree and
 * Repository columns instead, and brings its card into view.
 *
 * Escape puts the drawer down **and nothing else**: what is open in the
 * columns stays open (the brief).
 */

import type { Layout, RepoState, Snapshot } from '../model'
import { now } from '../clock'
import { isMoving } from '../engine/states'
import { hide, isOnBoard, metarepoOf, show } from '../layout'
import { el, link, readPref, writePref } from './dom'
import { icon, iconButton } from './icons'
import { keyCap, withKey } from './keys'
import { ring } from './marks'
import { setChildren } from './morph'
import { resizeHandle } from './resizeHandle'
import { timeAgo } from './time'
import { KEYS } from './commands'

const WIDTH_KEY = 'ght:drawer:width'
const MIN_WIDTH = 320
const DEFAULT_WIDTH = 400
const MAX_FRACTION = 0.9

export interface DrawerOptions {
  /** Open a repository in the columns and bring its card into view. */
  onPick(key: string): void
  /** A new arrangement: repositories put on or taken off the board. */
  onLayout(layout: Layout): void
}

/** The repositories of a snapshot, in sections per owner, each newest first. */
export function sections(snapshot: Snapshot, filter = ''): Array<{ owner: string; repos: RepoState[] }> {
  const query = filter.trim().toLowerCase()
  const byOwner = new Map<string, RepoState[]>()
  for (const owner of snapshot.status.owners) byOwner.set(owner, [])
  for (const state of snapshot.repos) {
    if (query !== '' && !state.repo.key.toLowerCase().includes(query) && !state.repo.description.toLowerCase().includes(query)) continue
    const list = byOwner.get(state.repo.owner) ?? []
    list.push(state)
    byOwner.set(state.repo.owner, list)
  }
  return [...byOwner.entries()]
    .map(([owner, repos]) => ({
      owner,
      repos: repos.sort((a, b) => (a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : a.repo.name.localeCompare(b.repo.name))),
    }))
    .filter((section) => section.repos.length > 0 || query === '')
}

export class Drawer {
  readonly el: HTMLElement
  readonly toggle: HTMLButtonElement
  private readonly list = el('div', { class: 'drawer-list' })
  private readonly summary = el('span', { class: 'drawer-summary' })
  private readonly search: HTMLInputElement
  private width: number
  private open = false
  private snapshot: Snapshot | null = null
  private selected: string | null = null

  constructor(private readonly options: DrawerOptions) {
    const stored = Number(readPref(WIDTH_KEY))
    this.width = Number.isFinite(stored) && stored >= MIN_WIDTH ? stored : DEFAULT_WIDTH

    this.toggle = el('button', { class: 'btn btn-icon', type: 'button', attrs: { 'aria-label': 'Repositories drawer' } })
    this.toggle.appendChild(icon('folder-git-2'))
    this.toggle.addEventListener('click', () => this.setOpen(!this.open))

    this.search = el('input', {
      class: 'cx-input drawer-search',
      type: 'search',
      placeholder: 'Filter repositories',
      attrs: { 'aria-label': 'Filter repositories', spellcheck: 'false' },
    })
    this.search.addEventListener('input', () => this.paint())

    // One listener for every row, reading the row's key when it runs: rows are
    // kept across updates (SPECS §6.5), and a kept row must not act on what
    // it was when it was first drawn.
    this.list.addEventListener('click', (event) => {
      const target = event.target as HTMLElement
      if (target.closest('a') !== null) return
      const open = target.closest<HTMLElement>('[data-open]')
      if (open !== null) {
        this.options.onPick(open.dataset['open'] as string)
        return
      }
      const bulk = target.closest<HTMLElement>('[data-bulk]')
      if (bulk !== null) {
        this.bulk(bulk.dataset['owner'] as string, bulk.dataset['bulk'] === 'all')
        return
      }
      const row = target.closest<HTMLElement>('.drawer-row[data-key]')
      if (row !== null) this.flip(row.dataset['key'] as string)
    })
    // A row is a checkbox to the keyboard too: Space or Enter flips it, the
    // arrows walk the rows.
    this.list.addEventListener('keydown', (event) => {
      const row = event.target as HTMLElement
      if (!row.classList.contains('drawer-row') || row.dataset['key'] === undefined) return
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault()
        this.flip(row.dataset['key'])
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const rows = [...this.list.querySelectorAll<HTMLElement>('.drawer-row')]
      rows[rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    })

    this.el = el(
      'div',
      { class: 'drawer collapsed', attrs: { role: 'region', 'aria-label': 'Repositories' } },
      el(
        'div',
        { class: 'drawer-head' },
        icon('folder-git-2', { size: 15, class: 'drawer-mark' }),
        el('h2', { class: 'drawer-title', text: 'Repositories' }),
        keyCap(KEYS.drawer, 'drawer-key'),
        this.summary,
        iconButton('x', 'Close the drawer (Esc). Nothing is lost.', () => this.setOpen(false), { class: 'btn btn-icon btn-close', size: 14 }),
      ),
      el('div', { class: 'drawer-tools' }, icon('search', { size: 14, class: 'drawer-search-mark' }), this.search),
      el('p', { class: 'drawer-hint', text: 'A click puts a repository on the board or takes it off; the crosshair opens it.' }),
      this.list,
      resizeHandle({
        side: 'left',
        what: 'repositories drawer',
        width: () => this.width,
        resize: (px) => this.setWidth(px),
        commit: () => writePref(WIDTH_KEY, String(Math.round(this.width))),
        reset: () => {
          this.setWidth(DEFAULT_WIDTH)
          writePref(WIDTH_KEY, null)
        },
      }),
    )
    this.paintToggle()
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !this.open || event.defaultPrevented) return
      // The Escape is the drawer's: the window's own handler, which clears the
      // selection, must not see it (the brief: close the drawer, keep what is
      // open in Tree and Repository).
      event.preventDefault()
      if (document.activeElement === this.search && this.search.value !== '') {
        this.search.value = ''
        this.paint()
        return
      }
      this.setOpen(false)
    })
  }

  get isOpen(): boolean {
    return this.open
  }

  setOpen(open: boolean): void {
    if (open === this.open) return
    this.open = open
    this.el.classList.toggle('collapsed', !open)
    this.paintToggle()
    if (open) {
      this.setWidth(this.width)
      this.paint()
      this.search.focus({ preventScroll: true })
    } else if (this.el.contains(document.activeElement)) {
      ;(document.activeElement as HTMLElement).blur()
    }
  }

  update(snapshot: Snapshot, selected: string | null): void {
    this.snapshot = snapshot
    this.selected = selected
    if (this.open) this.paint()
  }

  private flip(key: string): void {
    const snapshot = this.snapshot
    const state = snapshot?.repos.find((each) => each.repo.key === key)
    if (snapshot === null || state === undefined) return
    const on = isOnBoard(state, snapshot.layout, now())
    this.options.onLayout(on ? hide(snapshot.layout, [key]) : show(snapshot.layout, snapshot.repos, [key], now()))
  }

  private bulk(owner: string, on: boolean): void {
    const snapshot = this.snapshot
    if (snapshot === null) return
    const keys = snapshot.repos.filter((state) => state.repo.owner === owner && isOnBoard(state, snapshot.layout, now()) !== on).map((state) => state.repo.key)
    if (keys.length > 0) this.options.onLayout(on ? show(snapshot.layout, snapshot.repos, keys, now()) : hide(snapshot.layout, keys))
  }

  private setWidth(px: number): void {
    const max = Math.max(MIN_WIDTH, window.innerWidth * MAX_FRACTION)
    this.width = Math.max(MIN_WIDTH, Math.min(max, px))
    this.el.style.width = `${this.width}px`
  }

  private paintToggle(): void {
    this.toggle.setAttribute('aria-expanded', String(this.open))
    this.toggle.title = withKey(this.open ? 'Close the repositories drawer' : 'Every tracked repository, by owner: choose what is on the board', KEYS.drawer)
  }

  private paint(): void {
    const snapshot = this.snapshot
    if (snapshot === null) return
    const at = now()
    const on = snapshot.repos.filter((state) => isOnBoard(state, snapshot.layout, at)).length
    this.summary.textContent = `${on} of ${snapshot.repos.length} on the board`
    const groups = sections(snapshot, this.search.value)
    if (groups.every((group) => group.repos.length === 0)) {
      setChildren(this.list, el('p', { class: 'empty-note', text: this.search.value === '' ? 'No repository is tracked yet.' : `No repository matches “${this.search.value}”.`, attrs: { 'data-morph': 'empty' } }))
      return
    }
    setChildren(
      this.list,
      ...groups.map((group) => {
        const shown = group.repos.filter((state) => isOnBoard(state, snapshot.layout, at)).length
        return el(
          'section',
          { class: 'drawer-section', attrs: { 'data-key': `owner:${group.owner}` } },
          el(
            'h3',
            { class: 'drawer-owner' },
            link(`https://github.com/${group.owner}`, { class: 'drawer-owner-name', text: group.owner, title: `${group.owner} on GitHub` }),
            el('span', { class: 'cx-count', text: `${shown}/${group.repos.length}`, title: `${shown} of ${group.repos.length} on the board` }),
            el(
              'span',
              { class: 'drawer-bulk' },
              el('button', { class: 'btn btn-small btn-quiet', type: 'button', text: 'all', title: `Put every repository of ${group.owner} on the board`, dataset: { bulk: 'all', owner: group.owner } }),
              el('button', { class: 'btn btn-small btn-quiet', type: 'button', text: 'none', title: `Take every repository of ${group.owner} off the board`, dataset: { bulk: 'none', owner: group.owner } }),
            ),
          ),
          ...group.repos.map((state) => this.row(state, snapshot.layout, at)),
        )
      }),
    )
  }

  private row(state: RepoState, layout: Layout, at: number): HTMLElement {
    const repo = state.repo
    const on = isOnBoard(state, layout, at)
    const head = state.branches.find((branch) => branch.name === repo.defaultBranch)?.commits[0]
    const running = state.runs.filter((run) => isMoving(run.state)).length
    const pulls = state.pulls.length
    const meta = metarepoOf(layout, repo.key)
    const tick = el('input', { type: 'checkbox', attrs: { tabindex: '-1', 'aria-hidden': 'true' } })
    tick.checked = on
    return el(
      'div',
      {
        class: `drawer-row${on ? '' : ' is-off'}${repo.key === this.selected ? ' is-selected' : ''}`,
        attrs: {
          'data-key': repo.key,
          role: 'checkbox',
          'aria-checked': String(on),
          tabindex: '0',
          title: `${on ? 'On the board: click to take it off' : 'Off the board: click to put it on'}${repo.description === '' ? '' : ` — ${repo.description}`}`,
        },
      },
      tick,
      ring(head?.checks ?? 'never', head === undefined ? 'No commit read yet' : `Default branch: ${head.headline}`),
      el(
        'span',
        { class: 'drawer-row-name' },
        el('span', { class: 'drawer-row-repo', text: repo.name }),
        repo.fork ? icon('git-fork', { size: 12, class: 'drawer-row-mark' }) : null,
        repo.private ? icon('lock', { size: 12, class: 'drawer-row-mark' }) : null,
        repo.archived ? icon('archive', { size: 12, class: 'drawer-row-mark' }) : null,
        meta === undefined ? null : el('span', { class: 'drawer-row-meta', title: `In the metarepo ${meta.name}` }, icon('layers', { size: 11 }), meta.name),
      ),
      el(
        'span',
        { class: 'drawer-row-facts' },
        running > 0 ? el('span', { class: 'drawer-fact is-running', title: `${running} workflow run${running === 1 ? '' : 's'} going` }, icon('circle-play', { size: 12 }), String(running)) : null,
        pulls > 0 ? el('span', { class: 'drawer-fact', title: `${pulls} open pull request${pulls === 1 ? '' : 's'}` }, icon('git-pull-request', { size: 12 }), String(pulls)) : null,
        timeAgo(state.activity, 'drawer-row-time'),
      ),
      el('button', { class: 'btn btn-icon drawer-open', type: 'button', title: `Open ${repo.name} in Tree and Repository`, attrs: { 'aria-label': `Open ${repo.key}` }, dataset: { open: repo.key } }, icon('crosshair', { size: 14 })),
    )
  }
}

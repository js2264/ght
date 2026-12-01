/**
 * The repository drawer, on the backslash (SPECS §6.1).
 *
 * A **drawer**, not a column, in chromosomix's sense of the two words: a
 * column is in the layout and the board gives way to it; a drawer **floats
 * over** the body with a shadow to say so, is dragged by the edge that faces
 * the board, puts itself down on Escape, and takes neither the keyboard nor a
 * click outside itself — so a reader can run down the list with the board
 * still live behind it. It comes out of the left, where chromosomix's store
 * drawer does, because that is where the things to open come from.
 *
 * What it lists is every tracked repository, **one section per owner** in the
 * order the configuration names them, and in each section **the most recently
 * active first** (SPECS §4.1): the latest of the last push, the last update to
 * an open pull request and the last run. Each row says what state the default
 * branch's checks are in, how many pull requests are open and whether a
 * workflow is running, so the list is a glance at everything before it is a
 * way to one thing.
 */

import type { RepoState, Snapshot } from '../model'
import { isMoving } from '../engine/states'
import { el, link, readPref, writePref } from './dom'
import { icon, iconButton } from './icons'
import { keyCap, withKey } from './keys'
import { ring } from './marks'
import { resizeHandle } from './resizeHandle'
import { timeAgo } from './time'
import { KEYS } from './commands'

const WIDTH_KEY = 'ght:drawer:width'
const MIN_WIDTH = 300
const DEFAULT_WIDTH = 380
const MAX_FRACTION = 0.9

export interface DrawerOptions {
  /** A row was chosen: select the repository and bring its card into view. */
  onPick(key: string): void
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
    this.search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        const first = this.list.querySelector<HTMLElement>('.drawer-row')
        first?.click()
      }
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
        iconButton('x', 'Close the drawer (Esc). Nothing is lost.', () => this.setOpen(false), { class: 'btn btn-icon btn-close', size: 14 }),
      ),
      el('div', { class: 'drawer-tools' }, icon('search', { size: 14, class: 'drawer-search-mark' }), this.search),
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
      // Into the filter, so a reader can type a name at once; Escape gives the
      // keyboard back to the board.
      this.search.focus({ preventScroll: true })
    }
  }

  update(snapshot: Snapshot, selected: string | null): void {
    this.snapshot = snapshot
    this.selected = selected
    if (this.open) this.paint()
  }

  private setWidth(px: number): void {
    const max = Math.max(MIN_WIDTH, window.innerWidth * MAX_FRACTION)
    this.width = Math.max(MIN_WIDTH, Math.min(max, px))
    this.el.style.width = `${this.width}px`
  }

  private paintToggle(): void {
    this.toggle.setAttribute('aria-expanded', String(this.open))
    this.toggle.title = withKey(this.open ? 'Close the repositories drawer' : 'Every tracked repository, by owner, most recent first', KEYS.drawer)
  }

  private paint(): void {
    if (this.snapshot === null) return
    const groups = sections(this.snapshot, this.search.value)
    if (groups.every((group) => group.repos.length === 0)) {
      this.list.replaceChildren(
        el('p', { class: 'empty-note', text: this.search.value === '' ? 'No repository is tracked yet.' : `No repository matches “${this.search.value}”.` }),
      )
      return
    }
    this.list.replaceChildren(
      ...groups.map((group) =>
        el(
          'section',
          { class: 'drawer-section' },
          el(
            'h3',
            { class: 'drawer-owner' },
            link(`https://github.com/${group.owner}`, { class: 'drawer-owner-name', text: group.owner, title: `${group.owner} on GitHub` }),
            el('span', { class: 'cx-count', text: String(group.repos.length) }),
          ),
          ...group.repos.map((state) => this.row(state)),
        ),
      ),
    )
  }

  private row(state: RepoState): HTMLElement {
    const repo = state.repo
    const head = state.branches.find((branch) => branch.name === repo.defaultBranch)?.commits[0]
    const running = state.runs.filter((run) => isMoving(run.state)).length
    const pulls = state.pulls.length
    const node = el(
      'button',
      {
        class: `drawer-row${repo.key === this.selected ? ' is-selected' : ''}`,
        type: 'button',
        title: repo.description === '' ? repo.key : `${repo.key} — ${repo.description}`,
        attrs: { 'aria-current': repo.key === this.selected ? 'true' : 'false' },
      },
      ring(head?.checks ?? 'never', head === undefined ? 'No commit read yet' : `Default branch: ${head.headline}`),
      el(
        'span',
        { class: 'drawer-row-name' },
        el('span', { class: 'drawer-row-repo', text: repo.name }),
        repo.fork ? icon('git-fork', { size: 12, class: 'drawer-row-mark' }) : null,
        repo.private ? icon('lock', { size: 12, class: 'drawer-row-mark' }) : null,
        repo.archived ? icon('archive', { size: 12, class: 'drawer-row-mark' }) : null,
      ),
      el(
        'span',
        { class: 'drawer-row-facts' },
        running > 0 ? el('span', { class: 'drawer-fact is-running', title: `${running} workflow run${running === 1 ? '' : 's'} going` }, icon('circle-play', { size: 12 }), String(running)) : null,
        pulls > 0 ? el('span', { class: 'drawer-fact', title: `${pulls} open pull request${pulls === 1 ? '' : 's'}` }, icon('git-pull-request', { size: 12 }), String(pulls)) : null,
        timeAgo(state.activity, 'drawer-row-time'),
      ),
    )
    node.addEventListener('click', () => this.options.onPick(repo.key))
    return node
  }
}

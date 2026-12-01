/**
 * The bar across the top of a view: its filters and its viewing options
 * (SPECS §5.4).
 *
 * Toggles are drawn as chromosomix draws them — lit means on, plain means off,
 * nothing live is ever dimmed — and the state is the button's `aria-pressed`,
 * so a toggle cannot be drawn without also being announced. Each view has its
 * own set ({@link Filters}); the common ones come first, in the same place in
 * every view.
 */

import type { Snapshot } from '../../model'
import { el } from '../dom'
import { icon, type IconName } from '../icons'
import { keyCap, withKey } from '../keys'
import { KEYS } from '../commands'
import type { Filters, Sort, View } from './filters'

export interface ToolbarOptions {
  onChange(filters: Filters): void
  onRefresh(): void
}

const VIEW_TITLE: Record<View, { title: string; icon: IconName }> = {
  commits: { title: 'Commits', icon: 'git-commit-horizontal' },
  pulls: { title: 'Pull requests', icon: 'git-pull-request' },
  actions: { title: 'Actions', icon: 'circle-play' },
}

export class Toolbar {
  readonly el = el('div', { class: 'view-bar', attrs: { role: 'toolbar', 'aria-label': 'View options' } })
  readonly search: HTMLInputElement
  private view: View = 'commits'
  private filters: Filters | null = null
  private snapshot: Snapshot | null = null
  private shown = 0

  constructor(private readonly options: ToolbarOptions) {
    this.search = el('input', {
      class: 'cx-input view-search',
      type: 'search',
      placeholder: 'Filter cards',
      attrs: { 'aria-label': 'Filter the cards by name or description', spellcheck: 'false' },
    })
    this.search.addEventListener('input', () => {
      if (this.filters === null) return
      this.change({ ...this.filters, query: this.search.value })
    })
    this.search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (this.search.value !== '') {
          this.search.value = ''
          if (this.filters !== null) this.change({ ...this.filters, query: '' })
        } else this.search.blur()
        event.preventDefault()
      }
    })
  }

  update(view: View, filters: Filters, snapshot: Snapshot, shown: number): void {
    const same = this.view === view && this.filters === filters && this.snapshot?.status.owners === snapshot.status.owners && this.shown === shown
    this.view = view
    this.filters = filters
    this.snapshot = snapshot
    this.shown = shown
    if (!same) this.paint()
  }

  private change(next: Filters): void {
    this.filters = next
    this.options.onChange(next)
  }

  private toggle(label: string, title: string, on: boolean, flip: (filters: Filters) => Filters, mark?: IconName): HTMLButtonElement {
    const node = el('button', { class: 'btn btn-toggle', type: 'button', title, attrs: { 'aria-pressed': String(on) } })
    if (mark !== undefined) node.appendChild(icon(mark, { size: 13 }))
    node.appendChild(document.createTextNode(label))
    node.addEventListener('click', () => {
      if (this.filters !== null) this.change(flip(this.filters))
    })
    return node
  }

  private paint(): void {
    const filters = this.filters
    const snapshot = this.snapshot
    if (filters === null || snapshot === null) return
    const view = this.view
    const meta = VIEW_TITLE[view]
    const total = snapshot.repos.length

    const owners = el('div', { class: 'cx-segmented owner-switch', attrs: { role: 'group', 'aria-label': 'Owner' } })
    for (const owner of ['', ...snapshot.status.owners]) {
      const node = el('button', { type: 'button', text: owner === '' ? 'all' : owner, attrs: { 'aria-pressed': String(filters.owner === owner) } })
      node.addEventListener('click', () => this.change({ ...filters, owner }))
      owners.appendChild(node)
    }

    const sort = el('select', { class: 'cx-select view-sort', attrs: { 'aria-label': 'Order of the cards' } })
    for (const [value, text] of [
      ['activity', 'most recent first'],
      ['name', 'by name'],
      ['failing', 'failing first'],
    ] as Array<[Sort, string]>) {
      sort.appendChild(el('option', { value, text }))
    }
    sort.value = filters.sort
    sort.addEventListener('change', () => this.change({ ...filters, sort: sort.value as Sort }))

    const own: HTMLElement[] =
      view === 'commits'
        ? [
            this.toggle('branches', 'The strip of other recently moved branches under each list', filters.branches, (f) => ({ ...f, branches: !f.branches }), 'git-branch'),
            this.toggle('bots', 'Commits by bots in the lists. Off leaves them out', !filters.hideBots, (f) => ({ ...f, hideBots: !f.hideBots }), 'bot'),
          ]
        : view === 'pulls'
          ? [
              this.toggle('only open', 'Only the repositories with a pull request open', filters.onlyWithPulls, (f) => ({ ...f, onlyWithPulls: !f.onlyWithPulls }), 'funnel'),
              this.toggle('drafts', 'Draft pull requests. Off leaves them out', filters.drafts, (f) => ({ ...f, drafts: !f.drafts }), 'git-pull-request-draft'),
              this.toggle('fold bots', 'Dependabot’s and the other bots’ pull requests folded into one line', filters.foldBots, (f) => ({ ...f, foldBots: !f.foldBots }), 'bot'),
            ]
          : [
              this.toggle('only with runs', 'Only the repositories with a workflow', filters.onlyWithRuns, (f) => ({ ...f, onlyWithRuns: !f.onlyWithRuns }), 'funnel'),
              this.toggle('default branch', 'Only the default branch’s runs. Off adds the latest runs on every other branch', filters.defaultOnly, (f) => ({ ...f, defaultOnly: !f.defaultOnly }), 'git-branch'),
            ]

    const refresh = el('button', { class: 'btn btn-icon', type: 'button', title: withKey('Ask GitHub about every repository now', KEYS.refresh), attrs: { 'aria-label': 'Refresh' } }, icon('refresh-cw', { size: 15 }))
    refresh.addEventListener('click', () => this.options.onRefresh())

    const density = el('button', { class: 'btn btn-icon', type: 'button', title: filters.compact ? 'Comfortable cards' : 'Compact cards', attrs: { 'aria-pressed': String(filters.compact), 'aria-label': 'Compact cards' } }, icon(filters.compact ? 'rows-3' : 'layout-grid', { size: 15 }))
    density.addEventListener('click', () => this.change({ ...filters, compact: !filters.compact }))

    const find = el('label', { class: 'view-find' }, icon('search', { size: 14, class: 'view-find-mark' }), this.search, keyCap(KEYS.find, 'view-find-key'))
    if (this.search.value !== filters.query) this.search.value = filters.query

    // Two rows: what this is and how it is ordered, then what is on it. One
    // wrapping row left the sort and the refresh stranded on a line of their
    // own whenever a column was open.
    this.el.replaceChildren(
      el(
        'div',
        { class: 'view-bar-top' },
        el(
          'div',
          { class: 'view-title' },
          icon(meta.icon, { size: 18, class: 'view-title-mark' }),
          el('h1', { class: 'view-title-text', text: meta.title }),
          el('span', { class: 'view-count', text: this.shown === total ? `${total} repositories` : `${this.shown} of ${total} repositories` }),
        ),
        el('div', { class: 'view-order' }, sort, density, refresh),
      ),
      el(
        'div',
        { class: 'view-controls' },
        find,
        owners,
        this.toggle('forks', 'Forks on the board. Off leaves them out', filters.forks, (f) => ({ ...f, forks: !f.forks }), 'git-fork'),
        this.toggle('archived', 'Archived repositories on the board', filters.archived, (f) => ({ ...f, archived: !f.archived }), 'archive'),
        el('span', { class: 'view-sep', attrs: { 'aria-hidden': 'true' } }),
        ...own,
      ),
    )
  }
}

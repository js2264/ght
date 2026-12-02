/**
 * The bar across the top of a view: its filters and its viewing options
 * (SPECS §5.4).
 *
 * Toggles are drawn as chromosomix draws them — lit means on, plain means off,
 * nothing live is ever dimmed — and the state is the button's `aria-pressed`,
 * so a toggle cannot be drawn without also being announced. Each view has its
 * own set ({@link Filters}); the common ones come first, in the same place in
 * every view.
 *
 * **Built once, updated in place** (SPECS §6.5). The frame — the title, the
 * filter box, the order, the density, the refresh — is made when the bar is,
 * and only its words, values and the toggle groups are brought up to date
 * afterwards, by morph. A redraw that rebuilt the bar would move the filter box
 * out of the page and back on every keystroke, which takes the keyboard away
 * from it; and it would close the order dropdown whenever the board updated
 * behind it. Every handler reads the filters when it runs.
 */

import type { Registry, Snapshot } from '../../model'
import { now } from '../../clock'
import { el } from '../dom'
import { icon, type IconName } from '../icons'
import { keyCap, withKey } from '../keys'
import { KEYS } from '../commands'
import { setChildren } from '../morph'
import { REGISTRIES, type Filters, type Sort, type View } from './filters'

/** Each registry's toggle: its mark (bioconda's is conda's, which Simple Icons has), its name, and what it narrows to. */
const REGISTRY_TOGGLES: Record<Registry, { icon: IconName; name: string; title: string }> = {
  pypi: { icon: 'pypi', name: 'PyPI', title: 'Published on PyPI' },
  bioconductor: { icon: 'bioconductor', name: 'Bioconductor', title: 'Published on Bioconductor' },
  bioconda: { icon: 'anaconda', name: 'bioconda', title: 'Published on bioconda' },
}

export interface ToolbarOptions {
  onChange(filters: Filters): void
  onRefresh(): void
}

const VIEW_TITLE: Record<View, { title: string; icon: IconName }> = {
  commits: { title: 'Commits', icon: 'git-commit-horizontal' },
  pulls: { title: 'Pull requests', icon: 'git-pull-request' },
  actions: { title: 'Actions', icon: 'circle-play' },
  issues: { title: 'Issues', icon: 'circle-dot' },
  releases: { title: 'Releases', icon: 'tag' },
}

/** How long the refresh mark turns at least, so a press that is answered at once is still seen. */
const SPIN_AT_LEAST = 700
/** And at most, if no sync comes back at all. */
const SPIN_AT_MOST = 15_000

const SORTS: Array<[Sort, string]> = [
  ['manual', 'your order'],
  ['activity', 'most recent first'],
  ['name', 'by name'],
  ['failing', 'failing first'],
]

export class Toolbar {
  readonly el: HTMLElement
  readonly search: HTMLInputElement
  private readonly mark = el('span', { class: 'view-title-mark' })
  private readonly title = el('h1', { class: 'view-title-text' })
  private readonly count = el('span', { class: 'view-count' })
  private readonly sort: HTMLSelectElement
  private readonly density: HTMLButtonElement
  private readonly refresh: HTMLButtonElement
  private readonly owners = el('div', { class: 'cx-segmented owner-switch', attrs: { role: 'group', 'aria-label': 'Owner' } })
  /** The registries, several at once: a repository with a package on any lit one stays. */
  private readonly registries = el('div', { class: 'cx-segmented registry-switch', attrs: { role: 'group', 'aria-label': 'Published on' } })
  private readonly common = el('div', { class: 'view-group' })
  private readonly own = el('div', { class: 'view-group' })
  private view: View | null = null
  private filters: Filters | null = null
  private ownerList = ''
  private spinSince: number | null = null
  private spinFrom: string | null = null

  constructor(private readonly options: ToolbarOptions) {
    this.search = el('input', {
      class: 'cx-input view-search',
      type: 'search',
      placeholder: 'Filter cards',
      attrs: { 'aria-label': 'Filter the cards by name or description', spellcheck: 'false' },
    })
    this.search.addEventListener('input', () => {
      if (this.filters !== null) this.change({ ...this.filters, query: this.search.value })
    })
    this.search.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      if (this.search.value !== '') {
        this.search.value = ''
        if (this.filters !== null) this.change({ ...this.filters, query: '' })
      } else this.search.blur()
      event.preventDefault()
    })

    this.sort = el('select', { class: 'cx-select view-sort', attrs: { 'aria-label': 'Order of the cards' } })
    for (const [value, text] of SORTS) this.sort.appendChild(el('option', { value, text }))
    this.sort.addEventListener('change', () => {
      if (this.filters !== null) this.change({ ...this.filters, sort: this.sort.value as Sort })
    })

    this.density = el('button', { class: 'btn btn-icon', type: 'button', attrs: { 'aria-label': 'Compact cards' } })
    this.density.addEventListener('click', () => {
      if (this.filters !== null) this.change({ ...this.filters, compact: !this.filters.compact })
    })

    this.refresh = el('button', { class: 'btn btn-icon view-refresh', type: 'button', title: withKey('Ask GitHub about every repository now', KEYS.refresh), attrs: { 'aria-label': 'Refresh' } }, icon('refresh-cw', { size: 15 }))
    this.refresh.addEventListener('click', () => this.options.onRefresh())

    this.el = el(
      'div',
      { class: 'view-bar', attrs: { role: 'toolbar', 'aria-label': 'View options' } },
      el('div', { class: 'view-bar-top' }, el('div', { class: 'view-title' }, this.mark, this.title, this.count), el('div', { class: 'view-order' }, this.sort, this.density, this.refresh)),
      el(
        'div',
        { class: 'view-controls' },
        el('label', { class: 'view-find' }, icon('search', { size: 14, class: 'view-find-mark' }), this.search, keyCap(KEYS.find, 'view-find-key')),
        this.owners,
        this.registries,
        this.common,
        el('span', { class: 'view-sep', attrs: { 'aria-hidden': 'true' } }),
        this.own,
      ),
    )
  }

  update(view: View, filters: Filters, snapshot: Snapshot, shown: number): void {
    const total = snapshot.repos.length
    this.count.textContent = shown === total ? `${total} repositories` : `${shown} of ${total} repositories`
    const owners = snapshot.status.owners.join(',')
    if (this.view !== view || this.filters !== filters || this.ownerList !== owners) {
      const viewChanged = this.view !== view
      this.view = view
      this.filters = filters
      this.ownerList = owners
      this.paint(snapshot.status.owners, viewChanged)
    }
    this.settle(snapshot.status.lastSync)
  }

  /** Turn the refresh mark until the engine says it has synced again. */
  spin(lastSync: string | null): void {
    this.spinSince = now()
    this.spinFrom = lastSync
    this.refresh.classList.add('is-spinning')
    setTimeout(() => this.stopSpin(), SPIN_AT_MOST)
  }

  get spinning(): boolean {
    return this.spinSince !== null
  }

  private settle(lastSync: string | null): void {
    if (this.spinSince === null || lastSync === this.spinFrom) return
    const left = SPIN_AT_LEAST - (now() - this.spinSince)
    this.spinFrom = lastSync
    if (left <= 0) this.stopSpin()
    else setTimeout(() => this.stopSpin(), left)
  }

  private stopSpin(): void {
    this.spinSince = null
    this.refresh.classList.remove('is-spinning')
  }

  /** Hand new filters to the board, which draws and gives them back through {@link update}, where the bar repaints. */
  private change(next: Filters): void {
    this.options.onChange(next)
  }

  private toggle(id: string, label: string, title: string, on: boolean, flip: (filters: Filters) => Filters, mark?: IconName): HTMLButtonElement {
    const node = el('button', { class: 'btn btn-toggle', type: 'button', title, attrs: { 'aria-pressed': String(on), 'data-morph': `toggle-${id}` } })
    if (mark !== undefined) node.appendChild(icon(mark, { size: 13 }))
    node.appendChild(document.createTextNode(label))
    node.addEventListener('click', () => {
      if (this.filters !== null) this.change(flip(this.filters))
    })
    return node
  }

  private paint(owners: string[], viewChanged: boolean): void {
    const filters = this.filters
    const view = this.view
    if (filters === null || view === null) return
    const meta = VIEW_TITLE[view]
    if (viewChanged) {
      this.mark.replaceChildren(icon(meta.icon, { size: 18 }))
      this.title.textContent = meta.title
    }
    if (document.activeElement !== this.sort) this.sort.value = filters.sort
    if (document.activeElement !== this.search && this.search.value !== filters.query) this.search.value = filters.query
    this.density.replaceChildren(icon(filters.compact ? 'rows-3' : 'layout-grid', { size: 15 }))
    this.density.title = filters.compact ? 'Comfortable cards' : 'Compact cards'
    this.density.setAttribute('aria-pressed', String(filters.compact))

    setChildren(
      this.owners,
      ...['', ...owners].map((owner) => {
        const node = el('button', { type: 'button', text: owner === '' ? 'all' : owner, attrs: { 'aria-pressed': String(filters.owner === owner), 'data-morph': `owner-${owner}` } })
        node.addEventListener('click', () => {
          if (this.filters !== null) this.change({ ...this.filters, owner })
        })
        return node
      }),
    )
    setChildren(
      this.registries,
      ...REGISTRIES.map((registry) => {
        const on = filters.registries.includes(registry)
        const words = REGISTRY_TOGGLES[registry]
        const node = el(
          'button',
          { type: 'button', title: on ? `${words.title}: on. Click to leave it out` : `${words.title}: only the repositories with a package there, with the others lit`, attrs: { 'aria-pressed': String(on), 'data-morph': `registry-${registry}` } },
          icon(words.icon, { size: 13, class: 'registry-mark' }),
          words.name,
        )
        node.addEventListener('click', () => {
          const current = this.filters
          if (current === null) return
          const next = current.registries.includes(registry) ? current.registries.filter((each) => each !== registry) : REGISTRIES.filter((each) => each === registry || current.registries.includes(each))
          this.change({ ...current, registries: next })
        })
        return node
      }),
    )
    setChildren(this.common, this.toggle('forks', 'forks', 'Forks on the board. Off leaves them out', filters.forks, (f) => ({ ...f, forks: !f.forks }), 'git-fork'))
    setChildren(
      this.own,
      ...(view === 'commits'
        ? [
            this.toggle('branches', 'branches', 'The strip of other recently moved branches under each list', filters.branches, (f) => ({ ...f, branches: !f.branches }), 'git-branch'),
            this.toggle('bots', 'bots', 'Commits by bots in the lists. Off leaves them out', !filters.hideBots, (f) => ({ ...f, hideBots: !f.hideBots }), 'bot'),
          ]
        : view === 'pulls'
          ? [
              this.toggle('open', 'only open', 'Only the open pull requests. Off adds the recently merged and closed ones, greyed', filters.openOnly, (f) => ({ ...f, openOnly: !f.openOnly }), 'funnel'),
              this.toggle('mine', 'mine', 'Only the pull requests you opened', filters.mine, (f) => ({ ...f, mine: !f.mine }), 'user-check'),
              this.toggle('drafts', 'drafts', 'Draft pull requests. Off leaves them out', filters.drafts, (f) => ({ ...f, drafts: !f.drafts }), 'git-pull-request-draft'),
              this.toggle('fold-bots', 'fold bots', 'Dependabot’s and the other bots’ pull requests folded into one line', filters.foldBots, (f) => ({ ...f, foldBots: !f.foldBots }), 'bot'),
            ]
          : view === 'issues'
            ? [
                this.toggle('with-issues', 'only with issues', 'Only the repositories with an issue to show', filters.onlyWithIssues, (f) => ({ ...f, onlyWithIssues: !f.onlyWithIssues }), 'funnel'),
                this.toggle('open', 'only open', 'Only the open issues. Off adds the recently closed ones, greyed', filters.openOnly, (f) => ({ ...f, openOnly: !f.openOnly }), 'circle-dot'),
                this.toggle('mine', 'mine', 'Only the issues you opened or are assigned', filters.mine, (f) => ({ ...f, mine: !f.mine }), 'user-check'),
              ]
            : view === 'releases'
              ? [
                  this.toggle('released', 'only released', 'Only the repositories with a release, on GitHub or on a registry', filters.onlyReleased, (f) => ({ ...f, onlyReleased: !f.onlyReleased }), 'funnel'),
                  this.toggle('unreleased', 'unreleased commits', 'Only the repositories whose default branch moved since their latest release', filters.unreleased, (f) => ({ ...f, unreleased: !f.unreleased }), 'git-commit-horizontal'),
                ]
              : [
              this.toggle('runs', 'only with runs', 'Only the repositories with a workflow', filters.onlyWithRuns, (f) => ({ ...f, onlyWithRuns: !f.onlyWithRuns }), 'funnel'),
              this.toggle('failing', 'failing', 'Only the repositories whose default branch is failing', filters.failing, (f) => ({ ...f, failing: !f.failing }), 'circle-exclamation-point'),
              this.toggle('default', 'default branch', 'Only the default branch’s runs. Off adds the latest runs on every other branch', filters.defaultOnly, (f) => ({ ...f, defaultOnly: !f.defaultOnly }), 'git-branch'),
            ]),
    )
  }
}

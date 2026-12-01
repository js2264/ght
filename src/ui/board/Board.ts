/**
 * The board: one card per repository, the same cards in every view (SPECS §5).
 *
 * A card is rebuilt only when its repository's state changed — the engine
 * replaces a state whole when anything in it moves, so identity is the test —
 * or when the view or its filters did. Cards are moved, never re-created, when
 * the order changes, so focus and an open fold survive a reorder. A card that
 * changed while on screen glows for a moment: the board is live, and a reader
 * glancing at it should see *where* it moved.
 */

import type { RepoState, Snapshot } from '../../model'
import { el } from '../dom'
import { card, queueCard } from './cards'
import { loadFilters, saveFilters, visible, type Filters, type View } from './filters'
import { Toolbar } from './Toolbar'

export interface BoardOptions {
  onSelect(key: string | null): void
  onRefresh(): void
}

interface Held {
  state: RepoState
  node: HTMLElement
  signature: string
}

export class Board {
  readonly el: HTMLElement
  readonly toolbar: Toolbar
  private readonly grid = el('div', { class: 'board', attrs: { role: 'list' } })
  private readonly held = new Map<string, Held>()
  private readonly branches = new Map<string, string>()
  private view: View = 'commits'
  private filters: Record<View, Filters> = { commits: loadFilters('commits'), pulls: loadFilters('pulls'), actions: loadFilters('actions') }
  private snapshot: Snapshot | null = null
  private selected: string | null = null
  private order: string[] = []

  constructor(private readonly options: BoardOptions) {
    this.toolbar = new Toolbar({
      onChange: (filters) => {
        this.filters = { ...this.filters, [this.view]: filters }
        saveFilters(this.view, filters)
        this.render()
      },
      onRefresh: () => this.options.onRefresh(),
    })
    this.el = el('main', { class: 'content', attrs: { 'aria-label': 'Board' } }, this.toolbar.el, this.grid)
    this.grid.addEventListener('click', (event) => {
      const target = event.target as HTMLElement
      const node = target.closest<HTMLElement>('.repo-card[data-key]')
      if (node === null) return
      this.select(node.dataset['key'] ?? null)
    })
  }

  get currentView(): View {
    return this.view
  }

  get selection(): string | null {
    return this.selected
  }

  /** The keys of the cards on screen, in their order. */
  get keys(): readonly string[] {
    return this.order
  }

  setView(view: View): void {
    if (view === this.view) return
    this.view = view
    this.render()
    this.el.scrollTop = 0
  }

  update(snapshot: Snapshot): void {
    this.snapshot = snapshot
    this.render()
  }

  /** Select a card (and tell the app), or nobody with `null`. */
  select(key: string | null, scroll = false): void {
    if (key === this.selected) {
      if (scroll && key !== null) this.reveal(key)
      return
    }
    const previous = this.selected === null ? undefined : this.held.get(this.selected)
    previous?.node.classList.remove('is-selected')
    this.selected = key
    const next = key === null ? undefined : this.held.get(key)
    next?.node.classList.add('is-selected')
    if (scroll && key !== null) this.reveal(key)
    this.options.onSelect(key)
  }

  /** Bring a card into view and give it focus, with a moment's highlight. */
  reveal(key: string): void {
    const node = this.held.get(key)?.node
    if (node === undefined) return
    node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    node.focus({ preventScroll: true })
    node.classList.remove('is-pinged')
    void node.offsetWidth
    node.classList.add('is-pinged')
  }

  /** The next or previous card from the selection, in the board's order. */
  move(delta: number): void {
    if (this.order.length === 0) return
    const at = this.selected === null ? -1 : this.order.indexOf(this.selected)
    const next = at < 0 ? (delta > 0 ? 0 : this.order.length - 1) : Math.max(0, Math.min(this.order.length - 1, at + delta))
    this.select(this.order[next] ?? null, true)
  }

  focusFind(): void {
    this.toolbar.search.focus()
    this.toolbar.search.select()
  }

  private render(): void {
    const snapshot = this.snapshot
    if (snapshot === null) return
    const view = this.view
    const filters = this.filters[view]
    const shown = visible(snapshot.repos, view, filters)
    this.toolbar.update(view, filters, snapshot, shown.length)

    const signature = `${view}|${JSON.stringify(filters)}`
    const nodes: HTMLElement[] = []
    const keep = new Set<string>()

    if (view === 'pulls' && filters.owner === '' && filters.query === '') {
      nodes.push(this.queue('review', snapshot, filters.compact), this.queue('elsewhere', snapshot, filters.compact))
      keep.add('queue:review')
      keep.add('queue:elsewhere')
    }

    for (const state of shown) {
      const key = state.repo.key
      keep.add(key)
      const held = this.held.get(key)
      if (held !== undefined && held.state === state && held.signature === signature) {
        nodes.push(held.node)
        continue
      }
      const node = card(state, view, filters, {
        branchOf: (k) => this.branches.get(k) ?? null,
        setBranch: (k, branch) => {
          this.branches.set(k, branch)
          const current = this.held.get(k)
          if (current !== undefined) current.signature = ''
          this.render()
        },
        selected: key === this.selected,
      })
      if (held !== undefined && held.signature === signature && held.state !== state) node.classList.add('is-updated')
      if (held?.node.contains(document.activeElement) === true) queueMicrotask(() => node.focus({ preventScroll: true }))
      this.held.set(key, { state, node, signature })
      nodes.push(node)
    }
    for (const key of [...this.held.keys()]) if (!keep.has(key)) this.held.delete(key)

    if (shown.length === 0 && snapshot.repos.length > 0) {
      nodes.push(el('p', { class: 'board-empty', text: 'No card matches these filters.' }))
    } else if (snapshot.repos.length === 0) {
      nodes.push(
        el(
          'p',
          { class: 'board-empty' },
          snapshot.status.state === 'starting' ? 'Discovering your repositories…' : snapshot.status.message || 'No repository is tracked.',
        ),
      )
    }

    this.order = shown.map((state) => state.repo.key)
    this.place(nodes)
  }

  private queue(kind: 'review' | 'elsewhere', snapshot: Snapshot, compact: boolean): HTMLElement {
    const id = `queue:${kind}`
    const list = kind === 'review' ? snapshot.queues.review : snapshot.queues.elsewhere
    const signature = `${compact}`
    const held = this.held.get(id)
    if (held !== undefined && held.signature === signature && (held.state as unknown) === (list as unknown)) return held.node
    const node = queueCard(kind, list, snapshot.queues.loaded, compact)
    this.held.set(id, { state: list as unknown as RepoState, node, signature })
    return node
  }

  /** Put the nodes in order, moving only what is out of place. */
  private place(nodes: HTMLElement[]): void {
    for (const [index, node] of nodes.entries()) {
      const at = this.grid.children[index]
      if (at !== node) this.grid.insertBefore(node, at ?? null)
    }
    while (this.grid.children.length > nodes.length) this.grid.lastElementChild?.remove()
  }
}

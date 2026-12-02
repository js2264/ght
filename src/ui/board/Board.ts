/**
 * The board: one card per repository, the same cards in every view (SPECS
 * §5), in the reader's order, with related repositories in metarepo frames
 * (SPECS §5.5).
 *
 * **Updates are patched, not redrawn** (SPECS §6.5). A card whose repository
 * changed is drawn again off-page and morphed into the one on screen, so a
 * dropdown left open on it and the tooltip under the pointer survive; a card
 * whose dropdown has the keyboard is not touched at all until it lets go. A
 * card that changed glows for a moment: the board is live, and a reader
 * glancing at it should see *where* it moved.
 *
 * **Arranged by hand** (SPECS §5.5). Each card and frame has a grip. Dropped
 * near the left or right edge of a card, a card goes before or after it;
 * dropped on its middle, the two become a metarepo; dropped on a frame, it
 * joins it; dropped next to a card in a frame, it joins that frame there;
 * dropped on the board's empty space, it goes last. Every drag has a keyboard
 * alternative: Shift with J or K moves the selected card, and the palette
 * groups, takes out, renames, folds and dissolves.
 */

import type { Layout, RepoState, Snapshot } from '../../model'
import { now } from '../../clock'
import { boardEntries, dissolve, fold, group, join, metaName, metarepoOf, move, nudge, rename, type Entry } from '../../layout'
import { el } from '../dom'
import { morph } from '../morph'
import { card, metaFrame, metaSummary, queueCard, type CardContext, type MetaContext } from './cards'
import { arrange, itemKey, loadFilters, saveFilters, type BoardItem, type Filters, type View } from './filters'
import { Toolbar } from './Toolbar'

export interface BoardOptions {
  onSelect(key: string | null): void
  onRefresh(): void
  /** A new arrangement, for the engine to keep (SPECS §3.4). */
  onLayout(layout: Layout): void
}

interface Held {
  node: HTMLElement
  /** What the node was drawn from: a repository's state, or a frame's drawing key. */
  source: unknown
  signature: string
  /** A frame's member states as drawn, compared one by one. */
  members?: RepoState[]
}

type Zone = 'before' | 'after' | 'into'

function selector(key: string): string {
  return `[data-key="${key.replace(/["\\]/g, '\\$&')}"]`
}

export class Board {
  readonly el: HTMLElement
  readonly toolbar: Toolbar
  private readonly grid = el('div', { class: 'board', attrs: { role: 'list' } })
  private readonly held = new Map<string, Held>()
  /** Each repository's state as last drawn, wherever it was drawn, so a change can glow. */
  private readonly drawn = new Map<string, RepoState>()
  private readonly branches = new Map<string, string>()
  private view: View = 'commits'
  private filters: Record<View, Filters> = { commits: loadFilters('commits'), pulls: loadFilters('pulls'), actions: loadFilters('actions'), issues: loadFilters('issues'), releases: loadFilters('releases') }
  private snapshot: Snapshot | null = null
  private selected: string | null = null
  private order: string[] = []
  private renaming: string | null = null
  private dragging: string | null = null
  private target: { key: string; zone: Zone } | null = null
  private waiting = false
  /** A redraw the reader asked for — a branch picked — which no dropdown with the keyboard holds back. */
  private unbusy = false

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
      if (target.closest('.meta-rename-input') !== null) return
      const node = target.closest<HTMLElement>('.repo-card[data-key], .meta-frame > .meta-head')
      if (node === null) return
      const key = node.classList.contains('meta-head') ? (node.parentElement?.dataset['key'] ?? null) : (node.dataset['key'] ?? null)
      if (key !== null && !key.startsWith('queue:')) this.select(key)
    })
    this.grid.addEventListener('dblclick', (event) => {
      const name = (event.target as HTMLElement).closest('.meta-name')?.closest<HTMLElement>('[data-meta]')?.dataset['meta']
      if (name !== undefined) this.rename(name)
    })
    // A card held back while its dropdown had the keyboard is drawn as soon as it lets go.
    this.grid.addEventListener('focusout', () => {
      if (!this.waiting) return
      this.waiting = false
      queueMicrotask(() => this.render())
    })
    this.wireDrag()
  }

  get currentView(): View {
    return this.view
  }

  get selection(): string | null {
    return this.selected
  }

  /** The keys the board shows, in order, frames' members after their frame: what j and k walk. */
  get keys(): readonly string[] {
    return this.order
  }

  get currentFilters(): Filters {
    return this.filters[this.view]
  }

  /** The board's top-level entries before any view's filter: what the arrangement operations act on. */
  entries(): Entry[] {
    if (this.snapshot === null) return []
    return boardEntries(this.snapshot.repos, this.snapshot.layout, now())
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

  /** The metarepo the selected repository is folded into, if it is. */
  private hostOfSelection(): string | null {
    const key = this.selected
    if (key === null || key.startsWith('meta:') || this.snapshot === null) return null
    const host = metarepoOf(this.snapshot.layout, key)
    return host !== undefined && host.folded ? host.name : null
  }

  /** Select a card or a metarepo (and tell the app), or nothing with `null`. */
  select(key: string | null, scroll = false): void {
    if (key === this.selected) {
      if (scroll && key !== null) this.reveal(key)
      return
    }
    if (this.selected !== null) this.grid.querySelector(selector(this.selected))?.classList.remove('is-selected')
    this.selected = key
    if (key !== null) this.grid.querySelector(selector(key))?.classList.add('is-selected')
    // A selection is drawn by every other card stepping back (SPECS §10); none, and the board is whole again.
    this.grid.classList.toggle('has-selection', key !== null)
    // A repository folded into a metarepo has no card: the metarepo's stands for it.
    for (const node of this.grid.querySelectorAll('.holds-selection')) node.classList.remove('holds-selection')
    const host = this.hostOfSelection()
    if (host !== null) this.grid.querySelector(selector(`meta:${host}`))?.classList.add('holds-selection')
    if (key === null) {
      const active = document.activeElement
      if (active instanceof HTMLElement && this.grid.contains(active) && active.matches('.repo-card, .meta-frame')) active.blur()
    }
    if (scroll && key !== null) this.reveal(key)
    this.options.onSelect(key)
  }

  /**
   * Bring a card into view and give it focus, with a moment's highlight. A
   * repository folded into a metarepo has no card of its own: its metarepo's
   * summary is brought instead.
   */
  reveal(key: string): void {
    const host = this.snapshot === null || key.startsWith('meta:') ? undefined : metarepoOf(this.snapshot.layout, key)
    const node = this.grid.querySelector<HTMLElement>(selector(key)) ?? (host === undefined ? null : this.grid.querySelector<HTMLElement>(selector(`meta:${host.name}`)))
    if (node === null) return
    node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    node.focus({ preventScroll: true })
    node.classList.remove('is-pinged')
    void node.offsetWidth
    node.classList.add('is-pinged')
    node.addEventListener('animationend', () => node.classList.remove('is-pinged'), { once: true })
  }

  /** The next or previous card from the selection, in the board's order. */
  move(delta: number): void {
    if (this.order.length === 0) return
    const at = this.selected === null ? -1 : this.order.indexOf(this.selected)
    const next = at < 0 ? (delta > 0 ? 0 : this.order.length - 1) : Math.max(0, Math.min(this.order.length - 1, at + delta))
    this.select(this.order[next] ?? null, true)
  }

  /** Move the selected card or frame one place, by hand (Shift+J, Shift+K). */
  nudge(delta: -1 | 1): void {
    if (this.snapshot === null || this.selected === null) return
    const next = nudge(this.snapshot.layout, this.entries(), this.selected, delta)
    if (next !== this.snapshot.layout) this.commit(next, true)
  }

  /** Open a metarepo's name for editing, in place. */
  rename(name: string): void {
    this.renaming = name
    this.render()
    const input = this.grid.querySelector<HTMLInputElement>('.meta-rename-input')
    input?.focus()
    input?.select()
  }

  focusFind(): void {
    this.toolbar.search.focus()
    this.toolbar.search.select()
  }

  private commit(layout: Layout, keepSelection = false): void {
    this.options.onLayout(layout)
    if (keepSelection && this.selected !== null) {
      const key = this.selected
      requestAnimationFrame(() => this.grid.querySelector<HTMLElement>(selector(key))?.scrollIntoView({ block: 'nearest' }))
    }
  }

  private cardContext(key: string, draggable: boolean): CardContext {
    return {
      branchOf: (k) => this.branches.get(k) ?? null,
      setBranch: (k, branch) => {
        this.branches.set(k, branch)
        // The card, or the open metarepo it is drawn in, is drawn again.
        const host = this.snapshot === null ? undefined : metarepoOf(this.snapshot.layout, k)
        for (const each of [k, ...(host === undefined ? [] : [`meta:${host.name}`])]) {
          const held = this.held.get(each)
          if (held !== undefined) held.signature = ''
        }
        // The dropdown that changed is closed and still has the keyboard: the
        // card is drawn now, not once it lets go.
        this.unbusy = true
        try {
          this.render()
        } finally {
          this.unbusy = false
        }
      },
      selected: key === this.selected,
      draggable,
      me: this.snapshot?.status.me?.login ?? null,
      at: now(),
    }
  }

  private metaContext(name: string, draggable: boolean): MetaContext {
    return {
      selected: `meta:${name}` === this.selected,
      holds: this.hostOfSelection() === name,
      draggable,
      onFold: (meta, folded) => {
        if (this.snapshot !== null) this.commit(fold(this.snapshot.layout, meta, folded))
      },
      onRename: (meta) => this.rename(meta),
      onDissolve: (meta) => {
        if (this.snapshot === null) return
        if (this.selected === `meta:${meta}`) this.select(null)
        this.commit(dissolve(this.snapshot.layout, this.entries(), meta))
      },
    }
  }

  /** Whether a node holds the field with the keyboard: a dropdown open under the hand. */
  private busy(node: HTMLElement): boolean {
    const active = document.activeElement
    return active instanceof HTMLSelectElement && node.contains(active)
  }

  /** Draw a node afresh, or keep the held one and morph the fresh drawing into it. */
  private place(key: string, source: unknown, signature: string, draw: () => HTMLElement): HTMLElement {
    const held = this.held.get(key)
    if (held !== undefined && held.source === source && held.signature === signature) return held.node
    if (held !== undefined && !this.unbusy && this.busy(held.node)) {
      this.waiting = true
      return held.node
    }
    const fresh = draw()
    const node = held === undefined ? fresh : (morph(held.node, fresh) as HTMLElement)
    this.held.set(key, { node, source, signature })
    return node
  }

  /** Make a card glow if its repository changed since it was last drawn. */
  private glow(states: RepoState[]): void {
    for (const state of states) {
      const before = this.drawn.get(state.repo.key)
      this.drawn.set(state.repo.key, state)
      if (before === undefined || before === state) continue
      const node = this.grid.querySelector<HTMLElement>(selector(state.repo.key))
      if (node === null) continue
      node.classList.remove('is-updated')
      void node.offsetWidth
      node.classList.add('is-updated')
      node.addEventListener('animationend', () => node.classList.remove('is-updated'), { once: true })
    }
  }

  private render(): void {
    const snapshot = this.snapshot
    if (snapshot === null) return
    const view = this.view
    const filters = this.filters[view]
    const at = now()
    const me = snapshot.status.me?.login ?? null
    const items = arrange(snapshot.repos, snapshot.layout, view, filters, me, at)
    const draggable = filters.sort === 'manual'
    const shownCount = items.reduce((sum, item) => sum + (item.kind === 'repo' ? 1 : item.members.length), 0)
    this.toolbar.update(view, filters, snapshot, shownCount)

    const signature = `${view}|${JSON.stringify(filters)}|${draggable}|${this.selected ?? ''}`
    const nodes: HTMLElement[] = []
    const keep = new Set<string>()
    const order: string[] = []
    const drawnStates: RepoState[] = []

    if (view === 'pulls' && filters.owner === '' && filters.query === '' && !filters.mine) {
      for (const kind of ['review', 'elsewhere'] as const) {
        const key = `queue:${kind}`
        keep.add(key)
        const list = kind === 'review' ? snapshot.queues.review : snapshot.queues.elsewhere
        nodes.push(this.place(key, list, `${filters.compact}|${snapshot.queues.loaded}`, () => queueCard(kind, list, snapshot.queues.loaded, filters.compact)))
      }
    }

    for (const item of items) {
      const key = itemKey(item)
      keep.add(key)
      order.push(key)
      if (item.kind === 'repo') {
        drawnStates.push(item.state)
        nodes.push(this.place(key, item.state, signature, () => card(item.state, view, filters, this.cardContext(key, draggable))))
        continue
      }
      nodes.push(this.drawMeta(item, view, filters, draggable, signature))
      if (!item.meta.folded) {
        for (const state of item.members) order.push(state.repo.key)
        drawnStates.push(...item.members)
      }
    }

    for (const key of [...this.held.keys()]) if (!keep.has(key)) this.held.delete(key)

    if (items.length === 0) {
      const text =
        snapshot.repos.length === 0
          ? snapshot.status.state === 'starting'
            ? 'Discovering your repositories…'
            : snapshot.status.message || 'No repository is tracked.'
          : 'No card on the board passes these filters. The drawer (\\) puts repositories on the board.'
      nodes.push(el('p', { class: 'board-empty', text, attrs: { 'data-morph': 'empty' } }))
    }

    this.order = order
    this.arrangeNodes(nodes)
    this.glow(drawnStates)
  }

  /** A metarepo: its summary card when folded, its frame of member cards when open. */
  private drawMeta(item: Extract<BoardItem, { kind: 'meta' }>, view: View, filters: Filters, draggable: boolean, signature: string): HTMLElement {
    const { meta, members } = item
    const key = `meta:${meta.name}`
    const context = this.metaContext(meta.name, draggable)
    // A frame is drawn whenever any member changed: its source is the list of
    // member states, compared one by one.
    const source = `${meta.folded}|${meta.repos.join(',')}|${this.renaming === meta.name}`
    const held = this.held.get(key)
    const before = held?.members
    const sameMembers = before !== undefined && before.length === members.length && members.every((state, i) => before[i] === state)
    if (held !== undefined && held.source === source && held.signature === signature && sameMembers) return held.node
    if (held !== undefined && !this.unbusy && this.busy(held.node)) {
      this.waiting = true
      return held.node
    }
    const fresh = meta.folded
      ? metaSummary(meta, members, { ...context, compact: filters.compact })
      : metaFrame(
          meta,
          members,
          members.map((state) => card(state, view, filters, this.cardContext(state.repo.key, draggable))),
          context,
        )
    if (this.renaming === meta.name) this.renameInput(fresh, meta.name)
    const node = held === undefined ? fresh : (morph(held.node, fresh) as HTMLElement)
    this.held.set(key, { node, source, signature, members })
    return node
  }

  /** Swap a frame's name for a field, which Enter commits and Escape leaves. */
  private renameInput(frame: HTMLElement, name: string): void {
    const title = frame.querySelector('.meta-name')
    if (title === null) return
    const input = el('input', { class: 'cx-input meta-rename-input', value: name, attrs: { 'aria-label': `New name for ${name}`, 'data-morph': 'rename', maxlength: '60' } })
    const finish = (save: boolean): void => {
      if (this.renaming !== name) return
      this.renaming = null
      const before = this.snapshot?.layout
      const next = save && before !== undefined ? rename(before, name, input.value) : before
      if (before === undefined || next === undefined || next === before) {
        this.render()
        return
      }
      // The name the layout kept (tidied, cut to length), and the selection follows it.
      const renamed = next.metarepos.find((meta) => !before.metarepos.some((each) => each.name === meta.name))?.name
      const followed = this.selected === `meta:${name}` && renamed !== undefined
      this.commit(next)
      if (followed) {
        this.selected = null
        this.select(`meta:${renamed}`)
      }
    }
    input.addEventListener('keydown', (event) => {
      event.stopPropagation()
      if (event.key === 'Enter') finish(true)
      else if (event.key === 'Escape') finish(false)
    })
    input.addEventListener('blur', () => finish(true))
    title.replaceWith(input)
  }

  /** Put the nodes in order, moving only what is out of place. */
  private arrangeNodes(nodes: HTMLElement[]): void {
    for (const [index, node] of nodes.entries()) {
      const at = this.grid.children[index]
      if (at !== node) this.grid.insertBefore(node, at ?? null)
    }
    while (this.grid.children.length > nodes.length) this.grid.lastElementChild?.remove()
  }

  // ---- dragging (SPECS §5.5) ---------------------------------------------------

  private zoneOf(event: DragEvent, node: HTMLElement): Zone {
    const box = node.getBoundingClientRect()
    const x = box.width === 0 ? 0.5 : (event.clientX - box.left) / box.width
    const dragsMeta = this.dragging?.startsWith('meta:') === true
    if (node.classList.contains('meta-frame')) return dragsMeta ? (x < 0.5 ? 'before' : 'after') : 'into'
    if (dragsMeta && node.closest('.meta-frame') !== null) return 'after'
    if (dragsMeta) return x < 0.5 ? 'before' : 'after'
    if (x < 0.25) return 'before'
    if (x > 0.75) return 'after'
    return 'into'
  }

  private paintTarget(next: { key: string; zone: Zone } | null): void {
    if (this.target !== null) this.grid.querySelector(selector(this.target.key))?.classList.remove('drop-before', 'drop-after', 'drop-into')
    this.target = next
    if (next !== null) this.grid.querySelector(selector(next.key))?.classList.add(`drop-${next.zone}`)
  }

  private wireDrag(): void {
    this.grid.addEventListener('dragstart', (event) => {
      const handle = (event.target as HTMLElement).closest?.('.card-grip')
      const node = handle?.closest<HTMLElement>('[data-key]')
      const key = node?.dataset['key']
      if (handle === null || handle === undefined || node === null || node === undefined || key === undefined || key.startsWith('queue:')) {
        event.preventDefault()
        return
      }
      this.dragging = key
      // Cards move by hand in your order only: a drag that starts in another
      // brings yours back, once the drag has begun.
      if (this.filters[this.view].sort !== 'manual') {
        const view = this.view
        const filters = { ...this.filters[view], sort: 'manual' as const }
        this.filters = { ...this.filters, [view]: filters }
        saveFilters(view, filters)
        requestAnimationFrame(() => this.render())
      }
      const transfer = event.dataTransfer ?? null
      if (transfer !== null) {
        transfer.setData('application/x-ght-key', key)
        transfer.setData('text/plain', key)
        transfer.effectAllowed = 'move'
        transfer.setDragImage(node, 24, 18)
      }
      node.classList.add('is-drag-source')
      document.body.classList.add('is-dragging-card')
    })
    // The board takes the drop on entering as on moving: a drag whose enter is
    // not taken is refused by macOS's drag session, which shows its stop cursor.
    this.grid.addEventListener('dragenter', (event) => {
      if (this.dragging === null) return
      event.preventDefault()
      const transfer = event.dataTransfer ?? null
      if (transfer !== null) transfer.dropEffect = 'move'
    })
    this.grid.addEventListener('dragover', (event) => {
      if (this.dragging === null) return
      event.preventDefault()
      const transfer = event.dataTransfer ?? null
      if (transfer !== null) transfer.dropEffect = 'move'
      const over = (event.target as HTMLElement).closest<HTMLElement>('.repo-card[data-key], .meta-frame[data-key]')
      const source = this.dragging
      if (over === null || over.dataset['key'] === source || over.dataset['key']?.startsWith('queue:') === true || over.closest(selector(source)) !== null) {
        this.paintTarget(null)
        return
      }
      // A card over a frame's own member cards is placed among them; over the
      // frame's head or empty space, it joins the frame at its end.
      const node = over.classList.contains('meta-frame') && (event.target as HTMLElement).closest('.meta-grid .repo-card') !== null ? ((event.target as HTMLElement).closest('.meta-grid .repo-card') as HTMLElement) : over
      this.paintTarget({ key: node.dataset['key'] as string, zone: this.zoneOf(event, node) })
    })
    this.grid.addEventListener('dragleave', (event) => {
      if (event.relatedTarget === null || !this.grid.contains(event.relatedTarget as Node)) this.paintTarget(null)
    })
    this.grid.addEventListener('drop', (event) => {
      event.preventDefault()
      const source = this.dragging
      const target = this.target
      this.endDrag()
      if (source === null || this.snapshot === null) return
      const layout = this.snapshot.layout
      const entries = this.entries()
      if (target === null) {
        // The board's empty space: last.
        const last = entries[entries.length - 1]
        const lastKey = last === undefined ? null : last.kind === 'repo' ? last.key : `meta:${last.name}`
        if (lastKey !== null && lastKey !== source) this.commit(move(layout, entries, source, lastKey, 'after'))
        return
      }
      if (target.zone !== 'into') {
        this.commit(move(layout, entries, source, target.key, target.zone))
        return
      }
      if (target.key.startsWith('meta:')) {
        this.commit(join(layout, source, metaName(target.key)))
        return
      }
      const made = group(layout, entries, source, target.key)
      if (made.name === '') return
      this.commit(made.layout)
      // A metarepo just made is named after its first two members; its name is
      // offered for editing at once, which is when a reader knows what it is.
      if (!layout.metarepos.some((meta) => meta.name === made.name)) queueMicrotask(() => this.rename(made.name))
    })
    this.grid.addEventListener('dragend', () => this.endDrag())
  }

  private endDrag(): void {
    if (this.dragging !== null) this.grid.querySelector(selector(this.dragging))?.classList.remove('is-drag-source')
    this.paintTarget(null)
    this.dragging = null
    document.body.classList.remove('is-dragging-card')
  }

  /** For the tests and the palette: the item a key names on the board now. */
  itemFor(key: string): BoardItem | undefined {
    if (this.snapshot === null) return undefined
    return arrange(this.snapshot.repos, this.snapshot.layout, this.view, this.filters[this.view], this.snapshot.status.me?.login ?? null, now()).find((item) => itemKey(item) === key)
  }

  /** The frame drawing helpers need the board's container in tests. */
  get gridElement(): HTMLElement {
    return this.grid
  }
}


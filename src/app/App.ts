/**
 * The window: a header, a body, a status bar (SPECS §6).
 *
 * The body is chromosomix's: the board in the middle, two columns on each
 * side of it that the board gives way to (`1` `2` on the left, `3` `4` on the
 * right), and the repository drawer floating over the left edge on `\`. The
 * header carries the drawer's and the columns' toggles on the left, the three
 * views in the middle of them, the palette in the middle of the window, and
 * the window's own controls on the right.
 *
 * The view and the selection are in the address bar's hash —
 * `#pulls/koszullab/metaTOR`, `#commits/meta:HiCverse` — so a reload lands
 * where the reader was and a link names a view.
 */

import type { EngineClient } from '../engine/client'
import type { Change, ConfigPatch, Layout, RepoState, Snapshot } from '../model'
import { dissolve, fold, group, isMetaKey, join, leave, members, metaName, metarepoOf } from '../layout'
import { Board } from '../ui/board/Board'
import { VIEWS as VIEW_NAMES, type View } from '../ui/board/filters'
import { KEYS, type Command } from '../ui/commands'
import { HEALTH_SORT_KEY, healthColumn, metaColumn, metaTreeColumn, readHealthSort, treeColumn, triageColumn, type HealthSort } from '../ui/columns'
import { repositoryColumn } from '../ui/repository'
import { resetBranches, showAllBranches, toggleBranch } from '../branches'
import { button, el, isTypingTarget, link, writePref } from '../ui/dom'
import { Drawer } from '../ui/Drawer'
import { icon, iconButton, type IconName } from '../ui/icons'
import { keyCap, keyLabel, matchesKeys, withKey } from '../ui/keys'
import { dialogOpen, Modal } from '../ui/Modal'
import { openPalette, openShortcuts, type PaletteItem } from '../ui/Palette'
import { openSettings } from '../ui/Settings'
import { LEFT_1, LEFT_2, RIGHT_3, RIGHT_4, SidePanel } from '../ui/SidePanel'
import { StatusBar } from '../ui/StatusBar'
import { confirmApprove, confirmCancel, confirmMarkAllRead, confirmMerge, confirmRerun, openDispatch, type Actor } from '../ui/confirm'
import { toast } from '../ui/toast'
import { signOut } from '../ui/SignIn'
import { TreeWindow } from '../ui/tree/TreeWindow'
import { folderPicker } from './connect'
import { mark } from '../ui/mark'
import { ChecksCard } from '../ui/checksCard'
import { ThemeToggle } from '../ui/ThemeToggle'
import { versionPicker } from '../ui/VersionPicker'
import { REPO_URL, TARGET, buildLine } from '../version'

const VIEWS: Array<{ view: View; title: string; short: string; icon: IconName; keys: string }> = [
  { view: 'commits', title: 'Commits', short: 'Commits', icon: 'git-commit-horizontal', keys: KEYS.commits },
  { view: 'pulls', title: 'Pull requests', short: 'PRs', icon: 'git-pull-request', keys: KEYS.pulls },
  { view: 'actions', title: 'Actions', short: 'Actions', icon: 'circle-play', keys: KEYS.actions },
  { view: 'issues', title: 'Issues', short: 'Issues', icon: 'circle-dot', keys: KEYS.issues },
  { view: 'releases', title: 'Releases', short: 'Releases', icon: 'tag', keys: KEYS.releases },
]

/** One segment of the hash, read back; a segment that is not well encoded is taken as it stands. */
function decodePart(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

function readHash(): { view: View; key: string | null } {
  const [view, ...rest] = window.location.hash.replace(/^#\/?/, '').split('/').map(decodePart)
  const known: View = VIEW_NAMES.includes(view as View) ? (view as View) : 'commits'
  const tail = rest.join('/')
  if (tail.startsWith('meta:')) return { view: known, key: tail }
  return { view: known, key: rest.length === 2 && rest[0] !== '' && rest[1] !== '' ? tail : null }
}

/**
 * The hash for a view and a selection. A repository's key is safe as it is; a
 * metarepo's name is anything a person typed, so each segment is encoded.
 */
function hashOf(view: View, key: string | null): string {
  const encode = (part: string): string => encodeURIComponent(part).replace(/%3A/gi, ':')
  return `#${view}${key === null ? '' : `/${key.split('/').map(encode).join('/')}`}`
}

export class App {
  readonly el: HTMLElement
  private readonly board: Board
  private readonly drawer: Drawer
  private readonly columns: { left1: SidePanel; left2: SidePanel; right3: SidePanel; right4: SidePanel }
  // First of the window's key handlers: Escape closes its panel before it closes the drawer or lets go of the selection.
  private readonly status = new StatusBar({ onPick: (key) => this.board.select(key, true) })
  private readonly theme = new ThemeToggle()
  private readonly viewButtons = new Map<View, HTMLButtonElement>()
  private snapshot: Snapshot
  private selected: string | null = null
  private paintQueued = false
  private healthSort: HealthSort = readHealthSort()
  /** What the Tree column was last drawn from, so a change elsewhere does not draw it again. */
  private treeDrawn: { state: RepoState | null; graph: Snapshot['graph']; layout: Snapshot['layout'] } | null = null
  /** The full-window Tree (SPECS §6.6), over the columns and the board while it is open. */
  private readonly tree: TreeWindow

  constructor(private readonly engine: EngineClient) {
    this.snapshot = engine.snapshot()
    const relayout = (): void => {}
    this.columns = {
      left1: new SidePanel(LEFT_1, relayout),
      left2: new SidePanel(LEFT_2, relayout),
      right3: new SidePanel(RIGHT_3, relayout),
      right4: new SidePanel(RIGHT_4, relayout),
    }
    for (const panel of Object.values(this.columns)) {
      panel.onFold(() => this.paintColumns())
      // A row naming a repository selects it; its links still go to GitHub.
      panel.body.addEventListener('click', (event) => {
        const target = event.target as HTMLElement
        const sort = target.closest<HTMLElement>('[data-health-sort]')
        if (sort !== null) {
          this.healthSort = sort.dataset['healthSort'] as HealthSort
          writePref(HEALTH_SORT_KEY, this.healthSort)
          this.paintColumns()
          return
        }
        if (target.closest('a') !== null) return
        // A branch of the history: one click draws or hides it (SPECS §3.6).
        const branch = target.closest<HTMLElement>('[data-branch], [data-branches]')
        if (branch !== null) {
          this.onBranch(branch.dataset['branch'] ?? null, branch.dataset['branches'] ?? null)
          return
        }
        const pick = target.closest<HTMLElement>('[data-pick]')
        if (pick !== null) this.board.select(pick.dataset['pick'] ?? null, true)
      })
    }

    this.tree = new TreeWindow({
      act: (action) => this.engine.act(action),
      say: (result) => toast(result),
      select: (key) => this.board.select(key, true),
      openSettings: () => this.openSettings(),
      refresh: (key) => this.engine.refresh(key),
      close: () => this.closeTree(),
    })
    this.columns.right3.addHeadAction(iconButton('maximize-2', withKey('Open Tree in the full window', KEYS.tree), () => this.openTree(), { class: 'btn btn-icon panel-column-action', size: 13 }))

    this.board = new Board({
      onSelect: (key) => this.onSelect(key),
      onRefresh: () => this.refresh(),
      onLayout: (layout) => this.configure({ layout }),
    })
    this.drawer = new Drawer({
      onPick: (key) => {
        this.board.select(key, true)
        if (window.innerWidth < 900) this.drawer.setOpen(false)
      },
      onLayout: (layout) => this.configure({ layout }),
    })

    const brand = el(
      'a',
      { class: 'brand', href: '#', title: 'ght: the board', attrs: { 'aria-label': 'ght, the board' } },
      el('span', { class: 'brand-mark', attrs: { 'aria-hidden': 'true' } }, mark()),
      el('span', { class: 'brand-name', text: 'ght' }),
    )
    brand.addEventListener('click', (event) => {
      event.preventDefault()
      this.board.select(null)
      this.board.el.scrollTop = 0
    })

    const switcher = el('nav', { class: 'view-switch', attrs: { 'aria-label': 'Views' } })
    for (const meta of VIEWS) {
      const node = el(
        'button',
        { class: 'view-tab', type: 'button', title: withKey(meta.title, meta.keys), attrs: { 'aria-pressed': 'false' } },
        icon(meta.icon, { size: 15 }),
        el('span', { class: 'view-tab-text', text: meta.short }),
        keyCap(meta.keys, 'view-tab-key'),
      )
      node.addEventListener('click', () => this.setView(meta.view))
      this.viewButtons.set(meta.view, node)
      switcher.appendChild(node)
    }

    const palette = el('button', { class: 'action-bar', type: 'button', title: withKey('Every command and every repository, searchable', KEYS.palette) })
    palette.append(icon('search', { size: 14 }), el('span', { class: 'action-bar-text', text: 'Search commands and repositories…' }), el('kbd', { class: 'kbd', text: keyLabel(KEYS.palette) }))
    palette.addEventListener('click', () => this.openPalette())

    const source = link(REPO_URL, { class: 'btn btn-icon', title: 'ght on GitHub', attrs: { 'aria-label': 'ght on GitHub' } }, icon('github'))

    const head = el(
      'header',
      { class: 'app-head' },
      el(
        'div',
        { class: 'head-left' },
        brand,
        el('div', { class: 'head-group' }, this.drawer.toggle),
        el('div', { class: 'head-group' }, this.columns.left1.toggle, this.columns.left2.toggle),
        switcher,
        el('div', { class: 'head-group' }, this.columns.right3.toggle, this.columns.right4.toggle),
      ),
      palette,
      el(
        'div',
        { class: 'head-actions' },
        this.theme.el,
        iconButton('settings', withKey('Settings: owners, repositories, the board', KEYS.settings), () => this.openSettings()),
        iconButton('keyboard', withKey('Keyboard shortcuts', KEYS.shortcuts), () => openShortcuts(this.commands())),
        source,
        iconButton('info', 'About ght', () => this.openAbout()),
      ),
    )

    const body = el('div', { class: 'app-body' }, this.columns.left1.el, this.columns.left2.el, this.board.el, this.columns.right3.el, this.columns.right4.el, this.drawer.el, this.tree.el)

    this.el = el('div', { class: 'app' }, head, body, this.status.el)

    const hash = readHash()
    this.board.setView(hash.view)
    this.paintViewSwitch()
    this.engine.subscribe((change) => this.onChange(change))
    this.paint()
    if (hash.key !== null) {
      const key = hash.key
      queueMicrotask(() => this.board.select(key, true))
    }
    window.addEventListener('keydown', (event) => this.onKey(event))
    // A commit's checks, one by one, over its ring.
    void new ChecksCard((action) => this.engine.act(action))
    // Every action's button, wherever it is drawn: a card, a column, the inbox (SPECS §3.8).
    this.el.addEventListener('click', (event) => {
      const node = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')
      if (node === null) return
      event.preventDefault()
      this.onAct(node)
    })
    window.addEventListener('hashchange', () => {
      const next = readHash()
      this.setView(next.view)
      if (next.key !== null && next.key !== this.selected) this.board.select(next.key, true)
    })
  }

  private configure(patch: ConfigPatch): void {
    this.engine.configure(patch)
    // The page's own copy took the layout at once (src/app/connect.ts); the
    // demo's took it in its own publish. Either way it is drawn now.
    this.snapshot = this.engine.snapshot()
    this.paint()
  }

  private refresh(): void {
    this.board.toolbar.spin(this.snapshot.status.lastSync)
    this.engine.refresh()
  }

  private onChange(change: Change): void {
    this.snapshot = this.engine.snapshot()
    // Many changes arrive in a burst — forty repositories answering one
    // discovery — so they are drawn once per frame, not once each.
    if (this.paintQueued) return
    this.paintQueued = true
    requestAnimationFrame(() => {
      this.paintQueued = false
      this.paint()
    })
    void change
  }

  private paint(): void {
    const snapshot = this.snapshot
    this.board.update(snapshot)
    this.drawer.update(snapshot, this.selected)
    this.status.update(snapshot)
    this.paintColumns()
    if (this.tree.isOpen) this.tree.update(snapshot, this.treeKey())
    document.title = this.title()
  }

  /** The repository the full-window Tree shows: the one selected, never a metarepo. */
  private treeKey(): string | null {
    return this.selected !== null && !isMetaKey(this.selected) ? this.selected : null
  }

  private openTree(): void {
    this.tree.open(this.snapshot, this.treeKey())
    this.el.classList.add('has-tree')
  }

  private closeTree(): void {
    this.tree.close()
    this.el.classList.remove('has-tree')
    // The keyboard goes back to the board, on the card the window showed.
    this.board.el.querySelector<HTMLElement>('.repo-card.is-selected')?.focus({ preventScroll: true })
  }

  private title(): string {
    const failing = this.snapshot.repos.filter((state) => state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits[0]?.checks === 'failed').length
    return failing > 0 ? `ght · ${failing} failing` : 'ght'
  }

  private selectedState(): RepoState | null {
    if (this.selected === null || isMetaKey(this.selected)) return null
    return this.snapshot.repos.find((state) => state.repo.key === this.selected) ?? null
  }

  private paintColumns(): void {
    const snapshot = this.snapshot
    const key = this.selected
    const meta = key !== null && isMetaKey(key) ? snapshot.layout.metarepos.find((each) => each.name === metaName(key)) : undefined
    if (meta !== undefined) {
      const shown = members(meta, snapshot.repos, snapshot.layout)
      if (this.columns.right4.isOpen) this.columns.right4.setContent(...metaColumn(meta, shown))
      if (this.columns.right3.isOpen) this.columns.right3.setContent(...metaTreeColumn(meta, shown))
      this.treeDrawn = null
    } else {
      const state = this.selectedState()
      if (this.columns.right4.isOpen) this.columns.right4.setContent(...repositoryColumn(state, snapshot))
      // The history is hundreds of rows: drawn again only when the repository
      // or its history changed, not on every change to anything.
      const drawn = this.treeDrawn
      if (!this.columns.right3.isOpen) this.treeDrawn = null
      else if (drawn === null || drawn.state !== state || drawn.graph !== snapshot.graph || drawn.layout !== snapshot.layout) {
        this.columns.right3.setContent(...treeColumn(state, snapshot.graph, snapshot.layout))
        this.treeDrawn = { state, graph: snapshot.graph, layout: snapshot.layout }
      }
    }
    if (this.columns.left1.isOpen) this.columns.left1.setContent(...triageColumn(snapshot))
    if (this.columns.left2.isOpen) this.columns.left2.setContent(...healthColumn(snapshot, this.healthSort))
  }

  /** An action's button: its confirmation opens, and the engine is asked only from there. */
  private onAct(node: HTMLElement): void {
    const data = node.dataset
    const actor: Actor = { act: (action) => this.engine.act(action), say: (result) => toast(result) }
    const state = data['repo'] === undefined ? undefined : this.snapshot.repos.find((each) => each.repo.key === data['repo'])
    const number = (name: string): number => Number(data[name] ?? NaN)
    switch (data['act']) {
      case 'cancel-run':
      case 'rerun-failed': {
        const run = state?.runs.find((each) => each.id === number('run'))
        if (state === undefined || run === undefined) return
        if (data['act'] === 'cancel-run') confirmCancel(state, run, actor)
        else confirmRerun(state, run, actor)
        return
      }
      case 'dispatch': {
        const flow = state?.workflows.find((each) => each.id === number('workflow'))
        if (state !== undefined && flow !== undefined) openDispatch(state, flow, actor)
        return
      }
      case 'approve':
      case 'merge': {
        const pull = state?.pulls.find((each) => each.number === number('pull'))
        if (state === undefined || pull === undefined) return
        if (data['act'] === 'approve') confirmApprove(state, pull, actor)
        else confirmMerge(state, pull, actor)
        return
      }
      case 'mark-read': {
        // Confirmed on the button itself: a first click arms it, a second marks.
        if (!node.classList.contains('is-armed')) {
          node.classList.add('is-armed')
          setTimeout(() => node.classList.remove('is-armed'), 3000)
          return
        }
        node.classList.remove('is-armed')
        void actor.act({ kind: 'mark-read', thread: data['thread'] ?? '' }).then((result) => {
          if (!result.ok) toast(result)
        })
        return
      }
      case 'mark-all-read':
        confirmMarkAllRead(this.snapshot.inbox.notices.length, actor)
        return
    }
  }

  /** A branch chip of the Tree column, or one of its bar's actions: the layout changed, and kept. */
  private onBranch(name: string | null, action: string | null): void {
    const state = this.selectedState()
    const graph = this.snapshot.graph
    if (state === null || graph === null || graph.key !== state.repo.key) return
    const layout = this.snapshot.layout
    const key = state.repo.key
    if (action === 'all') this.configure({ layout: showAllBranches(layout, key, graph.branches) })
    else if (action === 'reset') this.configure({ layout: resetBranches(layout, key) })
    else {
      const branch = graph.branches.find((each) => each.name === name)
      if (branch !== undefined) this.configure({ layout: toggleBranch(layout, key, branch, state.repo.defaultBranch) })
    }
  }

  private onSelect(key: string | null): void {
    this.selected = key
    this.engine.focus(key !== null && !isMetaKey(key) ? key : null)
    this.drawer.update(this.snapshot, key)
    this.paintColumns()
    if (this.tree.isOpen) this.tree.update(this.snapshot, this.treeKey())
    this.writeHash()
  }

  private setView(view: View): void {
    this.board.setView(view)
    this.paintViewSwitch()
    this.writeHash()
  }

  private paintViewSwitch(): void {
    for (const [view, node] of this.viewButtons) node.setAttribute('aria-pressed', String(view === this.board.currentView))
  }

  private writeHash(): void {
    const hash = hashOf(this.board.currentView, this.selected)
    if (window.location.hash !== hash) history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`)
  }

  /** The palette's arrangement commands for what is selected: the keyboard's way to every drag (SPECS §5.5). */
  private arrangeCommands(): Command[] {
    const layout = this.snapshot.layout
    const key = this.selected
    if (key === null) return []
    const commit = (next: Layout): void => this.configure({ layout: next })
    const entries = this.board.entries()
    if (isMetaKey(key)) {
      const name = metaName(key)
      const meta = layout.metarepos.find((each) => each.name === name)
      if (meta === undefined) return []
      return [
        { id: 'meta-rename', title: `Rename ${name}`, group: 'Board', icon: 'pencil', run: () => this.board.rename(name) },
        { id: 'meta-fold', title: meta.folded ? `Open ${name} into its cards` : `Fold ${name} into one card`, group: 'Board', icon: meta.folded ? 'chevron-down' : 'chevron-up', run: () => commit(fold(layout, name, !meta.folded)) },
        {
          id: 'meta-dissolve',
          title: `Dissolve ${name}`,
          hint: 'its repositories stand where it stood',
          group: 'Board',
          icon: 'ungroup',
          run: () => {
            this.board.select(null)
            commit(dissolve(layout, entries, name))
          },
        },
      ]
    }
    const repo = key.split('/')[1] ?? key
    const host = metarepoOf(layout, key)
    const out: Command[] = layout.metarepos
      .filter((meta) => meta.name !== host?.name)
      .map((meta) => ({ id: `join:${meta.name}`, title: `Put ${repo} in ${meta.name}`, hint: 'metarepo', group: 'Board' as const, icon: 'layers' as const, run: () => commit(join(layout, key, meta.name)) }))
    if (host !== undefined) out.push({ id: 'leave', title: `Take ${repo} out of ${host.name}`, group: 'Board', icon: 'ungroup', run: () => commit(leave(layout, entries, key)) })
    // A new metarepo from the selected repository and the one after it on the board.
    const order = this.board.keys.filter((each) => !isMetaKey(each))
    const neighbour = order[order.indexOf(key) + 1] ?? order[order.indexOf(key) - 1]
    if (host === undefined && neighbour !== undefined) {
      out.push({
        id: 'group-next',
        title: `Make a metarepo of ${repo} and ${neighbour.split('/')[1] ?? neighbour}`,
        group: 'Board',
        icon: 'layers',
        run: () => {
          const made = group(layout, entries, neighbour, key)
          commit(made.layout)
          if (made.name !== '') queueMicrotask(() => this.board.rename(made.name))
        },
      })
    }
    return out
  }

  /** Every command, for the palette, the shortcuts dialog and the keys. */
  private commands(): Command[] {
    const column = (panel: SidePanel, id: string): Command => ({
      id,
      title: `${panel.spec.title} panel`,
      group: 'Panels',
      keys: panel.spec.keys,
      icon: panel.spec.mark,
      state: panel.isOpen ? 'open' : 'folded',
      run: () => panel.toggleFold(),
    })
    const selected = this.selectedState()
    return [
      ...VIEWS.map((meta): Command => ({ id: `view:${meta.view}`, title: meta.title, hint: 'view', group: 'Views', keys: meta.keys, icon: meta.icon, run: () => this.setView(meta.view) })),
      { id: 'drawer', title: 'Repositories drawer', group: 'Panels', keys: KEYS.drawer, icon: 'folder-git-2', state: this.drawer.isOpen ? 'open' : 'closed', run: () => this.drawer.setOpen(!this.drawer.isOpen) },
      column(this.columns.left1, 'left-1'),
      column(this.columns.left2, 'left-2'),
      column(this.columns.right3, 'right-3'),
      column(this.columns.right4, 'right-4'),
      { id: 'tree', title: 'Tree, in the full window', hint: 'the history, and the working clone', group: 'Panels', keys: KEYS.tree, icon: 'maximize-2', state: this.tree.isOpen ? 'open' : 'closed', run: () => (this.tree.isOpen ? this.closeTree() : this.openTree()) },
      { id: 'inbox', title: 'Inbox', hint: 'your unread notifications', group: 'Panels', keys: KEYS.inbox, icon: 'inbox', state: this.status.sheet === 'inbox' ? 'open' : 'closed', run: () => this.status.toggle('inbox') },
      { id: 'feed', title: 'Activity', hint: 'what happened on the board lately', group: 'Panels', keys: KEYS.feed, icon: 'activity', state: this.status.sheet === 'feed' ? 'open' : 'closed', run: () => this.status.toggle('feed') },
      { id: 'find', title: 'Filter the cards', group: 'Board', keys: KEYS.find, icon: 'search', run: () => this.board.focusFind() },
      { id: 'next', title: 'Next card', group: 'Board', keys: KEYS.next, icon: 'chevron-down', run: () => this.board.move(1) },
      { id: 'previous', title: 'Previous card', group: 'Board', keys: KEYS.previous, icon: 'chevron-up', run: () => this.board.move(-1) },
      { id: 'later', title: 'Move the selected card later', hint: 'your order', group: 'Board', keys: KEYS.later, icon: 'arrow-down', run: () => this.board.nudge(1) },
      { id: 'earlier', title: 'Move the selected card earlier', hint: 'your order', group: 'Board', keys: KEYS.earlier, icon: 'arrow-up', run: () => this.board.nudge(-1) },
      {
        id: 'open',
        title: 'Open the selected repository on GitHub',
        group: 'Board',
        keys: KEYS.open,
        icon: 'external-link',
        run: () => {
          if (selected !== null) window.open(selected.repo.url, '_blank', 'noopener')
        },
      },
      { id: 'refresh', title: 'Refresh now', hint: 'ask GitHub about every repository', group: 'Board', keys: KEYS.refresh, icon: 'refresh-cw', run: () => this.refresh() },
      ...this.arrangeCommands(),
      { id: 'palette', title: 'Command palette', group: 'App', keys: KEYS.palette, icon: 'command', run: () => this.openPalette() },
      { id: 'shortcuts', title: 'Keyboard shortcuts', group: 'App', keys: KEYS.shortcuts, icon: 'keyboard', run: () => openShortcuts(this.commands()) },
      { id: 'settings', title: 'Settings', hint: 'owners, repositories, the board', group: 'App', keys: KEYS.settings, icon: 'settings', run: () => this.openSettings() },
      { id: 'theme', title: 'Theme', group: 'App', keys: KEYS.theme, icon: 'sun', state: this.theme.state, run: () => this.theme.cycle() },
      { id: 'about', title: 'About ght', group: 'App', icon: 'info', run: () => this.openAbout() },
      // The site signed in with a token (SPECS §2.3): signing out goes back to the sign-in.
      ...(TARGET === 'web' && this.engine.source === 'github' ? [{ id: 'sign-out', title: 'Sign out', hint: 'forget the token kept in this browser', group: 'App' as const, icon: 'log-out' as const, run: () => signOut() }] : []),
    ]
  }

  private openSettings(): void {
    openSettings(this.snapshot, (patch) => this.configure(patch), folderPicker())
  }

  private openPalette(): void {
    const items: PaletteItem[] = this.commands().map((command) => ({ ...command }))
    for (const meta of this.snapshot.layout.metarepos) {
      items.push({ title: meta.name, hint: 'go to the metarepo', icon: 'layers', run: () => this.board.select(`meta:${meta.name}`, true) })
    }
    for (const state of [...this.snapshot.repos].sort((a, b) => (a.activity < b.activity ? 1 : -1))) {
      items.push({ title: state.repo.key, hint: 'go to the card', icon: state.repo.fork ? 'git-fork' : 'folder-git-2', run: () => this.board.select(state.repo.key, true) })
    }
    openPalette(items)
  }

  private openAbout(): void {
    const status = this.snapshot.status
    new Modal({
      title: 'About ght',
      variant: 'about',
      body: () =>
        el(
          'div',
          { class: 'about' },
          el('div', { class: 'about-brand' }, el('span', { class: 'brand-mark is-large', attrs: { 'aria-hidden': 'true' } }, mark()), el('div', {}, el('p', { class: 'about-name', text: 'ght' }), el('p', { class: 'about-line', text: 'A tracker for the GitHub repositories you maintain.' }))),
          el('dl', { class: 'cx-kv about-kv' }, el('dt', { text: 'build' }), el('dd', { text: buildLine() }), el('dt', { text: 'data' }), el('dd', { text: status.source === 'demo' ? 'sample data, made up on real public repository names' : TARGET === 'web' ? `GitHub, as ${status.me?.login ?? '…'}, with a token kept in this browser` : `GitHub, as ${status.me?.login ?? '…'} through gh` })),
          TARGET === 'web' && status.source === 'github' ? el('p', { class: 'hint about-sign' }, 'Signed in with a token kept in this browser. ', button('sign out', () => signOut(), { class: 'btn btn-small' }), ' forgets it, with the board and the lists kept beside it.') : null,
          TARGET === 'web' ? versionPicker() : null,
          el('p', { class: 'about-foot' }, link(REPO_URL, { text: 'Source on GitHub' }), ' · All rights reserved.'),
        ),
    })
  }

  private onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || dialogOpen()) return
    const typing = isTypingTarget(event.target)
    const chord = event.metaKey || event.ctrlKey
    if (typing && !chord) return
    // The full-window Tree has the keys it moves along its commits with, and Escape closes it first.
    if (this.tree.isOpen && !chord) {
      if (event.key === 'Escape') {
        event.preventDefault()
        this.closeTree()
        return
      }
      if (matchesKeys(event, KEYS.next) || matchesKeys(event, KEYS.previous)) {
        event.preventDefault()
        this.tree.move(matchesKeys(event, KEYS.next) ? 1 : -1)
        return
      }
      if (matchesKeys(event, KEYS.find)) {
        event.preventDefault()
        this.tree.focusFilter()
        return
      }
    }
    // Escape lets go of the selection — unless the drawer took it first
    // (src/ui/Drawer.ts), which closes and keeps what the columns show.
    if (event.key === 'Escape' && this.selected !== null) {
      this.board.select(null)
      return
    }
    for (const command of this.commands()) {
      if (command.keys === undefined || !matchesKeys(event, command.keys)) continue
      event.preventDefault()
      command.run()
      return
    }
  }
}




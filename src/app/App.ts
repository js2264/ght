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
 * The view and the selected repository are in the address bar's hash —
 * `#pulls/koszullab/metaTOR` — so a reload lands where the reader was and a
 * link names a view.
 */

import type { EngineClient } from '../engine/client'
import type { Change, RepoState, Snapshot } from '../model'
import { Board } from '../ui/board/Board'
import type { View } from '../ui/board/filters'
import { KEYS, type Command } from '../ui/commands'
import { repositoryColumn, reservedColumn, treeColumn } from '../ui/columns'
import { el, isTypingTarget, link } from '../ui/dom'
import { Drawer } from '../ui/Drawer'
import { icon, iconButton, type IconName } from '../ui/icons'
import { keyCap, keyLabel, matchesKeys, withKey } from '../ui/keys'
import { dialogOpen, Modal } from '../ui/Modal'
import { openPalette, openShortcuts, type PaletteItem } from '../ui/Palette'
import { LEFT_1, LEFT_2, RIGHT_3, RIGHT_4, SidePanel } from '../ui/SidePanel'
import { StatusBar } from '../ui/StatusBar'
import { ThemeToggle } from '../ui/ThemeToggle'
import { versionPicker } from '../ui/VersionPicker'
import { REPO_URL, TARGET, buildLine } from '../version'

const VIEWS: Array<{ view: View; title: string; short: string; icon: IconName; keys: string }> = [
  { view: 'commits', title: 'Commits', short: 'Commits', icon: 'git-commit-horizontal', keys: KEYS.commits },
  { view: 'pulls', title: 'Pull requests', short: 'PRs', icon: 'git-pull-request', keys: KEYS.pulls },
  { view: 'actions', title: 'Actions', short: 'Actions', icon: 'circle-play', keys: KEYS.actions },
]

function readHash(): { view: View; repo: string | null } {
  const raw = decodeURIComponent(window.location.hash.replace(/^#\/?/, ''))
  const [view, owner, name] = raw.split('/')
  const known: View = view === 'pulls' || view === 'actions' ? view : 'commits'
  return { view: known, repo: owner !== undefined && name !== undefined && owner !== '' && name !== '' ? `${owner}/${name}` : null }
}

export class App {
  readonly el: HTMLElement
  private readonly board: Board
  private readonly drawer: Drawer
  private readonly columns: { left1: SidePanel; left2: SidePanel; right3: SidePanel; right4: SidePanel }
  private readonly status = new StatusBar()
  private readonly theme = new ThemeToggle()
  private readonly viewButtons = new Map<View, HTMLButtonElement>()
  private snapshot: Snapshot
  private selected: string | null = null
  private paintQueued = false

  constructor(private readonly engine: EngineClient) {
    this.snapshot = engine.snapshot()
    const relayout = (): void => {}
    this.columns = {
      left1: new SidePanel(LEFT_1, relayout),
      left2: new SidePanel(LEFT_2, relayout),
      right3: new SidePanel(RIGHT_3, relayout),
      right4: new SidePanel(RIGHT_4, relayout),
    }
    for (const panel of Object.values(this.columns)) panel.onFold(() => this.paintColumns())

    this.board = new Board({
      onSelect: (key) => this.onSelect(key),
      onRefresh: () => this.engine.refresh(),
    })
    this.drawer = new Drawer({
      onPick: (key) => {
        this.board.select(key, true)
        if (window.innerWidth < 900) this.drawer.setOpen(false)
      },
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
      this.content.scrollTop = 0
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
        iconButton('keyboard', withKey('Keyboard shortcuts', KEYS.shortcuts), () => openShortcuts(this.commands())),
        source,
        iconButton('info', 'About ght', () => this.openAbout()),
      ),
    )

    const body = el(
      'div',
      { class: 'app-body' },
      this.columns.left1.el,
      this.columns.left2.el,
      this.board.el,
      this.columns.right3.el,
      this.columns.right4.el,
      this.drawer.el,
    )

    this.el = el('div', { class: 'app' }, head, body, this.status.el)

    const hash = readHash()
    this.board.setView(hash.view)
    this.paintViewSwitch()
    this.engine.subscribe((change) => this.onChange(change))
    this.paint()
    if (hash.repo !== null) queueMicrotask(() => this.board.select(hash.repo, true))
    window.addEventListener('keydown', (event) => this.onKey(event))
    window.addEventListener('hashchange', () => {
      const next = readHash()
      this.setView(next.view)
      if (next.repo !== null && next.repo !== this.selected) this.board.select(next.repo, true)
    })
  }

  private get content(): HTMLElement {
    return this.board.el
  }

  private onChange(change: Change): void {
    this.snapshot = this.engine.snapshot()
    if (change.type === 'status' && this.paintQueued) return
    // Many changes arrive in a burst — forty repositories answering one
    // discovery — so they are drawn once per frame, not once each.
    if (this.paintQueued) return
    this.paintQueued = true
    requestAnimationFrame(() => {
      this.paintQueued = false
      this.paint()
    })
  }

  private paint(): void {
    const snapshot = this.snapshot
    this.board.update(snapshot)
    this.drawer.update(snapshot, this.selected)
    this.status.update(snapshot)
    this.paintColumns()
    document.title = this.title()
  }

  private title(): string {
    const failing = this.snapshot.repos.filter((state) => state.branches.find((branch) => branch.name === state.repo.defaultBranch)?.commits[0]?.checks === 'failed').length
    return failing > 0 ? `ght · ${failing} failing` : 'ght'
  }

  private selectedState(): RepoState | null {
    return this.snapshot.repos.find((state) => state.repo.key === this.selected) ?? null
  }

  private paintColumns(): void {
    const state = this.selectedState()
    if (this.columns.right4.isOpen) this.columns.right4.setContent(...repositoryColumn(state))
    if (this.columns.right3.isOpen) this.columns.right3.setContent(...treeColumn(state))
    if (this.columns.left1.isOpen) this.columns.left1.setContent(...reservedColumn(1, this.snapshot))
    if (this.columns.left2.isOpen) this.columns.left2.setContent(...reservedColumn(2, this.snapshot))
  }

  private onSelect(key: string | null): void {
    this.selected = key
    this.engine.focus(key)
    this.drawer.update(this.snapshot, key)
    this.paintColumns()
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
    const view = this.board.currentView
    const hash = `#${view}${this.selected === null ? '' : `/${this.selected}`}`
    if (window.location.hash !== hash) history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`)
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
      { id: 'find', title: 'Filter the cards', group: 'Board', keys: KEYS.find, icon: 'search', run: () => this.board.focusFind() },
      { id: 'next', title: 'Next card', group: 'Board', keys: KEYS.next, icon: 'chevron-down', run: () => this.board.move(1) },
      { id: 'previous', title: 'Previous card', group: 'Board', keys: KEYS.previous, icon: 'chevron-up', run: () => this.board.move(-1) },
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
      { id: 'refresh', title: 'Refresh now', hint: 'ask GitHub about every repository', group: 'Board', keys: KEYS.refresh, icon: 'refresh-cw', run: () => this.engine.refresh() },
      { id: 'palette', title: 'Command palette', group: 'App', keys: KEYS.palette, icon: 'command', run: () => this.openPalette() },
      { id: 'shortcuts', title: 'Keyboard shortcuts', group: 'App', keys: KEYS.shortcuts, icon: 'keyboard', run: () => openShortcuts(this.commands()) },
      { id: 'theme', title: 'Theme', group: 'App', keys: KEYS.theme, icon: 'sun', state: this.theme.state, run: () => this.theme.cycle() },
      { id: 'about', title: 'About ght', group: 'App', icon: 'info', run: () => this.openAbout() },
    ]
  }

  private openPalette(): void {
    const items: PaletteItem[] = this.commands().map((command) => ({ ...command }))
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
          el('dl', { class: 'cx-kv about-kv' }, el('dt', { text: 'build' }), el('dd', { text: buildLine() }), el('dt', { text: 'data' }), el('dd', { text: status.source === 'demo' ? 'sample data, made up on real public repository names' : `GitHub, as ${status.me?.login ?? '…'} through gh` })),
          status.source === 'demo'
            ? el('p', { class: 'hint', text: 'This page cannot sign in to GitHub: the desktop app and ght serve read your repositories through the gh command line, which a web page has no way to run.' })
            : null,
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
    if (event.key === 'Escape' && this.selected !== null && !this.drawer.isOpen) {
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

/** ght's mark: two lanes of a commit graph, one branching off and coming back, on chromokit's dark plate. */
function mark(): SVGElement {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 64 64')
  svg.innerHTML =
    "<rect width='64' height='64' rx='14' fill='#17181a'/>" +
    "<path d='M22 14v36M22 24c0 8 20 6 20 16v10' fill='none' stroke='#6ba4e8' stroke-width='5' stroke-linecap='round'/>" +
    "<circle cx='22' cy='18' r='5' fill='#17181a' stroke='#ffffff' stroke-width='4'/>" +
    "<circle cx='42' cy='46' r='5' fill='#17181a' stroke='#fe7ca1' stroke-width='4'/>"
  return svg
}

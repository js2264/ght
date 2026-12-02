/**
 * The full-window Tree (SPECS §6.6): the selected repository's history across
 * the window, over the four columns and the board, opened by the button
 * beside the Tree column's heading or `g`, closed by its ✕ or Escape.
 *
 * - **A bar of controls**: the repository, a filter, and the working clone's
 *   branch, fetch, pull and push.
 * - **One row per commit**: its lanes, what points at it (the branch checked
 *   out marked, branches here, GitHub's copies where they differ, tags, pull
 *   requests), its subject, its checks, who wrote it, when, and its short SHA,
 *   which a click copies whole. Every name is a link to GitHub.
 * - **A right-click menu** on a commit or a name: copy, open on GitHub, and,
 *   with a working clone, what git can do there (SPECS §3.9).
 * - **A side**: the chosen commit, whole — its message, its files and what
 *   changed in each, its parents — and the working clone: its changes to
 *   stage and commit, an operation stopped on conflicts, its stashes,
 *   branches and tags.
 *
 * Drawn from the snapshot, by morph, so a redraw keeps the scroll, the
 * pointer's tooltip and what is being typed; the commit message and the filter
 * are fields of their own that no redraw touches. Every click is read by
 * delegation, from the snapshot as it is when the click comes.
 */

import type { Action, ActionResult, CommitDetail, Graph, GraphCommit, GraphRef, JobState, CheckCounts, RepoState, Snapshot, Working, WorkingFile } from '../../model'
import { layoutGraph, SERIES } from '../../graph'
import { el, link } from '../dom'
import { icon, iconButton, type IconName } from '../icons'
import { num } from '../marks'
import { exact, timeAgo } from '../time'
import { checksMark, pathOf } from '../board/cards'
import { closeMenu, menuOpen, openMenu, type MenuEntry } from '../ContextMenu'
import { setChildren } from '../morph'
import type { Actor } from '../confirm'
import * as dialogs from './dialogs'
import { CommitView } from './CommitView'

export interface TreeHost {
  act(action: Action): Promise<ActionResult>
  say(result: ActionResult): void
  /** Choose a repository: the board's selection follows. */
  select(key: string): void
  openSettings(): void
  refresh(key: string): void
  /** Close the window: the host keeps whether it is open. */
  close(): void
}

/** A row's height and a lane's width, in CSS pixels: the SVG and the list are drawn to the same grid. */
const ROW = 30
const LANE = 14
const PAD = 12
const NS = 'http://www.w3.org/2000/svg'

const short = (sha: string): string => sha.slice(0, 7)

/** The nodes given, less the ones a condition left out. */
const nodes = (...items: Array<Node | null>): Node[] => items.filter((item): item is Node => item !== null)

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
  return node
}

const lx = (lane: number): number => PAD + lane * LANE
const ly = (row: number): number => row * ROW + ROW / 2
const series = (color: number): string => `var(--cx-series-${(color % SERIES) + 1})`

/** The lanes, as one SVG the height of the list; the commit checked out drawn as a ring around its dot. */
function lanes(commits: GraphCommit[], head: string | null): { node: SVGSVGElement; width: number } {
  const layout = layoutGraph(commits)
  const width = PAD * 2 + Math.max(0, layout.width - 1) * LANE
  const height = commits.length * ROW
  const node = svg('svg', { class: 'tree-lanes', width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true', 'data-morph': `lanes:${commits.length}:${commits[0]?.sha ?? ''}` })
  const lines = svg('g', { class: 'graph-lines' })
  const dots = svg('g', { class: 'graph-dots' })
  for (const [index, line] of layout.rows.entries()) {
    for (const segment of line.segments) {
      const [x1, y1, x2, y2] = [lx(segment.from), ly(index), lx(segment.to), ly(index + 1)]
      const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${y1 + ROW * 0.55} ${x2} ${y2 - ROW * 0.55} ${x2} ${y2}`
      lines.appendChild(svg('path', { d, stroke: series(segment.color) }))
    }
    const merge = line.commit.parents.length > 1
    if (line.commit.sha === head) dots.appendChild(svg('circle', { cx: lx(line.lane), cy: ly(index), r: 8, fill: 'none', stroke: 'var(--cx-text)', 'stroke-width': 1.5, class: 'is-head' }))
    dots.appendChild(svg('circle', { cx: lx(line.lane), cy: ly(index), r: merge ? 3.5 : 4.5, fill: merge ? 'var(--cx-bg-raised)' : series(line.color), stroke: series(line.color), class: merge ? 'is-merge' : '' }))
  }
  node.append(lines, dots)
  return { node, width }
}

/** The checks the engine read for the commits on the cards, by sha. */
function checksBySha(state: RepoState): Map<string, { state: JobState; counts: CheckCounts | null }> {
  const checks = new Map<string, { state: JobState; counts: CheckCounts | null }>()
  for (const branch of state.branches) for (const commit of branch.commits) if (commit.checks !== 'never') checks.set(commit.sha, { state: commit.checks, counts: commit.counts })
  return checks
}

/** The order names stand in: the branch checked out, other branches here, GitHub's copies, pull requests, tags. */
function rank(ref: GraphRef, working: Working | null, defaultBranch: string): number {
  if (ref.kind === 'branch') return ref.name === working?.branch ? 0 : ref.name === defaultBranch ? 1 : 2
  return ref.kind === 'remote' ? 3 : ref.kind === 'pull' ? 4 : 5
}

/** A name that points at a commit, linked where GitHub has it; its kind and name are read by the right-click menu. */
function refChip(ref: GraphRef, state: RepoState, working: Working | null): HTMLElement {
  const repo = state.repo
  const data = { 'data-ref-kind': ref.kind, 'data-ref-name': ref.name }
  if (ref.kind === 'pull') {
    const pull = state.pulls.find((each) => String(each.number) === ref.name)
    return link(`${repo.url}/pull/${ref.name}`, { class: 'tree-ref is-pull', title: pull === undefined ? `Pull request #${ref.name}` : `#${ref.name} ${pull.title}`, attrs: data }, icon('git-pull-request', { size: 11 }), `#${ref.name}`)
  }
  if (ref.kind === 'tag') return link(`${repo.url}/releases/tag/${pathOf(ref.name)}`, { class: 'tree-ref is-tag', title: `Tag ${ref.name}`, attrs: data }, icon('tag', { size: 11 }), ref.name)
  if (ref.kind === 'remote') return link(`${repo.url}/tree/${pathOf(ref.name)}`, { class: 'tree-ref is-remote', title: `${ref.name} on GitHub, as the clone last fetched it`, attrs: data }, icon('cloud', { size: 11 }), ref.name)
  const current = working !== null && working.branch === ref.name
  const onGitHub = working === null || working.remote.includes(ref.name)
  const classes = `tree-ref is-branch${ref.name === repo.defaultBranch ? ' is-default' : ''}${current ? ' is-current' : ''}`
  const words = current ? `${ref.name}, checked out in the working clone` : working === null ? `${repo.key} at ${ref.name}, on GitHub` : `${ref.name}, a branch of the working clone`
  const body = [icon(current ? 'circle-dot' : 'git-branch', { size: 11 }), ref.name]
  return onGitHub ? link(`${repo.url}/tree/${pathOf(ref.name)}`, { class: classes, title: `${words}: open it on GitHub`, attrs: data }, ...body) : el('span', { class: `${classes} is-local`, title: `${words}, not on GitHub yet`, attrs: { ...data, tabindex: '0' } }, ...body)
}

/** One commit, one row. */
function row(commit: GraphCommit, state: RepoState, working: Working | null, checks: Map<string, { state: JobState; counts: CheckCounts | null }>, selected: string | null, filter: string): HTMLElement {
  const refs = [...commit.refs].sort((a, b) => rank(a, working, state.repo.defaultBranch) - rank(b, working, state.repo.defaultBranch))
  const known = checks.get(commit.sha)
  const head = working !== null && working.head === commit.sha
  const matches = filter === '' || [commit.subject, commit.author, commit.sha, ...commit.refs.map((ref) => ref.name)].some((text) => text.toLowerCase().includes(filter))
  return el(
    'li',
    {
      class: `tree-row${commit.parents.length > 1 ? ' is-merge' : ''}${head ? ' is-head' : ''}${commit.sha === selected ? ' is-selected' : ''}${matches ? '' : ' is-faded'}`,
      attrs: { 'data-key': commit.sha, 'data-sha': commit.sha, role: 'row', 'aria-selected': String(commit.sha === selected) },
    },
    el(
      'span',
      { class: 'tree-refs', attrs: { role: 'cell' } },
      head && working?.branch === null ? el('span', { class: 'tree-ref is-head', title: 'Checked out in the working clone, on no branch' }, icon('circle-dot', { size: 11 }), 'HEAD') : null,
      ...refs.map((ref) => refChip(ref, state, working)),
    ),
    link(`${state.repo.url}/commit/${commit.sha}`, { class: 'tree-subject', text: commit.subject, title: `${commit.subject} — open it on GitHub`, attrs: { role: 'cell' } }),
    el('span', { class: 'tree-checks', attrs: { role: 'cell' } }, known === undefined ? null : checksMark(known.state, known.counts, state.repo.key, commit.sha)),
    el('span', { class: 'tree-author', text: commit.author, title: commit.author, attrs: { role: 'cell' } }),
    el('span', { class: 'tree-when', attrs: { role: 'cell' }, title: exact(commit.date) }, timeAgo(commit.date)),
    el('button', { class: 'tree-sha', type: 'button', text: short(commit.sha), title: 'Copy the full SHA', attrs: { 'data-copy': commit.sha, 'data-copy-what': 'the full SHA', role: 'cell' } }),
  )
}

/** A file of the working clone, with what can be done to it from where it stands. */
function fileRow(file: WorkingFile, side: 'staged' | 'changed' | 'conflicted'): HTMLElement {
  const state = side === 'staged' ? file.staged : file.unstaged
  const marks: Record<string, { icon: IconName; word: string }> = {
    added: { icon: 'file-plus', word: 'added' },
    untracked: { icon: 'file-question-mark', word: 'new' },
    deleted: { icon: 'file-minus', word: 'deleted' },
    renamed: { icon: 'file-diff', word: 'renamed' },
    copied: { icon: 'file-diff', word: 'copied' },
    typechange: { icon: 'file-diff', word: 'type changed' },
    modified: { icon: 'file-diff', word: 'modified' },
  }
  const mark = side === 'conflicted' ? { icon: 'triangle-exclamation-point' as IconName, word: 'conflict' } : (marks[state ?? 'modified'] ?? { icon: 'file-diff' as IconName, word: 'changed' })
  const slash = file.path.lastIndexOf('/')
  const paths = JSON.stringify([file.path])
  const button = (op: string, name: IconName, title: string, extra: Record<string, string> = {}): HTMLElement => el('button', { class: 'btn btn-icon btn-tiny', type: 'button', title, attrs: { 'aria-label': title, 'data-git': op, 'data-paths': paths, ...extra } }, icon(name, { size: 13 }))
  return el(
    'li',
    { class: `clone-file is-${side}`, attrs: { 'data-key': `${side}:${file.path}` } },
    el('span', { class: 'clone-file-mark', title: mark.word }, icon(mark.icon, { size: 13 })),
    el('span', { class: 'clone-file-path', title: file.from === null ? file.path : `${file.from} → ${file.path}` }, slash < 0 ? null : el('span', { class: 'clone-file-dir', text: file.path.slice(0, slash + 1) }), file.path.slice(slash + 1)),
    el('span', { class: 'clone-file-word', text: mark.word }),
    el(
      'span',
      { class: 'clone-file-acts' },
      ...(side === 'conflicted'
        ? [button('resolve', 'arrow-up', 'Take this branch’s side of the file, and stage it', { 'data-side': 'ours' }), button('resolve', 'arrow-down', 'Take the other side of the file, and stage it', { 'data-side': 'theirs' }), button('stage', 'check', 'Resolved by hand: stage it')]
        : side === 'staged'
          ? [button('unstage', 'minus', 'Unstage')]
          : [button('discard', 'undo-2', 'Discard the changes'), button('stage', 'plus', 'Stage')]),
    ),
  )
}

/** Copy a text: the clipboard where the page may use it, a selection copied where not. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const field = el('textarea', { class: 'visually-hidden', value: text, attrs: { 'aria-hidden': 'true' } })
    document.body.appendChild(field)
    field.select()
    let done = false
    try {
      done = document.execCommand('copy')
    } catch {
      done = false
    }
    field.remove()
    return done
  }
}

export class TreeWindow {
  readonly el: HTMLElement
  private snapshot: Snapshot | null = null
  private key: string | null = null
  private selected: string | null = null
  private filter = ''
  /** What GitHub said of each commit chosen, by `repo@sha`: the detail, a refusal, or a read under way. */
  private readonly details = new Map<string, CommitDetail | string | 'loading'>()
  private drawn: unknown[] = []
  /** The history, or a commit of it inspected: its files and their diffs (SPECS §6.7). */
  private mode: 'history' | 'commit' = 'history'
  private readonly commitView: CommitView
  private readonly head: HTMLElement
  private readonly controls: HTMLElement
  private readonly filterInput: HTMLInputElement
  private readonly matches: HTMLElement
  private readonly history: HTMLElement
  private readonly detail: HTMLElement
  private readonly cloneTop: HTMLElement
  private readonly cloneBottom: HTMLElement
  private readonly commitBox: HTMLElement
  private readonly message: HTMLTextAreaElement
  private readonly commitButton: HTMLButtonElement
  private readonly actor: Actor

  constructor(private readonly host: TreeHost) {
    this.actor = { act: (action) => host.act(action), say: (result) => host.say(result) }
    this.head = el('div', { class: 'tree-bar-title' })
    this.controls = el('div', { class: 'tree-bar-controls' })
    this.filterInput = el('input', { class: 'tree-filter-input', type: 'search', placeholder: 'Filter the commits', title: 'By subject, author, SHA or branch', attrs: { 'aria-label': 'Filter the commits by subject, author, SHA or branch', spellcheck: 'false' } })
    this.matches = el('span', { class: 'tree-filter-count', attrs: { 'aria-live': 'polite' } })
    this.filterInput.addEventListener('input', () => {
      this.filter = this.filterInput.value.trim().toLowerCase()
      this.draw(true)
    })
    const close = iconButton('x', 'Close the full window (Esc)', () => host.close(), { class: 'btn btn-icon tree-close' })
    const bar = el('header', { class: 'tree-bar' }, this.head, el('label', { class: 'tree-filter' }, icon('list-filter', { size: 14 }), this.filterInput, this.matches), this.controls, close)
    this.history = el('div', { class: 'tree-history', attrs: { tabindex: '0', role: 'grid', 'aria-label': 'Commits' } })
    this.detail = el('section', { class: 'tree-detail', attrs: { 'aria-label': 'The commit chosen' } })
    this.cloneTop = el('div', { class: 'clone-top' })
    this.cloneBottom = el('div', { class: 'clone-bottom' })
    this.message = el('textarea', { class: 'cx-textarea clone-message', attrs: { rows: '3', placeholder: 'The commit’s message: a subject line, then a blank line and more if needed', 'aria-label': 'Commit message', spellcheck: 'true' } })
    this.commitButton = el('button', { class: 'btn btn-primary clone-commit', type: 'button', text: 'commit', attrs: { 'data-git': 'commit' } })
    this.message.addEventListener('input', () => this.drawCommitBox())
    this.message.addEventListener('keydown', (event) => {
      // ⌘↩ commits, as in a code review box.
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        this.commitButton.click()
      }
    })
    this.commitBox = el('div', { class: 'clone-commit-box' }, this.message, el('div', { class: 'clone-commit-row' }, el('span', { class: 'hint clone-commit-hint' }), this.commitButton))
    const side = el('aside', { class: 'tree-side' }, this.detail, el('section', { class: 'tree-clone', attrs: { 'aria-label': 'The working clone' } }, this.cloneTop, this.commitBox, this.cloneBottom))
    this.commitView = new CommitView({
      act: (action) => host.act(action),
      copy: (text, what) => void this.copy(text, what),
      back: () => this.back(),
      step: (delta) => {
        this.move(delta)
        this.draw(true)
      },
    })
    this.el = el('section', { class: 'tree-window', attrs: { role: 'dialog', 'aria-label': 'Tree, in the full window', hidden: '' } }, bar, el('div', { class: 'tree-main' }, this.history, side, this.commitView.el))
    this.el.addEventListener('click', (event) => this.onClick(event))
    this.el.addEventListener('contextmenu', (event) => this.onMenu(event))
    this.history.addEventListener('dblclick', (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('.tree-row')
      if (row !== null && (event.target as HTMLElement).closest('a, button') === null) this.inspect(row.dataset['sha'] ?? null)
    })
    this.el.addEventListener('change', (event) => this.onChange(event))
    this.history.addEventListener('keydown', (event) => this.onHistoryKey(event))
  }

  get isOpen(): boolean {
    return !this.el.hasAttribute('hidden')
  }

  open(snapshot: Snapshot, key: string | null): void {
    this.el.removeAttribute('hidden')
    this.update(snapshot, key)
    if (key !== null) this.host.refresh(key)
    requestAnimationFrame(() => this.history.focus({ preventScroll: true }))
  }

  close(): void {
    closeMenu()
    if (this.mode === 'commit') this.back()
    this.el.setAttribute('hidden', '')
  }

  /** Inspect a commit: every file it changed, and the diff of one (SPECS §6.7), in place of the history. */
  inspect(sha: string | null = this.selected, path: string | null = null): void {
    if (sha === null) return
    this.choose(sha, true)
    this.mode = 'commit'
    this.el.classList.add('is-inspecting')
    this.commitView.open(path)
    this.draw(true)
  }

  /** Back from a commit to the history, on the same commit. */
  back(): void {
    this.mode = 'history'
    this.el.classList.remove('is-inspecting')
    this.draw(true)
    const node = this.selected === null ? null : this.history.querySelector<HTMLElement>(`.tree-row[data-sha="${this.selected}"]`)
    node?.scrollIntoView?.({ block: 'nearest' })
    this.history.focus({ preventScroll: true })
  }

  /** A key for the window: true when it took it, so the board behind does not. */
  takeKey(event: KeyboardEvent): boolean {
    if (!this.isOpen || menuOpen()) return false
    const key = event.key
    if (this.mode === 'commit') {
      if (key === 'Escape') this.back()
      else if (key === 'j' || key === 'k') this.commitView.moveFile(key === 'j' ? 1 : -1)
      else if (key === ']' || key === '[') this.commitView.moveHunk(key === ']' ? 1 : -1)
      else if (key === 'u' || key === 's') this.commitView.setLayout(key === 's' ? 'split' : 'unified')
      else if (key === 'w') this.commitView.toggle('whitespace')
      else if (key === '/') this.commitView.focusFilter()
      else return false
      return true
    }
    if (key === 'j' || key === 'k') this.move(key === 'j' ? 1 : -1)
    else if (key === '/') this.focusFilter()
    // Enter on the history, not on a button of it, which Enter presses.
    else if (key === 'Enter' && (document.activeElement === this.history || document.activeElement === document.body)) this.inspect()
    else return false
    return true
  }

  /** The window as the snapshot has it now; drawn only when what it shows moved. */
  update(snapshot: Snapshot, key: string | null): void {
    this.snapshot = snapshot
    if (key !== this.key) {
      this.key = key
      this.selected = null
    }
    if (this.isOpen) this.draw(false)
  }

  /** Move the chosen commit up or down the list. */
  move(delta: number): void {
    const commits = this.commits()
    if (commits.length === 0) return
    const at = commits.findIndex((commit) => commit.sha === this.selected)
    const next = commits[Math.max(0, Math.min(commits.length - 1, at < 0 ? 0 : at + delta))]
    if (next !== undefined) this.choose(next.sha, true)
  }

  focusFilter(): void {
    this.filterInput.focus()
    this.filterInput.select()
  }

  // ---- what is drawn --------------------------------------------------------------

  private state(): RepoState | undefined {
    return this.key === null ? undefined : this.snapshot?.repos.find((each) => each.repo.key === this.key)
  }

  private working(): Working | null {
    const working = this.snapshot?.working ?? null
    return working !== null && working.key === this.key ? working : null
  }

  private graph(): Graph | null {
    const graph = this.snapshot?.graph ?? null
    return graph !== null && graph.key === this.key ? graph : null
  }

  /** The history drawn: the working clone's when it is read, else the history-only clone's (SPECS §3.6). */
  private commits(): GraphCommit[] {
    const working = this.working()
    if (working !== null && (working.state === 'ready' || working.state === 'busy') && working.commits.length > 0) return working.commits
    return this.graph()?.commits ?? []
  }

  private draw(force: boolean): void {
    const snapshot = this.snapshot
    if (snapshot === null) return
    const state = this.state()
    const working = this.working()
    const graph = this.graph()
    const inputs = [state, working, graph, snapshot.layout, snapshot.status.clones, this.selected, this.filter, this.details.size, snapshot.repos.length, this.mode]
    if (!force && inputs.every((input, index) => input === this.drawn[index])) return
    this.drawn = inputs
    this.drawHead(snapshot, state, working, graph)
    this.drawControls(snapshot, state, working)
    this.drawHistory(state, working, graph)
    this.drawDetail(state, working)
    this.drawClone(snapshot, state, working)
    if (this.mode === 'commit') {
      const commit = this.commits().find((each) => each.sha === this.selected)
      if (state === undefined || commit === undefined) this.back()
      else this.commitView.show(state, commit, this.details.get(`${state.repo.key}@${commit.sha}`))
    }
  }

  private drawHead(snapshot: Snapshot, state: RepoState | undefined, working: Working | null, graph: Graph | null): void {
    const repos = [...snapshot.repos].sort((a, b) => a.repo.key.localeCompare(b.repo.key))
    const picker = el('select', { class: 'cx-select tree-repo', attrs: { 'aria-label': 'Repository', 'data-repo-pick': '', 'data-morph': 'repo-pick' } }, this.key === null ? el('option', { value: '', text: 'Choose a repository…' }) : null)
    for (const each of repos) {
      const option = el('option', { value: each.repo.key, text: `${each.repo.key}${snapshot.status.clones.repos.includes(each.repo.key) ? '  · working clone' : ''}` })
      option.selected = each.repo.key === this.key
      picker.appendChild(option)
    }
    const commits = this.commits()
    const branches = new Set(commits.flatMap((commit) => commit.refs.filter((ref) => ref.kind === 'branch').map((ref) => ref.name))).size
    const tags = commits.reduce((sum, commit) => sum + commit.refs.filter((ref) => ref.kind === 'tag').length, 0)
    const source = working !== null && working.commits.length > 0 ? 'the working clone' : graph !== null ? 'GitHub, as last fetched' : ''
    setChildren(
      this.head,
      el('span', { class: 'tree-bar-mark' }, icon('git-graph', { size: 16 }), el('span', { class: 'tree-bar-name', text: 'Tree' })),
      picker,
      state === undefined ? el('span') : link(state.repo.url, { class: 'btn btn-icon', title: `${state.repo.key} on GitHub`, attrs: { 'aria-label': `${state.repo.key} on GitHub` } }, icon('external-link', { size: 14 })),
      commits.length === 0 ? el('span') : el('span', { class: 'tree-bar-count', title: `Read from ${source}`, text: `${num(commits.length)} commits · ${branches} branch${branches === 1 ? '' : 'es'}${tags > 0 ? ` · ${tags} tag${tags === 1 ? '' : 's'}` : ''}` }),
    )
  }

  private drawControls(snapshot: Snapshot, state: RepoState | undefined, working: Working | null): void {
    if (state === undefined || working === null) {
      setChildren(this.controls)
      return
    }
    if (working.state === 'unavailable') {
      setChildren(
        this.controls,
        el('span', { class: 'tree-bar-note', title: working.message }, icon('folder', { size: 13 }), snapshot.status.clones.able ? 'No folder for working clones' : 'No working clones here'),
        snapshot.status.clones.able && snapshot.status.clones.folder === null ? el('button', { class: 'btn btn-small', type: 'button', text: 'choose a folder', attrs: { 'data-open-settings': '' } }) : el('span'),
      )
      return
    }
    if (working.state === 'absent' || working.state === 'failed') {
      setChildren(this.controls, el('button', { class: 'btn btn-small btn-primary', type: 'button', title: working.message, attrs: { 'data-git': 'clone' } }, icon('download', { size: 13 }), 'make a working clone'))
      return
    }
    if (working.state === 'cloning') {
      const progress = working.progress
      setChildren(this.controls, el('span', { class: 'tree-bar-note' }, icon('loader-circle', { size: 13, class: 'graph-spin' }), progress === null ? 'cloning…' : `cloning, ${Math.round(progress * 100)}%`))
      return
    }
    const busy = working.state === 'busy'
    const branch = el('select', { class: 'cx-select tree-branch', attrs: { 'aria-label': 'The branch checked out: choose another to switch to it', 'data-branch-switch': '', 'data-morph': 'branch-switch', ...(busy || working.operation !== null ? { disabled: '' } : {}) } })
    if (working.branch === null) branch.appendChild(el('option', { value: '', text: `${short(working.head ?? '')} (no branch)` }))
    for (const each of working.branches) {
      const option = el('option', { value: each.name, text: each.name })
      option.selected = each.name === working.branch
      branch.appendChild(option)
    }
    const remoteOnly = working.remote.filter((name) => !working.branches.some((each) => each.name === name))
    if (remoteOnly.length > 0) branch.appendChild(el('optgroup', { attrs: { label: 'on GitHub only' } }, ...remoteOnly.map((name) => el('option', { value: name, text: name }))))
    const upstream = working.upstream
    const disabled = (why: string | null): Record<string, string> => (busy ? { disabled: '' } : why === null ? {} : { disabled: '', title: why })
    setChildren(
      this.controls,
      busy ? el('span', { class: 'tree-bar-note is-busy' }, icon('loader-circle', { size: 13, class: 'graph-spin' }), working.message) : el('span'),
      el('span', { class: 'tree-bar-branch' }, icon('git-branch', { size: 13 }), branch),
      upstream === null ? el('span', { class: 'tree-bar-sync', title: 'This branch follows nothing on GitHub: push it to make it' }, icon('cloud', { size: 12 }), 'not on GitHub') : el('span', { class: 'tree-bar-sync', title: `${upstream.ahead} commit${upstream.ahead === 1 ? '' : 's'} to push, ${upstream.behind} to pull, against ${upstream.name}` }, `↑${upstream.ahead} ↓${upstream.behind}`),
      el('button', { class: 'btn btn-small', type: 'button', title: 'Fetch: what GitHub has now, without changing a branch here', attrs: { 'data-git': 'fetch', ...disabled(null) } }, icon('refresh-cw', { size: 13 }), 'fetch'),
      el('button', { class: 'btn btn-small', type: 'button', title: upstream === null ? 'Nothing to pull: the branch is not on GitHub' : `Pull ${upstream.name}: fast-forward only`, attrs: { 'data-git': 'pull', ...disabled(upstream === null ? 'The branch follows nothing on GitHub' : working.operation !== null ? 'Finish or abort the operation first' : null) } }, icon('arrow-down', { size: 13 }), 'pull'),
      el('button', { class: 'btn btn-small', type: 'button', title: 'Push this branch to GitHub: confirmed first, never forced', attrs: { 'data-git': 'push', ...disabled(working.branch === null ? 'No branch is checked out' : working.operation !== null ? 'Finish or abort the operation first' : null) } }, icon('upload', { size: 13 }), 'push'),
    )
  }

  private drawHistory(state: RepoState | undefined, working: Working | null, graph: Graph | null): void {
    if (state === undefined) {
      setChildren(this.history, el('div', { class: 'tree-empty' }, icon('git-graph', { size: 26, class: 'muted' }), el('p', { text: 'Choose a repository above, or select a card on the board.' })))
      this.matches.textContent = ''
      return
    }
    const commits = this.commits()
    if (commits.length === 0) {
      const busy = graph === null || graph.state === 'cloning' || graph.state === 'fetching'
      setChildren(this.history, el('div', { class: 'tree-empty' }, icon(busy ? 'loader-circle' : 'git-graph', { size: 22, class: busy ? 'graph-spin' : 'muted' }), el('p', { text: graph?.message || (busy ? 'Reading the history…' : 'No history to draw.') })))
      this.matches.textContent = ''
      return
    }
    if (this.selected === null || !commits.some((commit) => commit.sha === this.selected)) this.choose(working?.head !== null && working?.head !== undefined && commits.some((commit) => commit.sha === working.head) ? working.head : (commits[0]?.sha ?? null), false)
    const checks = checksBySha(state)
    const { node, width } = lanes(commits, working?.head ?? null)
    const filtered = this.filter === '' ? -1 : commits.filter((commit) => [commit.subject, commit.author, commit.sha, ...commit.refs.map((ref) => ref.name)].some((text) => text.toLowerCase().includes(this.filter))).length
    this.matches.textContent = filtered < 0 ? '' : `${filtered} of ${commits.length}`
    const truncated = working !== null && working.commits.length > 0 ? working.truncated : (graph?.truncated ?? false)
    // On the scroller, so the column heads line up with the rows under them.
    this.history.style.setProperty('--tree-lanes', `${width}px`)
    this.history.style.setProperty('--tree-row', `${ROW}px`)
    setChildren(
      this.history,
      el(
        'div',
        { class: 'tree-columns', attrs: { role: 'row', 'data-morph': 'columns' } },
        el('span', { text: 'graph', attrs: { role: 'columnheader' } }),
        el('span', { text: 'commit', attrs: { role: 'columnheader' } }),
        el('span', { text: 'checks', attrs: { role: 'columnheader' } }),
        el('span', { text: 'author', attrs: { role: 'columnheader' } }),
        el('span', { text: 'when', attrs: { role: 'columnheader' } }),
        el('span', { text: 'sha', attrs: { role: 'columnheader' } }),
      ),
      el('div', { class: 'tree-graph', attrs: { 'data-morph': `graph:${state.repo.key}` } }, node, el('ol', { class: 'tree-rows', attrs: { role: 'rowgroup' } }, ...commits.map((commit) => row(commit, state, working, checks, this.selected, this.filter)))),
      truncated ? el('p', { class: 'hint tree-more', attrs: { 'data-morph': 'more' } }, `The newest ${num(commits.length)}. The rest is on `, link(`${state.repo.url}/commits/${pathOf(state.repo.defaultBranch)}`, { text: 'GitHub' }), '.') : el('span', { attrs: { 'data-morph': 'more' } }),
    )
  }

  private drawDetail(state: RepoState | undefined, working: Working | null): void {
    const commit = this.commits().find((each) => each.sha === this.selected)
    if (state === undefined || commit === undefined) {
      setChildren(this.detail, el('p', { class: 'hint tree-detail-empty', text: 'Choose a commit to read it whole: its message, its files, its parents.' }))
      return
    }
    const known = this.details.get(`${state.repo.key}@${commit.sha}`)
    const detail = typeof known === 'object' ? known : null
    const lines = (detail?.message ?? commit.subject).split('\n')
    const body = lines.slice(1).join('\n').trim()
    const total = detail === null ? 0 : Math.max(1, ...detail.files.map((file) => file.additions + file.deletions))
    setChildren(
      this.detail,
      ...nodes(
      el('h3', { class: 'tree-detail-subject', text: lines[0] ?? commit.subject }),
      el(
        'div',
        { class: 'tree-detail-refs' },
        ...commit.refs.map((ref) => refChip(ref, state, working)),
      ),
      el(
        'dl',
        { class: 'cx-kv tree-detail-kv' },
        el('dt', { text: 'sha' }),
        el('dd', {}, el('button', { class: 'tree-sha is-whole', type: 'button', text: commit.sha, title: 'Copy the full SHA', attrs: { 'data-copy': commit.sha, 'data-copy-what': 'the full SHA' } })),
        el('dt', { text: 'author' }),
        el('dd', {}, detail?.author.url === null || detail?.author.url === undefined ? commit.author : link(detail.author.url, { text: detail.author.login ?? commit.author, title: `${detail.author.name} on GitHub` })),
        el('dt', { text: 'written' }),
        el('dd', { title: exact(detail?.authoredAt || commit.date) }, timeAgo(detail?.authoredAt || commit.date)),
        detail !== null && detail.committedAt !== '' && detail.committedAt !== detail.authoredAt ? el('dt', { text: 'committed' }) : null,
        detail !== null && detail.committedAt !== '' && detail.committedAt !== detail.authoredAt ? el('dd', { title: exact(detail.committedAt) }, timeAgo(detail.committedAt)) : null,
        el('dt', { text: commit.parents.length === 1 ? 'parent' : 'parents' }),
        el('dd', { class: 'tree-detail-parents' }, ...(commit.parents.length === 0 ? ['none: the first commit'] : commit.parents.map((parent) => el('button', { class: 'tree-sha', type: 'button', text: short(parent), title: 'Go to this parent', attrs: { 'data-select-sha': parent } })))),
      ),
      body === '' ? null : el('pre', { class: 'tree-detail-body', text: body }),
      known === 'loading' ? el('p', { class: 'hint' }, icon('loader-circle', { size: 12, class: 'graph-spin' }), ' Asking GitHub for its files…') : typeof known === 'string' ? el('p', { class: 'hint is-problem', text: known }) : null,
      detail === null
        ? null
        : el(
            'div',
            { class: 'tree-files' },
            el('p', { class: 'tree-files-head' }, `${detail.files.length}${detail.more ? '+' : ''} file${detail.files.length === 1 ? '' : 's'} `, el('span', { class: 'is-add', text: `+${num(detail.additions)}` }), ' ', el('span', { class: 'is-del', text: `−${num(detail.deletions)}` })),
            el(
              'ul',
              { class: 'tree-file-list' },
              ...detail.files.map((file) =>
                el(
                  'li',
                  { class: 'tree-file' },
                  el('button', { class: 'tree-file-path', type: 'button', text: file.path, title: `${file.from === null ? file.path : `${file.from} → ${file.path}`}: its diff`, attrs: { 'data-inspect-path': file.path } }),
                  el('span', { class: 'tree-file-bar', title: `+${file.additions} −${file.deletions}` }, el('span', { class: 'is-add', attrs: { style: `width: ${Math.round((file.additions / total) * 100)}%` } }), el('span', { class: 'is-del', attrs: { style: `width: ${Math.round((file.deletions / total) * 100)}%` } })),
                  el('span', { class: 'tree-file-count', text: file.status === 'renamed' ? 'renamed' : file.status === 'added' ? 'new' : file.status === 'removed' ? 'deleted' : `+${file.additions} −${file.deletions}` }),
                ),
              ),
            ),
          ),
      el(
        'p',
        { class: 'tree-detail-links' },
        el('button', { class: 'btn btn-small btn-primary', type: 'button', title: 'Every file it changed, and each one’s diff (Enter)', attrs: { 'data-inspect': '' } }, icon('file-diff', { size: 12 }), 'browse the changes'),
        link(`${state.repo.url}/commit/${commit.sha}`, { class: 'btn btn-small' }, icon('external-link', { size: 12 }), 'on GitHub'),
        link(`${state.repo.url}/tree/${commit.sha}`, { class: 'btn btn-small' }, icon('folder', { size: 12 }), 'its files'),
        link(`${state.repo.url}/compare/${pathOf(state.repo.defaultBranch)}...${commit.sha}`, { class: 'btn btn-small' }, icon('git-compare', { size: 12 }), `against ${state.repo.defaultBranch}`),
      ),
      ),
    )
  }

  private drawCommitBox(working: Working | null = this.working()): void {
    const staged = working?.files.filter((file) => file.staged !== null).length ?? 0
    const conflicted = working?.files.some((file) => file.conflicted) ?? false
    const why = working === null || working.state !== 'ready' ? 'The working clone is busy' : conflicted ? 'Resolve the conflicts first' : staged === 0 ? 'Stage the files to commit first' : this.message.value.trim() === '' ? 'Write a message first' : null
    this.commitButton.textContent = working?.branch === null || working === null ? 'commit' : `commit to ${working.branch}`
    if (why === null) {
      this.commitButton.removeAttribute('disabled')
      this.commitButton.removeAttribute('title')
    } else {
      this.commitButton.setAttribute('disabled', '')
      this.commitButton.title = why
    }
    const hint = this.commitBox.querySelector('.clone-commit-hint')
    if (hint !== null) hint.textContent = staged === 0 ? 'Nothing staged' : `${staged} file${staged === 1 ? '' : 's'} staged · ⌘↩`
  }

  private drawClone(snapshot: Snapshot, state: RepoState | undefined, working: Working | null): void {
    const ready = working !== null && (working.state === 'ready' || working.state === 'busy')
    this.commitBox.hidden = !ready
    if (state === undefined || working === null) {
      setChildren(this.cloneTop)
      setChildren(this.cloneBottom)
      return
    }
    if (!ready) {
      const words =
        working.state === 'unavailable'
          ? [el('p', { class: 'hint', text: working.message }), snapshot.status.clones.able && snapshot.status.clones.folder === null ? el('button', { class: 'btn btn-small', type: 'button', text: 'choose a folder in Settings', attrs: { 'data-open-settings': '' } }) : null]
          : working.state === 'cloning'
            ? [el('p', { class: 'hint', text: working.message }), el('div', { class: `cx-progress${working.progress === null ? ' cx-progress--indeterminate' : ''}`, attrs: { role: 'progressbar', 'aria-label': 'Cloning' } }, el('div', { class: 'cx-progress__fill', attrs: working.progress === null ? {} : { style: `width: ${Math.max(4, Math.round(working.progress * 100))}%` } }))]
            : [
                el('p', { class: working.state === 'failed' ? 'hint is-problem' : 'hint', text: working.message }),
                el('p', { class: 'hint', text: 'A working clone is an ordinary clone, every file there, in the folder chosen in Settings: there ght switches and makes branches, merges, cherry-picks, stages and commits, and pushes once you confirm.' }),
                el('button', { class: 'btn btn-small btn-primary', type: 'button', attrs: { 'data-git': 'clone' } }, icon('download', { size: 13 }), 'make a working clone'),
              ]
      setChildren(this.cloneTop, el('h3', { class: 'tree-side-head' }, icon('folder', { size: 13 }), ' working clone'), ...nodes(...words))
      setChildren(this.cloneBottom)
      return
    }
    const conflicted = working.files.filter((file) => file.conflicted)
    const staged = working.files.filter((file) => !file.conflicted && file.staged !== null)
    const changed = working.files.filter((file) => !file.conflicted && file.unstaged !== null)
    const all = (files: WorkingFile[]): string => JSON.stringify(files.map((file) => file.path))
    const operation = working.operation
    setChildren(
      this.cloneTop,
      el('h3', { class: 'tree-side-head' }, icon('folder', { size: 13 }), ' working clone'),
      el('button', { class: 'clone-path', type: 'button', text: working.path, title: 'Copy the path', attrs: { 'data-copy': working.path, 'data-copy-what': 'the path' } }),
      operation === null
        ? el('span', { attrs: { 'data-morph': 'operation' } })
        : el(
            'div',
            { class: 'clone-operation', attrs: { role: 'status', 'data-morph': 'operation' } },
            el('p', {}, icon('triangle-exclamation-point', { size: 13 }), ' ', el('strong', { text: operation.kind === 'cherry-pick' ? 'Cherry-picking' : operation.kind === 'revert' ? 'Reverting' : operation.kind === 'merge' ? 'Merging' : 'Rebasing' }), ` ${operation.what}`, conflicted.length > 0 ? `: ${conflicted.length} file${conflicted.length === 1 ? '' : 's'} in conflict. Resolve ${conflicted.length === 1 ? 'it' : 'them'} — in an editor, or by taking a side below — then continue.` : ': every conflict is resolved. Continue to finish it.'),
            el('div', { class: 'clone-operation-acts' }, el('button', { class: 'btn btn-small', type: 'button', text: 'abort', attrs: { 'data-git': 'abort' } }), el('button', { class: 'btn btn-small btn-primary', type: 'button', text: 'continue', attrs: { 'data-git': 'continue', ...(conflicted.length > 0 ? { disabled: '', title: 'Resolve the conflicts first' } : {}) } })),
          ),
      conflicted.length === 0 ? el('span', { attrs: { 'data-morph': 'conflicts' } }) : el('div', { class: 'clone-group', attrs: { 'data-morph': 'conflicts' } }, el('h4', { class: 'clone-group-head' }, `in conflict · ${conflicted.length}`), el('ul', { class: 'clone-files' }, ...conflicted.map((file) => fileRow(file, 'conflicted')))),
      el(
        'div',
        { class: 'clone-group', attrs: { 'data-morph': 'staged' } },
        el('h4', { class: 'clone-group-head' }, `staged · ${staged.length}`, staged.length === 0 ? null : el('button', { class: 'btn btn-tiny btn-quiet', type: 'button', text: 'unstage all', attrs: { 'data-git': 'unstage', 'data-paths': all(staged) } })),
        staged.length === 0 ? el('p', { class: 'hint clone-none', text: 'Nothing staged.' }) : el('ul', { class: 'clone-files' }, ...staged.map((file) => fileRow(file, 'staged'))),
      ),
      el(
        'div',
        { class: 'clone-group', attrs: { 'data-morph': 'changed' } },
        el(
          'h4',
          { class: 'clone-group-head' },
          `changes · ${changed.length + working.moreFiles}`,
          changed.length === 0 ? null : el('button', { class: 'btn btn-tiny btn-quiet', type: 'button', text: 'stage all', attrs: { 'data-git': 'stage', 'data-paths': all(changed) } }),
          changed.length === 0 ? null : el('button', { class: 'btn btn-tiny btn-quiet', type: 'button', text: 'stash', title: 'Put every change aside, new files too', attrs: { 'data-git': 'stash' } }),
        ),
        changed.length === 0 ? el('p', { class: 'hint clone-none', text: 'The files are as committed.' }) : el('ul', { class: 'clone-files' }, ...changed.map((file) => fileRow(file, 'changed'))),
        working.moreFiles > 0 ? el('p', { class: 'hint', text: `and ${working.moreFiles} more files: commit or stash in a terminal.` }) : null,
      ),
    )
    this.drawCommitBox(working)
    const current = working.branch
    setChildren(
      this.cloneBottom,
      working.stashes.length === 0
        ? el('span', { attrs: { 'data-morph': 'stashes' } })
        : el(
            'div',
            { class: 'clone-group', attrs: { 'data-morph': 'stashes' } },
            el('h4', { class: 'clone-group-head', text: `stashes · ${working.stashes.length}` }),
            el(
              'ul',
              { class: 'clone-list' },
              ...working.stashes.map((stash) =>
                el(
                  'li',
                  { class: 'clone-item', attrs: { 'data-key': `stash:${stash.index}` } },
                  icon('archive', { size: 13, class: 'muted' }),
                  el('span', { class: 'clone-item-name', text: stash.message, title: exact(stash.date) }),
                  el('span', { class: 'clone-item-acts' }, el('button', { class: 'btn btn-tiny btn-quiet', type: 'button', text: 'apply', title: 'Apply it, and keep it', attrs: { 'data-git': 'stash-apply', 'data-index': String(stash.index) } }), el('button', { class: 'btn btn-tiny btn-quiet', type: 'button', text: 'pop', title: 'Apply it, and drop it', attrs: { 'data-git': 'stash-apply', 'data-index': String(stash.index), 'data-drop': '' } }), el('button', { class: 'btn btn-icon btn-tiny', type: 'button', title: 'Drop it', attrs: { 'aria-label': 'Drop it', 'data-git': 'stash-drop', 'data-index': String(stash.index) } }, icon('trash', { size: 12 }))),
                ),
              ),
            ),
          ),
      el(
        'div',
        { class: 'clone-group', attrs: { 'data-morph': 'branches' } },
        el('h4', { class: 'clone-group-head', text: `branches · ${working.branches.length}` }),
        el(
          'ul',
          { class: 'clone-list' },
          ...working.branches.map((branch) =>
            el(
              'li',
              { class: `clone-item${branch.name === current ? ' is-current' : ''}`, attrs: { 'data-key': `branch:${branch.name}` } },
              icon(branch.name === current ? 'circle-dot' : 'git-branch', { size: 13, class: branch.name === current ? '' : 'muted' }),
              el('button', { class: 'clone-item-name is-button', type: 'button', text: branch.name, title: branch.name === current ? 'Checked out' : `Switch to ${branch.name}`, attrs: { 'data-git': 'switch', 'data-branch': branch.name, ...(branch.name === current ? { disabled: '' } : {}) } }),
              el('span', { class: 'clone-item-sync', title: branch.upstream === null ? 'Not on GitHub' : branch.gone ? `${branch.upstream}: GitHub deleted it` : `${branch.ahead} to push, ${branch.behind} to pull, against ${branch.upstream}` }, branch.upstream === null ? 'local' : branch.gone ? 'gone' : `↑${branch.ahead} ↓${branch.behind}`),
              el('button', { class: 'btn btn-icon btn-tiny', type: 'button', title: `What to do with ${branch.name}`, attrs: { 'aria-label': `What to do with ${branch.name}`, 'data-branch-menu': branch.name } }, icon('chevron-down', { size: 12 })),
            ),
          ),
        ),
      ),
      working.tags.length === 0
        ? el('span', { attrs: { 'data-morph': 'tags' } })
        : el('details', { class: 'clone-group clone-tags', attrs: { 'data-morph': 'tags' } }, el('summary', { class: 'clone-group-head', text: `tags · ${working.tags.length}` }), el('p', { class: 'clone-tag-list' }, ...working.tags.slice(0, 60).map((tag) => refChip({ kind: 'tag', name: tag }, state, working)))),
      el('div', { class: 'clone-foot', attrs: { 'data-morph': 'foot' } }, el('button', { class: 'btn btn-small btn-quiet clone-remove', type: 'button', attrs: { 'data-git': 'remove' } }, icon('trash', { size: 12 }), 'delete this clone')),
    )
  }

  // ---- what a click does ---------------------------------------------------------------

  private choose(sha: string | null, scroll: boolean): void {
    if (sha === this.selected) return
    this.selected = sha
    const state = this.state()
    if (sha !== null && state !== undefined) {
      const key = `${state.repo.key}@${sha}`
      if (!this.details.has(key)) {
        this.details.set(key, 'loading')
        void this.host.act({ kind: 'commit', repo: state.repo.key, sha }).then((answer) => {
          this.details.set(key, answer.ok && answer.commit !== undefined ? answer.commit : answer.message)
          this.draw(true)
        })
      }
    }
    for (const node of this.history.querySelectorAll('.tree-row.is-selected')) node.classList.remove('is-selected')
    const node = sha === null ? null : this.history.querySelector<HTMLElement>(`.tree-row[data-sha="${sha}"]`)
    node?.classList.add('is-selected')
    if (scroll) node?.scrollIntoView?.({ block: 'nearest' })
    if (this.isOpen && this.snapshot !== null) this.drawDetail(state, this.working())
  }

  private async copy(text: string, what: string): Promise<void> {
    const done = await copyText(text)
    this.host.say(done ? { ok: true, message: `Copied ${what}: ${text.length > 12 && /^[0-9a-f]+$/.test(text) ? `${text.slice(0, 7)}…` : text}` } : { ok: false, message: 'The clipboard refused: select the text and copy it yourself.' })
  }

  private onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement
    // The commit inspected reads its own clicks (CommitView.onClick).
    if (this.commitView.el.contains(target)) return
    const copy = target.closest<HTMLElement>('[data-copy]')
    if (copy !== null) {
      event.preventDefault()
      void this.copy(copy.dataset['copy'] ?? '', copy.dataset['copyWhat'] ?? 'it')
      return
    }
    const parent = target.closest<HTMLElement>('[data-select-sha]')
    if (parent !== null) {
      this.choose(parent.dataset['selectSha'] ?? null, true)
      return
    }
    const inspect = target.closest<HTMLElement>('[data-inspect], [data-inspect-path]')
    if (inspect !== null) {
      this.inspect(this.selected, inspect.dataset['inspectPath'] ?? null)
      return
    }
    if (target.closest('[data-open-settings]') !== null) {
      this.host.openSettings()
      return
    }
    const branchMenu = target.closest<HTMLElement>('[data-branch-menu]')
    if (branchMenu !== null) {
      const box = branchMenu.getBoundingClientRect()
      this.refMenu({ kind: 'branch', name: branchMenu.dataset['branchMenu'] ?? '' }, box.left, box.bottom + 4)
      return
    }
    const git = target.closest<HTMLElement>('[data-git]')
    if (git !== null && !git.hasAttribute('disabled')) {
      this.onGit(git)
      return
    }
    const rowNode = target.closest<HTMLElement>('.tree-row')
    if (rowNode !== null && target.closest('a, button') === null) this.choose(rowNode.dataset['sha'] ?? null, false)
  }

  private onChange(event: Event): void {
    const target = event.target as HTMLElement
    if (target instanceof HTMLSelectElement && target.hasAttribute('data-repo-pick') && target.value !== '') this.host.select(target.value)
    if (target instanceof HTMLSelectElement && target.hasAttribute('data-branch-switch')) {
      const working = this.working()
      if (working !== null && target.value !== '' && target.value !== working.branch) void this.run({ kind: 'git', repo: working.key, git: { op: 'switch', branch: target.value } })
    }
  }

  private onHistoryKey(event: KeyboardEvent): void {
    if (event.target !== this.history) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      this.move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      const node = this.history.querySelector<HTMLElement>('.tree-row.is-selected')
      if (node !== null) {
        const box = node.getBoundingClientRect()
        this.commitMenu(node.dataset['sha'] ?? '', box.left + 120, box.bottom)
      }
    }
  }

  /** Ask the engine, say what happened; the window is drawn again when the engine sends the clone. */
  private async run(action: Action): Promise<ActionResult> {
    const result = await this.host.act(action)
    this.host.say(result)
    return result
  }

  private onGit(node: HTMLElement): void {
    const state = this.state()
    const working = this.working()
    if (state === undefined || working === null) return
    const repo = state.repo.key
    const op = node.dataset['git']
    const paths = ((): string[] => {
      try {
        const list: unknown = JSON.parse(node.dataset['paths'] ?? '[]')
        return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []
      } catch {
        return []
      }
    })()
    const index = Number(node.dataset['index'] ?? '-1')
    switch (op) {
      case 'clone':
      case 'fetch':
      case 'pull':
      case 'continue':
        void this.run({ kind: 'git', repo, git: { op } })
        return
      case 'push':
        if (working.branch !== null) dialogs.confirmPush(state, working, working.branch, this.actor)
        return
      case 'abort':
        dialogs.confirmAbort(state, working, this.actor)
        return
      case 'remove':
        dialogs.confirmRemoveClone(state, working, this.actor)
        return
      case 'stage':
      case 'unstage':
        if (paths.length > 0) void this.run({ kind: 'git', repo, git: { op, paths } })
        return
      case 'discard':
        if (paths.length > 0) dialogs.confirmDiscard(state, paths, this.actor)
        return
      case 'resolve': {
        const side = node.dataset['side'] === 'theirs' ? 'theirs' : 'ours'
        if (paths.length > 0) void this.run({ kind: 'git', repo, git: { op: 'resolve', paths, side } })
        return
      }
      case 'stash':
        void this.run({ kind: 'git', repo, git: { op: 'stash', message: '' } })
        return
      case 'stash-apply':
        if (index >= 0) void this.run({ kind: 'git', repo, git: { op: 'stash-apply', index, drop: node.hasAttribute('data-drop') } })
        return
      case 'stash-drop': {
        const stash = working.stashes.find((each) => each.index === index)
        if (stash !== undefined) dialogs.confirmDropStash(state, stash, this.actor)
        return
      }
      case 'switch': {
        const branch = node.dataset['branch']
        if (branch !== undefined) void this.run({ kind: 'git', repo, git: { op: 'switch', branch } })
        return
      }
      case 'commit': {
        const message = this.message.value
        if (message.trim() === '') return
        void this.run({ kind: 'git', repo, git: { op: 'commit', message } }).then((result) => {
          if (!result.ok) return
          this.message.value = ''
          this.drawCommitBox()
        })
        return
      }
    }
  }

  // ---- the right-click menus -----------------------------------------------------------

  private onMenu(event: MouseEvent): void {
    const target = event.target as HTMLElement
    const ref = target.closest<HTMLElement>('[data-ref-kind]')
    const rowNode = target.closest<HTMLElement>('.tree-row')
    if (ref !== null) {
      event.preventDefault()
      const kind = ref.dataset['refKind'] as GraphRef['kind']
      this.refMenu({ kind, name: ref.dataset['refName'] ?? '' }, event.clientX, event.clientY)
      return
    }
    if (rowNode !== null) {
      event.preventDefault()
      const sha = rowNode.dataset['sha'] ?? ''
      this.choose(sha, false)
      this.commitMenu(sha, event.clientX, event.clientY)
    }
  }

  private commitMenu(sha: string, x: number, y: number): void {
    const state = this.state()
    const commit = this.commits().find((each) => each.sha === sha)
    if (state === undefined || commit === undefined) return
    const working = this.working()
    const ready = working !== null && working.state === 'ready'
    const url = state.repo.url
    const on = working?.branch ?? 'the commit checked out'
    const merge = commit.parents.length > 1 ? `${short(sha)} is a merge: ght picks and reverts single commits` : undefined
    const busy = working?.operation !== null && working?.operation !== undefined ? 'Finish or abort the operation under way first' : undefined
    const entries: MenuEntry[] = [
      { heading: `${short(sha)} · ${commit.subject}` },
      { label: 'Inspect its changes', icon: 'file-diff', hint: 'Enter', run: () => this.inspect(sha) },
      'separator',
      { label: 'Copy the SHA', icon: 'copy', run: () => void this.copy(sha, 'the full SHA') },
      { label: 'Copy the short SHA', icon: 'copy', hint: short(sha), run: () => void this.copy(short(sha), 'the short SHA') },
      { label: 'Copy the subject', icon: 'copy', run: () => void this.copy(commit.subject, 'the subject') },
      'separator',
      { label: 'Open on GitHub', icon: 'external-link', run: () => window.open(`${url}/commit/${sha}`, '_blank', 'noopener') },
      { label: 'Browse its files', icon: 'folder', run: () => window.open(`${url}/tree/${sha}`, '_blank', 'noopener') },
      { label: `Compare with ${state.repo.defaultBranch}`, icon: 'git-compare', run: () => window.open(`${url}/compare/${pathOf(state.repo.defaultBranch)}...${sha}`, '_blank', 'noopener') },
      'separator',
    ]
    if (ready && working !== null) {
      entries.push(
        { heading: 'in the working clone' },
        { label: 'Make a branch here…', icon: 'git-branch-plus', run: () => dialogs.promptBranch(state, sha, short(sha), this.actor) },
        { label: 'Tag it…', icon: 'tag', run: () => dialogs.promptTag(state, sha, this.actor) },
        { label: 'Check it out, on no branch…', icon: 'circle-dot', ...(busy === undefined ? {} : { disabled: busy }), run: () => dialogs.confirmCheckout(state, sha, commit.subject, this.actor) },
        { label: `Cherry-pick onto ${on}…`, icon: 'cherry', ...(merge !== undefined ? { disabled: merge } : busy !== undefined ? { disabled: busy } : {}), run: () => dialogs.confirmPick(state, working, sha, commit.subject, 'cherry-pick', this.actor) },
        { label: `Revert in ${on}…`, icon: 'undo-2', ...(merge !== undefined ? { disabled: merge } : busy !== undefined ? { disabled: busy } : {}), run: () => dialogs.confirmPick(state, working, sha, commit.subject, 'revert', this.actor) },
        { label: `Reset ${on} to here…`, icon: 'rotate-ccw', danger: true, ...(busy === undefined ? {} : { disabled: busy }), run: () => dialogs.confirmReset(state, working, sha, commit.subject, this.actor) },
      )
    } else {
      entries.push({ label: 'Branch, tag, cherry-pick, revert…', icon: 'git-branch-plus', disabled: working?.state === 'unavailable' ? working.message : 'Make a working clone first: the button above', run: () => {} })
    }
    openMenu(x, y, entries, `What to do with ${short(sha)}`)
  }

  private refMenu(ref: GraphRef, x: number, y: number): void {
    const state = this.state()
    if (state === undefined) return
    const working = this.working()
    const ready = working !== null && working.state === 'ready'
    const url = state.repo.url
    const onGitHub = ref.kind === 'remote' || ref.kind === 'tag' || ref.kind === 'pull' || working === null || working.remote.includes(ref.name)
    const page = ref.kind === 'pull' ? `${url}/pull/${ref.name}` : ref.kind === 'tag' ? `${url}/releases/tag/${pathOf(ref.name)}` : `${url}/tree/${pathOf(ref.name)}`
    const entries: MenuEntry[] = [{ heading: ref.kind === 'pull' ? `#${ref.name}` : ref.kind === 'remote' ? `${ref.name} on GitHub` : ref.name }]
    const busy = working?.operation !== null && working?.operation !== undefined ? 'Finish or abort the operation under way first' : undefined
    if (ready && working !== null && (ref.kind === 'branch' || ref.kind === 'remote')) {
      const current = working.branch === ref.name && ref.kind === 'branch'
      const into = working.branch ?? 'the commit checked out'
      const name = ref.kind === 'remote' ? `origin/${ref.name}` : ref.name
      entries.push(
        { label: current ? `${ref.name} is checked out` : `Switch to ${ref.name}`, icon: 'circle-dot', ...(current ? { disabled: 'It is the branch checked out' } : busy !== undefined ? { disabled: busy } : {}), run: () => void this.run({ kind: 'git', repo: state.repo.key, git: { op: 'switch', branch: ref.name } }) },
        { label: `Merge ${name} into ${into}…`, icon: 'git-merge', ...(current ? { disabled: 'It is the branch checked out' } : working.branch === null ? { disabled: 'No branch is checked out' } : busy !== undefined ? { disabled: busy } : {}), run: () => dialogs.confirmMerge(state, working, name, this.actor) },
        { label: 'Make a branch here…', icon: 'git-branch-plus', run: () => dialogs.promptBranch(state, name, name, this.actor) },
      )
      if (ref.kind === 'branch') {
        entries.push(
          { label: `Push ${ref.name}…`, icon: 'upload', ...(busy === undefined ? {} : { disabled: busy }), run: () => dialogs.confirmPush(state, working, ref.name, this.actor) },
          { label: 'Rename…', icon: 'pencil', run: () => dialogs.promptRename(state, ref.name, this.actor) },
          { label: 'Delete here…', icon: 'trash', danger: true, ...(current ? { disabled: 'It is checked out: switch to another branch first' } : {}), run: () => dialogs.confirmDeleteBranch(state, ref.name, this.actor) },
        )
      }
      if (onGitHub) entries.push({ label: 'Delete on GitHub…', icon: 'trash', danger: true, ...(ref.name === state.repo.defaultBranch ? { disabled: 'GitHub’s default branch: ght does not delete it' } : {}), run: () => dialogs.confirmDeleteRemote(state, ref.name, this.actor) })
      entries.push('separator')
    }
    if (ready && working !== null && ref.kind === 'tag') {
      entries.push({ label: `Push the tag ${ref.name}…`, icon: 'upload', run: () => dialogs.confirmTagPush(state, ref.name, this.actor) }, { label: 'Delete it here', icon: 'trash', danger: true, run: () => void this.run({ kind: 'git', repo: state.repo.key, git: { op: 'tag-delete', name: ref.name } }) }, 'separator')
    }
    if (onGitHub) entries.push({ label: ref.kind === 'pull' ? 'Open the pull request' : ref.kind === 'tag' ? 'Open its release on GitHub' : 'Open it on GitHub', icon: 'external-link', run: () => window.open(page, '_blank', 'noopener') })
    if (ref.kind === 'branch' || ref.kind === 'remote') entries.push({ label: `Compare with ${state.repo.defaultBranch}`, icon: 'git-compare', run: () => window.open(`${url}/compare/${pathOf(state.repo.defaultBranch)}...${pathOf(ref.name)}`, '_blank', 'noopener') })
    entries.push({ label: ref.kind === 'pull' ? 'Copy the number' : 'Copy the name', icon: 'copy', run: () => void this.copy(ref.kind === 'pull' ? `#${ref.name}` : ref.name, 'the name') })
    openMenu(x, y, entries, `What to do with ${ref.name}`)
  }

}

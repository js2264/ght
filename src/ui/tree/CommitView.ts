/**
 * A commit inspected (SPECS §6.7): every file it changed, and each file's
 * diff, in the full-window Tree in place of the history.
 *
 * - **The head**: the commit's subject, its SHA (a click copies it whole),
 *   who and when, how many files and lines; the commits older and newer;
 *   the layout (unified, or side by side), whitespace set aside or not,
 *   long lines wrapped or not — kept as preferences — and where the commit
 *   was read: the working clone, which has every commit made there, or
 *   GitHub.
 * - **The files**: a tree of every file changed, folders that hold one
 *   folder alone folded into it, each file with its status and its lines
 *   added and taken out; a filter by path.
 * - **The diff** of the file chosen: hunks with the place git names, each
 *   line with its numbers before and after; within a line changed, the
 *   words that changed; the code coloured as its language is; the lines a
 *   diff leaves out between hunks shown on request, twenty at a time or all;
 *   an image shown before and after; a binary file, a rename with nothing
 *   changed and a diff too large for GitHub's API said in words.
 *
 * Every click is read by delegation, from the view's state when it comes;
 * the diff is drawn again only when what it shows changed.
 */

import type { Action, ActionResult, CommitDetail, CommitFile, FileBlob, FileDiff, GraphCommit, RepoState } from '../../model'
import { ignoringWhitespace, imageType, languageOf, pairs, parsePatch, wordDiff, type DiffLine, type Hunk } from '../../diff'
import { el, link, readPref, writePref } from '../dom'
import { icon, type IconName } from '../icons'
import { num } from '../marks'
import { exact, timeAgo } from '../time'
import { setChildren } from '../morph'
import { highlighterNow, highlightLines, loadHighlighter } from './highlight'

export interface CommitViewHost {
  act(action: Action): Promise<ActionResult>
  copy(text: string, what: string): void
  /** Back to the history. */
  back(): void
  /** To the commit older (1) or newer (-1) in the history. */
  step(delta: number): void
}

type Held<T> = T | string | 'loading'

const PREFS = { layout: 'ght:diff:layout', whitespace: 'ght:diff:whitespace', wrap: 'ght:diff:wrap' }
/** A file's diff is drawn this many lines at most until asked for all. */
const MOST_LINES = 3000
/** Lines a click shows between hunks. */
const MORE = 20

const STATUS: Record<CommitFile['status'], { icon: IconName; word: string; letter: string }> = {
  added: { icon: 'file-plus', word: 'added', letter: 'A' },
  modified: { icon: 'file-diff', word: 'modified', letter: 'M' },
  removed: { icon: 'file-minus', word: 'deleted', letter: 'D' },
  renamed: { icon: 'file-diff', word: 'renamed', letter: 'R' },
  copied: { icon: 'file-diff', word: 'copied', letter: 'C' },
  changed: { icon: 'file-diff', word: 'changed', letter: 'T' },
  unchanged: { icon: 'file', word: 'unchanged', letter: '·' },
}

const short = (sha: string): string => sha.slice(0, 7)
const nodes = (...items: Array<Node | null | false>): Node[] => items.filter((item): item is Node => item !== null && item !== false)

interface Folder {
  name: string
  path: string
  folders: Map<string, Folder>
  files: CommitFile[]
}

/** The files as a tree of folders, a folder holding one folder alone folded into it (`src/ui`). */
function treeOf(files: CommitFile[]): Folder {
  const root: Folder = { name: '', path: '', folders: new Map(), files: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let at = root
    for (const part of parts.slice(0, -1)) {
      const path = at.path === '' ? part : `${at.path}/${part}`
      let next = at.folders.get(part)
      if (next === undefined) {
        next = { name: part, path, folders: new Map(), files: [] }
        at.folders.set(part, next)
      }
      at = next
    }
    at.files.push(file)
  }
  const fold = (folder: Folder): Folder => {
    for (const [name, child] of folder.folders) folder.folders.set(name, fold(child))
    if (folder.path !== '' && folder.files.length === 0 && folder.folders.size === 1) {
      const only = [...folder.folders.values()][0] as Folder
      return { ...only, name: `${folder.name}/${only.name}` }
    }
    return folder
  }
  return fold(root)
}

/** The files in the order the tree lists them: folders first, then files, each by name. */
function inOrder(folder: Folder): CommitFile[] {
  return [...[...folder.folders.values()].sort((a, b) => a.name.localeCompare(b.name)).flatMap(inOrder), ...[...folder.files].sort((a, b) => a.path.localeCompare(b.path))]
}

/**
 * Whether the file may go on past a hunk: git and GitHub give a hunk three
 * lines of context after its last change where the file has them, so a hunk
 * that ends on fewer ends where the file does.
 */
function reachesOn(hunk: Hunk | undefined): boolean {
  if (hunk === undefined) return false
  let context = 0
  for (let at = hunk.lines.length - 1; at >= 0 && hunk.lines[at]?.kind === 'context'; at -= 1) context += 1
  return context >= 3
}

/** Wrap the character ranges of an element's text in marks, across whatever spans its colouring made. */
function markRanges(root: HTMLElement, ranges: Array<[number, number]>): void {
  if (ranges.length === 0) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) texts.push(node as Text)
  let offset = 0
  for (const text of texts) {
    const start = offset
    const end = offset + text.data.length
    offset = end
    const inside = ranges.filter(([a, b]) => a < end && b > start).map(([a, b]): [number, number] => [Math.max(a, start) - start, Math.min(b, end) - start])
    // From the last, so the node that keeps the start keeps its offsets.
    for (const [a, b] of inside.reverse()) {
      const middle = text.splitText(a)
      middle.splitText(b - a)
      const mark = document.createElement('mark')
      mark.className = 'diff-word'
      middle.replaceWith(mark)
      mark.appendChild(middle)
    }
  }
}

/** A line's code: coloured where its language is known, the words that changed marked. */
function code(text: string, html: string | undefined, ranges: Array<[number, number]> | undefined): HTMLElement {
  const node = el('span', { class: 'diff-text' })
  if (html !== undefined) node.innerHTML = html
  else node.textContent = text
  if (ranges !== undefined) markRanges(node, ranges)
  return node
}

export class CommitView {
  readonly el: HTMLElement
  private state: RepoState | null = null
  private commit: GraphCommit | null = null
  private detail: Held<CommitDetail> | undefined = undefined
  private file: string | null = null
  private filter = ''
  private readonly collapsed = new Set<string>()
  private readonly diffs = new Map<string, Held<FileDiff>>()
  private readonly blobs = new Map<string, Held<FileBlob>>()
  /** Lines shown between hunks: at the top of a gap, and at its foot. */
  private readonly gaps = new Map<string, { top: number; bottom: number }>()
  private readonly whole = new Set<string>()
  private layout: 'unified' | 'split'
  private whitespace: boolean
  private wrap: boolean
  private version = 0
  private drawn: unknown[] = []
  private readonly head: HTMLElement
  private readonly tree: HTMLElement
  private readonly filterInput: HTMLInputElement
  private readonly diffView: HTMLElement

  constructor(private readonly host: CommitViewHost) {
    this.layout = readPref(PREFS.layout) === 'split' ? 'split' : 'unified'
    this.whitespace = readPref(PREFS.whitespace) === '1'
    this.wrap = readPref(PREFS.wrap) === '1'
    this.head = el('header', { class: 'commit-head' })
    this.filterInput = el('input', { class: 'commit-filter-input', type: 'search', placeholder: 'Filter the files', attrs: { 'aria-label': 'Filter the files by their path', spellcheck: 'false' } })
    this.filterInput.addEventListener('input', () => {
      this.filter = this.filterInput.value.trim().toLowerCase()
      this.touch()
    })
    // Escape empties the filter, then goes back to the list, as Enter and ↓ do, on the first file it matches.
    this.filterInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' && event.key !== 'Enter' && event.key !== 'ArrowDown') return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape' && this.filterInput.value !== '') {
        this.filterInput.value = ''
        this.filter = ''
        this.touch()
        return
      }
      const matches = this.ordered()
      if (matches.length > 0 && !matches.some((file) => file.path === this.file)) {
        this.file = matches[0]?.path ?? null
        this.diffView.scrollTop = 0
        this.touch()
      }
      this.tree.focus()
    })
    this.tree = el('div', { class: 'commit-tree', attrs: { role: 'tree', 'aria-label': 'The files changed', tabindex: '0' } })
    this.diffView = el('section', { class: 'commit-diff', attrs: { 'aria-label': 'The diff', tabindex: '0' } })
    this.el = el(
      'section',
      { class: 'commit-view', attrs: { 'aria-label': 'The commit, inspected' } },
      this.head,
      el('div', { class: 'commit-body' }, el('aside', { class: 'commit-files' }, el('label', { class: 'commit-filter' }, icon('list-filter', { size: 13 }), this.filterInput), this.tree), this.diffView),
    )
    this.el.addEventListener('click', (event) => this.onClick(event))
    this.tree.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        this.moveFile(event.key === 'ArrowDown' ? 1 : -1)
      }
    })
  }

  /** What the view shows, as the window has it now: drawn again only when that moved. */
  show(state: RepoState, commit: GraphCommit, detail: Held<CommitDetail> | undefined): void {
    if (commit.sha !== this.commit?.sha || state.repo.key !== this.state?.repo.key) {
      // Another commit: its own files, the same one chosen if it changed there too.
      this.version += 1
    }
    this.state = state
    this.commit = commit
    this.detail = detail
    const files = this.files()
    if (files.length > 0 && (this.file === null || !files.some((file) => file.path === this.file))) this.file = this.ordered()[0]?.path ?? null
    this.draw()
  }

  /** Open on a file, or the first. */
  open(path: string | null): void {
    this.file = path
    this.touch()
    requestAnimationFrame(() => this.tree.focus({ preventScroll: true }))
  }

  focusFilter(): void {
    this.filterInput.focus()
    this.filterInput.select()
  }

  /** The next file in the tree's order, or the one before. */
  moveFile(delta: number): void {
    const list = this.ordered()
    if (list.length === 0) return
    const at = list.findIndex((file) => file.path === this.file)
    const next = list[Math.max(0, Math.min(list.length - 1, at < 0 ? 0 : at + delta))]
    if (next === undefined || next.path === this.file) return
    this.file = next.path
    this.touch()
    this.diffView.scrollTop = 0
    ;[...this.tree.querySelectorAll<HTMLElement>('[data-file]')].find((node) => node.dataset['file'] === next.path)?.scrollIntoView?.({ block: 'nearest' })
  }

  /** The next hunk down the diff from where it is scrolled, or the one before: its head brought under the file's. */
  moveHunk(delta: number): void {
    const head = this.diffView.querySelector<HTMLElement>('.diff-file-head')
    const line = this.diffView.getBoundingClientRect().top + (head?.offsetHeight ?? 0)
    const tops = [...this.diffView.querySelectorAll<HTMLElement>('.diff-hunk')].map((hunk) => hunk.getBoundingClientRect().top)
    const next = delta > 0 ? tops.find((top) => top > line + 2) : [...tops].reverse().find((top) => top < line - 2)
    if (next !== undefined) this.diffView.scrollTop += next - line
  }

  setLayout(layout: 'unified' | 'split'): void {
    this.layout = layout
    writePref(PREFS.layout, layout)
    this.touch()
  }

  toggle(what: 'whitespace' | 'wrap'): void {
    if (what === 'whitespace') {
      this.whitespace = !this.whitespace
      writePref(PREFS.whitespace, this.whitespace ? '1' : null)
    } else {
      this.wrap = !this.wrap
      writePref(PREFS.wrap, this.wrap ? '1' : null)
    }
    this.touch()
  }

  // ---- what is drawn ------------------------------------------------------------

  private files(): CommitFile[] {
    return typeof this.detail === 'object' ? this.detail.files : []
  }

  /** The files in the order they are listed: the tree's, or the filter's matches. */
  private ordered(): CommitFile[] {
    const files = this.files()
    if (this.filter !== '') return files.filter((file) => file.path.toLowerCase().includes(this.filter) || (file.from ?? '').toLowerCase().includes(this.filter)).sort((a, b) => a.path.localeCompare(b.path))
    return inOrder(treeOf(files))
  }

  private key(path: string): string {
    return `${this.state?.repo.key ?? ''}@${this.commit?.sha ?? ''}:${path}`
  }

  /** Something the view shows moved: drawn again. */
  private touch(): void {
    this.version += 1
    this.draw()
  }

  private draw(): void {
    const inputs = [this.state?.repo.key, this.commit?.sha, this.detail, this.file, this.filter, this.layout, this.whitespace, this.wrap, this.version, highlighterNow() !== null]
    if (inputs.every((input, index) => input === this.drawn[index])) return
    this.drawn = inputs
    this.drawHead()
    this.drawTree()
    this.drawDiff()
  }

  private drawHead(): void {
    const commit = this.commit
    const state = this.state
    if (commit === null || state === null) return
    const detail = typeof this.detail === 'object' ? this.detail : null
    const pressed = (on: boolean): Record<string, string> => ({ 'aria-pressed': String(on) })
    const when = detail?.authoredAt || commit.date
    setChildren(
      this.head,
      el(
        'div',
        { class: 'commit-head-row' },
        el('button', { class: 'btn btn-small', type: 'button', title: 'Back to the history (Esc)', attrs: { 'data-commit-back': '' } }, icon('arrow-left', { size: 13 }), 'history'),
        el('h2', { class: 'commit-title', text: (detail?.message ?? commit.subject).split('\n')[0] ?? commit.subject, title: detail?.message ?? commit.subject }),
        el('button', { class: 'tree-sha', type: 'button', text: short(commit.sha), title: 'Copy the full SHA', attrs: { 'data-copy': commit.sha, 'data-copy-what': 'the full SHA' } }),
        el('span', { class: 'commit-meta' }, detail?.author.url === null || detail?.author.url === undefined ? commit.author : link(detail.author.url, { text: detail.author.login ?? commit.author }), ' · ', el('span', { title: exact(when) }, timeAgo(when))),
        detail === null ? el('span') : el('span', { class: 'commit-stat' }, `${num(detail.files.length)}${detail.more ? '+' : ''} file${detail.files.length === 1 ? '' : 's'} `, el('span', { text: `+${num(detail.additions)}` }), ' ', el('span', { text: `−${num(detail.deletions)}` })),
        el(
          'span',
          { class: 'commit-step' },
          el('button', { class: 'btn btn-small', type: 'button', title: 'The commit above it in the history, newer', attrs: { 'data-commit-step': '-1' } }, icon('chevron-up', { size: 13 }), 'newer'),
          el('button', { class: 'btn btn-small', type: 'button', title: 'The commit under it in the history, older', attrs: { 'data-commit-step': '1' } }, icon('chevron-down', { size: 13 }), 'older'),
        ),
      ),
      el(
        'div',
        { class: 'commit-head-row commit-tools' },
        el(
          'span',
          { class: 'seg', attrs: { role: 'group', 'aria-label': 'Layout' } },
          el('button', { class: 'seg-button', type: 'button', title: 'One column: lines taken out above the lines put in (u)', attrs: { 'data-diff-layout': 'unified', ...pressed(this.layout === 'unified') } }, icon('rows-2', { size: 13 }), 'unified'),
          el('button', { class: 'seg-button', type: 'button', title: 'Side by side: before on the left, after on the right (s)', attrs: { 'data-diff-layout': 'split', ...pressed(this.layout === 'split') } }, icon('columns-2', { size: 13 }), 'side by side'),
        ),
        el('button', { class: 'seg-button is-alone', type: 'button', title: 'Read a line changed only in its spaces as unchanged (w)', attrs: { 'data-diff-toggle': 'whitespace', ...pressed(this.whitespace) } }, icon('space', { size: 13 }), 'ignore whitespace'),
        el('button', { class: 'seg-button is-alone', type: 'button', title: 'Wrap long lines rather than scroll them', attrs: { 'data-diff-toggle': 'wrap', ...pressed(this.wrap) } }, icon('text-wrap', { size: 13 }), 'wrap lines'),
        el(
          'span',
          { class: 'commit-source' },
          detail === null ? '' : detail.source === 'clone' ? 'read from the working clone' : 'as GitHub lists it',
          detail?.base === null || detail?.base === undefined ? (detail === null ? '' : ' · its first commit') : el('span', {}, ` · against `, link(`${state.repo.url}/commit/${detail.base}`, { text: short(detail.base), title: commit.parents.length > 1 ? 'A merge: compared with its first parent' : 'Its parent, on GitHub' }), commit.parents.length > 1 ? ', its first parent' : ''),
        ),
        link(`${state.repo.url}/commit/${commit.sha}`, { class: 'btn btn-small' }, icon('external-link', { size: 12 }), 'on GitHub'),
      ),
    )
  }

  private drawTree(): void {
    const detail = this.detail
    if (detail === undefined || detail === 'loading') {
      setChildren(this.tree, el('p', { class: 'hint commit-tree-note' }, icon('loader-circle', { size: 12, class: 'graph-spin' }), ' Reading its files…'))
      return
    }
    if (typeof detail === 'string') {
      setChildren(this.tree, el('p', { class: 'hint is-problem commit-tree-note', text: detail }))
      return
    }
    const fileRow = (file: CommitFile, depth: number, full: boolean): HTMLElement => {
      const mark = STATUS[file.status]
      const name = full ? file.path : (file.path.split('/').pop() ?? file.path)
      return el(
        'button',
        {
          class: `commit-file is-${file.status}${file.path === this.file ? ' is-selected' : ''}`,
          type: 'button',
          title: `${file.from === null ? file.path : `${file.from} → ${file.path}`} · ${mark.word}`,
          attrs: { 'data-file': file.path, 'data-key': `file:${file.path}`, role: 'treeitem', 'aria-selected': String(file.path === this.file), style: `--depth: ${depth}` },
        },
        el('span', { class: 'commit-file-mark', title: mark.word, text: mark.letter }),
        el('span', { class: 'commit-file-name', text: name }),
        el('span', { class: 'commit-file-count' }, file.additions + file.deletions === 0 ? '' : `+${num(file.additions)} −${num(file.deletions)}`),
      )
    }
    if (this.filter !== '') {
      const matches = this.ordered()
      setChildren(this.tree, ...(matches.length === 0 ? [el('p', { class: 'hint commit-tree-note', text: 'No file’s path matches.' })] : matches.map((file) => fileRow(file, 0, true))))
      return
    }
    const rows: HTMLElement[] = []
    const walk = (folder: Folder, depth: number): void => {
      for (const child of [...folder.folders.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        const closed = this.collapsed.has(child.path)
        const count = inOrder(child).length
        rows.push(el('button', { class: 'commit-folder', type: 'button', title: child.path, attrs: { 'data-folder': child.path, 'data-key': `folder:${child.path}`, role: 'treeitem', 'aria-expanded': String(!closed), style: `--depth: ${depth}` } }, icon(closed ? 'chevron-right' : 'chevron-down', { size: 12 }), icon(closed ? 'folder' : 'folder-open', { size: 13, class: 'muted' }), el('span', { class: 'commit-file-name', text: child.name }), el('span', { class: 'commit-file-count', text: String(count) })))
        if (!closed) walk(child, depth + 1)
      }
      for (const file of [...folder.files].sort((a, b) => a.path.localeCompare(b.path))) rows.push(fileRow(file, depth, false))
    }
    walk(treeOf(detail.files), 0)
    setChildren(this.tree, ...rows, el('p', { class: 'hint commit-tree-note', attrs: { 'data-key': 'note' } }, `${num(detail.files.length)} file${detail.files.length === 1 ? '' : 's'}`, detail.more ? ', and more than GitHub lists: the rest is on GitHub' : ''))
  }

  /** The chosen file's diff, read first if it was not yet. */
  private drawDiff(): void {
    const state = this.state
    const commit = this.commit
    const file = this.files().find((each) => each.path === this.file)
    this.diffView.classList.toggle('is-wrap', this.wrap)
    if (state === null || commit === null || file === undefined) {
      setChildren(this.diffView, el('p', { class: 'hint commit-diff-note', text: typeof this.detail === 'object' && this.detail.files.length === 0 ? 'This commit changed no file.' : 'Choose a file.' }))
      return
    }
    const key = this.key(file.path)
    const held = this.diffs.get(key)
    if (held === undefined) {
      this.diffs.set(key, 'loading')
      void this.host.act({ kind: 'diff', repo: state.repo.key, sha: commit.sha, path: file.path }).then((answer) => {
        this.diffs.set(key, answer.ok && answer.diff !== undefined ? answer.diff : answer.message)
        this.touch()
      })
    }
    if (highlighterNow() === null && languageOf(file.path) !== null) void loadHighlighter().then(() => this.touch())
    const status = STATUS[file.status]
    const base = typeof this.detail === 'object' ? this.detail.base : null
    const fileUrl = `${state.repo.url}/blob/${commit.sha}/${file.path.split('/').map(encodeURIComponent).join('/')}`
    const head = el(
      'div',
      { class: 'diff-file-head', attrs: { 'data-morph': 'file-head' } },
      el('span', { class: `diff-status is-${file.status}` }, icon(status.icon, { size: 13 }), status.word),
      el('span', { class: 'diff-path' }, file.from === null ? null : el('span', { class: 'diff-from', text: `${file.from} → ` }), el('strong', { text: file.path })),
      el('span', { class: 'diff-counts', text: file.additions + file.deletions === 0 ? '' : `+${num(file.additions)} −${num(file.deletions)}` }),
      el(
        'span',
        { class: 'diff-file-acts' },
        el('button', { class: 'btn btn-small', type: 'button', title: 'Copy the path', attrs: { 'data-copy': file.path, 'data-copy-what': 'the path' } }, icon('copy', { size: 12 }), 'path'),
        file.status === 'removed' ? null : link(fileUrl, { class: 'btn btn-small', title: 'The file as this commit left it, on GitHub' }, icon('file', { size: 12 }), 'the file'),
        file.status === 'added' || base === null ? null : link(`${state.repo.url}/blob/${base}/${(file.from ?? file.path).split('/').map(encodeURIComponent).join('/')}`, { class: 'btn btn-small', title: 'The file before this commit, on GitHub' }, icon('clock-arrow-left', { size: 12 }), 'before'),
        link(`${state.repo.url}/commits/${commit.sha}/${file.path.split('/').map(encodeURIComponent).join('/')}`, { class: 'btn btn-small', title: 'Every commit that changed it, on GitHub' }, icon('git-commit-horizontal', { size: 12 }), 'its history'),
      ),
    )
    const diff = this.diffs.get(key)
    const body = ((): Node[] => {
      if (diff === undefined || diff === 'loading') return [el('p', { class: 'hint commit-diff-note' }, icon('loader-circle', { size: 12, class: 'graph-spin' }), ' Reading the diff…')]
      if (typeof diff === 'string') return [el('p', { class: 'hint is-problem commit-diff-note', text: diff })]
      if (imageType(file.path) !== null && diff.binary) return [this.images(file, base)]
      if (diff.binary) return [el('p', { class: 'hint commit-diff-note', text: 'A binary file: not shown as lines.' })]
      if (diff.tooLarge) return [el('p', { class: 'hint commit-diff-note' }, 'Too large for GitHub’s API to send. ', link(`${state.repo.url}/commit/${commit.sha}`, { text: 'Read it on GitHub' }), file.status === 'modified' ? ', or make a working clone, which reads it whole.' : '.')]
      if (diff.patch === null || diff.patch.trim() === '') return [el('p', { class: 'hint commit-diff-note', text: file.status === 'renamed' ? `Renamed from ${file.from ?? 'another path'}, nothing in it changed.` : 'Nothing to show: its content did not change.' })]
      return [this.table(file, diff.patch)]
    })()
    setChildren(this.diffView, head, ...body)
  }

  /** An image before and after: read at the commit's parent and at the commit. */
  private images(file: CommitFile, base: string | null): HTMLElement {
    const state = this.state
    const commit = this.commit
    if (state === null || commit === null) return el('div')
    const side = (ref: string | null, path: string, word: string): HTMLElement => {
      if (ref === null) return el('figure', { class: 'diff-image is-none' }, el('figcaption', { text: `${word}: none` }))
      const key = `${state.repo.key}@${ref}:${path}`
      const held = this.blobs.get(key)
      if (held === undefined) {
        this.blobs.set(key, 'loading')
        void this.host.act({ kind: 'blob', repo: state.repo.key, ref, path }).then((answer) => {
          this.blobs.set(key, answer.ok && answer.blob !== undefined ? answer.blob : answer.message)
          this.touch()
        })
      }
      const blob = this.blobs.get(key)
      return el(
        'figure',
        { class: 'diff-image' },
        typeof blob === 'object' && blob.image !== null ? el('img', { attrs: { src: blob.image, alt: `${path}, ${word}` } }) : el('span', { class: 'hint', text: blob === 'loading' || blob === undefined ? 'Reading…' : typeof blob === 'string' ? blob : 'Too large to show.' }),
        el('figcaption', {}, el('strong', { text: word }), typeof blob === 'object' ? ` · ${num(Math.round(blob.size / 102.4) / 10)} kB` : ''),
      )
    }
    return el('div', { class: 'diff-images' }, side(file.status === 'added' ? null : base, file.from ?? file.path, 'before'), side(file.status === 'removed' ? null : commit.sha, file.path, 'after'))
  }

  /** The file as it is at the commit, for the lines between hunks: read on the first request. */
  private newText(file: CommitFile): string[] | 'loading' | null {
    const state = this.state
    const commit = this.commit
    if (state === null || commit === null || file.status === 'removed') return null
    const key = `${state.repo.key}@${commit.sha}:${file.path}`
    const held = this.blobs.get(key)
    if (held === undefined) return null
    if (held === 'loading') return 'loading'
    if (typeof held === 'string' || held.text === null) return null
    return held.text.replace(/\n$/, '').split('\n')
  }

  /** Read the file as the commit left it, once, then do what was asked; a click while it is read is let go. */
  private readNewText(file: CommitFile, then: () => void): void {
    const state = this.state
    const commit = this.commit
    if (state === null || commit === null) return
    const key = `${state.repo.key}@${commit.sha}:${file.path}`
    const held = this.blobs.get(key)
    if (held === 'loading') return
    if (held !== undefined) {
      then()
      return
    }
    this.blobs.set(key, 'loading')
    this.touch()
    void this.host.act({ kind: 'blob', repo: state.repo.key, ref: commit.sha, path: file.path }).then((answer) => {
      this.blobs.set(key, answer.ok && answer.blob !== undefined ? answer.blob : answer.message)
      then()
    })
  }

  /** The diff as a table: hunks, the gaps between them, each line with its numbers, its sign and its code. */
  private table(file: CommitFile, patch: string): HTMLElement {
    const read = parsePatch(patch)
    const hunks = this.whitespace ? ignoringWhitespace(read) : read
    const language = languageOf(file.path)
    const split = this.layout === 'split'
    const columns = split ? 4 : 4
    const table = el('table', { class: `diff-table ${split ? 'is-split' : 'is-unified'}`, attrs: { 'data-morph': `table:${file.path}:${this.layout}` } })
    const body = el('tbody')
    table.append(el('colgroup', {}, ...(split ? [el('col', { class: 'diff-col-num' }), el('col', { class: 'diff-col-code' }), el('col', { class: 'diff-col-num' }), el('col', { class: 'diff-col-code' })] : [el('col', { class: 'diff-col-num' }), el('col', { class: 'diff-col-num' }), el('col', { class: 'diff-col-sign' }), el('col', { class: 'diff-col-code' })])), body)
    const text = this.newText(file)
    const lines = text === 'loading' ? null : text
    let drawnLines = 0
    const cap = this.whole.has(this.key(file.path)) ? Number.POSITIVE_INFINITY : MOST_LINES

    const context = (newNumber: number, oldNumber: number, content: string, html: string | undefined): HTMLElement => {
      const line: DiffLine = { kind: 'context', text: content, old: oldNumber, new: newNumber }
      return split ? this.splitRow(line, line, html, html, undefined, undefined) : this.unifiedRow(line, html, undefined)
    }
    /** The unchanged lines between `from` and `to` (new numbers), shown as far as asked, the rest folded in a row. */
    const gap = (index: number, from: number, to: number | null, offset: number): void => {
      const size = to === null ? (lines === null ? null : lines.length - from + 1) : to - from + 1
      if (size !== null && size <= 0) return
      const gapKey = `${this.key(file.path)}#${index}`
      const shown = this.gaps.get(gapKey) ?? { top: 0, bottom: 0 }
      const revealed = (start: number, count: number): void => {
        if (lines === null || count <= 0) return
        const block = lines.slice(start - 1, start - 1 + count)
        const html = highlightLines(block, language) ?? undefined
        block.forEach((content, at) => body.appendChild(context(start + at, start + at - offset, content, html?.[at])))
      }
      if (size !== null && shown.top + shown.bottom >= size) {
        revealed(from, size)
        return
      }
      revealed(from, shown.top)
      const hidden = size === null ? null : size - shown.top - shown.bottom
      const button = (more: string, words: string, title: string): HTMLElement => el('button', { class: 'diff-gap-button', type: 'button', title, attrs: { 'data-gap': gapKey, 'data-gap-more': more, 'data-gap-size': String(size ?? -1), 'data-gap-file': file.path } }, words)
      body.appendChild(
        el(
          'tr',
          { class: 'diff-gap' },
          el(
            'td',
            { attrs: { colspan: String(columns) } },
            icon('chevrons-up-down', { size: 12, class: 'muted' }),
            el('span', { class: 'diff-gap-words', text: hidden === null ? 'the rest of the file, unchanged' : `${num(hidden)} unchanged line${hidden === 1 ? '' : 's'}` }),
            index > 0 ? button('top', `↓ ${MORE}`, `Show ${MORE} lines under the hunk above`) : null,
            button('all', 'all', 'Show every line here'),
            to !== null ? button('bottom', `↑ ${MORE}`, `Show ${MORE} lines over the hunk below`) : null,
            text === 'loading' ? el('span', { class: 'hint' }, icon('loader-circle', { size: 11, class: 'graph-spin' })) : null,
          ),
        ),
      )
      if (size !== null && to !== null) revealed(to - shown.bottom + 1, shown.bottom)
    }

    let previous: Hunk | null = null
    for (const [index, hunk] of hunks.entries()) {
      if (drawnLines >= cap) break
      const from = previous === null ? 1 : previous.newStart + previous.newLines
      if (file.status !== 'added' && file.status !== 'removed') gap(index, from, hunk.newStart - 1, hunk.newStart - hunk.oldStart)
      body.appendChild(el('tr', { class: 'diff-hunk' }, el('td', { attrs: { colspan: String(columns) } }, el('span', { class: 'diff-hunk-place', text: `@@ −${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@` }), hunk.section === '' ? null : el('span', { class: 'diff-hunk-section', text: hunk.section }))))
      // The colours, a side at a time: the new side's lines, then the old side's taken out.
      const newSide = hunk.lines.filter((line) => line.kind !== 'del')
      const oldSide = hunk.lines.filter((line) => line.kind !== 'add')
      const newHtml = highlightLines(newSide.map((line) => line.text), language)
      const oldHtml = highlightLines(oldSide.map((line) => line.text), language)
      const html = new Map<DiffLine, string>()
      newSide.forEach((line, at) => {
        const value = newHtml?.[at]
        if (value !== undefined) html.set(line, value)
      })
      oldSide.forEach((line, at) => {
        const value = oldHtml?.[at]
        if (value !== undefined && line.kind === 'del') html.set(line, value)
      })
      // The words that changed, in each pair of a line taken out and the line put in its place.
      const marks = new Map<DiffLine, Array<[number, number]>>()
      const paired = pairs(hunk)
      for (const pair of paired) {
        if (pair.del === null || pair.add === null || pair.del === pair.add) continue
        const words = wordDiff(pair.del.text, pair.add.text)
        const changed = words.after.reduce((sum, [a, b]) => sum + b - a, 0)
        // A line rewritten through and through is marked whole, by its colour: marking every word would say nothing.
        if (changed > pair.add.text.length * 0.6) continue
        marks.set(pair.del, words.before)
        marks.set(pair.add, words.after)
      }
      if (split) {
        for (const pair of paired) {
          body.appendChild(this.splitRow(pair.del, pair.add, pair.del === null ? undefined : html.get(pair.del), pair.add === null ? undefined : html.get(pair.add), pair.del === null ? undefined : marks.get(pair.del), pair.add === null ? undefined : marks.get(pair.add)))
          drawnLines += 1
        }
      } else {
        for (const line of hunk.lines) {
          body.appendChild(this.unifiedRow(line, html.get(line), marks.get(line)))
          drawnLines += 1
        }
      }
      if (hunk.noNewline.old || hunk.noNewline.new) body.appendChild(el('tr', { class: 'diff-note' }, el('td', { attrs: { colspan: String(columns) } }, `No newline at the end of the file${hunk.noNewline.old && !hunk.noNewline.new ? ', before' : hunk.noNewline.new && !hunk.noNewline.old ? ', after' : ''}.`)))
      previous = hunk
    }
    if (drawnLines >= cap) {
      body.appendChild(el('tr', { class: 'diff-gap' }, el('td', { attrs: { colspan: String(columns) } }, el('span', { class: 'diff-gap-words', text: `The first ${num(cap)} lines.` }), el('button', { class: 'diff-gap-button', type: 'button', text: 'show them all', attrs: { 'data-diff-whole': file.path } }))))
    } else if (previous !== null && file.status !== 'added' && file.status !== 'removed' && reachesOn(read[read.length - 1])) {
      gap(hunks.length, previous.newStart + previous.newLines, null, previous.newStart + previous.newLines - (previous.oldStart + previous.oldLines))
    }
    return el('div', { class: 'diff-scroll', attrs: { 'data-morph': `scroll:${file.path}` } }, table)
  }

  private unifiedRow(line: DiffLine, html: string | undefined, marks: Array<[number, number]> | undefined): HTMLElement {
    const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''
    return el(
      'tr',
      { class: `diff-line is-${line.kind}` },
      el('td', { class: 'diff-num', text: line.old === null ? '' : String(line.old) }),
      el('td', { class: 'diff-num', text: line.new === null ? '' : String(line.new) }),
      el('td', { class: 'diff-sign', text: sign, attrs: { 'aria-label': line.kind === 'add' ? 'added' : line.kind === 'del' ? 'taken out' : 'unchanged' } }),
      el('td', { class: 'diff-code' }, code(line.text, html, marks)),
    )
  }

  private splitRow(del: DiffLine | null, add: DiffLine | null, delHtml: string | undefined, addHtml: string | undefined, delMarks: Array<[number, number]> | undefined, addMarks: Array<[number, number]> | undefined): HTMLElement {
    const same = del !== null && del === add
    const side = (line: DiffLine | null, number: number | null, kind: string, html: string | undefined, marks: Array<[number, number]> | undefined): HTMLElement[] => [
      el('td', { class: `diff-num${line === null ? ' is-empty' : ` is-${kind}`}`, text: number === null ? '' : String(number) }),
      el('td', { class: `diff-code${line === null ? ' is-empty' : ` is-${kind}`}`, attrs: line === null ? {} : { 'aria-label': kind === 'add' ? 'added' : kind === 'del' ? 'taken out' : 'unchanged' } }, line === null ? null : el('span', { class: 'diff-sign-inline', text: kind === 'add' ? '+' : kind === 'del' ? '−' : '' }), line === null ? null : code(line.text, html, marks)),
    ]
    return el('tr', { class: `diff-line ${same ? 'is-context' : 'is-change'}` }, ...side(del, del?.old ?? null, same ? 'context' : 'del', delHtml, delMarks), ...side(add, add?.new ?? null, same ? 'context' : 'add', addHtml, addMarks))
  }

  // ---- what a click does -------------------------------------------------------------

  private onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement
    const copy = target.closest<HTMLElement>('[data-copy]')
    if (copy !== null) {
      event.preventDefault()
      this.host.copy(copy.dataset['copy'] ?? '', copy.dataset['copyWhat'] ?? 'it')
      return
    }
    if (target.closest('[data-commit-back]') !== null) {
      this.host.back()
      return
    }
    const step = target.closest<HTMLElement>('[data-commit-step]')
    if (step !== null) {
      this.host.step(Number(step.dataset['commitStep']))
      return
    }
    const layout = target.closest<HTMLElement>('[data-diff-layout]')
    if (layout !== null) {
      this.setLayout(layout.dataset['diffLayout'] === 'split' ? 'split' : 'unified')
      return
    }
    const toggle = target.closest<HTMLElement>('[data-diff-toggle]')
    if (toggle !== null) {
      this.toggle(toggle.dataset['diffToggle'] === 'wrap' ? 'wrap' : 'whitespace')
      return
    }
    const folder = target.closest<HTMLElement>('[data-folder]')
    if (folder !== null) {
      const path = folder.dataset['folder'] ?? ''
      if (this.collapsed.has(path)) this.collapsed.delete(path)
      else this.collapsed.add(path)
      this.touch()
      return
    }
    const file = target.closest<HTMLElement>('[data-file]')
    if (file !== null) {
      this.file = file.dataset['file'] ?? null
      this.diffView.scrollTop = 0
      this.touch()
      return
    }
    const whole = target.closest<HTMLElement>('[data-diff-whole]')
    if (whole !== null) {
      this.whole.add(this.key(whole.dataset['diffWhole'] ?? ''))
      this.touch()
      return
    }
    const gap = target.closest<HTMLElement>('[data-gap]')
    if (gap !== null) {
      const changed = this.files().find((each) => each.path === gap.dataset['gapFile'])
      if (changed === undefined) return
      const key = gap.dataset['gap'] ?? ''
      const more = gap.dataset['gapMore']
      const size = Number(gap.dataset['gapSize'])
      // The file at the commit is read the first time, and the lines shown once it has come.
      this.readNewText(changed, () => {
        const shown = this.gaps.get(key) ?? { top: 0, bottom: 0 }
        const lines = this.newText(changed)
        const known = size >= 0 ? size : Array.isArray(lines) ? Number.POSITIVE_INFINITY : 0
        if (more === 'all') this.gaps.set(key, { top: known === Number.POSITIVE_INFINITY ? 1_000_000 : known, bottom: 0 })
        else if (more === 'top') this.gaps.set(key, { ...shown, top: shown.top + MORE })
        else this.gaps.set(key, { ...shown, bottom: shown.bottom + MORE })
        this.touch()
      })
    }
  }
}

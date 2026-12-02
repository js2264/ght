/**
 * One of the four columns beside the board (SPECS §6.2): two on the left,
 * on `1` and `2`, and two on the right, on `3` and `4`.
 *
 * chromosomix's columns, one for one (its `ui/SidePanel.ts` argues each part
 * at length):
 *
 * - **Named**, with the key that folds it beside its heading — a shortcut is
 *   printed where the thing it acts on is.
 * - **Foldable**, and the fold is a *preference*, kept in `localStorage`.
 * - **Folded is a tab, not nothing**: a folded column keeps a strip of itself
 *   in the flow, with its mark, its name, its key and a chevron, turned a
 *   quarter so the name reads up the side like a book's spine. Two folded
 *   columns are two tabs side by side, outermost first, because `order` puts
 *   them where their columns would be and nothing measures anything.
 * - **Resizable** by its inner edge, the width remembered beside the fold, and
 *   a double-click on the edge puts the default back.
 *
 * Unlike the store drawer (src/ui/Drawer.ts), a column is *in* the layout: the
 * board gives way to it, which is the difference between a panel and a drawer.
 */

import { el } from './dom'
import { icon, type IconName } from './icons'
import { keyCap, withKey } from './keys'
import { resizeHandle } from './resizeHandle'
import { setChildren } from './morph'

export interface SidePanelSpec {
  /** Stable storage key: renaming the column must not forget a reader's fold. */
  key: string
  title: string
  side: 'left' | 'right'
  /** Order in `.app-body`; the board is 0, so a left column is negative, further out is further from 0. */
  order: number
  defaultWidth: number
  minWidth: number
  maxWidth: number
  mark: IconName
  keys: string
  defaultFolded?: boolean
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === '1') return true
    if (raw === '0') return false
  } catch {
    /* storage refused: the default */
  }
  return fallback
}

function writeFlag(key: string, on: boolean): void {
  try {
    window.localStorage.setItem(key, on ? '1' : '0')
  } catch {
    /* folds correctly for this visit */
  }
}

function readWidth(spec: SidePanelSpec): number | null {
  try {
    const raw = window.localStorage.getItem(`${spec.key}:width`)
    if (raw === null) return null
    const value = Number(raw)
    if (!Number.isFinite(value)) return null
    return Math.max(spec.minWidth, Math.min(spec.maxWidth, value))
  } catch {
    return null
  }
}

function writeWidth(spec: SidePanelSpec, width: number | null): void {
  try {
    if (width === null) window.localStorage.removeItem(`${spec.key}:width`)
    else window.localStorage.setItem(`${spec.key}:width`, String(Math.round(width)))
  } catch {
    /* as above */
  }
}

export class SidePanel {
  readonly el: HTMLElement
  /** The header's button for this column. */
  readonly toggle: HTMLButtonElement
  readonly body = el('div', { class: 'panel-column-body' })

  private readonly tab: HTMLButtonElement
  private readonly head: HTMLElement
  private readonly key: HTMLElement
  private collapsed: boolean
  private width: number
  private readonly listeners = new Set<(open: boolean) => void>()

  constructor(
    readonly spec: SidePanelSpec,
    private readonly onResize: () => void = () => {},
  ) {
    this.collapsed = readFlag(spec.key, spec.defaultFolded ?? false)
    this.width = readWidth(spec) ?? spec.defaultWidth

    this.tab = el(
      'button',
      { class: 'panel-tab', type: 'button', title: withKey(`Show the ${spec.title} panel`, spec.keys), attrs: { 'aria-label': `Show the ${spec.title} panel` } },
      icon(spec.mark, { size: 14, class: 'panel-tab-mark' }),
      el('span', { class: 'panel-tab-title', text: spec.title }),
      keyCap(spec.keys, 'panel-tab-key'),
      icon(spec.side === 'left' ? 'chevron-right' : 'chevron-left', { size: 13, class: 'panel-tab-mark panel-tab-chevron' }),
    )
    this.tab.addEventListener('click', () => this.fold(false))

    const fold = el(
      'button',
      { class: 'panel-column-fold', type: 'button', title: withKey(`Fold the ${spec.title} panel`, spec.keys), attrs: { 'aria-label': `Fold the ${spec.title} panel` } },
      icon(spec.side === 'left' ? 'chevron-left' : 'chevron-right', { size: 14 }),
    )
    fold.addEventListener('click', () => this.fold(true))

    const key = keyCap(spec.keys, 'panel-column-key')
    key.title = `Press ${spec.keys} to fold or open this panel`
    this.key = key

    this.el = el(
      'aside',
      { class: `panel-column panel-column-${spec.side} panel-${spec.key.replace(/^ght:/, '')}`, attrs: { 'aria-label': spec.title } },
      (this.head = el('div', { class: 'panel-column-head' }, icon(spec.mark, { size: 13, class: 'panel-column-mark' }), el('h2', { class: 'panel-column-title', text: spec.title }), key, fold)),
      this.body,
      resizeHandle({
        side: spec.side,
        what: `${spec.title} panel`,
        width: () => this.width,
        resize: (px) => this.setWidth(px),
        commit: () => writeWidth(this.spec, this.width),
        reset: () => {
          this.setWidth(this.spec.defaultWidth)
          writeWidth(this.spec, null)
        },
      }),
      this.tab,
    )
    this.el.style.order = String(spec.order)

    this.toggle = el('button', { class: 'btn btn-icon', type: 'button', attrs: { 'aria-label': `${spec.title} panel` } })
    this.toggle.addEventListener('click', () => this.fold(!this.collapsed))
    this.paint()
  }

  /** A control in the heading, beside its title: the Tree column's full-window button (SPECS §6.6). */
  addHeadAction(node: HTMLElement): void {
    this.head.insertBefore(node, this.key)
  }

  get isOpen(): boolean {
    return !this.collapsed
  }

  /** Fold or open; the board re-measures, and the listeners hear of it. */
  fold(collapsed: boolean): void {
    if (collapsed === this.collapsed) return
    this.collapsed = collapsed
    writeFlag(this.spec.key, collapsed)
    this.paint()
    this.onResize()
    for (const listener of this.listeners) listener(!collapsed)
  }

  toggleFold(): void {
    this.fold(!this.collapsed)
  }

  onFold(listener: (open: boolean) => void): void {
    this.listeners.add(listener)
  }

  /** Fill the column, by morph: what the reader is pointing at survives an update (SPECS §6.5). */
  setContent(...nodes: HTMLElement[]): void {
    setChildren(this.body, ...nodes)
  }

  private setWidth(px: number): void {
    const next = Math.max(this.spec.minWidth, Math.min(this.spec.maxWidth, px))
    if (next === this.width) return
    this.width = next
    this.paint()
    this.onResize()
  }

  private paint(): void {
    this.el.classList.toggle('collapsed', this.collapsed)
    this.el.style.width = this.collapsed ? '' : `${this.width}px`
    this.el.style.minWidth = this.collapsed ? '' : `${this.spec.minWidth}px`
    this.toggle.replaceChildren(icon(this.spec.mark))
    this.toggle.title = withKey(this.collapsed ? `Show the ${this.spec.title} panel` : `Fold the ${this.spec.title} panel`, this.spec.keys)
    this.toggle.setAttribute('aria-expanded', String(!this.collapsed))
  }
}

/**
 * The four columns, outermost first on each side.
 *
 * `1` is **Triage** — what needs you, across every repository on the board —
 * and `2` is **Health** — every repository on the board on one line (SPECS
 * §6.2). They start folded, so a first visit shows the board. `3` is the
 * **Tree** of the selected repository and `4` its **Repository** card, both
 * open from the start because they follow the selection.
 */
export const LEFT_1: SidePanelSpec = {
  key: 'ght:left-1',
  title: 'Triage',
  side: 'left',
  order: -2,
  defaultWidth: 300,
  minWidth: 240,
  maxWidth: 520,
  mark: 'list-todo',
  keys: '1',
  defaultFolded: true,
}

export const LEFT_2: SidePanelSpec = {
  key: 'ght:left-2',
  title: 'Health',
  side: 'left',
  order: -1,
  defaultWidth: 320,
  minWidth: 240,
  maxWidth: 520,
  mark: 'heart-pulse',
  keys: '2',
  defaultFolded: true,
}

export const RIGHT_3: SidePanelSpec = {
  key: 'ght:right-3',
  title: 'Tree',
  side: 'right',
  order: 1,
  defaultWidth: 400,
  minWidth: 240,
  maxWidth: 640,
  mark: 'git-graph',
  keys: '3',
  defaultFolded: true,
}

export const RIGHT_4: SidePanelSpec = {
  key: 'ght:right-4',
  title: 'Repository',
  side: 'right',
  order: 2,
  defaultWidth: 320,
  minWidth: 260,
  maxWidth: 560,
  mark: 'info',
  keys: '4',
}

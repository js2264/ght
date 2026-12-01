/**
 * A dialog: a panel over a backdrop that takes the keyboard while it is up.
 *
 * chromosomix's `ui/Modal.ts`, cut to what ght uses: Escape and a click on the
 * backdrop close it, Tab walks its own controls and nothing behind it (the
 * rest of the page is made `inert` meanwhile), and focus goes back where it
 * came from when it closes.
 */

import { el } from './dom'
import { iconButton } from './icons'

export interface ModalProps {
  title: string
  /** Names the panel `modal-<variant>`, for a dialog that needs its own width. */
  variant?: string
  body(close: () => void): HTMLElement
  onClose?(): void
}

const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]'

export class Modal {
  private closed = false
  private readonly root: HTMLElement
  private readonly previouslyFocused: Element | null
  private readonly onKeyDown: (event: KeyboardEvent) => void
  private readonly inerted: HTMLElement[]

  constructor(private readonly props: ModalProps) {
    this.previouslyFocused = document.activeElement
    const close = (): void => this.close()
    const body = props.body(close)
    const panel = el(
      'div',
      { class: `modal-panel${props.variant === undefined ? '' : ` modal-${props.variant}`}`, attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': props.title } },
      el('header', { class: 'modal-head' }, el('h2', { class: 'modal-title', text: props.title }), iconButton('x', 'Close (Esc)', close, { class: 'btn btn-icon btn-close', size: 16 })),
      body,
    )
    this.root = el('div', { class: 'modal-backdrop' }, panel)
    this.root.addEventListener('mousedown', (event) => {
      if (event.target === this.root) close()
    })
    this.onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
      if (event.key !== 'Tab') return
      const stops = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.tabIndex >= 0)
      if (stops.length === 0) {
        event.preventDefault()
        return
      }
      const first = stops[0]
      const last = stops[stops.length - 1]
      const at = document.activeElement
      if (at === null || !panel.contains(at)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first)?.focus()
      } else if (event.shiftKey && at === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && at === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('keydown', this.onKeyDown, true)
    this.inerted = [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.hasAttribute('inert'))
    for (const node of this.inerted) node.setAttribute('inert', '')
    document.body.appendChild(this.root)
    const first = body.querySelector<HTMLElement>('input, select, textarea') ?? panel.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    window.removeEventListener('keydown', this.onKeyDown, true)
    this.root.remove()
    for (const node of this.inerted) node.removeAttribute('inert')
    if (this.previouslyFocused instanceof HTMLElement && this.previouslyFocused.isConnected) this.previouslyFocused.focus()
    this.props.onClose?.()
  }
}

/** Whether a dialog is up, so the window's keys stand down while it is. */
export function dialogOpen(): boolean {
  return document.querySelector('.modal-backdrop') !== null
}

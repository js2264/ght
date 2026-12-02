/**
 * What an action did, said for a moment over the foot of the window (SPECS
 * §3.8): a done thing in its words, gone after a few seconds; a refusal kept
 * until it is closed, since it says what to do about it.
 */

import type { ActionResult } from '../model'
import { el } from './dom'
import { icon, iconButton } from './icons'

let shelf: HTMLElement | null = null

function home(): HTMLElement {
  if (shelf === null || !shelf.isConnected) {
    shelf = el('div', { class: 'toasts', attrs: { role: 'status', 'aria-live': 'polite' } })
    document.body.appendChild(shelf)
  }
  return shelf
}

export function toast(result: ActionResult): void {
  const node = el('div', { class: `toast${result.ok ? ' is-done' : ' is-refused'}` })
  const close = (): void => node.remove()
  node.append(icon(result.ok ? 'check' : 'triangle-exclamation-point', { size: 14, class: 'toast-mark' }), el('span', { class: 'toast-text', text: result.message }), iconButton('x', 'Close', close, { class: 'btn btn-icon toast-close', size: 13 }))
  home().appendChild(node)
  if (result.ok) setTimeout(close, 6000)
}

/**
 * The draggable edge a column and the drawer share (chromosomix's
 * `ui/resizeHandle.ts`, and its two load-bearing details).
 *
 * **Pointer capture on the handle**: a resize drag routinely leaves the
 * six-pixel strip it started on, and without capture the first fast movement
 * would drop it over the board. **The primary button only**: a right-press
 * would arm a drag the context menu then sits on, with no press left to end it.
 */

import { el } from './dom'

export interface ResizeHandleOptions {
  /** Which side of the owner the handle sits on. A left column's handle is its right edge, so rightward is wider. */
  side: 'left' | 'right'
  /** Named in the tooltip: "Drag to resize the Branches panel". */
  what: string
  width(): number
  resize(px: number): void
  commit(): void
  reset?(): void
}

export function resizeHandle(options: ResizeHandleOptions): HTMLElement {
  const reset = options.reset
  const node = el('div', {
    class: 'panel-column-handle',
    title: `Drag to resize the ${options.what}${reset === undefined ? '' : '; double-click to reset it'}`,
    attrs: { role: 'separator', 'aria-orientation': 'vertical' },
  })
  let start = 0
  let startWidth = 0
  let dragging = false
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    dragging = true
    start = event.clientX
    startWidth = options.width()
    node.setPointerCapture(event.pointerId)
    node.classList.add('is-dragging')
    event.preventDefault()
  })
  node.addEventListener('pointermove', (event) => {
    if (!dragging) return
    const delta = options.side === 'left' ? event.clientX - start : start - event.clientX
    options.resize(startWidth + delta)
  })
  const end = (event: PointerEvent): void => {
    if (!dragging) return
    dragging = false
    node.releasePointerCapture(event.pointerId)
    node.classList.remove('is-dragging')
    options.commit()
  }
  node.addEventListener('pointerup', end)
  node.addEventListener('pointercancel', end)
  if (reset !== undefined) node.addEventListener('dblclick', () => reset())
  return node
}

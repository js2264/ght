/**
 * A right-click menu (SPECS §6.6): what can be done to the thing under the
 * pointer, in groups, where the pointer is.
 *
 * One at a time. It takes the keyboard when it opens — the arrows move, Home
 * and End go to the ends, Enter or Space does the item, Escape closes it and
 * goes no further — and closes on a click elsewhere, a scroll, a resize or a
 * blur of the window. An item that cannot be done says why in its tooltip and
 * stays in its place, greyed, so the menu reads the same every time.
 */

import { el } from './dom'
import { icon, type IconName } from './icons'

export interface MenuItem {
  label: string
  icon?: IconName
  /** A word on the right: a key, a count. */
  hint?: string
  /** It cannot be taken back, or it reaches GitHub: drawn in the danger colour, and confirmed by what it opens. */
  danger?: boolean
  /** Why it cannot be done here, or nothing: it can. */
  disabled?: string
  run(): void
}

export type MenuEntry = MenuItem | { heading: string } | 'separator'

let current: { close(): void } | null = null

/** Close the menu that is open, if one is. */
export function closeMenu(): void {
  current?.close()
}

export function menuOpen(): boolean {
  return current !== null
}

/** Open a menu of `entries` at a point of the window, kept inside it. */
export function openMenu(x: number, y: number, entries: MenuEntry[], label = 'Actions'): void {
  closeMenu()
  const items: HTMLButtonElement[] = []
  const menu = el('div', { class: 'ctx-menu', attrs: { role: 'menu', 'aria-label': label, tabindex: '-1' } })
  for (const entry of entries) {
    if (entry === 'separator') {
      if (menu.lastElementChild !== null && !menu.lastElementChild.classList.contains('ctx-separator')) menu.appendChild(el('div', { class: 'ctx-separator', attrs: { role: 'separator' } }))
      continue
    }
    if ('heading' in entry) {
      menu.appendChild(el('div', { class: 'ctx-heading', text: entry.heading, attrs: { role: 'presentation' } }))
      continue
    }
    const item = el(
      'button',
      {
        class: `ctx-item${entry.danger === true ? ' is-danger' : ''}`,
        type: 'button',
        attrs: { role: 'menuitem', ...(entry.disabled === undefined ? {} : { 'aria-disabled': 'true', title: entry.disabled }) },
      },
      entry.icon === undefined ? el('span', { class: 'ctx-icon' }) : icon(entry.icon, { size: 14, class: 'ctx-icon' }),
      el('span', { class: 'ctx-label', text: entry.label }),
      entry.hint === undefined ? null : el('span', { class: 'ctx-hint', text: entry.hint }),
    )
    item.addEventListener('click', (event) => {
      event.stopPropagation()
      if (entry.disabled !== undefined) return
      close()
      entry.run()
    })
    item.addEventListener('pointerenter', () => item.focus({ preventScroll: true }))
    items.push(item)
    menu.appendChild(item)
  }
  if (menu.lastElementChild?.classList.contains('ctx-separator') === true) menu.lastElementChild.remove()

  const enabled = (): HTMLButtonElement[] => items.filter((item) => item.getAttribute('aria-disabled') !== 'true')
  const move = (delta: number): void => {
    const list = enabled()
    if (list.length === 0) return
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    const next = at < 0 ? (delta > 0 ? 0 : list.length - 1) : (at + delta + list.length) % list.length
    list[next]?.focus()
  }
  const onKey = (event: KeyboardEvent): void => {
    // The menu has the keyboard while it is open: nothing behind it hears a key.
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      close()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const list = enabled()
      ;(event.key === 'Home' ? list[0] : list[list.length - 1])?.focus()
    }
  }
  const onPointer = (event: Event): void => {
    if (!menu.contains(event.target as Node)) close()
  }
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  function close(): void {
    if (current?.close !== close) return
    current = null
    menu.remove()
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('scroll', closeOnScroll, true)
    window.removeEventListener('resize', close)
    window.removeEventListener('blur', close)
    menu.removeEventListener('keydown', onKey)
    // Back to what had the keyboard, unless something else took it since.
    if (opener !== null && (document.activeElement === document.body || document.activeElement === null)) opener.focus({ preventScroll: true })
  }
  const closeOnScroll = (event: Event): void => {
    if (!menu.contains(event.target as Node)) close()
  }
  current = { close }
  menu.addEventListener('keydown', onKey)
  menu.addEventListener('contextmenu', (event) => event.preventDefault())
  document.body.appendChild(menu)
  // Inside the window, whatever its size: flipped left or up where it would spill.
  const box = menu.getBoundingClientRect()
  const left = x + box.width > window.innerWidth - 8 ? Math.max(8, x - box.width) : x
  const top = y + box.height > window.innerHeight - 8 ? Math.max(8, window.innerHeight - 8 - box.height) : y
  menu.style.left = `${Math.round(left)}px`
  menu.style.top = `${Math.round(top)}px`
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('scroll', closeOnScroll, true)
  window.addEventListener('resize', close)
  window.addEventListener('blur', close)
  ;(enabled()[0] ?? menu).focus({ preventScroll: true })
}

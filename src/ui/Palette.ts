/**
 * The command palette: every command and every repository, one box.
 *
 * Typing narrows both at once — a repository is a command too, *go to
 * metaTOR* — and Enter runs the highlighted one. The commands are the
 * registry's (src/ui/commands.ts), so what the palette offers and what the
 * keys do cannot drift apart.
 */

import type { Command } from './commands'
import { el } from './dom'
import { icon } from './icons'
import { keyLabel } from './keys'
import { Modal } from './Modal'

export interface PaletteItem {
  title: string
  hint?: string
  keys?: string
  state?: string
  run(): void
  icon?: Command['icon']
}

/** Whether every word of the query is in the text, in any order. */
export function matches(text: string, query: string): boolean {
  const haystack = text.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => haystack.includes(word))
}

export function openPalette(items: PaletteItem[]): void {
  let chosen = 0
  let shown: PaletteItem[] = items
  const input = el('input', {
    class: 'cx-input palette-input',
    type: 'search',
    placeholder: 'Search commands and repositories',
    attrs: { 'aria-label': 'Search commands and repositories', spellcheck: 'false', autocomplete: 'off' },
  })
  const list = el('div', { class: 'palette-list', attrs: { role: 'listbox' } })

  const modal = new Modal({
    title: 'Commands',
    variant: 'palette',
    body: () => el('div', { class: 'palette' }, input, list),
  })

  const run = (item: PaletteItem | undefined): void => {
    if (item === undefined) return
    modal.close()
    item.run()
  }

  const paint = (): void => {
    shown = items.filter((item) => matches(`${item.title} ${item.hint ?? ''}`, input.value)).slice(0, 60)
    chosen = Math.min(chosen, Math.max(0, shown.length - 1))
    if (shown.length === 0) {
      list.replaceChildren(el('p', { class: 'empty-note', text: 'Nothing matches.' }))
      return
    }
    list.replaceChildren(
      ...shown.map((item, index) => {
        const row = el(
          'button',
          { class: `palette-row${index === chosen ? ' is-chosen' : ''}`, type: 'button', attrs: { role: 'option', 'aria-selected': String(index === chosen) } },
          item.icon === undefined ? el('span', { class: 'palette-icon' }) : icon(item.icon, { size: 15, class: 'palette-icon' }),
          el('span', { class: 'palette-title', text: item.title }),
          item.state === undefined ? null : el('span', { class: 'kbd cmd-state', text: item.state }),
          el('span', { class: 'palette-hint', text: item.hint ?? '' }),
          item.keys === undefined ? null : el('kbd', { class: 'kbd', text: keyLabel(item.keys) }),
        )
        row.addEventListener('click', () => run(item))
        row.addEventListener('mousemove', () => {
          if (chosen === index) return
          chosen = index
          paint()
        })
        return row
      }),
    )
    list.querySelector('.is-chosen')?.scrollIntoView({ block: 'nearest' })
  }

  input.addEventListener('input', () => {
    chosen = 0
    paint()
  })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') chosen = Math.min(shown.length - 1, chosen + 1)
    else if (event.key === 'ArrowUp') chosen = Math.max(0, chosen - 1)
    else if (event.key === 'Enter') {
      event.preventDefault()
      run(shown[chosen])
      return
    } else return
    event.preventDefault()
    paint()
  })
  paint()
}

/** The shortcuts dialog: the registry, grouped, each command with its key. */
export function openShortcuts(commands: Command[]): void {
  const groups = new Map<string, Command[]>()
  for (const command of commands) {
    if (command.keys === undefined) continue
    const list = groups.get(command.group) ?? []
    list.push(command)
    groups.set(command.group, list)
  }
  new Modal({
    title: 'Keyboard shortcuts',
    variant: 'shortcuts',
    body: () =>
      el(
        'div',
        { class: 'shortcuts' },
        ...[...groups.entries()].map(([group, list]) =>
          el(
            'section',
            { class: 'shortcuts-group' },
            el('h3', { class: 'shortcuts-head', text: group }),
            el(
              'dl',
              { class: 'shortcuts-list' },
              ...list.flatMap((command) => [
                el('dt', {}, el('kbd', { class: 'kbd', text: keyLabel(command.keys ?? '') })),
                el('dd', {}, command.title, command.state === undefined ? null : el('span', { class: 'kbd cmd-state', text: command.state })),
              ]),
            ),
          ),
        ),
        el('p', { class: 'hint', text: 'Letters and digits answer when no field has the keyboard; ⌘ and Ctrl chords answer everywhere.' }),
      ),
  })
}

/**
 * Light, dark, or the system's: chromosomix's three-state toggle.
 *
 * The choice is written on `<html data-theme>`, which is the switch chromokit's
 * tokens read in a plain page (chromokit `lib/selectors.mjs`); *system* writes
 * nothing, and `prefers-color-scheme` decides. A press goes to the opposite of
 * what the system shows, then to the system's own, then back to *system*, so
 * the first press always changes what is on screen.
 */

import { el } from './dom'
import { icon, type IconName } from './icons'
import { withKey } from './keys'
import { KEYS } from './commands'

export type ThemeChoice = 'light' | 'dark' | 'system'

const KEY = 'ght:theme'
const ICON: Record<ThemeChoice, IconName> = { system: 'monitor', light: 'sun', dark: 'moon' }

function osPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

function read(): ThemeChoice {
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw === 'light' || raw === 'dark' ? raw : 'system'
  } catch {
    return 'system'
  }
}

function write(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, choice)
  } catch {
    /* themes correctly for this visit */
  }
}

export function applyTheme(choice: ThemeChoice): void {
  if (choice === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', choice)
}

/** Put the stored choice on the page before anything is drawn. A `?theme=` in the address wins, for the gallery. */
export function initTheme(): void {
  const asked = new URLSearchParams(window.location.search).get('theme')
  applyTheme(asked === 'light' || asked === 'dark' ? asked : read())
}

export class ThemeToggle {
  readonly el: HTMLButtonElement
  private choice = read()

  constructor() {
    this.el = el('button', { class: 'btn btn-icon', type: 'button' })
    this.el.addEventListener('click', () => this.cycle())
    this.paint()
  }

  cycle(): void {
    this.choice = this.next()
    write(this.choice)
    applyTheme(this.choice)
    this.paint()
  }

  get state(): ThemeChoice {
    return this.choice
  }

  private next(): ThemeChoice {
    const dark = osPrefersDark()
    const opposite: ThemeChoice = dark ? 'light' : 'dark'
    if (this.choice === 'system') return opposite
    return this.choice === opposite ? (dark ? 'dark' : 'light') : 'system'
  }

  private paint(): void {
    this.el.replaceChildren(icon(ICON[this.choice]))
    this.el.title = withKey(`Theme: ${this.choice}. Press for ${this.next()}`, KEYS.theme)
    this.el.setAttribute('aria-label', this.el.title)
  }
}

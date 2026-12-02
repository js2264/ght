/**
 * The command registry: one description of every action, used three ways.
 *
 * The palette lists it, the shortcuts dialog documents it, and the window's
 * key handler dispatches it — one list, as in chromosomix, because a shortcut
 * that works but is not in the dialog, or a palette entry whose key has
 * drifted, is how command surfaces rot.
 */

import type { IconName } from './icons'

/**
 * Every key the app answers, in one object, so a button's tooltip and the
 * registry cannot disagree about it.
 *
 * - **The views are the first keys of the row under the left hand**: `q`
 *   `w` `e` `r` `t` — commits, pull requests, Actions, issues, releases —
 *   matched by their place, so on any layout they are the same keys
 *   (src/ui/keys.ts). Refresh and the theme are chords: `⌘R`, `⌘T`.
 * - **The columns are the digit row, by place**: `1` and `2` the two columns
 *   left of the board, `3` and `4` the two right of it (SPECS §6.2), as
 *   chromosomix folds its columns.
 * - **The drawer is the backslash** (SPECS §6.1): punctuation, so it cannot
 *   collide with a view's letter, as chromosomix's store drawer is.
 */
export const KEYS = {
  commits: '@q',
  pulls: '@w',
  actions: '@e',
  issues: '@r',
  releases: '@t',
  drawer: '\\',
  left1: '1',
  left2: '2',
  right3: '3',
  right4: '4',
  palette: 'mod+k',
  shortcuts: '?',
  find: '/',
  /** A chord: the desktop app gives it to the page; a browser tab keeps ⌘T for a new tab, and the theme stays on the header's button. */
  theme: 'mod+t',
  refresh: 'mod+r',
  next: 'j',
  previous: 'k',
  /** The selected card one place later or earlier, by hand (SPECS §5.5): the keyboard's drag. */
  later: 'shift+j',
  earlier: 'shift+k',
  open: 'o',
  settings: ',',
  /** The status bar's two panels (SPECS §6.3): `n` for notifications, `f` for the feed. */
  inbox: 'n',
  feed: 'f',
  /** The full-window Tree (SPECS §6.6): the history, across the window. */
  tree: 'g',
} as const

export type KeyName = keyof typeof KEYS

export interface Command {
  id: string
  title: string
  /** What it does, in the palette's second column. */
  hint?: string
  /** The group it is listed under in the shortcuts dialog. */
  group: 'Views' | 'Panels' | 'Board' | 'App'
  keys?: string
  icon?: IconName
  /** `on` / `off` after a toggle's title, as chromosomix wears a state. */
  state?: string
  run(): void
}

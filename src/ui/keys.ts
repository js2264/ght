/**
 * Which key was pressed, and how a key is printed.
 *
 * Keys are written as `mod+p`, `?`, `\`, `1`. `mod` is ⌘ on a Mac and Ctrl
 * elsewhere. Most keys are matched by what they type; **the digits are matched
 * by where they are** (`Digit1`), as chromosomix matches them, because they
 * are chosen for their place — `1` and `2` fold the two columns on the left,
 * `3` and `4` the two on the right — and on AZERTY the bare key with the 1 on
 * it types `&`. **The backslash** is matched by its place too: `Backslash` on
 * every layout, and `IntlBackslash`, the key a European Mac has beside the
 * left Shift, which is where such a keyboard puts it. **A letter written with
 * an `@`** — the views' `@q` `@w` `@e` — is the key where a QWERTY keyboard
 * has that letter (`KeyQ`), whatever another layout prints on it: the views
 * are chosen for being the first keys of the row under the left hand.
 */

export function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
}

interface Parsed {
  mods: string[]
  key: string
}

function parse(keys: string): Parsed {
  if (keys === '+' || keys.endsWith('++')) return { mods: keys.split('+').slice(0, -2), key: '+' }
  const parts = keys.split('+')
  return { mods: parts.slice(0, -1), key: parts[parts.length - 1] ?? '' }
}

/**
 * Does this event match a binding such as `mod+p`, `shift+j`, `?`, `\` or `1`.
 *
 * A letter is two keys, with Shift and without — `j` walks the board and
 * `shift+j` moves the card — so a bare letter does not answer under Shift. Any
 * other character answers whether or not Shift typed it (`?` needs it on most
 * keyboards).
 */
export function matchesKeys(event: KeyboardEvent, keys: string): boolean {
  const { mods, key } = parse(keys)
  if (mods.includes('mod')) {
    if (!(isMac() ? event.metaKey : event.ctrlKey)) return false
    if (event.altKey) return false
  } else if (event.ctrlKey || event.metaKey || event.altKey) {
    // A bare key never fires under a modifier: those chords are the browser's
    // and the system's, and AltGr (sent as Ctrl and Alt) is a third level of
    // the key rather than a shortcut.
    return false
  }
  const letter = /^@?[a-z]$/i.test(key)
  if (letter && mods.includes('shift') !== event.shiftKey) return false
  return pressed(event, key)
}

function pressed(event: KeyboardEvent, key: string): boolean {
  // By place; an event that says no place (a synthetic one) by what it typed.
  if (/^@[a-z]$/i.test(key)) {
    const letter = key.slice(1)
    return event.code === `Key${letter.toUpperCase()}` || ((event.code ?? '') === '' && typeof event.key === 'string' && event.key.toLowerCase() === letter.toLowerCase())
  }
  if (/^\d$/.test(key)) return event.code === `Digit${key}` || event.key === key
  if (key === '\\') return event.code === 'Backslash' || event.code === 'IntlBackslash' || event.key === '\\'
  return typeof event.key === 'string' && event.key.toLowerCase() === key.toLowerCase()
}

/** How a binding is printed: `⌘P` on a Mac, `Ctrl+P` elsewhere, a bare key as itself. */
export function keyLabel(keys: string): string {
  const parsed = parse(keys)
  const mods = parsed.mods
  const key = parsed.key.replace(/^@(?=[a-z]$)/i, '')
  const cap = key === '\\' ? '\\' : key.length === 1 ? key.toUpperCase() : key
  if (mods.length === 0) return key === '\\' ? '\\' : key
  const words = mods.map((mod) => (mod === 'mod' ? (isMac() ? '⌘' : 'Ctrl+') : mod === 'shift' ? (isMac() ? '⇧' : 'Shift+') : `${mod}+`))
  return `${words.join('')}${cap}`
}

/** A tooltip with its key: *Commits (c)*. Never on a dead control (SPECS §6.4). */
export function withKey(text: string, keys: string | undefined): string {
  return keys === undefined ? text : `${text} (${keyLabel(keys)})`
}

/** A key cap: a `kbd` with the label in it. */
export function keyCap(keys: string, extra = ''): HTMLElement {
  const node = document.createElement('kbd')
  node.className = extra === '' ? 'kbd' : `kbd ${extra}`
  node.textContent = keyLabel(keys)
  return node
}

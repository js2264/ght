/**
 * The small marks every card is made of: a state's ring, a person's avatar,
 * a label, a count.
 *
 * A state is drawn with chromokit's own ring (`.cx-ring`), whose **shape**
 * says the state as well as its colour — done filled, running an arc that
 * turns, failed struck through, queued dotted, stale dashed — and whose title
 * says it in words. Colour is never the only cue (chromokit's rule).
 */

import type { JobState, Label, Person } from '../model'
import { STATE_WORDS } from '../engine/states'
import { el, link } from './dom'

/** A state's ring, with its words as the tooltip. */
export function ring(state: JobState, title?: string, extra = ''): HTMLElement {
  return el('span', {
    class: extra === '' ? 'cx-ring' : `cx-ring ${extra}`,
    attrs: { 'data-state': state, role: 'img', 'aria-label': title ?? STATE_WORDS[state] },
    title: title ?? STATE_WORDS[state],
  })
}

/** A state's chip: the ring and the word, in a pill. */
export function stateChip(state: JobState, words?: string): HTMLElement {
  return el('span', { class: 'cx-state', attrs: { 'data-state': state } }, ring(state, undefined, ''), words ?? STATE_WORDS[state])
}

const MONOGRAM_HUES = 7

/**
 * A person's face: their avatar, or a monogram when there is none to fetch —
 * a commit whose email matches no account, or the demo, which fetches nothing.
 *
 * The monogram's tint comes from the login, so the same person is the same
 * tint everywhere; it is the plot series' palette (`--cx-series-*`), which
 * chromokit keeps for telling things apart, and the letter is the cue that
 * carries it.
 */
export function avatar(person: Person, size = 18): HTMLElement {
  const label = person.bot ? `${person.name} (bot)` : person.name
  if (person.avatar !== null) {
    const image = el('img', {
      class: 'avatar',
      attrs: { src: sized(person.avatar, size * 2), alt: '', width: String(size), height: String(size), loading: 'lazy', decoding: 'async' },
    })
    return wrap(person, image, label)
  }
  let hash = 0
  for (const char of person.name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const letter = (person.name.replace(/^[^A-Za-z0-9]+/, '')[0] ?? '?').toUpperCase()
  const mono = el('span', {
    class: `avatar avatar-mono${person.bot ? ' is-bot' : ''}`,
    text: letter,
    attrs: { 'aria-hidden': 'true', 'data-hue': String((hash % MONOGRAM_HUES) + 1) },
  })
  mono.style.setProperty('--avatar-size', `${size}px`)
  return wrap(person, mono, label)
}

function wrap(person: Person, face: HTMLElement, label: string): HTMLElement {
  if (person.url === null) return el('span', { class: 'person', title: label }, face)
  return link(person.url, { class: 'person', title: label, attrs: { 'aria-label': label } }, face)
}

/** GitHub serves an avatar at any size; ask for twice the drawn one, for a sharp edge. */
function sized(url: string, px: number): string {
  try {
    const parsed = new URL(url)
    if (parsed.hostname.endsWith('githubusercontent.com') || parsed.hostname === 'github.com') {
      parsed.searchParams.set('s', String(px))
      return parsed.toString()
    }
  } catch {
    /* not a URL GitHub made: use it as it is */
  }
  return url
}

/**
 * A label: its name, with a dot of the colour its repository gave it.
 *
 * The colour is the label's own — data, not decoration — and the dot is small
 * enough that it can never be the only thing that says which label it is.
 */
export function labelChip(label: Label): HTMLElement {
  const dot = el('span', { class: 'label-dot', attrs: { 'aria-hidden': 'true' } })
  dot.style.background = /^[0-9a-f]{6}$/i.test(label.color) ? `#${label.color}` : 'var(--cx-text-faint)'
  return el('span', { class: 'label-chip', title: label.name }, dot, label.name)
}

/** A count in chromokit's small box. */
export function count(value: number, title?: string): HTMLElement {
  return el('span', { class: 'cx-count', text: String(value), ...(title === undefined ? {} : { title }) })
}

/** Grouped digits, en-US, as chromosomix prints a count. */
export function num(value: number): string {
  return value.toLocaleString('en-US')
}

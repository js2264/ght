/**
 * Times as a reader says them: *just now*, *4 min ago*, *3 h ago*, *2 d ago*,
 * then the date.
 *
 * A relative time goes stale as it sits on screen, so every one is drawn as a
 * `<time>` carrying its instant, and one ticker rewrites them all every
 * fifteen seconds ({@link startTicker}): a card whose repository has not
 * changed is never redrawn just to say *5 min* instead of *4 min*. The exact
 * time is the element's tooltip.
 */

import { now } from '../clock'
import { el } from './dom'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function ago(iso: string, at = now()): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''
  const delta = Math.max(0, at - then)
  if (delta < 45_000) return 'just now'
  if (delta < HOUR) return `${Math.max(1, Math.round(delta / MINUTE))} min ago`
  if (delta < DAY) return `${Math.round(delta / HOUR)} h ago`
  if (delta < 30 * DAY) return `${Math.round(delta / DAY)} d ago`
  const date = new Date(then)
  const sameYear = date.getUTCFullYear() === new Date(at).getUTCFullYear()
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' })
}

/** A short span: `42 s`, `3 min 10 s`, `1 h 05 min`. */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
}

/** The exact time, for a tooltip: local, 24-hour, with the zone. */
export function exact(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}

/** A relative time that keeps itself current. */
export function timeAgo(iso: string, extra = ''): HTMLElement {
  const node = el('time', {
    class: extra === '' ? 'ago' : `ago ${extra}`,
    text: ago(iso),
    title: exact(iso),
    attrs: { datetime: iso },
  })
  node.dataset['ago'] = iso
  return node
}

/** A running clock since an instant, for a run that has not finished: `3 min 10 s`. */
export function elapsed(iso: string, extra = ''): HTMLElement {
  const node = el('span', { class: extra === '' ? 'elapsed' : `elapsed ${extra}`, text: span(now() - Date.parse(iso)) })
  node.dataset['since'] = iso
  return node
}

let ticker: ReturnType<typeof setInterval> | null = null

/** Rewrite every relative time and running clock in a root, now and on a timer. */
export function startTicker(root: ParentNode, every = 1000): void {
  if (ticker !== null) clearInterval(ticker)
  const paint = (): void => {
    const at = now()
    for (const node of root.querySelectorAll<HTMLElement>('[data-ago]')) {
      const text = ago(node.dataset['ago'] ?? '', at)
      if (node.textContent !== text) node.textContent = text
    }
    for (const node of root.querySelectorAll<HTMLElement>('[data-since]')) {
      const text = span(at - Date.parse(node.dataset['since'] ?? ''))
      if (node.textContent !== text) node.textContent = text
    }
  }
  paint()
  ticker = setInterval(paint, every)
}

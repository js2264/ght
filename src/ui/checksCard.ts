/**
 * A commit's checks, one by one, over its ring (SPECS §5.1): asked of the
 * engine once the pointer has rested on a ring for a moment — one small
 * GraphQL query — kept for that commit as long as its ring says the same, and
 * shown in a card the pointer can move into, to follow a check to its run.
 * Escape, or leaving both, puts it away.
 */

import type { Action, ActionResult, CheckItem } from '../model'
import { STATE_WORDS } from '../engine/states'
import { el, link } from './dom'
import { ring } from './marks'

const REST = 250
const LINGER = 220

export class ChecksCard {
  readonly el = el('div', { class: 'checks-card', attrs: { role: 'tooltip', hidden: '' } })
  private readonly kept = new Map<string, CheckItem[] | string>()
  private trigger: HTMLElement | null = null
  private showing: ReturnType<typeof setTimeout> | null = null
  private hiding: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly act: (action: Action) => Promise<ActionResult>) {
    window.addEventListener('mouseover', (event) => {
      const target = event.target instanceof Element ? event.target : null
      if (target === null) return
      if (this.el.contains(target)) {
        this.stay()
        return
      }
      const mark = target.closest<HTMLElement>('[data-checks-sha]')
      if (mark === null) return
      this.stay()
      if (mark === this.trigger && !this.el.hidden) return
      if (this.showing !== null) clearTimeout(this.showing)
      this.showing = setTimeout(() => this.show(mark), REST)
    })
    window.addEventListener('mouseout', (event) => {
      const from = event.target instanceof Element ? event.target : null
      if (from === null || (from.closest('[data-checks-sha]') === null && !this.el.contains(from))) return
      const to = event.relatedTarget instanceof Element ? event.relatedTarget : null
      if (to !== null && (this.el.contains(to) || to.closest('[data-checks-sha]') === from.closest('[data-checks-sha]'))) return
      if (this.showing !== null) clearTimeout(this.showing)
      this.showing = null
      this.hiding = setTimeout(() => this.hide(), LINGER)
    })
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.el.hidden) this.hide()
    })
    window.addEventListener('scroll', () => this.hide(), { capture: true, passive: true })
  }

  private stay(): void {
    if (this.hiding !== null) clearTimeout(this.hiding)
    this.hiding = null
  }

  hide(): void {
    this.el.hidden = true
    this.trigger = null
  }

  private show(mark: HTMLElement): void {
    const repo = mark.dataset['checksRepo'] ?? ''
    const sha = mark.dataset['checksSha'] ?? ''
    // The same commit, its ring saying something else: what is kept says something old.
    const key = `${repo}@${sha}@${mark.dataset['checksState'] ?? ''}`
    this.trigger = mark
    // Put in the page on its first showing: the page may have been rebuilt since the card was made.
    if (!this.el.isConnected) document.body.appendChild(this.el)
    const box = mark.getBoundingClientRect()
    this.el.style.left = `${Math.max(8, Math.min(box.left - 8, window.innerWidth - 340))}px`
    const below = box.bottom + 260 < window.innerHeight
    this.el.style.top = below ? `${box.bottom + 6}px` : ''
    this.el.style.bottom = below ? '' : `${window.innerHeight - box.top + 6}px`
    this.el.hidden = false
    const held = this.kept.get(key)
    if (held !== undefined) {
      this.fill(held, sha)
      return
    }
    this.fill('Reading the checks…', sha)
    void this.act({ kind: 'checks', repo, sha }).then((answer) => {
      const value = answer.ok ? (answer.checks ?? []) : answer.message
      if (answer.ok) this.kept.set(key, value)
      if (this.trigger === mark) this.fill(value, sha)
    })
  }

  private fill(value: CheckItem[] | string, sha: string): void {
    if (typeof value === 'string') {
      this.el.replaceChildren(el('p', { class: 'checks-card-note', text: value }))
      return
    }
    const fine = value.filter((check) => check.state === 'done' || check.state === 'bypassed').length
    this.el.replaceChildren(
      el('p', { class: 'checks-card-head' }, `${fine} of ${value.length} checks fine on `, el('code', { text: sha.slice(0, 7) })),
      value.length === 0
        ? el('p', { class: 'checks-card-note', text: 'No check ran on this commit.' })
        : el(
            'ul',
            { class: 'checks-card-list' },
            ...value.map((check) =>
              el(
                'li',
                { class: 'checks-card-row' },
                ring(check.state, STATE_WORDS[check.state]),
                check.url === null ? el('span', { class: 'checks-card-name', text: check.name }) : link(check.url, { class: 'checks-card-name', text: check.name, title: `${check.name}: ${STATE_WORDS[check.state]}, on GitHub` }),
                check.workflow === null ? null : el('span', { class: 'checks-card-flow', text: check.workflow }),
                el('span', { class: 'checks-card-word', text: STATE_WORDS[check.state] }),
              ),
            ),
          ),
    )
  }
}

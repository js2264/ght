// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { fixClock } from '../src/clock'
import { demoRepos } from '../src/demo/data'
import { DEMO_LAYOUT } from '../src/demo/engine'
import { emptySnapshot } from '../src/engine/client'
import type { RepoState, Snapshot } from '../src/model'
import { Board } from '../src/ui/board/Board'
import { el } from '../src/ui/dom'
import { morph, setChildren } from '../src/ui/morph'

const NOW = Date.parse('2026-12-01T16:00:00Z')

describe('the morph', () => {
  it('keeps every element that is still the same thing, and brings its text and attributes up to date', () => {
    const live = el('ol', {}, el('li', { text: 'one', attrs: { 'data-key': 'a', title: 'old' } }), el('li', { text: 'two', attrs: { 'data-key': 'b' } }))
    document.body.replaceChildren(live)
    const [a, b] = [...live.children]
    morph(live, el('ol', {}, el('li', { text: 'two!', attrs: { 'data-key': 'b' } }), el('li', { text: 'one', attrs: { 'data-key': 'a', title: 'new' } }), el('li', { text: 'three', attrs: { 'data-key': 'c' } })))
    expect([...live.children].map((node) => node.textContent)).toEqual(['two!', 'one', 'three'])
    expect(live.children[0]).toBe(b)
    expect(live.children[1]).toBe(a)
    expect(a?.getAttribute('title')).toBe('new')
    morph(live, el('ol', {}, el('li', { text: 'three', attrs: { 'data-key': 'c' } })))
    expect([...live.children].map((node) => node.getAttribute('data-key'))).toEqual(['c'])
  })

  it('leaves what the reader did: an open details, a focused field’s value, a running animation', () => {
    const details = el('details', {}, el('summary', { text: 'bots' }))
    const field = el('input', { value: 'typed' })
    const card = el('article', { class: 'card is-updated' }, details, field)
    document.body.replaceChildren(card)
    details.open = true
    field.focus()
    field.value = 'typed more'
    morph(card, el('article', { class: 'card' }, el('details', {}, el('summary', { text: 'bots (2)' })), el('input', { value: 'typed' })))
    expect(details.open).toBe(true)
    expect(details.textContent).toBe('bots (2)')
    expect(field.value).toBe('typed more')
    expect(document.activeElement).toBe(field)
    expect(card.classList.contains('is-updated')).toBe(true)
  })

  it('replaces an element that became another thing', () => {
    const parent = el('div', {}, el('section', { attrs: { 'data-key': 'meta:x' } }))
    setChildren(parent, el('article', { attrs: { 'data-key': 'meta:x' } }))
    expect(parent.firstElementChild?.tagName).toBe('ARTICLE')
  })
})

describe('the board under a stream of changes', () => {
  beforeEach(() => {
    fixClock(NOW)
    window.localStorage.clear()
    window.requestAnimationFrame = (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0)
  })

  function snapshotOf(repos: RepoState[]): Snapshot {
    return { ...emptySnapshot('demo'), repos, layout: DEMO_LAYOUT, status: { ...emptySnapshot('demo').status, owners: ['js2264', 'koszullab'], state: 'live' } }
  }

  function touched(repos: RepoState[], key: string): RepoState[] {
    return repos.map((state) => (state.repo.key === key ? { ...state, activity: new Date(NOW).toISOString(), runs: state.runs.map((run) => ({ ...run })) } : state))
  }

  it('keeps a card’s elements, and the dropdown with the keyboard, when its repository changes', () => {
    const board = new Board({ onSelect: () => {}, onRefresh: () => {}, onLayout: () => {} })
    document.body.replaceChildren(board.el)
    const repos = demoRepos(NOW)
    board.update(snapshotOf(repos))
    const key = 'koszullab/metaTOR'
    const card = document.querySelector<HTMLElement>(`.repo-card[data-key="${key}"]`)
    const select = card?.querySelector('select')
    const title = card?.querySelector('.card-name')
    expect(select).not.toBeNull()
    select?.focus()

    const next = touched(repos, key)
    board.update(snapshotOf(next))
    // Held back while the dropdown has the keyboard: not one element replaced.
    expect(document.querySelector(`.repo-card[data-key="${key}"]`)).toBe(card)
    expect(card?.querySelector('select')).toBe(select)
    expect(document.activeElement).toBe(select)

    select?.blur()
    board.update(snapshotOf(touched(next, key)))
    // Drawn again once it lets go, by morph: the same elements, brought up to date.
    expect(document.querySelector(`.repo-card[data-key="${key}"]`)).toBe(card)
    expect(card?.querySelector('select')).toBe(select)
    expect(card?.querySelector('.card-name')).toBe(title)
  })

  it('keeps the toolbar’s controls across updates, so a tooltip under the pointer stays', () => {
    const board = new Board({ onSelect: () => {}, onRefresh: () => {}, onLayout: () => {} })
    document.body.replaceChildren(board.el)
    const repos = demoRepos(NOW)
    board.update(snapshotOf(repos))
    const toggles = [...document.querySelectorAll('.view-bar button')]
    board.update(snapshotOf(touched(repos, 'js2264/chromosomix')))
    board.update(snapshotOf(touched(repos, 'js2264/chromokit')))
    expect([...document.querySelectorAll('.view-bar button')]).toEqual(toggles)
  })
})

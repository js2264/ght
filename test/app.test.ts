// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { App } from '../src/app/App'
import { fixClock } from '../src/clock'
import { DemoEngine } from '../src/demo/engine'

/** The window, on the still demo, as the gallery opens it. */
function mount(): { app: App; engine: DemoEngine } {
  fixClock(Date.parse('2026-12-01T16:00:00Z'))
  const engine = new DemoEngine({ still: true })
  const app = new App(engine)
  document.body.replaceChildren(app.el)
  return { app, engine }
}

function press(key: string, code = ''): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }))
}

async function frame(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('the window', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.location.hash = ''
    // jsdom has neither of these.
    window.requestAnimationFrame = (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0)
    Element.prototype.scrollIntoView = function () {}
  })

  it('draws a card per repository, archived ones left out', () => {
    mount()
    const cards = document.querySelectorAll('.repo-card[data-key]')
    expect(cards.length).toBeGreaterThan(15)
    expect(document.querySelector('.repo-card[data-key="js2264/maraina_code"]')).toBeNull()
  })

  it('switches views on c, p and a, and writes the view in the address', () => {
    mount()
    press('p')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Pull requests')
    expect(document.querySelector('.queue-card[data-queue="review"]')).not.toBeNull()
    expect(window.location.hash).toBe('#pulls')
    press('a')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Actions')
    press('c')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Commits')
  })

  it('opens the drawer on the backslash, by owner, and closes it on Escape', () => {
    mount()
    press('\\', 'Backslash')
    const drawer = document.querySelector('.drawer')
    expect(drawer?.classList.contains('collapsed')).toBe(false)
    const owners = [...document.querySelectorAll('.drawer-owner-name')].map((node) => node.textContent)
    expect(owners).toEqual(['js2264', 'koszullab'])
    ;(document.activeElement as HTMLElement | null)?.blur()
    press('Escape')
    expect(drawer?.classList.contains('collapsed')).toBe(true)
  })

  it('folds and opens the columns on the digits, by place', () => {
    mount()
    const repository = document.querySelector('.panel-right-4')
    const tree = document.querySelector('.panel-right-3')
    expect(repository?.classList.contains('collapsed')).toBe(false)
    expect(tree?.classList.contains('collapsed')).toBe(true)
    press('&', 'Digit1') // AZERTY's 1 key
    expect(document.querySelector('.panel-left-1')?.classList.contains('collapsed')).toBe(false)
    press('3', 'Digit3')
    press('4', 'Digit4')
    expect(tree?.classList.contains('collapsed')).toBe(false)
    expect(repository?.classList.contains('collapsed')).toBe(true)
  })

  it('selects with j, and the Repository column follows', async () => {
    mount()
    press('j')
    await frame()
    const selected = document.querySelector('.repo-card.is-selected')
    expect(selected).not.toBeNull()
    expect(document.querySelector('.panel-right-4 .column-card-title')?.textContent).toBe(selected?.getAttribute('data-key'))
    expect(window.location.hash).toBe(`#commits/${selected?.getAttribute('data-key')}`)
  })

  it('opens the palette on the chord and the shortcuts on ?', () => {
    mount()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }))
    expect(document.querySelector('.palette')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('.modal-panel .btn-close')?.click()
    press('?')
    const keys = [...document.querySelectorAll('.shortcuts-list kbd')].map((node) => node.textContent)
    expect(keys).toEqual(expect.arrayContaining(['c', 'p', 'a', '\\', '1', '2', '3', '4']))
  })

  it('gives every card a link to its repository on GitHub, opening a new tab', () => {
    mount()
    for (const card of document.querySelectorAll('.repo-card[data-key]')) {
      const name = card.querySelector<HTMLAnchorElement>('.card-name')
      expect(name?.href).toBe(`https://github.com/${card.getAttribute('data-key')}`)
      expect(name?.target).toBe('_blank')
      expect(name?.rel).toContain('noopener')
    }
  })
})

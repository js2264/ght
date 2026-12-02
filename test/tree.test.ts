// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../src/app/App'
import { fixClock } from '../src/clock'
import { DemoEngine } from '../src/demo/engine'

/**
 * The full-window Tree (SPECS §6.6) on the still demo, whose chromosomix has a
 * working clone with files changed and a commit not pushed (src/demo/working.ts).
 */

function mount(): { app: App; engine: DemoEngine } {
  fixClock(Date.parse('2026-12-01T16:00:00Z'))
  const engine = new DemoEngine({ still: true })
  const app = new App(engine)
  document.body.replaceChildren(app.el)
  return { app, engine }
}

function press(key: string, code = ''): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }))
}

async function frame(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

const tree = (): HTMLElement | null => document.querySelector<HTMLElement>('.tree-window')
const open = (): boolean => tree()?.hasAttribute('hidden') === false
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.tree-row')]
const file = (path: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('.clone-file')].find((node) => node.textContent?.includes(path))

/** Select a repository's card, and open the full window on it with `g`. */
async function openOn(key: string): Promise<void> {
  document.querySelector<HTMLElement>(`.repo-card[data-key="${key}"]`)?.click()
  await frame()
  press('g', 'KeyG')
  await frame()
}

const listening: Array<[string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined]> = []
const addListener = window.addEventListener.bind(window)
window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
  listening.push([type, listener, options])
  addListener(type, listener, options)
}) as typeof window.addEventListener

const copied: string[] = []

describe('the full-window Tree', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.history.replaceState(null, '', '/?still')
    copied.length = 0
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) } })
  })

  afterEach(() => {
    for (const [type, listener, options] of listening.splice(0)) window.removeEventListener(type, listener, options)
    document.body.replaceChildren()
  })

  it('opens over the columns and the board, from the button beside Tree’s heading or on g, and closes on its ✕ or Escape', async () => {
    mount()
    expect(open()).toBe(false)
    await openOn('js2264/chromosomix')
    expect(open()).toBe(true)
    expect(document.querySelector<HTMLSelectElement>('.tree-repo')?.value).toBe('js2264/chromosomix')
    press('Escape')
    expect(open()).toBe(false)
    // The selection outlives the window: Escape closed it, and let go of nothing else.
    expect(document.querySelector('.repo-card.is-selected')?.getAttribute('data-key')).toBe('js2264/chromosomix')
    press('3', 'Digit3')
    await frame()
    const button = document.querySelector<HTMLButtonElement>('.panel-column-head .panel-column-action')
    expect(button?.title).toMatch(/full window/)
    button?.click()
    await frame()
    expect(open()).toBe(true)
    document.querySelector<HTMLButtonElement>('.tree-close')?.click()
    expect(open()).toBe(false)
  })

  it('draws one row per commit with what points at it, every name a link, and copies the whole SHA from the short one', async () => {
    const { engine } = mount()
    await openOn('js2264/chromosomix')
    const working = engine.snapshot().working
    expect(working?.state).toBe('ready')
    expect(rows()).toHaveLength(working?.commits.length ?? -1)
    const head = rows()[0] as HTMLElement
    // The commit checked out, made here and not pushed: its branch marked current, with no link to GitHub's copy of it.
    expect(head.classList.contains('is-head')).toBe(true)
    expect(head.querySelector('.tree-ref.is-current')?.textContent).toBe('js/deck-structure')
    expect(head.querySelector('.tree-subject')?.getAttribute('href')).toMatch(/^https:\/\/github\.com\/js2264\/chromosomix\/commit\/[0-9a-f]{40}$/)
    // GitHub's copy of the branch, behind it, is a link to the branch on GitHub.
    const remote = document.querySelector<HTMLAnchorElement>('a.tree-ref.is-remote')
    expect(remote?.href).toBe('https://github.com/js2264/chromosomix/tree/js/deck-structure')
    const sha = head.querySelector<HTMLButtonElement>('.tree-sha')
    expect(sha?.textContent).toHaveLength(7)
    sha?.click()
    await frame()
    expect(copied).toEqual([head.dataset['sha']])
    expect(document.querySelector('.toast')?.textContent).toMatch(/Copied the full SHA/)
    // The commit chosen is read whole, at the side.
    expect(document.querySelector('.tree-detail-subject')?.textContent).toBe(working?.commits[0]?.subject)
    expect(document.querySelectorAll('.tree-file').length).toBeGreaterThan(0)
  })

  it('moves along the commits on j and k, and filters them by what they say', async () => {
    mount()
    await openOn('js2264/chromosomix')
    const chosen = (): string | undefined => document.querySelector<HTMLElement>('.tree-row.is-selected')?.dataset['sha']
    const first = chosen()
    press('j', 'KeyJ')
    await frame()
    expect(chosen()).toBe(rows()[1]?.dataset['sha'])
    press('k', 'KeyK')
    await frame()
    expect(chosen()).toBe(first)
    const filter = document.querySelector<HTMLInputElement>('.tree-filter-input')
    if (filter === null) throw new Error('no filter')
    filter.value = 'refine on zoom'
    filter.dispatchEvent(new Event('input', { bubbles: true }))
    await frame()
    const shown = rows().filter((node) => !node.classList.contains('is-faded'))
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.every((node) => /refine on zoom/i.test(node.textContent ?? ''))).toBe(true)
    expect(document.querySelector('.tree-filter-count')?.textContent).toMatch(/^\d+ of \d+$/)
  })

  it('opens a menu on a right-click — copy, GitHub, what the clone can do — that the keyboard walks and Escape closes', async () => {
    mount()
    await openOn('js2264/chromosomix')
    const target = rows()[3] as HTMLElement
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }))
    const menu = document.querySelector<HTMLElement>('.ctx-menu')
    const labels = [...(menu?.querySelectorAll('.ctx-label') ?? [])].map((node) => node.textContent)
    expect(labels).toEqual(expect.arrayContaining(['Copy the SHA', 'Open on GitHub', 'Make a branch here…', 'Cherry-pick onto js/deck-structure…', 'Revert in js/deck-structure…', 'Reset js/deck-structure to here…']))
    expect(document.activeElement?.textContent).toMatch(/Copy the SHA/)
    menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement?.textContent).toMatch(/Copy the short SHA/)
    menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector('.ctx-menu')).toBeNull()
    // Escape went to the menu, not to the window.
    expect(open()).toBe(true)
    // A branch's own menu: switch, merge, push, rename, delete.
    document.querySelector<HTMLElement>('.tree-ref.is-branch')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }))
    const branchLabels = [...document.querySelectorAll('.ctx-menu .ctx-label')].map((node) => node.textContent)
    expect(branchLabels).toEqual(expect.arrayContaining(['Rename…', 'Delete here…']))
  })

  it('stages, commits, and stops a cherry-pick on its conflict until a side is taken and it goes on', async () => {
    const { engine } = mount()
    await openOn('js2264/chromosomix')
    file('src/deck/cell.ts')?.querySelector<HTMLButtonElement>('[data-git="stage"]')?.click()
    await frame()
    expect(file('src/deck/cell.ts')?.classList.contains('is-staged')).toBe(true)
    const message = document.querySelector<HTMLTextAreaElement>('.clone-message')
    if (message === null) throw new Error('no message box')
    message.value = 'Deck: cells keep their place'
    message.dispatchEvent(new Event('input', { bubbles: true }))
    const commit = document.querySelector<HTMLButtonElement>('.clone-commit')
    expect(commit?.disabled).toBe(false)
    commit?.click()
    await frame()
    expect(engine.snapshot().working?.commits[0]?.subject).toBe('Deck: cells keep their place')
    expect(message.value).toBe('')
    expect(document.querySelector('.clone-file.is-staged')).toBeNull()

    // A commit about zooming conflicts, in the demo.
    const zoom = rows().find((node) => /Refine on zoom: read the finer rung/.test(node.textContent ?? ''))
    zoom?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }))
    ;[...document.querySelectorAll<HTMLButtonElement>('.ctx-item')].find((node) => node.textContent?.includes('Cherry-pick'))?.click()
    document.querySelector<HTMLButtonElement>('.modal-panel .btn-primary')?.click()
    await frame()
    expect(document.querySelector('.clone-operation')?.textContent).toMatch(/Cherry-picking/)
    expect(document.querySelector<HTMLButtonElement>('[data-git="continue"]')?.disabled).toBe(true)
    file('src/view/zoom.ts')?.querySelector<HTMLButtonElement>('[data-side="theirs"]')?.click()
    await frame()
    document.querySelector<HTMLButtonElement>('[data-git="continue"]')?.click()
    await frame()
    expect(document.querySelector('.clone-operation')).toBeNull()
    expect(engine.snapshot().working?.commits[0]?.subject).toMatch(/Refine on zoom/)
  })

  it('offers a working clone where there is none, and makes one', async () => {
    const { engine } = mount()
    await openOn('js2264/chromokit')
    expect(engine.snapshot().working?.state).toBe('absent')
    const make = document.querySelector<HTMLButtonElement>('.tree-bar [data-git="clone"]')
    expect(make?.textContent).toMatch(/make a working clone/)
    make?.click()
    await frame()
    expect(engine.snapshot().working?.state).toBe('ready')
    expect(document.querySelector<HTMLSelectElement>('.tree-branch')?.value).toBe('main')
  })
})

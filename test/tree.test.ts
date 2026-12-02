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
    expect(labels).toEqual(expect.arrayContaining(['Inspect its changes', 'Copy the SHA', 'Open on GitHub', 'Make a branch here…', 'Cherry-pick onto js/deck-structure…', 'Revert in js/deck-structure…', 'Reset js/deck-structure to here…']))
    expect(document.activeElement?.textContent).toMatch(/Inspect its changes/)
    menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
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

/** A commit inspected in the full window (SPECS §6.7): its files, and each one's diff. */
describe('a commit inspected', () => {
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

  const REPO = 'js2264/chromosomix'
  const inspecting = (): boolean => tree()?.classList.contains('is-inspecting') === true
  const files = (): string[] => [...document.querySelectorAll<HTMLElement>('.commit-file')].map((node) => node.dataset['file'] ?? '')
  const chosenFile = (): string | undefined => document.querySelector<HTMLElement>('.commit-file.is-selected')?.dataset['file']
  const rowOf = (sha: string): HTMLElement | null => document.querySelector<HTMLElement>(`.tree-row[data-sha="${sha}"]`)
  /** The engine answers on promises, and highlight.js comes as a chunk of its own: a few turns of the loop. */
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 6; turn += 1) await frame()
  }

  /** Choose a commit of the history by its subject; its SHA. */
  async function choose(subject: string): Promise<string> {
    const node = rows().find((each) => each.textContent?.includes(subject))
    if (node === undefined) throw new Error(`no commit “${subject}”`)
    node.click()
    await frame()
    return node.dataset['sha'] ?? ''
  }

  /** Every line the diff shows on the new side, against the file as the commit left it. */
  async function linesAgree(engine: DemoEngine, sha: string, path: string): Promise<number> {
    const blob = (await engine.act({ kind: 'blob', repo: REPO, ref: sha, path })).blob
    const after = (blob?.text ?? '').split('\n')
    const lines = [...document.querySelectorAll<HTMLElement>('.diff-table.is-unified .diff-line:not(.is-del)')]
    for (const line of lines) {
      const number = Number(line.querySelectorAll('.diff-num')[1]?.textContent)
      expect(line.querySelector('.diff-text')?.textContent).toBe(after[number - 1])
    }
    return lines.length
  }

  it('opens on Enter in place of the history, lists every file the commit changed, draws the first one’s diff line for line, and goes back on Escape', async () => {
    const { engine } = mount()
    await openOn(REPO)
    const sha = await choose('Analysis: insulation boundaries')
    press('Enter')
    await settle()
    expect(inspecting()).toBe(true)
    expect(document.querySelector('.commit-title')?.textContent).toMatch(/^Analysis: insulation boundaries/)
    const detail = (await engine.act({ kind: 'commit', repo: REPO, sha })).commit
    expect([...files()].sort()).toEqual(detail?.files.map((each) => each.path).sort())
    expect(document.querySelector('.commit-source')?.textContent).toMatch(/^read from the working clone · against [0-9a-f]{7}/)
    // The first file of the list is the one shown, every line where the file at the commit has it.
    const path = chosenFile() ?? ''
    expect(path).toBe(files()[0])
    expect(document.querySelector('.diff-path strong')?.textContent).toBe(path)
    expect(await linesAgree(engine, sha, path)).toBeGreaterThan(0)
    expect(document.querySelectorAll('.diff-line.is-add').length + document.querySelectorAll('.diff-line.is-del').length).toBeGreaterThan(0)
    // The words that changed in a line, marked on both sides; the code coloured as TypeScript.
    expect(document.querySelectorAll('.diff-line.is-add mark.diff-word').length).toBeGreaterThan(0)
    expect(document.querySelectorAll('.diff-line.is-del mark.diff-word').length).toBeGreaterThan(0)
    expect(document.querySelectorAll('.diff-text .hljs-keyword').length).toBeGreaterThan(0)
    // The SHA in its head, and a file's path, each copied once.
    document.querySelector<HTMLButtonElement>('.commit-head .tree-sha')?.click()
    document.querySelector<HTMLButtonElement>('.diff-file-acts [data-copy]')?.click()
    await frame()
    expect(copied).toEqual([sha, path])
    press('Escape')
    await frame()
    expect(inspecting()).toBe(false)
    expect(open()).toBe(true)
    expect(document.querySelector<HTMLElement>('.tree-row.is-selected')?.dataset['sha']).toBe(sha)
    press('Escape')
    expect(open()).toBe(false)
  })

  it('moves between files on j and k, filters them, lays the diff side by side on s and back on u, and sets whitespace aside on w', async () => {
    mount()
    await openOn(REPO)
    await choose('Pairs QC: the four orientations')
    press('Enter')
    await settle()
    const list = files()
    expect(list.length).toBeGreaterThan(1)
    expect(chosenFile()).toBe(list[0])
    press('j', 'KeyJ')
    await settle()
    expect(chosenFile()).toBe(list[1])
    expect(document.querySelector('.diff-path strong')?.textContent).toBe(list[1])
    press('k', 'KeyK')
    await settle()
    expect(chosenFile()).toBe(list[0])

    press('s', 'KeyS')
    await settle()
    expect(document.querySelector('.diff-table')?.classList.contains('is-split')).toBe(true)
    // Each row: a number and the code before, a number and the code after; a side with no line left empty.
    expect([...document.querySelectorAll('.diff-line')].every((node) => node.children.length === 4)).toBe(true)
    expect(document.querySelectorAll('.diff-code.is-empty').length).toBeGreaterThan(0)
    expect(window.localStorage.getItem('ght:diff:layout')).toBe('split')
    press('w', 'KeyW')
    await settle()
    expect(document.querySelector('[data-diff-toggle="whitespace"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(window.localStorage.getItem('ght:diff:whitespace')).toBe('1')
    press('u', 'KeyU')
    await settle()
    expect(document.querySelector('.diff-table')?.classList.contains('is-unified')).toBe(true)

    const filter = document.querySelector<HTMLInputElement>('.commit-filter-input')
    if (filter === null) throw new Error('no filter')
    filter.value = 'test'
    filter.dispatchEvent(new Event('input', { bubbles: true }))
    await frame()
    expect(files().length).toBeGreaterThan(0)
    expect(files().every((path) => path.includes('test'))).toBe(true)
    filter.value = 'nothing is called this'
    filter.dispatchEvent(new Event('input', { bubbles: true }))
    await frame()
    expect(files()).toEqual([])
    expect(document.querySelector('.commit-tree')?.textContent).toMatch(/No file’s path matches/)
  })

  it('shows the lines a diff leaves out between hunks when asked, read from the file at the commit', async () => {
    const { engine } = mount()
    await openOn(REPO)
    const sha = await choose('Analysis: insulation boundaries')
    press('Enter')
    await settle()
    const path = chosenFile() ?? ''
    const before = document.querySelectorAll('.diff-line').length
    const first = document.querySelector('.diff-gap')
    expect(first?.textContent).toMatch(/\d+ unchanged lines/)
    ;[...(first?.querySelectorAll<HTMLButtonElement>('.diff-gap-button') ?? [])].find((node) => node.textContent === 'all')?.click()
    await settle()
    expect(document.querySelectorAll('.diff-line').length).toBeGreaterThan(before)
    // The file from its first line now, and every line still where the file has it.
    expect(document.querySelector('.diff-line')?.querySelectorAll('.diff-num')[1]?.textContent).toBe('1')
    await linesAgree(engine, sha, path)
    // Twenty more at the foot.
    const foot = [...document.querySelectorAll<HTMLButtonElement>('.diff-gap-button')].find((node) => node.textContent?.startsWith('↓'))
    const shown = document.querySelectorAll('.diff-line').length
    foot?.click()
    await settle()
    expect(document.querySelectorAll('.diff-line').length).toBeGreaterThan(shown)
    await linesAgree(engine, sha, path)
  })

  it('shows an image before and after it changed', async () => {
    mount()
    await openOn(REPO)
    await choose('Deck: equal cells whatever')
    press('Enter')
    await settle()
    document.querySelector<HTMLElement>('.commit-file[data-file="docs/images/deck.png"]')?.click()
    await settle()
    expect(document.querySelector('.diff-status')?.textContent).toBe('modified')
    const images = [...document.querySelectorAll<HTMLImageElement>('.diff-image img')]
    expect(images.map((node) => node.alt)).toEqual(['docs/images/deck.png, before', 'docs/images/deck.png, after'])
    expect(images.every((node) => node.src.startsWith('data:image/png;base64,'))).toBe(true)
    expect(images[0]?.src).not.toBe(images[1]?.src)
  })

  it('opens on a file from the side’s list, from the commit’s menu or on a double click, and steps to the commit under it in the history', async () => {
    mount()
    await openOn(REPO)
    const sha = await choose('Analysis: insulation boundaries')
    const name = [...document.querySelectorAll<HTMLElement>('[data-inspect-path]')].at(-1)
    const path = name?.dataset['inspectPath']
    expect(path).toBeDefined()
    name?.click()
    await settle()
    expect(inspecting()).toBe(true)
    expect(chosenFile()).toBe(path)
    document.querySelector<HTMLButtonElement>('[data-commit-back]')?.click()
    await frame()
    expect(inspecting()).toBe(false)

    rowOf(sha)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }))
    ;[...document.querySelectorAll<HTMLButtonElement>('.ctx-item')].find((node) => node.textContent?.includes('Inspect its changes'))?.click()
    await settle()
    expect(inspecting()).toBe(true)
    press('Escape')
    await frame()
    expect(inspecting()).toBe(false)

    // A double click on the row, off its links and buttons.
    rowOf(sha)?.querySelector('.tree-author')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await settle()
    expect(inspecting()).toBe(true)
    const under = rows()[rows().findIndex((node) => node.dataset['sha'] === sha) + 1]
    document.querySelector<HTMLButtonElement>('[data-commit-step="1"]')?.click()
    await settle()
    expect(document.querySelector('.commit-title')?.textContent).toBe(under?.querySelector('.tree-subject')?.textContent)
    expect(document.querySelector<HTMLElement>('.tree-row.is-selected')?.dataset['sha']).toBe(under?.dataset['sha'])
    expect(files().length).toBeGreaterThan(0)
  })
})

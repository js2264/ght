// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

function press(key: string, code = '', shiftKey = false): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey, bubbles: true, cancelable: true }))
}

function drag(type: string, target: Element): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }))
}

const card = (key: string): HTMLElement | null => document.querySelector<HTMLElement>(`.repo-card[data-key="${key}"]`)
const columnTitle = (column: string): string | undefined => document.querySelector(`.${column} .column-card-title`)?.textContent?.trim()

async function frame(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

/**
 * The window's listeners, taken off after each test: every test mounts a new
 * window, and an old one still listening would take a key first and cancel it
 * for the one on screen.
 */
const listening: Array<[string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined]> = []
const addListener = window.addEventListener.bind(window)
window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
  listening.push([type, listener, options])
  addListener(type, listener, options)
}) as typeof window.addEventListener

describe('the window', () => {
  afterEach(() => {
    for (const [type, listener, options] of listening.splice(0)) window.removeEventListener(type, listener, options)
    document.querySelectorAll('.modal-backdrop').forEach((node) => node.remove())
  })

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

  it('switches views on q, w and e, by their place, and writes the view in the address', () => {
    mount()
    press('w', 'KeyW')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Pull requests')
    expect(document.querySelector('.queue-card[data-queue="review"]')).not.toBeNull()
    expect(window.location.hash).toBe('#pulls')
    press('e', 'KeyE')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Actions')
    press('q', 'KeyQ')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Commits')
    // On AZERTY the key where QWERTY has W types z: it is the same key.
    press('z', 'KeyW')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Pull requests')
    // The old letters do nothing now.
    press('c', 'KeyC')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Pull requests')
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

  it('selects with j, a metarepo first, and the Repository column follows', async () => {
    mount()
    press('j')
    await frame()
    expect(document.querySelector('.meta-frame.is-selected')?.getAttribute('data-key')).toBe('meta:chromosomix')
    expect(columnTitle('panel-right-4')).toBe('chromosomix')
    expect(window.location.hash).toBe('#commits/meta:chromosomix')
    press('j')
    await frame()
    const selected = document.querySelector('.repo-card.is-selected')
    expect(selected?.getAttribute('data-key')).toBe('js2264/chromosomix')
    expect(columnTitle('panel-right-4')).toBe('js2264/chromosomix')
    expect(window.location.hash).toBe('#commits/js2264/chromosomix')
  })

  it('puts a repository on the board or takes it off with a click in the drawer', async () => {
    const { engine } = mount()
    press('\\', 'Backslash')
    const row = document.querySelector<HTMLElement>('.drawer-row[data-key="koszullab/metaTOR"]')
    expect(row?.getAttribute('aria-checked')).toBe('true')
    row?.click()
    await frame()
    expect(card('koszullab/metaTOR')).toBeNull()
    expect(engine.snapshot().layout.hidden).toContain('koszullab/metaTOR')
    expect(row?.classList.contains('is-off')).toBe(true)
    row?.click()
    await frame()
    expect(card('koszullab/metaTOR')).not.toBeNull()
    // An archived repository is off by the default rule; a click places it.
    const archived = document.querySelector<HTMLElement>('.drawer-row[data-key="js2264/maraina_code"]')
    expect(archived?.classList.contains('is-off')).toBe(true)
    archived?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    await frame()
    expect(card('js2264/maraina_code')).not.toBeNull()
    expect(engine.snapshot().layout.order).toContain('js2264/maraina_code')
  })

  it('closes the drawer on Escape and keeps what the columns show; a second Escape lets go', async () => {
    mount()
    press('j')
    press('j')
    await frame()
    press('\\', 'Backslash')
    const drawer = document.querySelector('.drawer')
    expect(drawer?.classList.contains('collapsed')).toBe(false)
    press('Escape')
    expect(drawer?.classList.contains('collapsed')).toBe(true)
    expect(document.querySelector('.repo-card.is-selected')?.getAttribute('data-key')).toBe('js2264/chromosomix')
    expect(columnTitle('panel-right-4')).toBe('js2264/chromosomix')
    // The selection is drawn by the others stepping back; let go, nothing steps back and nothing keeps a mark.
    expect(document.querySelector('.board')?.classList.contains('has-selection')).toBe(true)
    press('Escape')
    expect(document.querySelector('.repo-card.is-selected')).toBeNull()
    expect(document.querySelector('.board')?.classList.contains('has-selection')).toBe(false)
    expect(document.activeElement?.closest('.repo-card, .meta-frame') ?? null).toBeNull()
  })

  it('draws a card again as soon as another branch is picked, while its dropdown still has the keyboard', async () => {
    mount()
    const node = card('js2264/chromosomix')
    const select = node?.querySelector<HTMLSelectElement>('.branch-select')
    expect(select).not.toBeNull()
    const other = [...(select?.options ?? [])].map((option) => option.value).find((value) => value !== select?.value) ?? ''
    expect(other).not.toBe('')
    select?.focus()
    expect(document.activeElement).toBe(select)
    if (select !== null && select !== undefined) select.value = other
    select?.dispatchEvent(new Event('change', { bubbles: true }))
    await frame()
    const link = card('js2264/chromosomix')?.querySelector<HTMLAnchorElement>('.card-toolbar .card-out')
    expect(link?.getAttribute('href')).toContain(`/commits/${other}`)
    expect(document.activeElement).toBe(select)
  })

  it('narrows a view to the repositories published on the registries lit, several at once', async () => {
    const { engine } = mount()
    const on = (registry: string): Set<string> => new Set(engine.snapshot().repos.filter((state) => state.packages.some((pkg) => pkg.registry === registry)).map((state) => state.repo.key))
    const shown = (): string[] => [...document.querySelectorAll<HTMLElement>('.board .repo-card[data-key]:not(.meta-card)')].map((node) => node.dataset['key'] ?? '')
    const toggle = (registry: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`[data-morph="registry-${registry}"]`)
    toggle('pypi')?.click()
    await frame()
    expect(toggle('pypi')?.getAttribute('aria-pressed')).toBe('true')
    expect(shown().length).toBeGreaterThan(0)
    for (const key of shown()) expect(on('pypi').has(key)).toBe(true)
    // A second one adds its repositories to the first's.
    toggle('bioconductor')?.click()
    await frame()
    const both = new Set([...on('pypi'), ...on('bioconductor')])
    for (const key of shown()) expect(both.has(key)).toBe(true)
    expect(shown().some((key) => on('bioconductor').has(key) && !on('pypi').has(key))).toBe(true)
    toggle('pypi')?.click()
    toggle('bioconductor')?.click()
    await frame()
    expect(toggle('pypi')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('lets a card be dragged in any order: the drag brings your order back', async () => {
    mount()
    const sort = document.querySelector<HTMLSelectElement>('.view-sort')
    if (sort !== null) sort.value = 'activity'
    sort?.dispatchEvent(new Event('change', { bubbles: true }))
    await frame()
    const grip = card('koszullab/metaTOR')?.querySelector<HTMLElement>('.card-grip')
    expect(grip?.getAttribute('draggable')).toBe('true')
    if (grip !== null && grip !== undefined) drag('dragstart', grip)
    await frame()
    expect(document.querySelector<HTMLSelectElement>('.view-sort')?.value).toBe('manual')
    // Entering the board as a card is dragged is taken, so the drag is never refused.
    const entering = new MouseEvent('dragenter', { bubbles: true, cancelable: true })
    card('js2264/metacooler')?.dispatchEvent(entering)
    expect(entering.defaultPrevented).toBe(true)
    drag('dragend', document.querySelector('.board') as Element)
  })

  it('merges a pull request only once its confirmation is pressed, the methods its repository allows offered', async () => {
    const { engine } = mount()
    press('w', 'KeyW')
    await frame()
    const state = engine.snapshot().repos.find((each) => each.pulls.some((pull) => !pull.draft && pull.mergeable !== false && !pull.author.bot))!
    const pull = state.pulls.find((each) => !each.draft && each.mergeable !== false && !each.author.bot)!
    const button = document.querySelector<HTMLButtonElement>(`[data-act="merge"][data-repo="${state.repo.key}"][data-pull="${pull.number}"]`)
    expect(button).not.toBeNull()
    button?.click()
    await frame()
    const dialog = document.querySelector('.modal-confirm')
    expect(dialog?.querySelector('.modal-title')?.textContent).toBe(`Merge #${pull.number}?`)
    const methods = [...(dialog?.querySelectorAll<HTMLInputElement>('input[name="merge-method"]') ?? [])].map((radio) => radio.value)
    expect(methods).toEqual(state.info?.mergeMethods)
    // Nothing happened yet: the pull request is still open.
    expect(engine.snapshot().repos.find((each) => each.repo.key === state.repo.key)?.pulls.some((each) => each.number === pull.number)).toBe(true)
    ;[...(dialog?.querySelectorAll<HTMLButtonElement>('.settings-actions .btn') ?? [])].find((each) => each.textContent === 'merge')?.click()
    await frame()
    await frame()
    const after = engine.snapshot().repos.find((each) => each.repo.key === state.repo.key)!
    expect(after.pulls.some((each) => each.number === pull.number)).toBe(false)
    expect(after.closed[0]).toMatchObject({ number: pull.number, state: 'merged' })
    expect(document.querySelector('.modal-confirm')).toBeNull()
    expect(document.querySelector('.toast.is-done .toast-text')?.textContent).toMatch(new RegExp(`#${pull.number} is merged`))
    document.querySelectorAll('.toasts').forEach((node) => node.remove())
  })

  it('starts a manual workflow with the inputs its file asks for, and says why one cannot be started', async () => {
    const { engine } = mount()
    press('e', 'KeyE')
    await frame()
    const state = engine.snapshot().repos.find((each) => each.workflows.some((flow) => /release/i.test(flow.name)))!
    const flow = state.workflows.find((each) => /release/i.test(each.name))!
    document.querySelector<HTMLButtonElement>(`[data-act="dispatch"][data-repo="${state.repo.key}"][data-workflow="${flow.id}"]`)?.click()
    await frame()
    await frame()
    const dialog = document.querySelector('.modal-confirm')
    expect(dialog?.querySelector('input[aria-label="version"]')).not.toBeNull()
    const run = [...(dialog?.querySelectorAll<HTMLButtonElement>('.settings-actions .btn') ?? [])].find((each) => each.textContent === 'run workflow')
    run?.click()
    await frame()
    // The version is required: nothing is started without it.
    expect(dialog?.querySelector('.confirm-note')?.textContent).toBe('version is required.')
    const version = dialog?.querySelector<HTMLInputElement>('input[aria-label="version"]')
    if (version !== null && version !== undefined) version.value = '1.5.0'
    run?.click()
    await frame()
    await frame()
    const runs = engine.snapshot().repos.find((each) => each.repo.key === state.repo.key)!.runs
    expect(runs[0]).toMatchObject({ workflowId: flow.id, event: 'workflow_dispatch', state: 'queued', branch: state.repo.defaultBranch })
    document.querySelectorAll('.modal-backdrop, .toasts').forEach((node) => node.remove())
    // A workflow without workflow_dispatch: the dialog says so, and offers nothing to press.
    const checks = engine.snapshot().repos.flatMap((each) => each.workflows.map((one) => ({ repo: each.repo.key, one }))).find(({ one }) => /test|ci/i.test(one.name))!
    document.querySelector<HTMLButtonElement>(`[data-act="dispatch"][data-repo="${checks.repo}"][data-workflow="${checks.one.id}"]`)?.click()
    await frame()
    await frame()
    expect(document.querySelector('.modal-confirm .confirm-note.is-problem')?.textContent).toMatch(/cannot be started by hand/)
    expect([...document.querySelectorAll<HTMLButtonElement>('.modal-confirm .settings-actions .btn')].find((each) => each.textContent === 'run workflow')?.hasAttribute('disabled')).toBe(true)
  })

  it('marks a notification read on a second click of its mark, and all of them after a confirmation', async () => {
    const { engine } = mount()
    press('n')
    await frame()
    const first = engine.snapshot().inbox.notices[0]!
    const mark = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`[data-act="mark-read"][data-thread="${first.id}"]`)
    mark()?.click()
    await frame()
    expect(mark()?.classList.contains('is-armed')).toBe(true)
    expect(engine.snapshot().inbox.notices.some((notice) => notice.id === first.id)).toBe(true)
    mark()?.click()
    await frame()
    await frame()
    expect(engine.snapshot().inbox.notices.some((notice) => notice.id === first.id)).toBe(false)
    document.querySelector<HTMLButtonElement>('[data-act="mark-all-read"]')?.click()
    await frame()
    ;[...document.querySelectorAll<HTMLButtonElement>('.modal-confirm .settings-actions .btn')].find((each) => each.textContent === 'mark all read')?.click()
    await frame()
    await frame()
    expect(engine.snapshot().inbox.notices).toEqual([])
    document.querySelectorAll('.toasts').forEach((node) => node.remove())
  })

  it('says how many of a commit’s checks are fine, and lists them when its ring is pointed at', async () => {
    const { engine } = mount()
    const state = engine.snapshot().repos.find((each) => each.repo.key === 'koszullab/metaTOR')!
    const head = state.branches.find((branch) => branch.name === state.repo.defaultBranch)!.commits[0]!
    const mark = card('koszullab/metaTOR')?.querySelector<HTMLElement>(`.checks-mark[data-checks-sha="${head.sha}"]`)
    expect(mark?.querySelector('.check-count')?.textContent).toBe(`${head.counts?.ok}/${head.counts?.total}`)
    mark?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 320))
    await frame()
    const shown = document.querySelector<HTMLElement>('.checks-card:not([hidden])')
    expect(shown?.querySelector('.checks-card-head')?.textContent).toMatch(new RegExp(`^${head.counts?.ok} of ${head.counts?.total} checks fine`))
    expect(shown?.querySelectorAll('.checks-card-row').length).toBe(head.counts?.total)
    // A failure is drawn as its own shape, and said in its word.
    expect([...(shown?.querySelectorAll('.checks-card-word') ?? [])].map((node) => node.textContent)).toContain(head.checks === 'failed' ? 'failed' : 'passed')
    press('Escape')
    expect(document.querySelector('.checks-card:not([hidden])')).toBeNull()
    document.querySelectorAll('.checks-card').forEach((node) => node.remove())
  })

  it('names every branch with a link to the repository at that branch', () => {
    mount()
    const chips = [...document.querySelectorAll<HTMLAnchorElement>('.branch-chip')]
    expect(chips.length).toBeGreaterThan(0)
    for (const chip of chips) expect(chip.href).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/tree\//)
    expect(document.querySelector('a[href*="/compare/"]')).toBeNull()
  })

  it('greys the recently closed pull requests, and leaves them out with only open', () => {
    mount()
    press('w', 'KeyW')
    expect(document.querySelectorAll('.pull-list.is-closed .pull-row.is-closed').length).toBeGreaterThan(0)
    const toggle = document.querySelector<HTMLButtonElement>('[data-morph="toggle-open"]')
    expect(toggle?.getAttribute('aria-pressed')).toBe('false')
    toggle?.click()
    expect(document.querySelectorAll('.pull-row.is-closed').length).toBe(0)
    expect(document.querySelector('[data-morph="toggle-open"]')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('turns the refresh mark on ⌘R (Ctrl+R here) and on its button; r is the issues', () => {
    mount()
    const button = document.querySelector<HTMLButtonElement>('.view-refresh')
    expect(button?.classList.contains('is-spinning')).toBe(false)
    const chord = new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', ctrlKey: true, bubbles: true, cancelable: true })
    window.dispatchEvent(chord)
    expect(button?.classList.contains('is-spinning')).toBe(true)
    // Taken from the browser, which would reload the page.
    expect(chord.defaultPrevented).toBe(true)
    press('r', 'KeyR')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Issues')
    press('t', 'KeyT')
    expect(document.querySelector('.view-title-text')?.textContent).toBe('Releases')
    expect(window.location.hash).toBe('#releases')
  })

  it('lists each repository’s open issues, and the recently closed greyed with their word', async () => {
    const { engine } = mount()
    press('r', 'KeyR')
    await frame()
    const withIssues = engine.snapshot().repos.filter((state) => state.issues.length > 0)
    expect(withIssues.length).toBeGreaterThan(0)
    const first = withIssues[0]!
    const rows = card(first.repo.key)?.querySelectorAll('.issue-row:not(.is-closed)') ?? []
    expect(rows.length).toBe(Math.min(6, first.issues.length))
    for (const anchor of document.querySelectorAll<HTMLAnchorElement>('.issue-row .pull-title')) expect(anchor.href).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/)
    const closed = document.querySelector('.issue-row.is-closed .pill-closed')?.textContent
    expect(['completed', 'not planned', 'duplicate']).toContain(closed)
    // Only open: the closed ones go.
    document.querySelector<HTMLButtonElement>('[data-morph="toggle-open"]')?.click()
    await frame()
    expect(document.querySelector('.issue-row.is-closed')).toBeNull()
  })

  it('says each repository’s latest release, the commits since, and the registries behind it', async () => {
    const { engine } = mount()
    press('t', 'KeyT')
    await frame()
    const released = engine.snapshot().repos.find((state) => state.releases.length > 0 && (state.unreleased?.commits ?? 0) > 0)
    expect(released).toBeDefined()
    const node = card(released!.repo.key)
    expect(node?.querySelector('.release-latest .release-tag')?.textContent).toBe(released!.releases[0]!.tag)
    expect(node?.querySelector('.release-since.has-commits a')?.textContent).toMatch(/^\d+ commits? on /)
    // Unreleased commits only: what has nothing since its release goes.
    document.querySelector<HTMLButtonElement>('[data-morph="toggle-unreleased"]')?.click()
    await frame()
    for (const each of document.querySelectorAll<HTMLElement>('.board .repo-card[data-key]:not(.meta-card)')) {
      const state = engine.snapshot().repos.find((candidate) => candidate.repo.key === each.dataset['key'])
      expect((state?.unreleased?.commits ?? 0) > 0).toBe(true)
    }
  })

  it('lists what needs you in Triage, and every repository on the board in Health', async () => {
    mount()
    press('1', 'Digit1')
    expect(document.querySelectorAll('.panel-left-1 .triage-section').length).toBeGreaterThan(1)
    press('2', 'Digit2')
    const rows = [...document.querySelectorAll<HTMLElement>('.panel-left-2 .health-row')]
    expect(rows.length).toBeGreaterThan(10)
    expect(rows.some((row) => row.dataset['pick'] === 'js2264/maraina_code')).toBe(false)
    rows[0]?.click()
    await frame()
    expect(window.location.hash).toBe(`#commits/${rows[0]?.dataset['pick']}`)
    document.querySelector<HTMLButtonElement>('[data-health-sort="name"]')?.click()
    const names = [...document.querySelectorAll('.panel-left-2 .health-name')].map((node) => (node.textContent ?? '').toLowerCase())
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })))
    expect(window.localStorage.getItem('ght:health:sort')).toBe('name')
  })

  it('shows a metarepo’s summary and merged timeline when it is selected, and folds it', async () => {
    const { engine } = mount()
    press('3', 'Digit3')
    document.querySelector<HTMLElement>('.meta-frame[data-key="meta:chromosomix"] .meta-head')?.click()
    expect(window.location.hash).toBe('#commits/meta:chromosomix')
    expect(columnTitle('panel-right-4')).toBe('chromosomix')
    const picks = new Set([...document.querySelectorAll<HTMLElement>('.panel-right-3 .timeline-row')].map((row) => row.dataset['pick']))
    expect(picks).toEqual(new Set(['js2264/chromosomix', 'js2264/chromokit']))
    document.querySelector<HTMLButtonElement>('.meta-frame[data-key="meta:chromosomix"] .meta-fold')?.click()
    await frame()
    expect(document.querySelector('.meta-card[data-key="meta:chromosomix"]')).not.toBeNull()
    expect(card('js2264/chromokit')).toBeNull()
    expect(engine.snapshot().layout.metarepos.find((meta) => meta.name === 'chromosomix')?.folded).toBe(true)
  })

  it('moves the selected card later with Shift+J, in the one order every view shares', async () => {
    const { engine } = mount()
    card('koszullab/metaTOR')?.click()
    press('J', 'KeyJ', true)
    await frame()
    const order = engine.snapshot().layout.order
    expect(order.indexOf('koszullab/metaTOR')).toBe(order.indexOf('meta:HiCverse') + 1)
    press('e', 'KeyE')
    const keys = [...document.querySelectorAll('.board > [data-key]')].map((node) => node.getAttribute('data-key'))
    expect(keys.indexOf('koszullab/metaTOR')).toBeGreaterThan(keys.indexOf('meta:HiCverse'))
  })

  it('makes a metarepo of a card dropped on another, and offers its name for editing', async () => {
    const { engine } = mount()
    const source = card('koszullab/instaGRAAL')
    const target = card('koszullab/chromosight')
    expect(source).not.toBeNull()
    expect(target).not.toBeNull()
    drag('dragstart', source!.querySelector('.card-grip')!)
    drag('dragover', target!.querySelector('.card-body')!)
    expect(target!.classList.contains('drop-into')).toBe(true)
    drag('drop', target!)
    await frame()
    const made = engine.snapshot().layout.metarepos.find((meta) => meta.repos.includes('koszullab/instaGRAAL'))
    expect(made?.repos).toEqual(['koszullab/chromosight', 'koszullab/instaGRAAL'])
    const input = document.querySelector<HTMLInputElement>('.meta-rename-input')
    expect(input?.value).toBe(made?.name)
    input!.value = 'scaffolding'
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await frame()
    expect(engine.snapshot().layout.metarepos.some((meta) => meta.name === 'scaffolding')).toBe(true)
    expect(document.querySelector('.meta-frame[data-key="meta:scaffolding"] .repo-card[data-key="koszullab/instaGRAAL"]')).not.toBeNull()
  })

  it('names a metarepo in the address whatever its name, and lands on it again', async () => {
    const { engine } = mount()
    const layout = engine.snapshot().layout
    const name = '50% Hi-C / R'
    engine.configure({ layout: { ...layout, metarepos: layout.metarepos.map((meta) => (meta.name === 'HiCverse' ? { ...meta, name } : meta)), order: layout.order.map((key) => (key === 'meta:HiCverse' ? `meta:${name}` : key)) } })
    await frame()
    document.querySelector<HTMLElement>(`.meta-card[data-meta="${name}"]`)?.click()
    const hash = '#commits/meta:50%25%20Hi-C%20/%20R'
    expect(window.location.hash).toBe(hash)
    press('Escape')
    expect(document.querySelector('.meta-card.is-selected')).toBeNull()
    window.location.hash = hash
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await frame()
    expect(document.querySelector('.meta-card.is-selected')?.getAttribute('data-meta')).toBe(name)
  })

  it('draws the selected repository’s history in Tree: lanes, branches, pull requests, tags', async () => {
    mount()
    press('3', 'Digit3')
    card('koszullab/metaTOR')?.click()
    await frame()
    const rows = document.querySelectorAll('.panel-right-3 .graph-row')
    expect(rows.length).toBeGreaterThan(50)
    expect(document.querySelectorAll('.panel-right-3 .graph-lanes path').length).toBeGreaterThan(rows.length / 2)
    const refs = [...document.querySelectorAll<HTMLAnchorElement>('.panel-right-3 .graph-ref')].map((node) => node.textContent)
    expect(refs).toEqual(expect.arrayContaining(['master', 'report-kit', '#413', 'v1.4.0']))
    expect(document.querySelector<HTMLAnchorElement>('.panel-right-3 .graph-ref.is-pull')?.href).toMatch(/^https:\/\/github\.com\/koszullab\/metaTOR\/pull\/\d+$/)
    expect(document.querySelector<HTMLAnchorElement>('.panel-right-3 .graph-subject')?.href).toMatch(/\/commit\/[0-9a-f]{40}$/)
  })

  it('hides the branches nobody reads by default, and draws or hides one with a click', async () => {
    const { engine } = mount()
    press('3', 'Digit3')
    card('js2264/chromosomix')?.click()
    await frame()
    const chip = (name: string) => document.querySelector<HTMLButtonElement>(`.panel-right-3 .graph-branch[data-branch="${name}"]`)
    const subjects = () => [...document.querySelectorAll('.panel-right-3 .graph-subject')].map((node) => node.textContent ?? '')
    expect(chip('main')?.getAttribute('aria-pressed')).toBe('true')
    expect(chip('main')?.disabled).toBe(true)
    expect(chip('js/deck-structure')?.getAttribute('aria-pressed')).toBe('true')
    expect(chip('gh-pages')?.getAttribute('aria-pressed')).toBe('false')
    expect(chip('gh-pages')?.title).toMatch(/hidden by default, as it matches gh-pages/)
    expect(chip('dependabot/npm_and_yarn/vite-6.4.4')?.getAttribute('aria-pressed')).toBe('false')
    expect(subjects().some((subject) => /to gh-pages/.test(subject))).toBe(false)
    // One click draws it; its commits come into the graph.
    chip('gh-pages')?.click()
    await frame()
    expect(chip('gh-pages')?.getAttribute('aria-pressed')).toBe('true')
    expect(subjects().some((subject) => /to gh-pages/.test(subject))).toBe(true)
    expect(engine.snapshot().layout.branches['js2264/chromosomix']).toEqual({ shown: ['gh-pages'], hidden: [] })
    // Another hides a branch the rule draws; "defaults" forgets both.
    chip('js/refine-on-zoom')?.click()
    await frame()
    expect(chip('js/refine-on-zoom')?.getAttribute('aria-pressed')).toBe('false')
    document.querySelector<HTMLButtonElement>('.panel-right-3 [data-branches="reset"]')?.click()
    await frame()
    expect(engine.snapshot().layout.branches).toEqual({})
    expect(chip('gh-pages')?.getAttribute('aria-pressed')).toBe('false')
    expect(chip('js/refine-on-zoom')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('says in Repository what GitHub and the registries say, and which registry is behind', async () => {
    mount()
    card('koszullab/metaTOR')?.click()
    await frame()
    const column = document.querySelector('.panel-right-4')
    expect(column?.querySelector('.repo-topic')?.textContent).toBe('metagenomics')
    expect([...(column?.querySelectorAll('.package-registry') ?? [])].map((node) => node.textContent)).toEqual(['PyPI', 'bioconda'])
    expect(column?.querySelector('.package-bioconda .package-lag')?.textContent).toMatch(/GitHub released v1\.4\.0; bioconda serves 1\.3\.9/)
    expect(column?.querySelector('.package-pypi .package-lag')).toBeNull()
    expect(column?.querySelector('.languages-list')?.textContent).toMatch(/Python/)
  })

  it('lists failing Bioconductor builds and releases not yet published in Triage', () => {
    mount()
    press('1', 'Digit1')
    const heads = [...document.querySelectorAll('.panel-left-1 .triage-section .column-card-head')].map((node) => node.textContent ?? '')
    expect(heads.some((head) => /Bioconductor builds failing/.test(head))).toBe(true)
    expect(heads.some((head) => /released, not yet published/.test(head))).toBe(true)
    const titles = [...document.querySelectorAll('.panel-left-1 .pick-title')].map((node) => node.textContent ?? '')
    expect(titles).toEqual(expect.arrayContaining([expect.stringMatching(/devel 1\.17\.0: build error/), expect.stringMatching(/v1\.4\.0 not on bioconda: it serves 1\.3\.9/)]))
  })

  it('opens the settings on the comma, the lists fixed in the demo', () => {
    mount()
    press(',')
    expect(document.querySelector('.settings')).not.toBeNull()
    expect(document.querySelector<HTMLTextAreaElement>('.settings textarea')?.disabled).toBe(true)
  })

  it('opens the palette on the chord and the shortcuts on ?', () => {
    mount()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }))
    expect(document.querySelector('.palette')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('.modal-panel .btn-close')?.click()
    press('?')
    const keys = [...document.querySelectorAll('.shortcuts-list kbd')].map((node) => node.textContent)
    expect(keys).toEqual(expect.arrayContaining(['q', 'w', 'e', '\\', '1', '2', '3', '4']))
  })

  it('opens the inbox on n, picks a repository from it, and Escape puts it down before it lets go of anything', async () => {
    const { engine } = mount()
    press('j')
    await frame()
    const selected = window.location.hash
    expect(selected).not.toBe('')
    press('n')
    await frame()
    const sheet = document.querySelector<HTMLElement>('.status-sheet.is-inbox')
    expect(sheet).not.toBeNull()
    expect(document.activeElement).toBe(sheet)
    expect(document.querySelector('.status-inbox')?.getAttribute('aria-expanded')).toBe('true')
    const rows = document.querySelectorAll('.inbox-row')
    expect(rows.length).toBe(engine.snapshot().inbox.notices.length)
    // A review asked of you says so, in its words.
    expect(document.querySelector('.inbox-row.is-review .sheet-reason')?.textContent).toBe('review requested')
    // Every title goes to GitHub; a repository ght tracks is a button that selects it.
    for (const anchor of document.querySelectorAll<HTMLAnchorElement>('.inbox-row .sheet-link')) expect(anchor.href).toMatch(/^https:\/\/github\.com\//)
    const pick = document.querySelector<HTMLElement>('.inbox-row .sheet-repo[data-pick]')
    pick?.click()
    await frame()
    expect(window.location.hash).toBe(`#commits/${pick?.dataset['pick']}`)
    expect(document.querySelector('.status-sheet')).not.toBeNull()
    press('Escape')
    await frame()
    expect(document.querySelector('.status-sheet')).toBeNull()
    expect(window.location.hash).toBe(`#commits/${pick?.dataset['pick']}`)
    press('Escape')
    await frame()
    expect(window.location.hash).toBe('#commits')
  })

  it('opens the activity feed on f, the newest first under its day, and closes it on a click elsewhere', async () => {
    mount()
    const ticker = document.querySelector('.status-ticker-text')?.textContent ?? ''
    expect(ticker).not.toBe('')
    press('f')
    await frame()
    expect(document.querySelector('.status-sheet.is-feed')).not.toBeNull()
    expect(document.querySelector('.sheet-day-head')?.textContent).toBe('today')
    const rows = [...document.querySelectorAll<HTMLElement>('.feed-row')]
    expect(rows.length).toBeGreaterThan(10)
    const times = rows.map((row) => row.querySelector('time')?.getAttribute('datetime') ?? '')
    expect(times).toEqual([...times].sort().reverse())
    // A push carries its newest commit's checks, as a commit row of a card does.
    expect(document.querySelector('.feed-row.is-push .feed-ring')).not.toBeNull()
    // The other panel replaces it; the same key again closes it.
    press('n')
    await frame()
    expect(document.querySelector('.status-sheet.is-feed')).toBeNull()
    expect(document.querySelector('.status-sheet.is-inbox')).not.toBeNull()
    press('n')
    await frame()
    expect(document.querySelector('.status-sheet')).toBeNull()
    press('f')
    await frame()
    document.querySelector('.board')?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    await frame()
    expect(document.querySelector('.status-sheet')).toBeNull()
  })

  it('says which repositories’ webhooks are forwarded, and lists the panels among the commands', async () => {
    mount()
    expect(document.querySelector('.status-instant .status-value')?.textContent).toMatch(/^\d+\/\d+$/)
    expect([...document.querySelectorAll('.status-instant .hook-repo')].map((node) => node.textContent)).toContain('js2264/chromosomix')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }))
    await frame()
    const titles = [...document.querySelectorAll('.palette-row .palette-title')].map((node) => node.textContent ?? '')
    expect(titles).toContain('Inbox')
    expect(titles).toContain('Activity')
  })

  it('gives every card a link to its repository on GitHub, opening a new tab', () => {
    mount()
    for (const node of document.querySelectorAll('.repo-card[data-key]:not(.meta-card)')) {
      const name = node.querySelector<HTMLAnchorElement>('.card-name')
      expect(name?.href).toBe(`https://github.com/${node.getAttribute('data-key')}`)
      expect(name?.target).toBe('_blank')
      expect(name?.rel).toContain('noopener')
    }
  })
})

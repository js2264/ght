import { afterEach, describe, expect, it, vi } from 'vitest'
import { demoRepos } from '../src/demo/data'
import { DemoEngine } from '../src/demo/engine'
import { DEFAULT_LAYOUT } from '../src/model'
import { arrange, health, pullsShown, shownRepos, DEFAULTS, type Filters, type View } from '../src/ui/board/filters'

const NOW = Date.parse('2026-12-01T16:00:00Z')

describe('the demo’s data', () => {
  it('is the same every time from the same clock', () => {
    expect(JSON.stringify(demoRepos(NOW))).toBe(JSON.stringify(demoRepos(NOW)))
  })

  it('names no private repository, and is all recent', () => {
    const repos = demoRepos(NOW)
    expect(repos.every((state) => !state.repo.private)).toBe(true)
    expect(repos.some((state) => state.repo.fork && state.repo.parent !== null)).toBe(true)
    expect(repos.some((state) => state.runs.some((run) => run.state === 'running'))).toBe(true)
    for (const state of repos) for (const branch of state.branches) expect(Date.parse(branch.date)).toBeLessThanOrEqual(NOW)
  })

  it('starts a running run minutes ago, never hours', () => {
    for (const state of demoRepos(NOW)) {
      for (const run of state.runs.filter((each) => each.state === 'running')) expect(NOW - Date.parse(run.startedAt)).toBeLessThan(10 * 60_000)
    }
  })
})

describe('the demo engine', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('stays still when asked to', () => {
    vi.useFakeTimers()
    const engine = new DemoEngine({ still: true })
    const seen: string[] = []
    engine.subscribe((change) => seen.push(change.type))
    engine.start()
    vi.advanceTimersByTime(60_000)
    expect(seen).toEqual([])
  })

  it('moves the runs on, and says so', () => {
    vi.useFakeTimers()
    const engine = new DemoEngine()
    const before = engine.snapshot().repos.flatMap((state) => state.runs).filter((run) => run.state === 'running' || run.state === 'queued').length
    const seen = new Set<string>()
    engine.subscribe((change) => seen.add(change.type))
    engine.start()
    vi.advanceTimersByTime(90_000)
    engine.stop()
    expect(seen.has('repo')).toBe(true)
    expect(seen.has('status')).toBe(true)
    const states = engine.snapshot().repos.flatMap((state) => state.runs.map((run) => run.state))
    expect(before).toBeGreaterThan(0)
    expect(states.length).toBeGreaterThan(0)
  })
})

describe('the board’s filters', () => {
  const repos = demoRepos(NOW)
  const visible = (view: View, filters: Filters) => shownRepos(arrange(repos, DEFAULT_LAYOUT, view, filters, null, NOW))

  it('leaves archived repositories off the board by default, and forks on', () => {
    const shown = visible('commits', { ...DEFAULTS.commits })
    expect(shown.some((state) => state.repo.archived)).toBe(false)
    expect(shown.some((state) => state.repo.fork)).toBe(true)
    expect(visible('commits', { ...DEFAULTS.commits, forks: false }).some((state) => state.repo.fork)).toBe(false)
  })

  it('keeps to repositories with pull requests to show, open or recently closed', () => {
    const shown = visible('pulls', { ...DEFAULTS.pulls })
    expect(shown.length).toBeGreaterThan(0)
    for (const state of shown) {
      const { open, closed } = pullsShown(state, DEFAULTS.pulls, null, NOW)
      expect(open.length + closed.length).toBeGreaterThan(0)
    }
    expect(shown.some((state) => pullsShown(state, DEFAULTS.pulls, null, NOW).closed.length > 0)).toBe(true)
    const openOnly = visible('pulls', { ...DEFAULTS.pulls, openOnly: true })
    expect(openOnly.every((state) => state.pulls.length > 0)).toBe(true)
    expect(openOnly.length).toBeLessThanOrEqual(shown.length)
  })

  it('shows closed pull requests only from the last two weeks, and none with only open', () => {
    for (const state of repos) {
      for (const pull of pullsShown(state, DEFAULTS.pulls, null, NOW).closed) {
        expect(pull.state === 'merged' || pull.state === 'closed').toBe(true)
        expect(NOW - Date.parse(pull.closedAt ?? '')).toBeLessThanOrEqual(14 * 24 * 60 * 60 * 1000)
      }
      expect(pullsShown(state, { ...DEFAULTS.pulls, openOnly: true }, null, NOW).closed).toEqual([])
    }
  })

  it('orders by activity, by name, or failing first', () => {
    const byActivity = visible('commits', { ...DEFAULTS.commits, sort: 'activity' })
    for (let i = 1; i < byActivity.length; i += 1) expect(byActivity[i - 1]!.activity >= byActivity[i]!.activity).toBe(true)
    const failing = visible('actions', { ...DEFAULTS.actions, sort: 'failing' })
    expect(health(failing[0]!)).toBe('failed')
    const named = visible('commits', { ...DEFAULTS.commits, sort: 'name' }).map((state) => state.repo.name.toLowerCase())
    expect(named).toEqual([...named].sort())
  })

  it('narrows to an owner and to words', () => {
    expect(visible('commits', { ...DEFAULTS.commits, owner: 'koszullab' }).every((state) => state.repo.owner === 'koszullab')).toBe(true)
    expect(visible('commits', { ...DEFAULTS.commits, query: 'hic' }).every((state) => `${state.repo.key} ${state.repo.description}`.toLowerCase().includes('hic'))).toBe(true)
  })
})

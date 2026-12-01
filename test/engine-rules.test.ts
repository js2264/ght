import { describe, expect, it } from 'vitest'
import { conclusionState, rollupState, runState, worst } from '../src/engine/states'
import { INTERVALS, budgetFactor, jitter, nextDue, tierOf } from '../src/engine/schedule'
import { applyChange, emptySnapshot, Mirror } from '../src/engine/client'
import { emptyState, type Repo, type RepoState, type Run } from '../src/model'

const repo: Repo = {
  key: 'js2264/ght',
  owner: 'js2264',
  name: 'ght',
  url: 'https://github.com/js2264/ght',
  description: '',
  private: false,
  fork: false,
  parent: null,
  archived: false,
  defaultBranch: 'main',
  pushedAt: '2026-12-01T10:00:00Z',
  language: 'TypeScript',
  stars: 0,
  admin: true,
}

function run(state: Run['state']): Run {
  return {
    id: 1,
    workflowId: 1,
    name: 'Tests',
    title: 'x',
    number: 1,
    attempt: 1,
    state,
    event: 'push',
    branch: 'main',
    sha: 'a'.repeat(40),
    actor: { login: 'js2264', name: 'js2264', avatar: null, url: null, bot: false },
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    startedAt: '2026-12-01T10:00:00Z',
    url: '',
    jobs: null,
  }
}

describe('GitHub’s states in chromokit’s words', () => {
  it('reads a run by its status first, then its conclusion', () => {
    expect(runState('in_progress', null)).toBe('running')
    expect(runState('queued', null)).toBe('queued')
    expect(runState('waiting', null)).toBe('queued')
    expect(runState('completed', 'success')).toBe('done')
    expect(runState('completed', 'failure')).toBe('failed')
    expect(runState('completed', 'timed_out')).toBe('failed')
    expect(runState('completed', 'cancelled')).toBe('bypassed')
    expect(runState('completed', 'skipped')).toBe('bypassed')
  })

  it('calls a run waiting on a person, or a stale check, *needs a look*', () => {
    expect(conclusionState('action_required')).toBe('stale')
    expect(conclusionState('stale')).toBe('stale')
    expect(conclusionState('something GitHub invents next year')).toBe('never')
  })

  it('reads a commit’s check rollup', () => {
    expect(rollupState('SUCCESS')).toBe('done')
    expect(rollupState('ERROR')).toBe('failed')
    expect(rollupState('PENDING')).toBe('running')
    expect(rollupState(null)).toBe('never')
  })

  it('takes a failure as the worst of anything', () => {
    expect(worst(['done', 'running', 'failed', 'stale'])).toBe('failed')
    expect(worst(['done', 'bypassed'])).toBe('done')
    expect(worst([])).toBe('never')
  })
})

describe('the cadence', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  const at = (activity: string, extra: Partial<RepoState> = {}): RepoState => ({ ...emptyState(repo), activity, ...extra })

  it('polls a repository fast while a workflow runs in it, or while it is selected', () => {
    expect(tierOf(at('2020-01-01T00:00:00Z', { runs: [run('running')] }), now, false)).toBe('hot')
    expect(tierOf(at('2020-01-01T00:00:00Z'), now, true)).toBe('hot')
  })

  it('slows down with how long ago it moved, and archived is cold', () => {
    expect(tierOf(at('2026-11-30T12:00:00Z'), now, false)).toBe('active')
    expect(tierOf(at('2026-10-01T12:00:00Z'), now, false)).toBe('warm')
    expect(tierOf(at('2025-01-01T12:00:00Z'), now, false)).toBe('cold')
    expect(tierOf({ ...at('2026-11-30T12:00:00Z'), repo: { ...repo, archived: true } }, now, false)).toBe('cold')
  })

  it('makes every interval of a hotter tier no longer than a colder one’s', () => {
    for (const part of ['branches', 'pulls', 'runs', 'jobs', 'workflows'] as const) {
      expect(INTERVALS.hot[part]).toBeLessThanOrEqual(INTERVALS.active[part])
      expect(INTERVALS.active[part]).toBeLessThanOrEqual(INTERVALS.warm[part])
      expect(INTERVALS.warm[part]).toBeLessThanOrEqual(INTERVALS.cold[part])
    }
  })

  it('slows down as a budget empties, and stops before it is spent', () => {
    expect(budgetFactor(5000, 5000)).toBe(1)
    expect(budgetFactor(1000, 5000)).toBe(2)
    expect(budgetFactor(300, 5000)).toBe(6)
    expect(budgetFactor(50, 5000)).toBe(Number.POSITIVE_INFINITY)
    expect(nextDue(0, 'a/b', 'active', 'runs', Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY)
  })

  it('offsets each repository by the same jitter every time, under a fifth of the interval', () => {
    expect(jitter('js2264/ght', 60_000)).toBe(jitter('js2264/ght', 60_000))
    expect(jitter('js2264/ght', 60_000)).toBeLessThan(12_000)
    expect(jitter('js2264/ght', 60_000)).not.toBe(jitter('koszullab/metaTOR', 60_000))
  })
})

describe('a snapshot kept current from changes', () => {
  it('replaces a repository whole, adds a new one and drops one', () => {
    const start = emptySnapshot('github')
    const one = applyChange(start, { type: 'repo', state: emptyState(repo) })
    expect(one.repos).toHaveLength(1)
    const two = applyChange(one, { type: 'repo', state: { ...emptyState(repo), activity: 'x' } })
    expect(two.repos).toHaveLength(1)
    expect(two.repos[0]?.activity).toBe('x')
    expect(two.repos).not.toBe(one.repos)
    expect(applyChange(two, { type: 'drop', key: repo.key }).repos).toHaveLength(0)
  })

  it('tells its listeners of each change after applying it', () => {
    const mirror = new Mirror('github')
    const seen: string[] = []
    mirror.subscribe((change) => seen.push(`${change.type}:${mirror.snapshot.repos.length}`))
    mirror.apply({ type: 'repo', state: emptyState(repo) })
    expect(seen).toEqual(['repo:1'])
  })
})

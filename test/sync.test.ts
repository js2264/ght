import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Layout } from '../src/model'
import { GitHubEngine, parseRepoKey, type Config } from '../src/engine/sync'

/**
 * A small GitHub: the routes the engine polls, with ETags that change only
 * when a test says the data did, and a GraphQL endpoint that can be told to
 * fail. Counts what it is asked, which is what these tests are about.
 */
function fakeGitHub() {
  const etags = new Map<string, number>()
  const counts = { rest: 0, unchanged: 0, graphql: 0 }
  let graphqlFails = false
  const refused = new Set<string>()
  const repo = (name: string) => ({ name, owner: { login: 'js2264' }, html_url: `https://github.com/js2264/${name}`, default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z', fork: false, archived: false })
  const body = (path: string): unknown => {
    if (path === '/user') return { login: 'js2264', type: 'User' }
    if (path.startsWith('/user/repos')) return [repo('chromokit'), repo('ght')]
    if (path.startsWith('/users/koszullab')) return { login: 'koszullab', type: 'Organization' }
    if (path.startsWith('/orgs/koszullab/repos')) return [{ ...repo('metaTOR'), owner: { login: 'koszullab' } }]
    if (path.endsWith('/branches?per_page=100')) return [{ name: 'main' }]
    if (path.includes('/pulls?')) return []
    if (path.includes('/actions/runs?')) return { workflow_runs: [{ id: 1, workflow_id: 2, name: 'CI', status: 'completed', conclusion: 'success', head_branch: 'main', created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:05:00Z' }] }
    if (path.includes('/actions/workflows?')) return { workflows: [{ id: 2, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }] }
    if (path.startsWith('/search/issues')) return { items: [] }
    return null
  }
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = `${url.pathname}${url.search}`
    const rate = { 'x-ratelimit-resource': 'core', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900', 'x-ratelimit-reset': '1796140800' }
    if (url.pathname === '/graphql') {
      counts.graphql += 1
      if (graphqlFails) return new Response(JSON.stringify({ message: 'GraphQL is down' }), { status: 502 })
      const query = String(JSON.parse(String(init?.body)).query)
      const data = query.includes('Refs')
        ? { repository: { parent: null, defaultBranchRef: null, refs: { nodes: [{ name: 'main', compare: { aheadBy: 0, behindBy: 0 }, target: { oid: 'abc', committedDate: '2026-12-01T10:00:00Z', history: { nodes: [{ oid: 'abc', messageHeadline: 'Fix', committedDate: '2026-12-01T10:00:00Z', url: 'u', author: { name: 'J', user: null }, statusCheckRollup: { state: 'SUCCESS' } }] } } }] } } }
        : { repository: { pullRequests: { nodes: [] } } }
      return new Response(JSON.stringify({ data }), { headers: { ...rate, 'x-ratelimit-resource': 'graphql' } })
    }
    for (const owner of refused) {
      if (path.includes(`/orgs/${owner}/`) || path.includes(`/users/${owner}`)) return new Response(JSON.stringify({ message: 'Forbidden by the organisation' }), { status: 403, headers: rate })
    }
    const data = body(path)
    if (data === null) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: rate })
    const etag = `"${etags.get(url.pathname) ?? 1}"`
    if (new Headers(init?.headers).get('if-none-match') === etag) {
      counts.unchanged += 1
      return new Response(null, { status: 304, headers: { ...rate, etag } })
    }
    counts.rest += 1
    return new Response(JSON.stringify(data), { headers: { ...rate, etag, 'content-type': 'application/json' } })
  }) as typeof fetch
  return {
    fetcher,
    counts,
    failGraphql(on: boolean) {
      graphqlFails = on
    },
    refuse(owner: string) {
      refused.add(owner)
    },
  }
}

async function settle(engine: GitHubEngine, until: () => boolean, ticks = 30): Promise<void> {
  for (let i = 0; i < ticks && !until(); i += 1) await vi.advanceTimersByTimeAsync(1000)
  expect(until()).toBe(true)
}

const config = (extra: Partial<Config> = {}): Config => ({ owners: [], include: [], exclude: [], ...extra })

describe('the engine', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('discovers your repositories and reads each one', async () => {
    const github = fakeGitHub()
    const engine = new GitHubEngine({ token: 't', config: config(), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 2 && engine.snapshot().repos.every((state) => state.loaded.branches && state.loaded.runs && state.loaded.pulls))
    const snapshot = engine.snapshot()
    expect(snapshot.status.me?.login).toBe('js2264')
    expect(snapshot.status.state).toBe('live')
    const chromokit = snapshot.repos.find((state) => state.repo.key === 'js2264/chromokit')
    expect(chromokit?.branches[0]?.commits[0]).toMatchObject({ headline: 'Fix', checks: 'done' })
    expect(chromokit?.runs[0]).toMatchObject({ name: 'CI', state: 'done' })
    expect(snapshot.queues.loaded).toBe(true)
    engine.stop()
  })

  it('leaves out what the configuration excludes, and lists an organisation', async () => {
    const github = fakeGitHub()
    const engine = new GitHubEngine({ token: 't', config: config({ owners: ['js2264', 'koszullab'], exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 2)
    expect(engine.snapshot().repos.map((state) => state.repo.key).sort()).toEqual(['js2264/chromokit', 'koszullab/metaTOR'])
    engine.stop()
  })

  it('spends no GraphQL when a poll finds nothing changed', async () => {
    const github = fakeGitHub()
    const engine = new GitHubEngine({ token: 't', config: config({ include: [], exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().repos[0]?.loaded.branches === true && engine.snapshot().repos[0]?.loaded.pulls === true)
    const before = github.counts.graphql
    engine.refresh('js2264/chromokit')
    await vi.advanceTimersByTimeAsync(3000)
    expect(github.counts.unchanged).toBeGreaterThan(0)
    expect(github.counts.graphql).toBe(before)
    engine.stop()
  })

  it('keeps a failed detail owed, so the next free 304 does not hide it', async () => {
    const github = fakeGitHub()
    github.failGraphql(true)
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => (engine.snapshot().repos[0]?.problems.length ?? 0) > 0)
    expect(engine.snapshot().repos[0]?.problems[0]).toMatch(/^The branches could not be read/)
    github.failGraphql(false)
    engine.refresh('js2264/chromokit')
    await settle(engine, () => engine.snapshot().repos[0]?.problems.length === 0 && (engine.snapshot().repos[0]?.branches.length ?? 0) > 0)
    engine.stop()
  })

  it('goes on with the other owners when one cannot be listed', async () => {
    const github = fakeGitHub()
    github.refuse('koszullab')
    const engine = new GitHubEngine({ token: 't', config: config({ owners: ['js2264', 'koszullab'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 2 && engine.snapshot().status.state === 'degraded')
    expect(engine.snapshot().status.message).toMatch(/koszullab/)
    engine.stop()
  })
})

describe('the engine’s configuration, from the page', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('checks what the page sends, keeps it, says so, and lists the owners again', async () => {
    const github = fakeGitHub()
    const kept: Array<{ config: Config; layout: Layout }> = []
    const engine = new GitHubEngine({ token: 't', config: config({ owners: ['js2264'] }), fetch: github.fetcher, persist: (each, layout) => kept.push({ config: { ...each }, layout }) })
    const seen: string[] = []
    engine.subscribe((change) => seen.push(change.type))
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 2)
    const sent = { order: ['js2264/chromokit', '../../etc'], hidden: ['js2264/ght'], metarepos: 'junk', idleMonths: 3 } as unknown as Layout
    engine.configure({ owners: ['js2264', 'koszullab', 'not an owner!'], exclude: ['js2264/ght', '../etc'], layout: sent })
    expect(engine.snapshot().layout).toEqual({ order: ['js2264/chromokit'], hidden: ['js2264/ght'], metarepos: [], idleMonths: 3 })
    expect(engine.snapshot().status.owners).toEqual(['js2264', 'koszullab'])
    expect(engine.snapshot().status.exclude).toEqual(['js2264/ght'])
    expect(seen).toContain('layout')
    expect(kept.at(-1)?.config).toEqual({ owners: ['js2264', 'koszullab'], include: [], exclude: ['js2264/ght'] })
    expect(kept.at(-1)?.layout.idleMonths).toBe(3)
    await settle(engine, () => engine.snapshot().repos.some((state) => state.repo.key === 'koszullab/metaTOR') && !engine.snapshot().repos.some((state) => state.repo.key === 'js2264/ght'))
    engine.stop()
  })
})

describe('a repository named in the configuration', () => {
  it('reads owner/name, a GitHub URL, and a clone URL', () => {
    expect(parseRepoKey('koszullab/metaTOR')).toBe('koszullab/metaTOR')
    expect(parseRepoKey('https://github.com/open2c/cooler')).toBe('open2c/cooler')
    expect(parseRepoKey('https://github.com/js2264/ght.git')).toBe('js2264/ght')
    expect(parseRepoKey('not a repository')).toBeNull()
  })
})

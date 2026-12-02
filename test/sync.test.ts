import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LAYOUT, type GraphCommit, type HookRepo, type Layout, type RefHead } from '../src/model'
import type { HistoryStore } from '../src/engine/history'
import type { Forwarder, HookListener } from '../src/engine/hooks'
import { GitHubEngine, parseRepoKey, type Config } from '../src/engine/sync'

/**
 * A small GitHub: the routes the engine polls, with ETags that change only
 * when a test says the data did, and a GraphQL endpoint that can be told to
 * fail. Counts what it is asked, which is what these tests are about.
 */
function fakeGitHub() {
  const etags = new Map<string, number>()
  const counts = { rest: 0, unchanged: 0, graphql: 0, info: 0, registry: 0, inbox: 0, pullsPolls: 0, pullsQueries: 0, unreleased: 0 }
  let pushedAt = '2026-12-01T10:00:00Z'
  let graphqlFails = false
  let inboxRefused = false
  const refused = new Set<string>()
  // You administer chromokit; ght is a repository of yours you only write to, here.
  const repo = (name: string) => ({ name, owner: { login: 'js2264' }, html_url: `https://github.com/js2264/${name}`, default_branch: 'main', pushed_at: pushedAt, fork: false, archived: false, permissions: { admin: name !== 'ght', push: true } })
  const thread = (id: string, type: string, url: string | null, reason: string, updated: string, comment: string | null = null) => ({
    id,
    unread: true,
    reason,
    updated_at: updated,
    last_read_at: null,
    subject: { title: `Thread ${id}`, url, latest_comment_url: comment, type },
    repository: { full_name: 'koszullab/metaTOR', html_url: 'https://github.com/koszullab/metaTOR' },
    url: `https://api.github.com/notifications/threads/${id}`,
  })
  let threads = [
    thread('11', 'PullRequest', 'https://api.github.com/repos/koszullab/metaTOR/pulls/411', 'review_requested', '2026-12-01T11:00:00Z'),
    thread('12', 'Issue', 'https://api.github.com/repos/koszullab/metaTOR/issues/12', 'mention', '2026-12-01T11:30:00Z', 'https://api.github.com/repos/koszullab/metaTOR/issues/comments/9001'),
  ]
  const body = (path: string): unknown => {
    if (path === '/user') return { login: 'js2264', type: 'User' }
    if (path.startsWith('/notifications')) return threads
    const chromokit = path.startsWith('/repos/js2264/chromokit/')
    const user = { login: 'a-user', html_url: 'https://github.com/a-user', type: 'User' }
    if (path.includes('/issues?state=open')) return chromokit ? [{ number: 3, title: 'Crash on empty input', state: 'open', user, labels: [{ name: 'bug', color: 'd73a4a' }], assignees: [], comments: 2, created_at: '2026-11-30T10:00:00Z', updated_at: '2026-12-01T09:00:00Z' }, { number: 4, title: 'A pull request', state: 'open', user, pull_request: { url: 'u' } }] : []
    if (path.includes('/issues?state=closed')) return chromokit ? [{ number: 2, title: 'Old idea', state: 'closed', state_reason: 'not_planned', user, labels: [], assignees: [], comments: 0, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-29T10:00:00Z', closed_at: '2026-11-29T10:00:00Z' }] : []
    if (path.includes('/releases?')) return chromokit ? [{ tag_name: 'v0.2.0', name: '', published_at: '2026-11-20T10:00:00Z', html_url: 'https://github.com/js2264/chromokit/releases/tag/v0.2.0', prerelease: false, draft: false }, { tag_name: 'v0.3.0', name: 'Next', published_at: null, created_at: '2026-12-01T08:00:00Z', html_url: 'https://github.com/js2264/chromokit/releases/tag/untagged-1', prerelease: false, draft: true }] : []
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
    if (url.host !== 'api.github.com') {
      counts.registry += 1
      if (url.href === 'https://pypi.org/pypi/chromokit/json') return new Response(JSON.stringify({ info: { name: 'chromokit', version: '0.2.1', requires_python: '>=3.11', package_url: 'https://pypi.org/project/chromokit/' }, urls: [{ upload_time_iso_8601: '2026-11-30T09:00:00Z' }] }))
      return new Response('not here', { status: 404 })
    }
    const rate = { 'x-ratelimit-resource': 'core', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4900', 'x-ratelimit-reset': '1796140800' }
    if (url.pathname === '/graphql') {
      counts.graphql += 1
      if (graphqlFails) return new Response(JSON.stringify({ message: 'GraphQL is down' }), { status: 502 })
      const query = String(JSON.parse(String(init?.body)).query)
      if (query.includes('query Info')) {
        counts.info += 1
        const name = String(JSON.parse(String(init?.body)).variables?.name)
        return new Response(JSON.stringify({ data: { repository: { licenseInfo: { spdxId: 'MIT', name: 'MIT License' }, releases: { totalCount: 0, nodes: [] }, pyproject: name === 'chromokit' ? { text: '[project]\nname = "chromokit"\n' } : null } } }), { headers: { ...rate, 'x-ratelimit-resource': 'graphql' } })
      }
      if (query.includes('query Unreleased')) {
        counts.unreleased += 1
        return new Response(JSON.stringify({ data: { repository: { ref: { compare: { aheadBy: 3 } } } } }), { headers: { ...rate, 'x-ratelimit-resource': 'graphql' } })
      }
      if (!query.includes('Refs')) counts.pullsQueries += 1
      const data = query.includes('Refs')
        ? { repository: { parent: null, defaultBranchRef: null, refs: { nodes: [{ name: 'main', compare: { aheadBy: 0, behindBy: 0 }, target: { oid: 'abc', committedDate: '2026-12-01T10:00:00Z', history: { nodes: [{ oid: 'abc', messageHeadline: 'Fix', committedDate: '2026-12-01T10:00:00Z', url: 'u', author: { name: 'J', user: null }, statusCheckRollup: { state: 'SUCCESS' } }] } } }] } } }
        : { repository: { pullRequests: { nodes: [] } } }
      return new Response(JSON.stringify({ data }), { headers: { ...rate, 'x-ratelimit-resource': 'graphql' } })
    }
    for (const owner of refused) {
      if (path.includes(`/orgs/${owner}/`) || path.includes(`/users/${owner}`)) return new Response(JSON.stringify({ message: 'Forbidden by the organisation' }), { status: 403, headers: rate })
    }
    if (path.startsWith('/notifications')) {
      counts.inbox += 1
      if (inboxRefused) return new Response(JSON.stringify({ message: 'Resource not accessible by personal access token' }), { status: 403, headers: rate })
      Object.assign(rate, { 'x-poll-interval': '90' })
    }
    if (path.includes('/pulls?')) counts.pullsPolls += 1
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
    /** A push: the repository list answers anew, with the new `pushed_at`. */
    push(at: string) {
      pushedAt = at
      etags.set('/user/repos', (etags.get('/user/repos') ?? 1) + 1)
    },
    refuse(owner: string) {
      refused.add(owner)
    },
    refuseInbox(on: boolean) {
      inboxRefused = on
    },
    /** A new notification: the inbox answers anew. */
    notify(id: string, at: string) {
      threads = [thread(id, 'Release', 'https://api.github.com/repos/koszullab/metaTOR/releases/77', 'subscribed', at), ...threads]
      etags.set('/notifications', (etags.get('/notifications') ?? 1) + 1)
    },
  }
}

/** A forwarder that forwards nothing, and lets a test say what a forward would. */
function fakeForwarder(reason: string | null = null) {
  const watched: string[][] = []
  let listener: HookListener | null = null
  const forwarder: Forwarder = {
    available: async () => reason,
    watch: (keys) => {
      watched.push([...keys])
    },
    listen: (each) => {
      listener = each
    },
    stop: () => {
      watched.push([])
    },
  }
  return {
    forwarder,
    watched,
    say(key: string, state: HookRepo['state'], message = '') {
      listener?.state(key, state, message)
    },
    deliver(key: string, payload: unknown) {
      listener?.event(key, payload)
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
    // Settled: the branches and pull requests read, and the facts read once.
    await settle(engine, () => engine.snapshot().repos[0]?.loaded.branches === true && engine.snapshot().repos[0]?.loaded.pulls === true && engine.snapshot().repos[0]?.info !== null)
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

describe('what the engine reads beyond the activity', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a repository’s facts once per push, and its packages from the registries', async () => {
    const github = fakeGitHub()
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => (engine.snapshot().repos[0]?.packages.length ?? 0) > 0)
    const state = engine.snapshot().repos[0]!
    expect(state.info?.licence).toEqual({ spdx: 'MIT', name: 'MIT License' })
    expect(state.info?.packages).toEqual([{ registry: 'pypi', name: 'chromokit' }, { registry: 'bioconda', name: 'chromokit' }])
    // bioconda does not have it: only PyPI is shown.
    expect(state.packages.map((info) => [info.registry, info.version])).toEqual([['pypi', '0.2.1']])
    expect(github.counts.info).toBe(1)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(github.counts.info).toBe(1)
    // A push, seen by the next discovery, and the facts are read again.
    github.push('2026-12-01T12:10:00Z')
    engine.refresh()
    await settle(engine, () => github.counts.info === 2)
    engine.stop()
  })

  it('follows the selection’s history: said at once, read once the selection settles', async () => {
    const github = fakeGitHub()
    const commits: GraphCommit[] = [{ sha: 'a'.repeat(40), parents: [], subject: 'first', author: 'Ann', date: '2026-12-01T09:00:00Z', refs: [{ kind: 'branch', name: 'main' }] }]
    const refs: RefHead[] = [
      { kind: 'branch', name: 'main', sha: 'a'.repeat(40), author: 'Ann', date: '2026-12-01T09:00:00Z' },
      { kind: 'branch', name: 'js/feature', sha: 'b'.repeat(40), author: 'Ann', date: '2026-12-01T08:00:00Z' },
      { kind: 'branch', name: 'dependabot/npm/vite-6', sha: 'c'.repeat(40), author: 'dependabot[bot]', date: '2026-12-01T07:00:00Z' },
      { kind: 'branch', name: 'docs-build', sha: 'd'.repeat(40), author: 'github-actions[bot]', date: '2026-12-01T06:00:00Z' },
    ]
    const reads: Array<{ key: string; pulls: number[]; fetch: boolean; chosen: string[] }> = []
    const history: HistoryStore = {
      available: async () => null,
      has: async (key) => reads.some((read) => read.key === key),
      read: async (key, options) => {
        reads.push({ key, pulls: options.pulls, fetch: options.fetch !== false, chosen: (options.choose?.(refs) ?? refs).map((ref) => ref.name) })
        return { commits, truncated: false, refs }
      },
    }
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher, history })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 1)
    engine.focus('js2264/chromokit')
    expect(engine.snapshot().graph).toMatchObject({ key: 'js2264/chromokit', state: 'fetching', commits: [] })
    expect(reads).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(engine.snapshot().graph).toMatchObject({ key: 'js2264/chromokit', state: 'ready', commits })
    expect(reads).toHaveLength(1)
    // The rule: Dependabot's branch by its name, the docs build by its bot.
    expect(reads[0]!.chosen).toEqual(['main', 'js/feature'])
    expect(engine.snapshot().graph?.branches.map((branch) => [branch.name, branch.hiddenBy])).toEqual([
      ['main', null],
      ['js/feature', null],
      ['dependabot/npm/vite-6', 'pattern'],
      ['docs-build', 'bot'],
    ])
    // Shown by hand: read again from the clone, without fetching.
    const layout = engine.snapshot().layout
    engine.configure({ layout: { ...layout, branches: { 'js2264/chromokit': { shown: ['docs-build'], hidden: ['js/feature'] } } } })
    await vi.advanceTimersByTimeAsync(10)
    expect(reads).toHaveLength(2)
    expect(reads[1]).toMatchObject({ fetch: false, chosen: ['main', 'docs-build'] })
    expect(engine.snapshot().graph?.branches.find((branch) => branch.name === 'docs-build')).toMatchObject({ hiddenBy: null, shownByHand: true, rule: 'bot' })
    engine.focus('meta:apps')
    expect(engine.snapshot().graph).toBeNull()
    engine.focus(null)
    expect(engine.snapshot().graph).toBeNull()
    engine.stop()
  })

  it('says why there is no history where git cannot be run', async () => {
    const github = fakeGitHub()
    const history: HistoryStore = { available: async () => 'git is not installed.', has: async () => false, read: async () => ({ commits: [], truncated: false, refs: [] }) }
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher, history })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 1)
    engine.focus('js2264/chromokit')
    await vi.advanceTimersByTimeAsync(500)
    expect(engine.snapshot().graph).toMatchObject({ state: 'unavailable', message: 'git is not installed.' })
    engine.stop()
  })
})

describe('issues and releases', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads the issues and the releases, and counts the commits since the latest release only when one moved', async () => {
    const github = fakeGitHub()
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().repos[0]?.unreleased !== null && engine.snapshot().repos[0]?.loaded.issues === true && engine.snapshot().repos[0]?.loaded.branches === true, 60)
    await vi.advanceTimersByTimeAsync(2000)
    const state = engine.snapshot().repos[0]!
    // The pull request GitHub lists among the issues is left out.
    expect(state.issues.map((issue) => [issue.number, issue.url])).toEqual([[3, 'https://github.com/js2264/chromokit/issues/3']])
    expect(state.closedIssues.map((issue) => [issue.number, issue.reason])).toEqual([[2, 'not_planned']])
    // A draft is dated by its creation, and is never the release compared with.
    expect(state.releases.map((release) => [release.tag, release.draft])).toEqual([['v0.3.0', true], ['v0.2.0', false]])
    expect(state.unreleased).toEqual({ tag: 'v0.2.0', commits: 3, url: 'https://github.com/js2264/chromokit/compare/v0.2.0...main' })
    const asked = github.counts.unreleased
    expect(asked).toBeGreaterThanOrEqual(1)
    // Asked again, nothing moved: no comparison is sent.
    engine.refresh('js2264/chromokit')
    await vi.advanceTimersByTimeAsync(3000)
    expect(github.counts.unreleased).toBe(asked)
    engine.stop()
  })
})

describe('the inbox', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads your unread notifications, no more often than GitHub asks, and again when they change', async () => {
    const github = fakeGitHub()
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().inbox.loaded)
    const inbox = engine.snapshot().inbox
    expect(inbox.problem).toBeNull()
    expect(inbox.notices.map((notice) => [notice.id, notice.kind, notice.reason, notice.url])).toEqual([
      ['12', 'issue', 'mention', 'https://github.com/koszullab/metaTOR/issues/12#issuecomment-9001'],
      ['11', 'pull', 'review', 'https://github.com/koszullab/metaTOR/pull/411'],
    ])
    expect(github.counts.inbox).toBe(1)
    // GitHub asked for ninety seconds between two reads.
    await vi.advanceTimersByTimeAsync(80_000)
    expect(github.counts.inbox).toBe(1)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(github.counts.inbox).toBe(2)
    expect(engine.snapshot().inbox).toBe(inbox)
    github.notify('13', '2026-12-01T12:01:00Z')
    await settle(engine, () => engine.snapshot().inbox.notices.length === 3, 100)
    expect(engine.snapshot().inbox.notices[0]).toMatchObject({ id: '13', kind: 'release', url: 'https://github.com/koszullab/metaTOR/releases' })
    engine.stop()
  })

  it('says why GitHub will not show a token its notifications, and stays live', async () => {
    const github = fakeGitHub()
    github.refuseInbox(true)
    const engine = new GitHubEngine({ token: 't', config: config({ exclude: ['js2264/ght'] }), fetch: github.fetcher })
    engine.start()
    await settle(engine, () => engine.snapshot().inbox.loaded && engine.snapshot().repos[0]?.loaded.branches === true)
    expect(engine.snapshot().inbox.problem).toMatch(/notifications scope.*Resource not accessible by personal access token/)
    expect(engine.snapshot().status.state).toBe('live')
    // Asked again only ten minutes later.
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(github.counts.inbox).toBe(1)
    engine.stop()
  })
})

describe('webhook forwarding', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is off until the configuration asks for it', async () => {
    const github = fakeGitHub()
    const hooks = fakeForwarder()
    const engine = new GitHubEngine({ token: 't', config: config(), fetch: github.fetcher, hooks: hooks.forwarder })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.length === 2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(engine.snapshot().status.hooks).toMatchObject({ state: 'off', limit: 0, repos: [] })
    expect(hooks.watched.every((keys) => keys.length === 0)).toBe(true)
    engine.stop()
  })

  it('forwards the repositories you administer, and polls at once what a delivery says moved', async () => {
    const github = fakeGitHub()
    const hooks = fakeForwarder()
    const engine = new GitHubEngine({ token: 't', config: config({ webhooks: 4 }), fetch: github.fetcher, hooks: hooks.forwarder })
    engine.start()
    await settle(engine, () => engine.snapshot().repos.every((state) => state.loaded.pulls) && engine.snapshot().repos.length === 2 && engine.snapshot().status.hooks.repos.length === 1)
    // ght is yours to write to, not to administer: only chromokit.
    expect(hooks.watched.at(-1)).toEqual(['js2264/chromokit'])
    expect(engine.snapshot().status.hooks).toMatchObject({ state: 'on', limit: 4, repos: [{ key: 'js2264/chromokit', state: 'starting' }] })
    hooks.say('js2264/chromokit', 'live')
    await vi.advanceTimersByTimeAsync(300)
    expect(engine.snapshot().status.hooks.repos[0]?.state).toBe('live')
    // A review: the pull requests are polled now, and read even though their list did not change.
    const polls = github.counts.pullsPolls
    const queries = github.counts.pullsQueries
    hooks.deliver('js2264/chromokit', { action: 'submitted', review: { state: 'approved' }, pull_request: { number: 3 }, repository: { full_name: 'js2264/chromokit' } })
    await vi.advanceTimersByTimeAsync(1500)
    expect(github.counts.pullsPolls).toBe(polls + 1)
    expect(github.counts.pullsQueries).toBe(queries + 1)
    expect(engine.snapshot().status.hooks.repos[0]?.lastEvent).not.toBeNull()
    // A delivery for a repository that is not the forward's is not believed.
    hooks.deliver('js2264/chromokit', { pull_request: {}, repository: { full_name: 'someone/else' } })
    await vi.advanceTimersByTimeAsync(1500)
    expect(github.counts.pullsPolls).toBe(polls + 1)
    // Asked for none: every forward stops.
    engine.configure({ webhooks: 0 })
    expect(hooks.watched.at(-1)).toEqual([])
    expect(engine.snapshot().status.hooks.state).toBe('off')
    engine.stop()
  })

  it('says why webhooks cannot be forwarded, and asks again on a refresh', async () => {
    const github = fakeGitHub()
    const hooks = fakeForwarder('gh’s webhook extension is not installed: run gh extension install cli/gh-webhook, then refresh.')
    const engine = new GitHubEngine({ token: 't', config: config({ webhooks: 4 }), fetch: github.fetcher, hooks: hooks.forwarder })
    engine.start()
    await settle(engine, () => engine.snapshot().status.hooks.state === 'unavailable')
    expect(engine.snapshot().status.hooks.message).toMatch(/gh extension install cli\/gh-webhook/)
    expect(hooks.watched.every((keys) => keys.length === 0)).toBe(true)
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
    expect(engine.snapshot().layout).toEqual({ ...DEFAULT_LAYOUT, order: ['js2264/chromokit'], hidden: ['js2264/ght'], metarepos: [], idleMonths: 3 })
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

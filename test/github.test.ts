import { describe, expect, it } from 'vitest'
import { GitHub, GitHubError, nextLink } from '../src/engine/github'
import { graphBranches, graphPulls, restJobs, restRepo, restRuns, restWorkflows, searchPull } from '../src/engine/map'

/** A fetch that answers from a table and counts what it was asked, honouring ETags as GitHub does. */
function fakeFetch(routes: Record<string, { body: unknown; etag?: string; status?: number; headers?: Record<string, string> }>) {
  const asked: Array<{ url: string; conditional: boolean }> = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    const route = Object.entries(routes).find(([path]) => url.endsWith(path))?.[1]
    asked.push({ url, conditional: headers.has('if-none-match') })
    if (route === undefined) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
    const etag = route.etag ?? '"v1"'
    const rate = { 'x-ratelimit-resource': 'core', 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4990', 'x-ratelimit-reset': '1796140800', ...route.headers }
    if (headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag, ...rate } })
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200, headers: { etag, 'content-type': 'application/json', ...rate } })
  }) as typeof fetch
  return { fetcher, asked }
}

describe('the REST client', () => {
  it('asks conditionally the second time, and answers a 304 from its cache, unchanged', async () => {
    const { fetcher, asked } = fakeFetch({ '/repos/a/b/branches': { body: [{ name: 'main' }] } })
    const github = new GitHub({ token: 't', fetch: fetcher })
    const first = await github.get<unknown[]>('/repos/a/b/branches')
    const second = await github.get<unknown[]>('/repos/a/b/branches')
    expect(first.changed).toBe(true)
    expect(second.changed).toBe(false)
    expect(second.data).toEqual([{ name: 'main' }])
    expect(asked.map((ask) => ask.conditional)).toEqual([false, true])
    expect(github.counts).toMatchObject({ full: 1, unchanged: 1 })
  })

  it('reads every response’s budget', async () => {
    const { fetcher } = fakeFetch({ '/user': { body: { login: 'js2264' } } })
    const seen: string[] = []
    const github = new GitHub({ token: 't', fetch: fetcher, onRate: (resource, budget) => seen.push(`${resource} ${budget.remaining}/${budget.limit}`) })
    await github.get('/user')
    expect(seen).toEqual(['core 4990/5000'])
  })

  it('tells a refused token, a spent budget and an unreachable GitHub apart', async () => {
    const refused = fakeFetch({ '/user': { body: { message: 'Bad credentials' }, status: 401 } })
    await expect(new GitHub({ token: 't', fetch: refused.fetcher }).get('/user')).rejects.toMatchObject({ isAuth: true })
    const spent = fakeFetch({ '/user': { body: { message: 'rate limit' }, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796140800' } } })
    const error = await new GitHub({ token: 't', fetch: spent.fetcher }).get('/user').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GitHubError)
    expect((error as GitHubError).retryAt).toBe(1796140800 * 1000)
    const offline = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(new GitHub({ token: 't', fetch: offline }).get('/user')).rejects.toMatchObject({ isOffline: true })
  })

  it('follows rel="next"', () => {
    expect(nextLink('<https://api.github.com/user/repos?page=2>; rel="next", <https://api.github.com/user/repos?page=5>; rel="last"')).toBe('https://api.github.com/user/repos?page=2')
    expect(nextLink(null)).toBeNull()
  })
})

describe('GitHub’s answers, as the model', () => {
  const commit = (oid: string, state: string | null) => ({
    oid,
    messageHeadline: `commit ${oid}`,
    committedDate: '2026-12-01T10:00:00Z',
    url: `https://github.com/a/b/commit/${oid}`,
    author: { name: 'J S', user: { login: 'js2264', avatarUrl: 'https://avatars.githubusercontent.com/u/1', url: 'https://github.com/js2264' } },
    statusCheckRollup: state === null ? null : { state },
  })

  it('reads branches, swapping compare’s numbers into ahead and behind, and keeps the default branch', () => {
    const data = {
      repository: {
        parent: { nameWithOwner: 'open2c/cooler' },
        defaultBranchRef: { name: 'main', compare: { aheadBy: 0, behindBy: 0 }, target: { oid: 'm', committedDate: '2026-11-01T00:00:00Z', history: { nodes: [commit('m', 'SUCCESS')] } } },
        refs: {
          nodes: [{ name: 'feature', compare: { aheadBy: 2, behindBy: 5 }, target: { oid: 'f', committedDate: '2026-12-01T10:00:00Z', history: { nodes: [commit('f', 'FAILURE'), commit('g', null)] } } }],
        },
      },
    }
    const { branches, parent } = graphBranches(data, 'main')
    expect(parent).toBe('open2c/cooler')
    expect(branches.map((branch) => branch.name)).toEqual(['feature', 'main'])
    // compare(headRef: main) on `feature`: aheadBy is what main has that
    // feature has not, which is feature's *behind*.
    expect(branches[0]).toMatchObject({ ahead: 5, behind: 2 })
    expect(branches[0]?.commits.map((c) => c.checks)).toEqual(['failed', 'never'])
    expect(branches[1]).toMatchObject({ ahead: 0, behind: 0 })
  })

  it('reads pull requests: review, draft, mergeable, checks, a bot', () => {
    const node = (extra: object) => ({
      number: 7,
      title: 'x',
      url: 'https://github.com/a/b/pull/7',
      isDraft: false,
      createdAt: '2026-11-30T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      additions: 3,
      deletions: 1,
      headRefName: 'f',
      baseRefName: 'main',
      mergeable: 'MERGEABLE',
      reviewDecision: 'APPROVED',
      author: { __typename: 'User', login: 'js2264', avatarUrl: '', url: 'https://github.com/js2264' },
      comments: { totalCount: 2 },
      labels: { nodes: [{ name: 'bug', color: 'd73a4a' }] },
      commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
      ...extra,
    })
    const { open: pulls, closed } = graphPulls(
      {
        repository: {
          pullRequests: { nodes: [node({ state: 'OPEN' }), node({ state: 'OPEN', isDraft: true, mergeable: 'CONFLICTING', author: { __typename: 'Bot', login: 'dependabot' } })] },
          recent: { nodes: [node({ number: 6, state: 'MERGED', closedAt: '2026-11-30T12:00:00Z' }), node({ number: 5, state: 'CLOSED', closedAt: '2026-11-29T12:00:00Z' })] },
        },
      },
      'a/b',
    )
    expect(pulls[0]).toMatchObject({ review: 'approved', checks: 'done', mergeable: true, comments: 2, draft: false, state: 'open', closedAt: null })
    expect(pulls[0]?.labels).toEqual([{ name: 'bug', color: 'd73a4a' }])
    expect(pulls[1]).toMatchObject({ review: 'none', draft: true, mergeable: false })
    expect(pulls[1]?.author).toMatchObject({ login: 'dependabot[bot]', bot: true })
    expect(closed.map((pull) => `${pull.number}:${pull.state}`)).toEqual(['6:merged', '5:closed'])
    expect(closed[0]?.closedAt).toBe('2026-11-30T12:00:00Z')
  })

  it('reads runs, jobs and workflow files from REST', () => {
    const runs = restRuns({
      workflow_runs: [
        { id: 9, workflow_id: 3, name: 'CI', display_title: 'Fix it', run_number: 12, run_attempt: 1, status: 'in_progress', conclusion: null, event: 'push', head_branch: 'main', head_sha: 'abc', actor: { login: 'js2264', type: 'User' }, created_at: 'c', updated_at: 'u', run_started_at: 's', html_url: 'h' },
      ],
    })
    expect(runs[0]).toMatchObject({ id: 9, workflowId: 3, state: 'running', title: 'Fix it', startedAt: 's', jobs: null })
    expect(restJobs({ jobs: [{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'failure' }, { status: 'in_progress' }] })).toEqual({ done: 2, total: 3, failed: 1 })
    const flows = restWorkflows({ workflows: [{ id: 3, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }, { id: 4, name: 'Dependabot', path: 'dynamic/dependabot/dependabot-updates', state: 'active', html_url: 'x' }] }, 'https://github.com/a/b')
    expect(flows[0]).toMatchObject({ url: 'https://github.com/a/b/actions/workflows/ci.yml', active: true })
    expect(flows[1]?.url).toBe('x')
  })

  it('reads a repository from a list, and a pull request from a search', () => {
    expect(restRepo({ name: 'ght', owner: { login: 'js2264' }, html_url: 'https://github.com/js2264/ght', fork: true, archived: false, default_branch: 'main', pushed_at: 'p', stargazers_count: 3 })).toMatchObject({ key: 'js2264/ght', fork: true, parent: null, stars: 3 })
    expect(restRepo({ name: 'x' })).toBeNull()
    expect(searchPull({ repository_url: 'https://api.github.com/repos/open2c/cooler', pull_request: {}, number: 5, title: 't', html_url: 'h', user: { login: 'js2264' } })).toMatchObject({ repo: 'open2c/cooler', number: 5 })
    expect(searchPull({ repository_url: 'https://api.github.com/repos/a/b', number: 5 })).toBeNull()
  })
})

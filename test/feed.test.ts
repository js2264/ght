import { describe, expect, it } from 'vitest'
import { DEFAULT_LAYOUT, emptyState, type Commit, type Person, type Pull, type RepoState, type Run } from '../src/model'
import { FEED_DAYS, feedOf } from '../src/feed'
import { DemoEngine } from '../src/demo/engine'
import { fixClock } from '../src/clock'

const NOW = Date.parse('2026-12-01T16:00:00Z')
const MINUTE = 60_000
const iso = (minutesAgo: number): string => new Date(NOW - minutesAgo * MINUTE).toISOString().replace(/\.\d{3}Z$/, 'Z')
const person = (login: string): Person => ({ login, name: login, avatar: null, url: `https://github.com/${login}`, bot: login.endsWith('[bot]') })
const commit = (sha: string, who: string, minutesAgo: number, headline = `commit ${sha}`): Commit => ({ sha: sha.padEnd(40, '0'), headline, author: person(who), date: iso(minutesAgo), url: `https://github.com/js2264/ght/commit/${sha}`, checks: 'done', counts: null })

function repo(extra: Partial<RepoState> = {}): RepoState {
  const state = emptyState({ key: 'js2264/ght', owner: 'js2264', name: 'ght', url: 'https://github.com/js2264/ght', description: '', private: false, fork: false, parent: null, archived: false, defaultBranch: 'main', pushedAt: iso(5), language: null, stars: 0, admin: true })
  return { ...state, ...extra, activity: iso(5) }
}

function pull(number: number, state: Pull['state'], createdAgo: number, closedAgo: number | null, head = `js/branch-${number}`, author = 'a-collaborator'): Pull {
  return { repo: 'js2264/ght', number, title: `Pull ${number}`, url: `https://github.com/js2264/ght/pull/${number}`, author: person(author), state, closedAt: closedAgo === null ? null : iso(closedAgo), draft: false, createdAt: iso(createdAgo), updatedAt: iso(closedAgo ?? createdAgo), head, base: 'main', review: 'none', checks: 'done', counts: null, headSha: '', mergeable: true, additions: 1, deletions: 1, comments: 0, labels: [] }
}

function run(id: number, name: string, sha: string, branch: string, state: Run['state'], minutesAgo: number): Run {
  // The runs of one workflow share its id, as GitHub's do.
  const workflowId = [...name].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 1_000_003, 7)
  return { id, workflowId, name, title: `commit ${sha}`, number: id, attempt: 1, state, event: 'push', branch, sha: sha.padEnd(40, '0'), actor: person('js2264'), createdAt: iso(minutesAgo + 5), updatedAt: iso(minutesAgo), startedAt: iso(minutesAgo + 5), url: `https://github.com/js2264/ght/actions/runs/${id}`, jobs: null }
}

describe('the activity feed', () => {
  it('reads one push of a run of commits, a branch only as far as its own, and a merge once', () => {
    const main = [commit('m4', 'js2264', 10, 'Draw the inbox (#12)'), commit('m3', 'js2264', 20), commit('m2', 'js2264', 35), commit('m1', 'a-collaborator', 300)]
    const feature = [commit('f1', 'js2264', 60, 'Start the feed'), ...main.slice(1)]
    const state = repo({
      branches: [
        { name: 'js/feed', sha: 'f1', date: iso(60), ahead: 1, behind: 1, commits: feature },
        { name: 'main', sha: 'm4', date: iso(10), ahead: 0, behind: 0, commits: main },
        { name: 'dependabot/npm/vite-7', sha: 'd1', date: iso(2), ahead: 1, behind: 0, commits: [commit('d1', 'dependabot[bot]', 2)] },
      ],
      closed: [pull(12, 'merged', 600, 10)],
    })
    const feed = feedOf({ repos: [state], layout: DEFAULT_LAYOUT }, NOW)
    const pushes = feed.filter((item) => item.kind === 'push').map((item) => [item.branch, item.count, item.title, item.who?.login])
    expect(pushes).toEqual([
      // m4 is the merge's own commit: the merge says it.
      ['main', 2, 'commit m3', 'js2264'],
      ['js/feed', 1, 'Start the feed', 'js2264'],
      ['main', 1, 'commit m1', 'a-collaborator'],
    ])
    expect(feed.find((item) => item.kind === 'merged')).toMatchObject({ number: 12, at: iso(10), url: 'https://github.com/js2264/ght/pull/12' })
    // Dependabot's branch is hidden by default, so its push is not news.
    expect(feed.some((item) => item.branch?.startsWith('dependabot/'))).toBe(false)
    // Newest first.
    expect(feed.map((item) => item.at)).toEqual([...feed.map((item) => item.at)].sort().reverse())
  })

  it('says a workflow that failed, and one that passes again after failing; a pass is its push’s ring', () => {
    const state = repo({
      runs: [
        run(1, 'CI', 'aaa', 'main', 'failed', 3),
        run(2, 'Docs', 'aaa', 'main', 'failed', 4),
        run(3, 'Lint', 'aaa', 'main', 'bypassed', 4),
        run(4, 'CI', 'bbb', 'main', 'done', 60),
        run(5, 'Release', 'ccc', 'js/feed', 'done', 10),
        run(6, 'Release', 'ddd', 'js/feed', 'failed', 50),
        run(7, 'Release', 'eee', 'js/feed', 'done', 90),
        run(8, 'CI', 'fff', 'js/feed', 'running', 1),
        run(9, 'pages build and deployment', 'ggg', 'gh-pages', 'failed', 1),
        // Started by a bot, on a branch a person made: news all the same.
        { ...run(10, 'Docs', 'hhh', 'js/docs', 'failed', 20), actor: person('github-actions[bot]') },
      ],
      branches: [{ name: 'js/docs', sha: 'h', date: iso(25), ahead: 1, behind: 0, commits: [commit('hhh', 'js2264', 25)] }],
    })
    const checks = feedOf({ repos: [state], layout: DEFAULT_LAYOUT }, NOW).filter((item) => item.kind === 'checks')
    expect(checks.map((item) => [item.detail, item.state, item.branch, item.at])).toEqual([
      // The workflows of one commit that failed together are one item.
      ['CI, Docs', 'failed', 'main', iso(3)],
      ['Release', 'done', 'js/feed', iso(10)],
      ['Docs', 'failed', 'js/docs', iso(20)],
      ['Release', 'failed', 'js/feed', iso(50)],
    ])
    expect(checks[0]).toMatchObject({ title: 'commit aaa', count: 2, url: 'https://github.com/js2264/ght/actions/runs/1' })
  })

  it('opens and closes pull requests, says releases and what registries published, and forgets the old', () => {
    const state = repo({
      pulls: [pull(20, 'open', 30, null)],
      closed: [pull(19, 'closed', 2000, 90)],
      info: { mergeMethods: ['squash'], homepage: null, topics: [], licence: null, languages: [], watchers: 0, forks: 0, issues: 0, commits: null, createdAt: iso(99999), size: 0, release: { tag: 'v0.4.0', name: '', publishedAt: iso(120), url: 'https://github.com/js2264/ght/releases/tag/v0.4.0', prerelease: false, draft: false }, releases: 4, tags: 4, packages: [], pushedAt: iso(5) },
      packages: [{ registry: 'pypi', name: 'ght', url: 'https://pypi.org/project/ght/', version: '0.4.0', publishedAt: iso(100), downloads: null, devel: null, build: null, rank: null, years: null, requires: null, problem: null, checkedAt: iso(1) }],
    })
    const feed = feedOf({ repos: [state], layout: DEFAULT_LAYOUT }, NOW)
    expect(feed.map((item) => [item.kind, item.title])).toEqual([
      ['opened', 'Pull 20'],
      ['closed', 'Pull 19'],
      ['package', 'ght 0.4.0'],
      ['release', 'v0.4.0'],
      ['opened', 'Pull 19'],
    ])
    // Two weeks on, all of it is older than the feed goes back.
    expect(feedOf({ repos: [state], layout: DEFAULT_LAYOUT }, NOW + (FEED_DAYS + 3) * 24 * 60 * MINUTE)).toEqual([])
  })

  it('leaves out what is off the board', () => {
    const state = repo({ pulls: [pull(20, 'open', 30, null)] })
    expect(feedOf({ repos: [state], layout: { ...DEFAULT_LAYOUT, hidden: ['js2264/ght'] } }, NOW)).toEqual([])
  })

  it('reads the demo’s board, and agrees with its cards', () => {
    fixClock(NOW)
    try {
      const snapshot = new DemoEngine({ still: true }).snapshot()
      const feed = feedOf(snapshot, NOW)
      expect(feed.length).toBeGreaterThan(20)
      expect(new Set(feed.map((item) => item.kind))).toEqual(new Set(['push', 'opened', 'merged', 'closed', 'checks', 'release', 'package', 'issue-opened', 'issue-closed']))
      expect(new Set(feed.map((item) => item.id)).size).toBe(feed.length)
      for (const item of feed) expect(snapshot.repos.some((state) => state.repo.key === item.repo)).toBe(true)
      expect(feed.some((item) => item.branch === 'gh-pages' || item.branch?.startsWith('dependabot/') === true)).toBe(false)
    } finally {
      fixClock(null)
    }
  })
})

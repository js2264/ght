import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GitHistory } from '../node/history'
import { parseLog, parseRefHeads, refsBySha } from '../src/engine/history'

describe('the history, read', () => {
  it('reads the refs with their heads’ authors, an annotated tag at the commit it tags', () => {
    const a = 'a'.repeat(40)
    const b = 'b'.repeat(40)
    const line = (...fields: string[]): string => fields.join('\u0000')
    const heads = parseRefHeads(
      [
        line(a, '', 'refs/heads/main', 'Ann Smith', '', '2026-12-01T10:00:00+01:00', ''),
        line('c'.repeat(40), a, 'refs/tags/v1.0', '', 'Ann Smith', '', '2026-12-01T10:00:00+01:00'),
        line(b, '', 'refs/pull/12/head', 'dependabot[bot]', '', '2026-11-30T10:00:00Z', ''),
        line(b, '', 'refs/heads/js/x', 'dependabot[bot]', '', '2026-11-30T10:00:00Z', ''),
        line(b, '', 'refs/remotes/origin/x', 'Ann', '', '', ''),
      ].join('\n'),
    )
    expect(heads).toEqual([
      { kind: 'branch', name: 'main', sha: a, author: 'Ann Smith', date: '2026-12-01T10:00:00+01:00' },
      { kind: 'tag', name: 'v1.0', sha: a, author: 'Ann Smith', date: '2026-12-01T10:00:00+01:00' },
      { kind: 'pull', name: '12', sha: b, author: 'dependabot[bot]', date: '2026-11-30T10:00:00Z' },
      { kind: 'branch', name: 'js/x', sha: b, author: 'dependabot[bot]', date: '2026-11-30T10:00:00Z' },
    ])
    expect(refsBySha(heads).get(a)).toEqual([{ kind: 'branch', name: 'main' }, { kind: 'tag', name: 'v1.0' }])
  })

  it('keeps a subject whatever it holds, and drops a record that is not whole', () => {
    const sha = 'a'.repeat(40)
    const out = `${sha}\u0000${'b'.repeat(40)} ${'c'.repeat(40)}\u0000Ann\u00002026-12-01T10:00:00+01:00\u0000Merge: a, b\u001e\nnot a commit\u001e`
    expect(parseLog(out, new Map([[sha, [{ kind: 'tag', name: 'v2' }]]]))).toEqual([{ sha, parents: ['b'.repeat(40), 'c'.repeat(40)], author: 'Ann', date: '2026-12-01T10:00:00+01:00', refs: [{ kind: 'tag', name: 'v2' }], subject: 'Merge: a, b' }])
  })
})

describe('the history-only clones', () => {
  let root = ''
  let upstream = ''
  let clock = Date.parse('2026-11-01T10:00:00Z')
  const git = (...args: string[]): string => {
    clock += 60_000
    const date = new Date(clock).toISOString()
    return execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.org', '-C', upstream, ...args], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, encoding: 'utf8' }).trim()
  }
  // Each commit changes a file, so the history has real trees: a read that
  // touched one would fail, as it would against GitHub.
  const commit = (message: string, file = 'notes.txt'): string => {
    writeFileSync(join(upstream, file), `${message}\n`, { flag: 'a' })
    git('add', file)
    git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'ght-history-'))
    upstream = join(root, 'upstream')
    execFileSync('git', ['init', '-q', '-b', 'main', upstream])
    git('config', 'uploadpack.allowFilter', 'true')
    commit('first')
    commit('second')
    git('checkout', '-q', '-b', 'feature')
    commit('feature one', 'feature.txt')
    const feature = commit('feature two', 'feature.txt')
    git('checkout', '-q', 'main')
    commit('third')
    git('merge', '-q', '--no-ff', 'feature', '-m', 'Merge feature')
    git('tag', '-a', 'v1.0', '-m', 'one')
    git('update-ref', 'refs/pull/7/head', feature)
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('clones once, of commits alone, and reads every branch, tag and open pull request', async () => {
    const store = new GitHistory({ dir: join(root, 'cache'), token: null, remote: () => `file://${upstream}` })
    expect(await store.available()).toBeNull()
    expect(await store.has('o/r')).toBe(false)
    const progress: Array<number | null> = []
    const { commits, truncated } = await store.read('o/r', { pulls: [7], limit: 50, progress: (value) => progress.push(value) })
    expect(await store.has('o/r')).toBe(true)
    expect(truncated).toBe(false)
    expect(commits.map((each) => each.subject)).toEqual(['Merge feature', 'third', 'feature two', 'feature one', 'second', 'first'])
    expect(commits[0]!.parents).toHaveLength(2)
    expect(commits[0]!.refs).toEqual(expect.arrayContaining([{ kind: 'branch', name: 'main' }, { kind: 'tag', name: 'v1.0' }]))
    expect(commits[2]!.refs).toEqual(expect.arrayContaining([{ kind: 'branch', name: 'feature' }, { kind: 'pull', name: '7' }]))
    expect(progress[0]).toBeNull()
    // Only commits came over: not one tree.
    const trees = execFileSync('git', ['--git-dir', join(root, 'cache', 'o', 'r.git'), 'cat-file', '--batch-all-objects', '--batch-check=%(objecttype)'], { encoding: 'utf8' })
    expect(trees.split('\n').filter((type) => type === 'tree')).toEqual([])
  })

  it('fetches what moved, lets go of what is gone, and cuts a long history short', async () => {
    const store = new GitHistory({ dir: join(root, 'cache'), token: null, remote: () => `file://${upstream}` })
    commit('fourth')
    git('branch', '-q', '-D', 'feature')
    const { commits } = await store.read('o/r', { pulls: [], limit: 3 })
    expect(commits.map((each) => each.subject)).toEqual(['fourth', 'Merge feature', 'third'])
    const all = await store.read('o/r', { pulls: [], limit: 50 })
    const refs = all.commits.flatMap((each) => each.refs)
    expect(refs).not.toContainEqual({ kind: 'branch', name: 'feature' })
    expect(refs).not.toContainEqual({ kind: 'pull', name: '7' })
    expect((await store.read('o/r', { pulls: [], limit: 2 })).truncated).toBe(true)
  })

  it('reads only the refs chosen, and again without fetching', async () => {
    const store = new GitHistory({ dir: join(root, 'cache'), token: null, remote: () => `file://${upstream}` })
    git('checkout', '-q', '-b', 'gh-pages')
    commit('deploy', 'site.html')
    git('checkout', '-q', 'main')
    const all = await store.read('o/r', { pulls: [], limit: 50 })
    expect(all.commits.map((each) => each.subject)).toContain('deploy')
    expect(all.refs.find((ref) => ref.name === 'gh-pages')).toMatchObject({ kind: 'branch', author: 'Ann' })
    commit('after the read')
    const chosen = await store.read('o/r', { pulls: [], limit: 50, fetch: false, choose: (refs) => refs.filter((ref) => ref.name !== 'gh-pages') })
    // Not fetched: the newest upstream commit is not there; gh-pages' commit is not read.
    expect(chosen.commits.map((each) => each.subject)).not.toContain('after the read')
    expect(chosen.commits.map((each) => each.subject)).not.toContain('deploy')
    // The tag still marks its commit, though tags draw nothing of their own.
    expect(chosen.commits.flatMap((each) => each.refs)).toContainEqual({ kind: 'tag', name: 'v1.0' })
    expect(chosen.commits.flatMap((each) => each.refs)).not.toContainEqual({ kind: 'branch', name: 'gh-pages' })
  })

  it('refuses a key that is not owner/name', async () => {
    const store = new GitHistory({ dir: join(root, 'cache'), token: null, remote: () => `file://${upstream}` })
    await expect(store.read('o/..', { pulls: [], limit: 5 })).rejects.toThrow(/Not a repository/)
  })
})

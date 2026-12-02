import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WorkingClones } from '../node/working'
import { checkGitOp, isRefName, parseStatus, parseWorkingRefs, type WorkingStore } from '../src/engine/working'
import { GitHubEngine } from '../src/engine/sync'

/**
 * Working clones against real git (SPECS §3.9): a bare repository stands for
 * GitHub, so clone, fetch, pull and push all go somewhere, and a push GitHub
 * would refuse is refused.
 */

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Seed', GIT_AUTHOR_EMAIL: 'seed@example.com', GIT_COMMITTER_NAME: 'Seed', GIT_COMMITTER_EMAIL: 'seed@example.com' }
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' }).trim()
const CONTEXT = { defaultBranch: 'main', identity: { name: 'Reader', email: 'reader@example.com' } }
const KEY = 'octo/alpha'

let root = ''
let origin = ''
let seed = ''
let folder = ''
let clones: WorkingClones
let dir = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'ght-working-'))
  origin = join(root, 'origin.git')
  seed = join(root, 'seed')
  folder = join(root, 'clones')
  execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', origin], { env: ENV })
  execFileSync('git', ['clone', '--quiet', origin, seed], { env: ENV, stdio: 'ignore' })
  writeFileSync(join(seed, 'plot.py'), 'legend = True\n')
  writeFileSync(join(seed, 'README.md'), '# alpha\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '--quiet', '-m', 'First light')
  git(seed, 'switch', '--quiet', '-c', 'feature')
  writeFileSync(join(seed, 'plot.py'), 'legend = False\n')
  git(seed, 'commit', '--quiet', '-am', 'Hide the legend')
  git(seed, 'switch', '--quiet', 'main')
  git(seed, 'push', '--quiet', 'origin', 'main', 'feature')
  clones = new WorkingClones({ token: null, remote: () => origin, identity: () => Promise.resolve(null) })
  dir = join(folder, 'octo', 'alpha')
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('a working clone', () => {
  it('is made in <folder>/<owner>/<name>, marked as ght’s, and read: its branch, its history, GitHub’s branches', async () => {
    expect(await clones.has(folder, KEY)).toBe(false)
    await clones.clone(folder, KEY)
    expect(await clones.has(folder, KEY)).toBe(true)
    expect(existsSync(join(dir, '.git', 'ght'))).toBe(true)
    const read = await clones.read(folder, KEY, { limit: 50 })
    expect(read.branch).toBe('main')
    expect(read.upstream).toEqual({ name: 'origin/main', ahead: 0, behind: 0, gone: false })
    expect(read.files).toEqual([])
    expect(read.remote.sort()).toEqual(['feature', 'main'])
    expect(read.commits.map((commit) => commit.subject)).toEqual(['Hide the legend', 'First light'])
    // GitHub's feature has no branch here: its chip says it is GitHub's; main is here and there alike.
    expect(read.commits[0]?.refs).toEqual([{ kind: 'remote', name: 'feature' }])
    expect(read.commits[1]?.refs).toEqual([{ kind: 'branch', name: 'main' }])
    await expect(clones.clone(folder, KEY)).rejects.toThrow(/already/)
  })

  it('stages, commits as the reader, and pushes — and is refused, not forced, when GitHub moved on', async () => {
    writeFileSync(join(dir, 'plot.py'), 'legend = "outside"\n')
    writeFileSync(join(dir, 'notes.txt'), 'new\n')
    let read = await clones.read(folder, KEY, { limit: 50 })
    expect(read.files).toEqual([
      { path: 'plot.py', from: null, staged: null, unstaged: 'modified', conflicted: false },
      { path: 'notes.txt', from: null, staged: null, unstaged: 'untracked', conflicted: false },
    ])
    await expect(clones.run(folder, KEY, { op: 'commit', message: 'Nothing staged' }, CONTEXT)).rejects.toThrow(/Nothing is staged/)
    expect(await clones.run(folder, KEY, { op: 'stage', paths: ['plot.py'] }, CONTEXT)).toBe('Staged 1 file.')
    await expect(clones.run(folder, KEY, { op: 'stage', paths: ['../outside.txt'] }, CONTEXT)).rejects.toThrow(/not changed as the page thought/)
    expect(await clones.run(folder, KEY, { op: 'commit', message: 'Put the legend outside\n\nAs asked.' }, CONTEXT)).toMatch(/^Committed [0-9a-f]{7} on main\.$/)
    expect(git(dir, 'log', '-1', '--format=%an <%ae>|%B')).toBe('Reader <reader@example.com>|Put the legend outside\n\nAs asked.')
    read = await clones.read(folder, KEY, { limit: 50 })
    expect(read.upstream?.ahead).toBe(1)
    expect(await clones.run(folder, KEY, { op: 'push', branch: 'main' }, CONTEXT)).toBe('Pushed main to GitHub.')
    expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('Put the legend outside')

    // GitHub moves on from somewhere else; this clone commits on its own, and its push is refused.
    git(seed, 'pull', '--quiet', '--ff-only')
    writeFileSync(join(seed, 'README.md'), '# alpha, moved on\n')
    git(seed, 'commit', '--quiet', '-am', 'Elsewhere')
    git(seed, 'push', '--quiet', 'origin', 'main')
    await clones.run(folder, KEY, { op: 'stage', paths: ['notes.txt'] }, CONTEXT)
    await clones.run(folder, KEY, { op: 'commit', message: 'Notes' }, CONTEXT)
    await expect(clones.run(folder, KEY, { op: 'push', branch: 'main' }, CONTEXT)).rejects.toThrow(/never pushes with force/)
    expect(git(origin, 'log', '-1', '--format=%s', 'main')).toBe('Elsewhere')
    // A pull that cannot fast-forward says so, and changes nothing.
    await expect(clones.run(folder, KEY, { op: 'pull' }, CONTEXT)).rejects.toThrow(/both moved/)
    // Merged, it pushes.
    expect(await clones.run(folder, KEY, { op: 'merge', ref: 'origin/main' }, CONTEXT)).toBe('Merged origin/main into main.')
    expect(await clones.run(folder, KEY, { op: 'push', branch: 'main' }, CONTEXT)).toBe('Pushed main to GitHub.')
  })

  it('makes, renames, switches and deletes branches, and never deletes GitHub’s default one', async () => {
    expect(await clones.run(folder, KEY, { op: 'branch-create', name: 'js/fix', at: 'main', switch: true }, CONTEXT)).toMatch(/^Made js\/fix at [0-9a-f]{7}, and switched to it\.$/)
    await expect(clones.run(folder, KEY, { op: 'branch-create', name: 'js/fix', at: 'main', switch: false }, CONTEXT)).rejects.toThrow(/already/)
    writeFileSync(join(dir, 'fix.txt'), 'fix\n')
    await clones.run(folder, KEY, { op: 'stage', paths: ['fix.txt'] }, CONTEXT)
    await clones.run(folder, KEY, { op: 'commit', message: 'A fix' }, CONTEXT)
    expect(await clones.run(folder, KEY, { op: 'branch-rename', from: 'js/fix', to: 'js/legend-fix' }, CONTEXT)).toMatch(/^Renamed js\/fix to js\/legend-fix/)
    expect(await clones.run(folder, KEY, { op: 'push', branch: 'js/legend-fix' }, CONTEXT)).toBe('Pushed js/legend-fix to GitHub.')
    expect((await clones.read(folder, KEY, { limit: 50 })).upstream?.name).toBe('origin/js/legend-fix')
    await expect(clones.run(folder, KEY, { op: 'branch-delete', name: 'js/legend-fix', force: false }, CONTEXT)).rejects.toThrow(/checked out/)
    expect(await clones.run(folder, KEY, { op: 'switch', branch: 'feature' }, CONTEXT)).toBe('Switched to feature.')
    expect((await clones.read(folder, KEY, { limit: 50 })).branch).toBe('feature')
    // Pushed, its commits are GitHub's too: a plain delete takes it.
    expect(await clones.run(folder, KEY, { op: 'branch-delete', name: 'js/legend-fix', force: false }, CONTEXT)).toBe('Deleted js/legend-fix here.')
    expect(await clones.run(folder, KEY, { op: 'branch-delete-remote', name: 'js/legend-fix' }, CONTEXT)).toBe('Deleted js/legend-fix on GitHub.')
    expect(git(origin, 'branch', '--list', 'js/legend-fix')).toBe('')
    await expect(clones.run(folder, KEY, { op: 'branch-delete-remote', name: 'main' }, CONTEXT)).rejects.toThrow(/default branch/)
    // A branch with commits of its own alone is deleted only when asked twice.
    await clones.run(folder, KEY, { op: 'branch-create', name: 'scratch', at: 'feature', switch: true }, CONTEXT)
    writeFileSync(join(dir, 'scratch.txt'), 'x\n')
    await clones.run(folder, KEY, { op: 'stage', paths: ['scratch.txt'] }, CONTEXT)
    await clones.run(folder, KEY, { op: 'commit', message: 'Scratch' }, CONTEXT)
    await clones.run(folder, KEY, { op: 'switch', branch: 'main' }, CONTEXT)
    await expect(clones.run(folder, KEY, { op: 'branch-delete', name: 'scratch', force: false }, CONTEXT)).rejects.toThrow(/delete it anyway/)
    expect(await clones.run(folder, KEY, { op: 'branch-delete', name: 'scratch', force: true }, CONTEXT)).toBe('Deleted scratch here.')
  })

  it('stops a cherry-pick on its conflicts, resolves them to a side, and continues; aborts a merge back to where it was', async () => {
    const hide = git(dir, 'rev-parse', 'origin/feature')
    // main's plot.py says "outside"; feature's says False: they conflict.
    expect(await clones.run(folder, KEY, { op: 'cherry-pick', sha: hide }, CONTEXT)).toMatch(/^Cherry-picking [0-9a-f]{7} stopped on conflicts in 1 file/)
    let read = await clones.read(folder, KEY, { limit: 50 })
    expect(read.operation).toEqual({ kind: 'cherry-pick', what: 'Hide the legend' })
    expect(read.files.filter((file) => file.conflicted).map((file) => file.path)).toEqual(['plot.py'])
    await expect(clones.run(folder, KEY, { op: 'continue' }, CONTEXT)).rejects.toThrow(/Resolve these first/)
    expect(await clones.run(folder, KEY, { op: 'resolve', paths: ['plot.py'], side: 'theirs' }, CONTEXT)).toBe('Took the other side of 1 file, and staged it.')
    expect(await clones.run(folder, KEY, { op: 'continue' }, CONTEXT)).toBe('Finished the cherry-pick.')
    expect(readFileSync(join(dir, 'plot.py'), 'utf8')).toBe('legend = False\n')
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('Hide the legend')
    read = await clones.read(folder, KEY, { limit: 50 })
    expect(read.operation).toBeNull()

    // A merge that conflicts, abandoned: everything as before it.
    await clones.run(folder, KEY, { op: 'branch-create', name: 'other', at: 'origin/main', switch: true }, CONTEXT)
    writeFileSync(join(dir, 'plot.py'), 'legend = "inside"\n')
    await clones.run(folder, KEY, { op: 'stage', paths: ['plot.py'] }, CONTEXT)
    await clones.run(folder, KEY, { op: 'commit', message: 'Inside' }, CONTEXT)
    const before = git(dir, 'rev-parse', 'HEAD')
    expect(await clones.run(folder, KEY, { op: 'merge', ref: 'main' }, CONTEXT)).toMatch(/stopped on conflicts/)
    expect((await clones.read(folder, KEY, { limit: 5 })).operation?.kind).toBe('merge')
    expect(await clones.run(folder, KEY, { op: 'abort' }, CONTEXT)).toMatch(/^Abandoned the merge/)
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(before)
    expect((await clones.read(folder, KEY, { limit: 5 })).files).toEqual([])
  })

  it('tags, stashes, resets and discards', async () => {
    expect(await clones.run(folder, KEY, { op: 'tag-create', name: 'v1.0.0', at: 'main', message: 'The first one' }, CONTEXT)).toMatch(/^Tagged [0-9a-f]{7} v1.0.0/)
    expect(await clones.run(folder, KEY, { op: 'tag-push', name: 'v1.0.0' }, CONTEXT)).toBe('Pushed the tag v1.0.0 to GitHub.')
    expect(git(origin, 'tag', '--list')).toBe('v1.0.0')
    expect(await clones.run(folder, KEY, { op: 'tag-delete', name: 'v1.0.0' }, CONTEXT)).toMatch(/^Deleted the tag v1.0.0 here/)

    writeFileSync(join(dir, 'plot.py'), 'legend = None\n')
    writeFileSync(join(dir, 'draft.txt'), 'draft\n')
    expect(await clones.run(folder, KEY, { op: 'stash', message: 'half done' }, CONTEXT)).toBe('Stashed the changes: the files are as committed.')
    let read = await clones.read(folder, KEY, { limit: 5 })
    expect(read.files).toEqual([])
    expect(read.stashes).toHaveLength(1)
    expect(read.stashes[0]?.message).toMatch(/half done/)
    expect(await clones.run(folder, KEY, { op: 'stash-apply', index: 0, drop: true }, CONTEXT)).toBe('Applied the stash, and dropped it.')
    read = await clones.read(folder, KEY, { limit: 5 })
    expect(read.files.map((file) => file.path).sort()).toEqual(['draft.txt', 'plot.py'])
    expect(read.stashes).toEqual([])
    expect(await clones.run(folder, KEY, { op: 'discard', paths: ['plot.py', 'draft.txt'] }, CONTEXT)).toBe('Discarded the changes to 2 files.')
    expect((await clones.read(folder, KEY, { limit: 5 })).files).toEqual([])
    expect(existsSync(join(dir, 'draft.txt'))).toBe(false)

    const parent = git(dir, 'rev-parse', 'HEAD~1')
    expect(await clones.run(folder, KEY, { op: 'reset', to: parent, mode: 'soft' }, CONTEXT)).toMatch(/the changes since are staged/)
    expect((await clones.read(folder, KEY, { limit: 5 })).files.every((file) => file.staged !== null)).toBe(true)
  })

  it('reads a commit whole — renames, counts, a binary file — and each file’s diff and contents', async () => {
    // A commit with a rename, a change and an image.
    git(dir, 'mv', 'README.md', 'README.rst')
    writeFileSync(join(dir, 'plot.py'), 'legend = "outside"\ntitle = "Contacts"\n')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    writeFileSync(join(dir, 'dot.png'), png)
    git(dir, 'add', 'plot.py', 'dot.png')
    await clones.run(folder, KEY, { op: 'commit', message: 'Rename the readme, title the plot, add a dot' }, CONTEXT)
    const head = git(dir, 'rev-parse', 'HEAD')
    expect(await clones.hasCommit(folder, KEY, head)).toBe(true)
    expect(await clones.hasCommit(folder, KEY, 'f'.repeat(40))).toBe(false)

    const commit = await clones.show(folder, KEY, head, 'https://github.com/octo/alpha')
    expect(commit).toMatchObject({ sha: head, source: 'clone', base: git(dir, 'rev-parse', 'HEAD~1'), message: 'Rename the readme, title the plot, add a dot', author: { name: 'Reader', login: null, url: null } })
    // In git's order: by path, byte by byte, a rename where its old path falls.
    expect(commit.files.map((file) => [file.status, file.path, file.from, file.additions, file.deletions])).toEqual([
      ['renamed', 'README.rst', 'README.md', 0, 0],
      ['added', 'dot.png', null, 0, 0],
      ['modified', 'plot.py', null, 1, 0],
    ])

    const diff = await clones.diff(folder, KEY, head, 'plot.py')
    expect(diff).toMatchObject({ path: 'plot.py', status: 'modified', binary: false, tooLarge: false, additions: 1 })
    expect(diff.patch?.startsWith('@@ ')).toBe(true)
    expect(diff.patch).toContain('+title = "Contacts"')
    expect(await clones.diff(folder, KEY, head, 'dot.png')).toMatchObject({ binary: true, patch: null })
    expect(await clones.diff(folder, KEY, head, 'README.rst')).toMatchObject({ status: 'renamed', from: 'README.md', patch: null })
    await expect(clones.diff(folder, KEY, head, 'nowhere.txt')).rejects.toThrow(/did not change/)

    expect(await clones.blob(folder, KEY, head, 'plot.py')).toMatchObject({ text: 'legend = "outside"\ntitle = "Contacts"\n', binary: false, image: null })
    const image = await clones.blob(folder, KEY, head, 'dot.png')
    expect(image).toMatchObject({ binary: true, text: null, size: png.length })
    expect(image.image).toBe(`data:image/png;base64,${png.toString('base64')}`)
    await expect(clones.blob(folder, KEY, head, 'nowhere.txt')).rejects.toThrow(/is not in/)
  })

  it('is deleted whole only when ght made it, inside the folder', async () => {
    const elsewhere = join(root, 'clones', 'octo', 'beta')
    execFileSync('git', ['clone', '--quiet', origin, elsewhere], { env: ENV, stdio: 'ignore' })
    await expect(clones.remove(folder, 'octo/beta')).rejects.toThrow(/did not make/)
    expect(existsSync(elsewhere)).toBe(true)
    await expect(clones.remove(folder, 'octo/gamma')).rejects.toThrow(/no clone/)
    await clones.remove(folder, KEY)
    expect(existsSync(dir)).toBe(false)
    expect(await clones.has(folder, KEY)).toBe(false)
  })
})

describe('what the page may ask of a working clone', () => {
  it('takes names git would take, and nothing that reads as an option or forces a push', () => {
    for (const good of ['main', 'js/legend-fix', 'release-1.2', 'feat+plus', 'ünïcode']) expect(isRefName(good)).toBe(true)
    for (const bad of ['', '-f', '--force', 'a..b', 'a b', 'a:b', 'a~1', 'a^', 'a?', 'a*', 'a[', 'a\\b', '@', 'a@{1}', '/a', 'a/', 'a.', '.a', 'a/.b', 'a.lock', 'a//b', 'x'.repeat(201)]) expect(isRefName(bad)).toBe(false)
    expect(checkGitOp({ op: 'push', branch: '+main' })).toEqual({ op: 'push', branch: '+main' })
    expect(checkGitOp({ op: 'push', branch: '--force' })).toMatch(/not a branch name/)
    expect(checkGitOp({ op: 'push', branch: 'main', force: true })).toEqual({ op: 'push', branch: 'main' })
    expect(checkGitOp({ op: 'stage', paths: ['../etc/passwd'] })).toMatch(/No file/)
    expect(checkGitOp({ op: 'stage', paths: ['/etc/passwd'] })).toMatch(/No file/)
    expect(checkGitOp({ op: 'stage', paths: ['-rf'] })).toMatch(/No file/)
    expect(checkGitOp({ op: 'reset', to: 'HEAD', mode: 'hard' })).toMatch(/No commit/)
    expect(checkGitOp({ op: 'reset', to: 'abcdef1', mode: 'keep' })).toMatch(/No kind of reset/)
    expect(checkGitOp({ op: 'merge', ref: 'origin/main' })).toEqual({ op: 'merge', ref: 'origin/main' })
    expect(checkGitOp({ op: 'commit', message: '   ' })).toMatch(/needs a message/)
    expect(checkGitOp({ op: 'rm -rf' })).toMatch(/not something ght does/)
  })

  it('reads git’s status: renames, conflicts and new files', () => {
    const output = ['# branch.oid 1111111111111111111111111111111111111111', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1', '1 .M N... 100644 100644 100644 aaa bbb src/plot.py', '2 R. N... 100644 100644 100644 aaa bbb R100 docs/new name.md', 'docs/old.md', 'u UU N... 100644 100644 100644 100644 aaa bbb ccc data.csv', '? scratch.txt', ''].join('\u0000')
    const status = parseStatus(output)
    expect(status).toMatchObject({ branch: 'main', head: '1111111111111111111111111111111111111111', upstream: 'origin/main', ahead: 2, behind: 1, tracked: true })
    expect(status.files).toEqual([
      { path: 'src/plot.py', from: null, staged: null, unstaged: 'modified', conflicted: false },
      { path: 'docs/new name.md', from: 'docs/old.md', staged: 'renamed', unstaged: null, conflicted: false },
      { path: 'data.csv', from: null, staged: null, unstaged: 'modified', conflicted: true },
      { path: 'scratch.txt', from: null, staged: null, unstaged: 'untracked', conflicted: false },
    ])
    expect(parseStatus('# branch.oid (initial)\u0000# branch.head (detached)\u0000').branch).toBeNull()
    const refs = parseWorkingRefs(['refs/heads/main\u0000aaa\u0000\u0000refs/remotes/origin/main\u0000ahead 1, behind 2\u0000Ann\u0000\u00002026-12-01T10:00:00Z\u0000', 'refs/heads/old\u0000bbb\u0000\u0000refs/remotes/origin/old\u0000gone\u0000Ann\u0000\u00002026-11-01T10:00:00Z\u0000'].join('\n'))
    expect(refs.branches).toEqual([
      { name: 'main', sha: 'aaa', upstream: 'origin/main', ahead: 1, behind: 2, gone: false },
      { name: 'old', sha: 'bbb', upstream: 'origin/old', ahead: 0, behind: 0, gone: true },
    ])
  })
})

describe('the engine and a working clone', () => {
  const sha = 'a'.repeat(40)
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', etag: '"1"' } })
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    if (url.pathname === '/user') return json({ login: 'octo', type: 'User' })
    if (url.pathname === '/user/repos') return json([{ name: 'alpha', owner: { login: 'octo' }, html_url: 'https://github.com/octo/alpha', default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z', fork: false, archived: false, permissions: { admin: true, push: true } }])
    if (url.pathname === '/graphql') return json({ data: {} })
    return json([], 200)
  }) as typeof fetch

  function store() {
    let cloned = false
    const calls: string[] = []
    const working: WorkingStore = {
      available: () => Promise.resolve(null),
      where: (folder, key) => `${folder}/${key}`,
      has: () => Promise.resolve(cloned),
      read: () => Promise.resolve({ branch: 'main', head: sha, upstream: { name: 'origin/main', ahead: 1, behind: 0, gone: false }, branches: [{ name: 'main', sha, upstream: 'origin/main', ahead: 1, behind: 0, gone: false }], remote: ['main'], tags: [], files: [], moreFiles: 0, stashes: [], operation: null, commits: [], truncated: false }),
      clone: () => {
        cloned = true
        return Promise.resolve()
      },
      run: (_folder, _key, op, context) => {
        calls.push(`${op.op} ${context.defaultBranch} ${context.identity?.email ?? ''}`)
        return Promise.resolve(`${op.op}: done`)
      },
      remove: () => {
        cloned = false
        return Promise.resolve()
      },
      hasCommit: () => Promise.resolve(false),
      show: () => Promise.reject(new Error('not here')),
      diff: () => Promise.reject(new Error('not here')),
      blob: () => Promise.reject(new Error('not here')),
    }
    return { working, calls }
  }

  async function settle(check: () => boolean): Promise<void> {
    for (let index = 0; index < 100 && !check(); index += 1) await new Promise((resolve) => setTimeout(resolve, 10))
  }

  it('needs a folder chosen, makes the clone there, and does what it is asked with the reader as its author', async () => {
    const { working, calls } = store()
    const kept: Array<string | undefined> = []
    const engine = new GitHubEngine({ token: 't', config: { owners: [], include: [], exclude: [] }, fetch: fetcher, working, persist: (config) => kept.push(config.clones) })
    engine.start()
    try {
      await settle(() => engine.snapshot().repos.length === 1 && engine.snapshot().status.me?.login === 'octo')
      engine.focus('octo/alpha')
      await settle(() => engine.snapshot().working !== null)
      expect(engine.snapshot().working).toMatchObject({ key: 'octo/alpha', state: 'unavailable', message: expect.stringMatching(/Choose a folder/) })
      expect(engine.snapshot().status.clones).toMatchObject({ able: true, folder: null })
      // A folder that is not a full path is not taken.
      engine.configure({ clones: 'relative/clones' })
      expect(engine.snapshot().status.clones.folder).toBeNull()
      engine.configure({ clones: '~/ght' })
      expect(engine.snapshot().status.clones.folder).toBe('~/ght')
      expect(kept[kept.length - 1]).toBe('~/ght')
      await settle(() => engine.snapshot().working?.state === 'absent')
      expect(engine.snapshot().working?.path).toBe('~/ght/octo/alpha')

      expect(await engine.act({ kind: 'git', repo: 'octo/alpha', git: { op: 'clone' } })).toEqual({ ok: true, message: 'Cloned octo/alpha into ~/ght/octo/alpha.' })
      await settle(() => engine.snapshot().working?.state === 'ready')
      expect(engine.snapshot().working).toMatchObject({ branch: 'main', upstream: { ahead: 1 } })
      expect(engine.snapshot().status.clones.repos).toEqual(['octo/alpha'])

      expect(await engine.act({ kind: 'git', repo: 'octo/alpha', git: { op: 'push', branch: 'main' } })).toEqual({ ok: true, message: 'push: done' })
      expect(calls).toEqual(['push main octo@users.noreply.github.com'])
      // Nothing that would force, and nothing that is not git's to do.
      expect(await engine.act({ kind: 'git', repo: 'octo/alpha', git: { op: 'push', branch: '--force' } } as never)).toMatchObject({ ok: false, message: expect.stringMatching(/not a branch name/) })
      expect(await engine.act({ kind: 'git', repo: 'octo/elsewhere', git: { op: 'fetch' } })).toMatchObject({ ok: false, message: expect.stringMatching(/not a repository ght tracks/) })
      expect(calls).toHaveLength(1)

      expect(await engine.act({ kind: 'git', repo: 'octo/alpha', git: { op: 'remove' } })).toMatchObject({ ok: true })
      await settle(() => engine.snapshot().working?.state === 'absent')
      expect(engine.snapshot().status.clones.repos).toEqual([])
    } finally {
      engine.stop()
    }
  })

  it('says why there is none where git cannot run: a browser tab', async () => {
    const engine = new GitHubEngine({ token: 't', config: { owners: [], include: [], exclude: [], clones: '~/ght' }, fetch: fetcher, workingAbsent: 'A browser tab cannot run git.' })
    engine.start()
    try {
      await settle(() => engine.snapshot().repos.length === 1)
      expect(engine.snapshot().status.clones).toMatchObject({ able: false, absent: 'A browser tab cannot run git.' })
      expect(await engine.act({ kind: 'git', repo: 'octo/alpha', git: { op: 'fetch' } })).toEqual({ ok: false, message: 'A browser tab cannot run git.' })
    } finally {
      engine.stop()
    }
  })
})

describe('a commit inspected through GitHub', () => {
  const sha = 'b'.repeat(40)
  const base = 'c'.repeat(40)
  const json = (body: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', etag: `"${Math.random()}"`, ...headers } })

  it('reads every page of its files, each diff from what it brought, and a file at the commit', async () => {
    let commitPages = 0
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/user') return json({ login: 'octo', type: 'User' })
      if (url.pathname === '/user/repos') return json([{ name: 'alpha', owner: { login: 'octo' }, html_url: 'https://github.com/octo/alpha', default_branch: 'main', pushed_at: '2026-12-01T10:00:00Z', permissions: { admin: true, push: true } }])
      if (url.pathname === `/repos/octo/alpha/commits/${sha}`) {
        commitPages += 1
        return json(
          {
            sha,
            html_url: `https://github.com/octo/alpha/commit/${sha}`,
            commit: { message: 'Plots: the legend outside', author: { name: 'Octo', date: '2026-12-01T10:00:00Z' }, committer: { name: 'Octo', date: '2026-12-01T10:00:00Z' } },
            author: { login: 'octo', html_url: 'https://github.com/octo', type: 'User' },
            parents: [{ sha: base }],
            stats: { additions: 5003, deletions: 1 },
            files: [
              { filename: 'src/plot.ts', status: 'modified', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-legend = true\n+legend = "outside"' },
              { filename: 'docs/dot.png', status: 'added', additions: 0, deletions: 0 },
              { filename: 'data/huge.tsv', status: 'modified', additions: 5000, deletions: 0 },
            ],
          },
          { link: `<https://api.github.com/repositories/1/commits/${sha}?page=2>; rel="next"` },
        )
      }
      if (url.pathname === `/repositories/1/commits/${sha}`) return json({ sha, commit: {}, files: [{ filename: 'README.md', previous_filename: 'README.rst', status: 'renamed', additions: 2, deletions: 0, patch: '@@ -1,0 +1,2 @@\n+a\n+b' }] })
      if (url.pathname === '/repos/octo/alpha/contents/src/plot.ts') return json({ type: 'file', size: 18, encoding: 'base64', content: Buffer.from('legend = "outside"').toString('base64') })
      return json([])
    }) as typeof fetch
    const engine = new GitHubEngine({ token: 't', config: { owners: [], include: [], exclude: [] }, fetch: fetcher })
    engine.start()
    try {
      for (let index = 0; index < 100 && engine.snapshot().repos.length === 0; index += 1) await new Promise((resolve) => setTimeout(resolve, 10))
      const commit = (await engine.act({ kind: 'commit', repo: 'octo/alpha', sha })).commit
      expect(commit).toMatchObject({ source: 'github', base, more: false, author: { login: 'octo' } })
      expect(commit?.files.map((file) => file.path)).toEqual(['src/plot.ts', 'docs/dot.png', 'data/huge.tsv', 'README.md'])
      expect(commitPages).toBe(1)
      // The diffs come from what the commit's pages brought: nothing is asked again.
      expect((await engine.act({ kind: 'diff', repo: 'octo/alpha', sha, path: 'src/plot.ts' })).diff).toMatchObject({ patch: '@@ -1 +1 @@\n-legend = true\n+legend = "outside"', binary: false, tooLarge: false })
      expect((await engine.act({ kind: 'diff', repo: 'octo/alpha', sha, path: 'docs/dot.png' })).diff).toMatchObject({ patch: null, binary: true, tooLarge: false })
      expect((await engine.act({ kind: 'diff', repo: 'octo/alpha', sha, path: 'data/huge.tsv' })).diff).toMatchObject({ patch: null, binary: false, tooLarge: true })
      expect((await engine.act({ kind: 'diff', repo: 'octo/alpha', sha, path: 'README.md' })).diff).toMatchObject({ from: 'README.rst', status: 'renamed' })
      expect(commitPages).toBe(1)
      expect((await engine.act({ kind: 'blob', repo: 'octo/alpha', ref: sha, path: 'src/plot.ts' })).blob).toMatchObject({ text: 'legend = "outside"', binary: false, size: 18 })
      // A path that climbs out of the repository is never asked for.
      expect(await engine.act({ kind: 'blob', repo: 'octo/alpha', ref: sha, path: '../secrets' })).toMatchObject({ ok: false, message: 'No file was named.' })
    } finally {
      engine.stop()
    }
  })
})

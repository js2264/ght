/**
 * Working clones, with git (SPECS §3.9): the host's half of
 * src/engine/working.ts, for the desktop app's main process and `ght serve`.
 *
 * A working clone is an ordinary clone in the folder the reader chose,
 * `<folder>/<owner>/<name>`: the default branch checked out, every file
 * there, `origin` GitHub. ght marks the ones it makes (`.git/ght`), and
 * deletes only those, only inside that folder. git runs as node/git.ts runs
 * it — none of the reader's configuration, no prompt, no editor, the token to
 * github.com only — with one exception: commits are signed with the name and
 * email the reader's own git configuration gives, else with their GitHub
 * login's.
 *
 * Every operation is one or two git commands, their arguments a list git
 * reads, never a shell line: a name goes after `--end-of-options` or as an
 * option's value, a path after `--`, a message on standard input. A push
 * names its refspec whole, `refs/heads/<name>:refs/heads/<name>`, and never
 * `--force`: a branch GitHub has moved on is refused by GitHub, and ght says
 * so.
 */

import { spawn } from 'node:child_process'
import { access, mkdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, sep } from 'node:path'
import type { CommitDetail, CommitFile, FileBlob, FileDiff, GitOp, GraphRef, Person } from '../src/model'
import { LOG_FORMAT, parseLog } from '../src/engine/history'
import { MOST_BLOB, WORKING_REF_FORMAT, parseStashes, parseStatus, parseWorkingRefs, readBlob, type Identity, type OperationContext, type WorkingRead, type WorkingReadOptions, type WorkingStore } from '../src/engine/working'
import { imageType } from '../src/diff'
import { Git, Queue, lastLine, type Ran } from './git'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** The file that says ght made a clone: only those are deleted from ght. */
const MARK = 'ght'
/** Files listed at most: a clone with thousands changed says how many more. */
const MOST_FILES = 400

export interface WorkingClonesOptions {
  /** The token to reach GitHub with; sent to github.com only. */
  token: string | null
  /** The git to run; found on first use otherwise. */
  git?: string
  /** Where a repository is cloned from: GitHub, unless a test says otherwise. */
  remote?(key: string): string
  /** Who commits are by when the operation's context names nobody better: the reader's own git configuration, by default. */
  identity?(): Promise<Identity | null>
  log?(message: string): void
}

/** A folder as the configuration names it: `~` is the home directory. */
export function expandFolder(folder: string): string {
  if (folder === '~') return homedir()
  if (folder.startsWith('~/')) return join(homedir(), folder.slice(2))
  return folder
}

/** A short hash, for a sentence. */
const short = (sha: string): string => sha.slice(0, 7)
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`

export class WorkingClones implements WorkingStore {
  private readonly git: Git
  /** One operation per repository at a time, three gits at most. */
  private readonly queue = new Queue(3)
  private own: Promise<Identity | null> | null = null

  constructor(private readonly options: WorkingClonesOptions) {
    this.git = new Git({ token: options.token, ...(options.git === undefined ? {} : { git: options.git }), local: options.remote !== undefined, purpose: 'working clones' })
  }

  async available(): Promise<string | null> {
    const git = await this.git.locate()
    return 'reason' in git ? git.reason : null
  }

  where(folder: string, key: string): string {
    const [owner, name] = key.split('/')
    if (owner === undefined || name === undefined || !/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name) || [owner, name].some((part) => part === '.' || part === '..')) {
      throw new Error(`Not a repository: ${key}`)
    }
    const base = expandFolder(folder)
    if (!isAbsolute(base)) throw new Error('The folder for working clones must be a full path.')
    return join(base, owner, name)
  }

  async has(folder: string, key: string): Promise<boolean> {
    try {
      await access(join(this.where(folder, key), '.git', 'HEAD'))
      return true
    } catch {
      return false
    }
  }

  read(folder: string, key: string, options: WorkingReadOptions): Promise<WorkingRead> {
    const dir = this.where(folder, key)
    return this.queue.for(key, () => this.readNow(dir, options))
  }

  clone(folder: string, key: string, progress?: (fraction: number | null) => void): Promise<void> {
    const dir = this.where(folder, key)
    return this.queue.for(key, () => this.cloneNow(key, dir, progress))
  }

  run(folder: string, key: string, op: GitOp, context: OperationContext): Promise<string> {
    const dir = this.where(folder, key)
    return this.queue.for(key, () => this.runNow(dir, op, context))
  }

  remove(folder: string, key: string): Promise<void> {
    const dir = this.where(folder, key)
    return this.queue.for(key, () => this.removeNow(folder, key, dir))
  }

  // ---- a commit, read whole (SPECS §3.10) -----------------------------------------------

  async hasCommit(folder: string, key: string, sha: string): Promise<boolean> {
    if (!/^[0-9a-f]{7,64}$/.test(sha) || !(await this.has(folder, key))) return false
    const answer = await this.git.run(['cat-file', '-e', `${sha}^{commit}`], { cwd: this.where(folder, key), timeout: 30 * SECOND })
    return answer.code === 0
  }

  show(folder: string, key: string, sha: string, repoUrl: string): Promise<CommitDetail> {
    const dir = this.where(folder, key)
    return this.queue.for(key, async () => {
      const git = (args: string[]): Promise<Ran> => this.git.run(args, { cwd: dir, timeout: MINUTE })
      const meta = await git(['log', '-1', '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%cI%x00%B', '--end-of-options', sha])
      if (meta.code !== 0) throw new Error(`There is no commit ${sha.slice(0, 7)} in this clone.`)
      const [whole = '', parentList = '', name = '', email = '', authoredAt = '', committedAt = '', ...message] = meta.stdout.split('\u0000')
      const parents = parentList.split(' ').filter((parent) => parent !== '')
      const base = parents[0] ?? null
      const files = await this.changes(dir, base, whole)
      return {
        sha: whole,
        message: message.join('\u0000').replace(/\n+$/, ''),
        author: personOf(name, email),
        authoredAt,
        committedAt,
        parents,
        files,
        more: false,
        additions: files.reduce((sum, file) => sum + file.additions, 0),
        deletions: files.reduce((sum, file) => sum + file.deletions, 0),
        url: `${repoUrl}/commit/${whole}`,
        source: 'clone',
        base,
      }
    })
  }

  diff(folder: string, key: string, sha: string, path: string): Promise<FileDiff> {
    const dir = this.where(folder, key)
    return this.queue.for(key, async () => {
      const parents = (await this.git.run(['rev-list', '--parents', '-n', '1', '--end-of-options', sha], { cwd: dir, timeout: 30 * SECOND })).stdout.trim().split(' ')
      const head = parents[0] ?? ''
      if (!/^[0-9a-f]{40,64}$/.test(head)) throw new Error(`There is no commit ${sha.slice(0, 7)} in this clone.`)
      const base = parents[1] ?? null
      const file = (await this.changes(dir, base, head)).find((each) => each.path === path)
      if (file === undefined) throw new Error(`${path} did not change in ${head.slice(0, 7)}.`)
      const answer = await this.git.run(['diff', '--no-color', '--no-ext-diff', '-M', '-U3', await this.baseTree(dir, base), head, '--', ...(file.from === null ? [] : [file.from]), path], { cwd: dir, timeout: MINUTE })
      if (answer.code !== 0) throw new Error(`The diff of ${path} could not be read: ${lastLine(answer.stderr)}`)
      const binary = /^Binary files .* differ$/m.test(answer.stdout)
      const at = answer.stdout.indexOf('\n@@')
      const tooLarge = answer.stdout.length > 4 * 1024 * 1024
      return { path, from: file.from, status: file.status, patch: binary || tooLarge || at < 0 ? null : answer.stdout.slice(at + 1), binary, tooLarge, additions: file.additions, deletions: file.deletions }
    })
  }

  blob(folder: string, key: string, ref: string, path: string): Promise<FileBlob> {
    const dir = this.where(folder, key)
    return this.queue.for(key, async () => {
      const object = `${ref}:${path}`
      const sized = await this.git.run(['cat-file', '-s', object], { cwd: dir, timeout: 30 * SECOND })
      if (sized.code !== 0) throw new Error(`${path} is not in ${ref.slice(0, 7)}.`)
      const size = Number(sized.stdout.trim())
      if (size > MOST_BLOB) return { path, ref, text: null, binary: false, size, tooLarge: true, image: null }
      const read = await this.git.run(['cat-file', 'blob', object], { cwd: dir, timeout: MINUTE, encoding: 'base64' })
      if (read.code !== 0) throw new Error(`${path} could not be read at ${ref.slice(0, 7)}: ${lastLine(read.stderr)}`)
      return readBlob(path, ref, read.stdout, size, imageType(path))
    })
  }

  /** What a commit's first parent is compared from: that parent, or the empty tree for a first commit. */
  private async baseTree(dir: string, base: string | null): Promise<string> {
    if (base !== null) return base
    return (await this.git.run(['hash-object', '-t', 'tree', '/dev/null'], { cwd: dir, timeout: 30 * SECOND })).stdout.trim()
  }

  /** Every file a commit changed against its base, with its status and its counts, renames found as git finds them. */
  private async changes(dir: string, base: string | null, sha: string): Promise<CommitFile[]> {
    const from = await this.baseTree(dir, base)
    const run = (format: string): Promise<Ran> => this.git.run(['diff-tree', '-r', '-M', '-z', format, from, sha], { cwd: dir, timeout: MINUTE })
    const [counted, named] = await Promise.all([run('--numstat'), run('--name-status')])
    if (counted.code !== 0 || named.code !== 0) throw new Error(`The commit's files could not be read: ${lastLine(counted.stderr || named.stderr)}`)
    const counts = new Map<string, { additions: number; deletions: number }>()
    const numbers = counted.stdout.split('\u0000')
    for (let index = 0; index < numbers.length; index += 1) {
      const [added = '', deleted = '', path = ''] = (numbers[index] ?? '').split('\t')
      if (added === '' && deleted === '') continue
      // A rename's counts come with an empty path, then its two paths.
      const name = path === '' ? (numbers[index + 2] ?? '') : path
      if (path === '') index += 2
      counts.set(name, { additions: Number(added) || 0, deletions: Number(deleted) || 0 })
    }
    const files: CommitFile[] = []
    const names = named.stdout.split('\u0000')
    for (let index = 0; index < names.length; index += 1) {
      const code = names[index] ?? ''
      if (code === '') continue
      const letter = code[0]
      if (letter === 'R' || letter === 'C') {
        const old = names[index + 1] ?? ''
        const path = names[index + 2] ?? ''
        index += 2
        files.push({ path, from: old, status: letter === 'R' ? 'renamed' : 'copied', ...(counts.get(path) ?? { additions: 0, deletions: 0 }) })
        continue
      }
      const path = names[index + 1] ?? ''
      index += 1
      const status: CommitFile['status'] = letter === 'A' ? 'added' : letter === 'D' ? 'removed' : letter === 'M' ? 'modified' : 'changed'
      files.push({ path, from: null, status, ...(counts.get(path) ?? { additions: 0, deletions: 0 }) })
    }
    return files
  }

  // ---- reading -----------------------------------------------------------------

  private async readNow(dir: string, options: WorkingReadOptions): Promise<WorkingRead> {
    const git = (args: string[], stdin?: string): Promise<Ran> => this.git.run(args, { cwd: dir, timeout: 30 * SECOND, ...(stdin === undefined ? {} : { stdin }) })
    const status = await git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
    if (status.code !== 0) throw new Error(`The clone could not be read: ${lastLine(status.stderr)}`)
    const now = parseStatus(status.stdout)
    const listed = await git(['for-each-ref', `--format=${WORKING_REF_FORMAT}`, 'refs/heads/', 'refs/remotes/origin/', 'refs/tags/'])
    if (listed.code !== 0) throw new Error(`The branches could not be read: ${lastLine(listed.stderr)}`)
    const refs = parseWorkingRefs(listed.stdout)
    const stashes = parseStashes((await git(['stash', 'list', '--format=%gd%x00%cI%x00%gs'])).stdout)
    const operation = await this.operation(dir)

    // The history: every branch here, GitHub's as last fetched that the board's rule draws, and the commit checked out.
    const drawnRemote = options.choose?.(refs.remote) ?? refs.remote
    const local = new Map(refs.branches.map((branch) => [branch.name, branch.sha]))
    const chips = new Map<string, GraphRef[]>()
    const add = (sha: string, ref: GraphRef): void => {
      chips.set(sha, [...(chips.get(sha) ?? []), ref])
    }
    for (const branch of refs.branches) add(branch.sha, { kind: 'branch', name: branch.name })
    // GitHub's copy of a branch is a chip of its own only where it differs from the branch here.
    for (const remote of drawnRemote) if (local.get(remote.name) !== remote.sha) add(remote.sha, { kind: 'remote', name: remote.name })
    for (const tag of refs.tags) add(tag.sha, { kind: 'tag', name: tag.name })
    const roots = [...refs.branches.map((branch) => `refs/heads/${branch.name}`), ...drawnRemote.map((ref) => `refs/remotes/origin/${ref.name}`), ...(now.head === null ? [] : ['HEAD'])]
    let commits: WorkingRead['commits'] = []
    let truncated = false
    if (roots.length > 0) {
      const limit = Math.max(1, Math.floor(options.limit))
      const answer = await git(['rev-list', '--stdin', '--date-order', '--no-commit-header', `--max-count=${limit + 1}`, `--format=${LOG_FORMAT}`], `${roots.join('\n')}\n`)
      if (answer.code !== 0) throw new Error(`The history could not be read: ${lastLine(answer.stderr)}`)
      const all = parseLog(answer.stdout, chips)
      commits = all.slice(0, limit)
      truncated = all.length > limit
    }
    return {
      branch: now.branch,
      head: now.head,
      upstream: now.upstream === null ? null : { name: now.upstream, ahead: now.ahead, behind: now.behind, gone: !now.tracked },
      branches: refs.branches,
      remote: refs.remote.map((ref) => ref.name),
      tags: refs.tags.map((tag) => tag.name),
      files: now.files.slice(0, MOST_FILES),
      moreFiles: Math.max(0, now.files.length - MOST_FILES),
      stashes,
      operation,
      commits,
      truncated,
    }
  }

  /** A merge, cherry-pick, revert or rebase under way, from the files git leaves while one is. */
  private async operation(dir: string): Promise<WorkingRead['operation']> {
    const gitDir = join(dir, '.git')
    const exists = async (name: string): Promise<boolean> => access(join(gitDir, name)).then(
      () => true,
      () => false,
    )
    const subject = async (ref: string): Promise<string> => {
      const answer = await this.git.run(['log', '-1', '--format=%s', '--end-of-options', ref], { cwd: dir, timeout: 30 * SECOND })
      return answer.stdout.trim()
    }
    if (await exists('MERGE_HEAD')) {
      const text = await readFile(join(gitDir, 'MERGE_MSG'), 'utf8').catch(() => '')
      return { kind: 'merge', what: text.split('\n')[0]?.trim() || 'a merge' }
    }
    if (await exists('CHERRY_PICK_HEAD')) return { kind: 'cherry-pick', what: await subject('CHERRY_PICK_HEAD') }
    if (await exists('REVERT_HEAD')) return { kind: 'revert', what: await subject('REVERT_HEAD') }
    for (const folder of ['rebase-merge', 'rebase-apply']) {
      if (await exists(folder)) {
        const head = await readFile(join(gitDir, folder, 'head-name'), 'utf8').catch(() => '')
        return { kind: 'rebase', what: head.trim().replace(/^refs\/heads\//, '') || 'a rebase' }
      }
    }
    return null
  }

  // ---- cloning and deleting -------------------------------------------------------

  private async cloneNow(key: string, dir: string, progress?: (fraction: number | null) => void): Promise<void> {
    if (await access(dir).then(
      () => true,
      () => false,
    )) {
      throw new Error(`Something is at ${dir} already: ght clones into an empty place only.`)
    }
    await mkdir(join(dir, '..'), { recursive: true })
    // Cloned beside its place and moved in whole, so a clone cut short is never taken for one.
    const partial = `${dir}.partial-${process.pid}`
    await rm(partial, { recursive: true, force: true })
    progress?.(null)
    const answer = await this.git.run(['clone', '--progress', '--origin', 'origin', '--end-of-options', this.options.remote?.(key) ?? `https://github.com/${key}.git`, partial], {
      timeout: 15 * MINUTE,
      stderr: (chunk) => {
        const matches = [...chunk.matchAll(/Receiving objects:\s+(\d+)%/g)]
        const last = matches[matches.length - 1]
        if (last !== undefined) progress?.(Number(last[1]) / 100)
      },
    })
    if (answer.code !== 0) {
      await rm(partial, { recursive: true, force: true })
      throw new Error(`${key} could not be cloned: ${lastLine(answer.stderr)}`)
    }
    await writeFile(join(partial, '.git', MARK), 'This clone was made by ght, which deletes only the clones it made.\n')
    await rename(partial, dir)
  }

  private async removeNow(folder: string, key: string, dir: string): Promise<void> {
    const base = await realpath(expandFolder(folder)).catch(() => null)
    const real = await realpath(dir).catch(() => null)
    if (base === null || real === null) throw new Error(`There is no clone of ${key} to delete.`)
    // The folder's own child, by its real path: a link out of the folder is not followed.
    if (!real.startsWith(`${base}${sep}`) || real !== join(base, ...key.split('/'))) throw new Error(`${dir} is not in the folder for working clones: ght leaves it alone.`)
    const made = await access(join(real, '.git', MARK)).then(
      () => true,
      () => false,
    )
    if (!made) throw new Error(`ght did not make the clone at ${dir}, so it does not delete it: delete it yourself, if you mean to.`)
    await rm(real, { recursive: true })
    // The owner's folder goes with its last clone.
    await rmdir(join(base, key.split('/')[0] ?? '')).catch(() => undefined)
  }

  // ---- the operations ----------------------------------------------------------------

  /** Who commits are by: the reader's own git configuration, else their GitHub login. */
  private async author(context: OperationContext): Promise<Record<string, string>> {
    this.own ??= this.options.identity?.() ?? readOwnIdentity()
    const who = (await this.own) ?? context.identity
    if (who === null) return {}
    return { GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email }
  }

  private async runNow(dir: string, op: GitOp, context: OperationContext): Promise<string> {
    const env = await this.author(context)
    const git = (args: string[], options: { timeout?: number; stdin?: string } = {}): Promise<Ran> => this.git.run(args, { cwd: dir, timeout: options.timeout ?? 2 * MINUTE, env, ...(options.stdin === undefined ? {} : { stdin: options.stdin }) })
    const must = async (args: string[], failure: string, options: { timeout?: number; stdin?: string } = {}): Promise<Ran> => {
      const answer = await git(args, options)
      if (answer.code !== 0) throw new Error(`${failure}: ${lastLine(answer.stderr || answer.stdout)}`)
      return answer
    }
    const exists = async (ref: string): Promise<boolean> => (await git(['show-ref', '--verify', '--quiet', ref])).code === 0
    const commit = async (rev: string): Promise<string> => {
      const answer = await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`])
      const sha = answer.stdout.trim()
      if (answer.code !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) throw new Error(`There is no commit ${rev} in this clone: fetch, then try again.`)
      return sha
    }
    // A start point as the page names it: a commit, a branch here, `origin/<branch>`, a tag.
    const point = async (at: string): Promise<string> => {
      if (/^[0-9a-f]{7,64}$/.test(at)) return commit(at)
      for (const ref of at.startsWith('origin/') ? [`refs/remotes/${at}`] : [`refs/heads/${at}`, `refs/tags/${at}`]) if (await exists(ref)) return commit(ref)
      throw new Error(`There is no ${at} in this clone.`)
    }
    const status = async (): Promise<ReturnType<typeof parseStatus>> => parseStatus((await must(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], 'The clone could not be read')).stdout)
    const conflicts = async (): Promise<number> => (await status()).files.filter((file) => file.conflicted).length
    const stopped = async (what: string): Promise<string> => {
      const count = await conflicts()
      return `${what} stopped on conflicts in ${plural(count, 'file')}: resolve them and stage them, then continue — or abort.`
    }
    const listed = async (paths: string[], keep: (file: ReturnType<typeof parseStatus>['files'][number]) => boolean): Promise<Array<ReturnType<typeof parseStatus>['files'][number]>> => {
      const files = new Map((await status()).files.map((file) => [file.path, file]))
      const chosen = paths.map((path) => files.get(path))
      if (chosen.some((file) => file === undefined || !keep(file))) throw new Error('Some of those files are not changed as the page thought: read the clone again, then try.')
      return chosen as Array<ReturnType<typeof parseStatus>['files'][number]>
    }
    const push = async (spec: string[], what: string): Promise<void> => {
      // Never --force, never a refspec that forces: GitHub refuses what does not fast-forward, and that is said.
      const answer = await git(['push', '--porcelain', ...spec], { timeout: 5 * MINUTE })
      if (answer.code === 0) return
      const refused = answer.stdout.split('\n').find((line) => line.startsWith('!'))
      if (refused !== undefined && /non-fast-forward|fetch first|already exists|stale info/.test(refused)) {
        throw new Error(`GitHub has ${what} at commits this clone lacks: pull or fetch, then push again. ght never pushes with force.`)
      }
      throw new Error(`GitHub refused the push: ${lastLine(answer.stderr || refused || '')}`)
    }

    switch (op.op) {
      case 'clone':
      case 'remove':
        throw new Error('Making and deleting a clone are not operations in one.')
      case 'fetch': {
        await must(['fetch', '--prune', '--tags', '--quiet', 'origin'], 'GitHub could not be fetched from', { timeout: 5 * MINUTE })
        return 'Fetched: GitHub’s branches and tags as they are now.'
      }
      case 'pull': {
        const now = await status()
        if (now.branch === null) throw new Error('No branch is checked out: switch to one to pull it.')
        if (now.upstream === null) throw new Error(`${now.branch} follows no branch on GitHub: push it first.`)
        const answer = await git(['pull', '--ff-only', '--quiet'], { timeout: 5 * MINUTE })
        if (answer.code !== 0) {
          if (/fast-forward|diverg/i.test(answer.stderr)) throw new Error(`${now.branch} and ${now.upstream} have both moved: merge ${now.upstream} into it, or rebase it in a terminal. ght pulls only what fast-forwards.`)
          throw new Error(`GitHub could not be pulled from: ${lastLine(answer.stderr)}`)
        }
        return `Pulled: ${now.branch} is at ${now.upstream}.`
      }
      case 'push': {
        if (!(await exists(`refs/heads/${op.branch}`))) throw new Error(`There is no branch ${op.branch} here.`)
        const upstream = (await git(['for-each-ref', '--format=%(upstream)', `refs/heads/${op.branch}`])).stdout.trim()
        await push([...(upstream === '' ? ['--set-upstream'] : []), 'origin', `refs/heads/${op.branch}:refs/heads/${op.branch}`], op.branch)
        return `Pushed ${op.branch} to GitHub.`
      }
      case 'switch': {
        if (await exists(`refs/heads/${op.branch}`)) await must(['switch', '--quiet', '--end-of-options', op.branch], `Could not switch to ${op.branch}`)
        else if (await exists(`refs/remotes/origin/${op.branch}`)) await must(['switch', '--quiet', '--track', '--end-of-options', `origin/${op.branch}`], `Could not switch to ${op.branch}`)
        else throw new Error(`There is no branch ${op.branch}, here or on GitHub.`)
        return `Switched to ${op.branch}.`
      }
      case 'checkout': {
        const sha = await commit(op.sha)
        await must(['switch', '--quiet', '--detach', '--end-of-options', sha], `Could not check out ${short(sha)}`)
        return `Checked out ${short(sha)}, on no branch: make one here to keep what you commit.`
      }
      case 'branch-create': {
        if (await exists(`refs/heads/${op.name}`)) throw new Error(`There is a branch ${op.name} already.`)
        const sha = await point(op.at)
        if (op.switch) await must(['switch', '--quiet', '--create', op.name, '--end-of-options', sha], `Could not make ${op.name}`)
        else await must(['branch', '--end-of-options', op.name, sha], `Could not make ${op.name}`)
        return `Made ${op.name} at ${short(sha)}${op.switch ? ', and switched to it' : ''}.`
      }
      case 'branch-rename': {
        if (!(await exists(`refs/heads/${op.from}`))) throw new Error(`There is no branch ${op.from} here.`)
        if (await exists(`refs/heads/${op.to}`)) throw new Error(`There is a branch ${op.to} already.`)
        await must(['branch', '--move', '--end-of-options', op.from, op.to], `Could not rename ${op.from}`)
        return `Renamed ${op.from} to ${op.to} here; on GitHub it keeps its name until pushed and deleted.`
      }
      case 'branch-delete': {
        if (!(await exists(`refs/heads/${op.name}`))) throw new Error(`There is no branch ${op.name} here.`)
        if ((await status()).branch === op.name) throw new Error(`${op.name} is checked out: switch to another branch first.`)
        const answer = await git(['branch', '--delete', ...(op.force ? ['--force'] : []), '--end-of-options', op.name])
        if (answer.code !== 0) {
          if (/not fully merged/.test(answer.stderr)) throw new Error(`${op.name} has commits no other branch here holds: delete it anyway to let them go (git keeps them a few weeks, in its reflog).`)
          throw new Error(`Could not delete ${op.name}: ${lastLine(answer.stderr)}`)
        }
        return `Deleted ${op.name} here.`
      }
      case 'branch-delete-remote': {
        if (op.name === context.defaultBranch) throw new Error(`${op.name} is GitHub’s default branch: ght does not delete it.`)
        await push(['origin', '--delete', `refs/heads/${op.name}`], op.name)
        return `Deleted ${op.name} on GitHub.`
      }
      case 'merge': {
        const now = await status()
        if (now.branch === null) throw new Error('No branch is checked out: switch to the one to merge into first.')
        const full = op.ref.startsWith('origin/') ? `refs/remotes/${op.ref}` : (await exists(`refs/heads/${op.ref}`)) ? `refs/heads/${op.ref}` : `refs/tags/${op.ref}`
        if (!(await exists(full))) throw new Error(`There is no ${op.ref} in this clone.`)
        const answer = await git(['merge', '--no-edit', '--end-of-options', full])
        if (answer.code !== 0) {
          if ((await this.operation(dir))?.kind === 'merge') return stopped(`Merging ${op.ref} into ${now.branch}`)
          throw new Error(`Could not merge ${op.ref}: ${lastLine(answer.stderr || answer.stdout)}`)
        }
        if (/Already up to date/i.test(answer.stdout)) return `${now.branch} already has everything ${op.ref} has.`
        return /Fast-forward/.test(answer.stdout) ? `Fast-forwarded ${now.branch} to ${op.ref}.` : `Merged ${op.ref} into ${now.branch}.`
      }
      case 'cherry-pick':
      case 'revert': {
        const sha = await commit(op.sha)
        const parents = (await git(['rev-list', '--parents', '-n', '1', '--end-of-options', sha])).stdout.trim().split(' ').length - 1
        if (parents > 1) throw new Error(`${short(sha)} is a merge: ght ${op.op === 'revert' ? 'reverts' : 'cherry-picks'} single commits.`)
        const answer = await git(op.op === 'revert' ? ['revert', '--no-edit', '--end-of-options', sha] : ['cherry-pick', '--end-of-options', sha])
        const verb = op.op === 'revert' ? 'Reverting' : 'Cherry-picking'
        if (answer.code !== 0) {
          // Nothing left to apply: the branch has those changes already.
          if (/now empty|nothing to commit/i.test(`${answer.stderr}${answer.stdout}`)) {
            await git([op.op, '--skip'])
            return `Nothing to ${op.op === 'revert' ? 'revert' : 'pick'}: the branch already has that.`
          }
          if ((await this.operation(dir)) !== null) return stopped(`${verb} ${short(sha)}`)
          throw new Error(`${verb} ${short(sha)} failed: ${lastLine(answer.stderr || answer.stdout)}`)
        }
        return op.op === 'revert' ? `Reverted ${short(sha)}: the undoing is a new commit.` : `Picked ${short(sha)}: a new commit with its changes.`
      }
      case 'abort': {
        const under = await this.operation(dir)
        if (under === null) throw new Error('Nothing is under way to abort.')
        await must([under.kind, '--abort'], `Could not abort the ${under.kind}`)
        return `Abandoned the ${under.kind}: everything is as it was before it.`
      }
      case 'continue': {
        const under = await this.operation(dir)
        if (under === null) throw new Error('Nothing is under way to continue.')
        const left = (await status()).files.filter((file) => file.conflicted).map((file) => file.path)
        if (left.length > 0) throw new Error(`Resolve these first, and stage them: ${left.slice(0, 5).join(', ')}${left.length > 5 ? '…' : ''}.`)
        await must(under.kind === 'merge' ? ['commit', '--no-edit', '--quiet'] : [under.kind, '--continue'], `Could not finish the ${under.kind}`)
        return `Finished the ${under.kind}.`
      }
      case 'resolve': {
        const files = await listed(op.paths, (file) => file.conflicted)
        for (const file of files) {
          const taken = await git(['checkout', `--${op.side}`, '--', file.path])
          // That side deleted it: resolving to that side is deleting it.
          if (taken.code !== 0) await must(['rm', '--quiet', '--', file.path], `Could not take ${op.side === 'ours' ? 'this branch’s' : 'the other side’s'} ${file.path}`)
          else await must(['add', '--', file.path], `Could not stage ${file.path}`)
        }
        return `Took ${op.side === 'ours' ? 'this branch’s side' : 'the other side'} of ${plural(files.length, 'file')}, and staged ${files.length === 1 ? 'it' : 'them'}.`
      }
      case 'tag-create': {
        if (await exists(`refs/tags/${op.name}`)) throw new Error(`There is a tag ${op.name} already.`)
        const sha = await point(op.at)
        if (op.message.trim() === '') await must(['tag', '--end-of-options', op.name, sha], `Could not tag ${short(sha)}`)
        else await must(['tag', '--annotate', '--file=-', '--end-of-options', op.name, sha], `Could not tag ${short(sha)}`, { stdin: op.message })
        return `Tagged ${short(sha)} ${op.name}; push the tag to publish it.`
      }
      case 'tag-delete': {
        if (!(await exists(`refs/tags/${op.name}`))) throw new Error(`There is no tag ${op.name} here.`)
        await must(['tag', '--delete', '--end-of-options', op.name], `Could not delete ${op.name}`)
        return `Deleted the tag ${op.name} here; GitHub keeps its own, if it has one.`
      }
      case 'tag-push': {
        if (!(await exists(`refs/tags/${op.name}`))) throw new Error(`There is no tag ${op.name} here.`)
        await push(['origin', `refs/tags/${op.name}:refs/tags/${op.name}`], `a tag ${op.name}`)
        return `Pushed the tag ${op.name} to GitHub.`
      }
      case 'reset': {
        const sha = await commit(op.to)
        const before = await status()
        // reset reads options its own way and refuses --end-of-options; `sha` is a whole hash from rev-parse, never an option.
        await must(['reset', `--${op.mode}`, '--quiet', sha], `Could not reset to ${short(sha)}`)
        const kept = op.mode === 'hard' ? 'the changes in its files are gone' : op.mode === 'soft' ? 'the changes since are staged' : 'the changes since are in its files, unstaged'
        return `Reset ${before.branch ?? 'HEAD'} to ${short(sha)}: ${kept}.`
      }
      case 'stash': {
        const answer = await must(['stash', 'push', '--include-untracked', ...(op.message.trim() === '' ? [] : ['--message', op.message.trim()])], 'Could not stash')
        return /No local changes/.test(answer.stdout) ? 'Nothing to stash: the files are as committed.' : 'Stashed the changes: the files are as committed.'
      }
      case 'stash-apply':
      case 'stash-drop': {
        const known = parseStashes((await git(['stash', 'list', '--format=%gd%x00%cI%x00%gs'])).stdout)
        if (!known.some((stash) => stash.index === op.index)) throw new Error('That stash is gone: read the clone again.')
        const ref = `stash@{${op.index}}`
        if (op.op === 'stash-drop') {
          await must(['stash', 'drop', '--quiet', ref], 'Could not drop the stash')
          return 'Dropped the stash.'
        }
        const answer = await git(['stash', op.drop ? 'pop' : 'apply', '--quiet', ref])
        if (answer.code !== 0) {
          if ((await conflicts()) > 0) return `Applied with conflicts in ${plural(await conflicts(), 'file')}: resolve them and stage them; the stash is kept.`
          throw new Error(`Could not apply the stash: ${lastLine(answer.stderr)}`)
        }
        return op.drop ? 'Applied the stash, and dropped it.' : 'Applied the stash; it is kept.'
      }
      case 'stage': {
        const files = await listed(op.paths, () => true)
        await must(['add', '--', ...files.map((file) => file.path)], 'Could not stage')
        return `Staged ${plural(files.length, 'file')}.`
      }
      case 'unstage': {
        const files = await listed(op.paths, (file) => file.staged !== null || file.conflicted)
        const now = await status()
        // Before the first commit there is no HEAD to unstage to: the files leave the index.
        await must(now.head === null ? ['rm', '--cached', '--quiet', '--', ...files.map((file) => file.path)] : ['restore', '--staged', '--', ...files.map((file) => file.path)], 'Could not unstage')
        return `Unstaged ${plural(files.length, 'file')}.`
      }
      case 'discard': {
        const files = await listed(op.paths, (file) => !file.conflicted)
        const untracked = files.filter((file) => file.unstaged === 'untracked').map((file) => file.path)
        const added = files.filter((file) => file.staged === 'added').map((file) => file.path)
        const tracked = files.filter((file) => file.unstaged !== 'untracked' && file.staged !== 'added').map((file) => file.path)
        if (untracked.length > 0) await must(['clean', '--force', '--quiet', '--', ...untracked], 'Could not delete the new files')
        if (added.length > 0) await must(['rm', '--force', '--quiet', '--', ...added], 'Could not delete the new files')
        if (tracked.length > 0) await must(['restore', '--source=HEAD', '--staged', '--worktree', '--', ...tracked], 'Could not discard the changes')
        return `Discarded the changes to ${plural(files.length, 'file')}.`
      }
      case 'commit': {
        const now = await status()
        if (now.files.some((file) => file.conflicted)) throw new Error('Some files are still in conflict: resolve them and stage them first.')
        if (!now.files.some((file) => file.staged !== null)) throw new Error('Nothing is staged: stage the files to commit first.')
        await must(['commit', '--quiet', '--file=-'], 'Could not commit', { stdin: op.message })
        const head = (await git(['rev-parse', 'HEAD'])).stdout.trim()
        return `Committed ${short(head)}${now.branch === null ? '' : ` on ${now.branch}`}.`
      }
    }
  }
}

/**
 * The name and email the reader's own git gives commits: their global
 * configuration, read with their environment, as a terminal would. `null`
 * when it names nobody.
 */
function readOwnIdentity(): Promise<Identity | null> {
  const read = (key: string): Promise<string> =>
    new Promise((resolve) => {
      const child = spawn('git', ['config', '--global', '--get', key], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] })
      let out = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        out += chunk
      })
      child.on('error', () => resolve(''))
      child.on('close', () => resolve(out.trim()))
    })
  return Promise.all([read('user.name'), read('user.email')]).then(([name, email]) => (name !== '' && email !== '' ? { name, email } : null))
}

/**
 * Who wrote a commit, as the clone has it: a name and an email. GitHub's own
 * addresses (`12345+login@users.noreply.github.com`) say the login, and with
 * it a page on GitHub; any other address is never shown.
 */
function personOf(name: string, email: string): Person {
  const login = /^(?:\d+\+)?([A-Za-z0-9-]+(?:\[bot\])?)@users\.noreply\.github\.com$/.exec(email)?.[1] ?? null
  return { login, name: name || login || 'unknown', avatar: null, url: login === null ? null : `https://github.com/${login}`, bot: login?.endsWith('[bot]') ?? false }
}

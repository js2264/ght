/**
 * Working clones, made up (SPECS §2.2, §3.9): the demo runs no git, so it
 * keeps a clone's state itself and does to it what git would.
 *
 * Two repositories have one, as a reader has clones of what they work on:
 * chromosomix, checked out on the branch its card shows, with files changed,
 * one staged, a new one, a commit not pushed yet and a stash; and metaTOR,
 * clean, on its default branch. Every other can be cloned, and any can be
 * deleted. A cherry-pick of a commit about zooming stops on a conflict, so
 * that stopping, resolving, continuing and aborting can be seen.
 */

import type { CommitDetail, FileBlob, FileDiff, GitOp, GraphCommit, GraphRef, Layout, Person, RepoState, Working, WorkingFile, WorkingStash } from '../model'
import { NOBODY } from '../model'
import { judgeBranches } from '../branches'
import { demoGraph } from './graph'
import { COLLABORATOR, DEPENDABOT, OWNER, STUDENT, rng } from './data'
import { demoChanges } from './files'

/** Where the demo says its clones are: made up, as the rest. */
export const DEMO_FOLDER = '~/Code/ght'

/** The repositories the demo has a clone of when it starts. */
const CLONED = ['js2264/chromosomix', 'koszullab/metaTOR']

interface Clone {
  branch: string | null
  head: string
  /** The branches here, and the commit each is at. */
  local: Map<string, string>
  /** What each follows on GitHub. */
  follows: Map<string, string>
  /** Commits made here and not on GitHub, newest first. */
  made: GraphCommit[]
  files: WorkingFile[]
  stashes: WorkingStash[]
  tags: Map<string, string>
  operation: Working['operation']
  /** Branches GitHub had and the demo deleted there. */
  gone: Set<string>
  /** Where a push from here moved GitHub's branches. */
  pushed: Map<string, string>
}

/** GitHub's branches as the clone knows them: the made-up history's, moved by what was pushed, less what was deleted. */
function remoteHeads(clone: Clone, refs: Array<{ kind: string; name: string; sha: string }>): Map<string, string> {
  const heads = new Map(refs.filter((ref) => ref.kind === 'branch').map((ref) => [ref.name, ref.sha]))
  for (const [name, sha] of clone.pushed) heads.set(name, sha)
  for (const name of clone.gone) heads.delete(name)
  return heads
}

const hex = (random: () => number): string => Array.from({ length: 40 }, () => Math.floor(random() * 16).toString(16)).join('')
const short = (sha: string): string => sha.slice(0, 7)
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

export class DemoClones {
  private readonly clones = new Map<string, Clone>()
  private readonly random = rng(6006)
  folder = DEMO_FOLDER

  constructor(repos: RepoState[], private readonly at: () => number) {
    for (const key of CLONED) {
      const state = repos.find((each) => each.repo.key === key)
      if (state !== undefined) this.clones.set(key, this.fresh(state, key === 'js2264/chromosomix'))
    }
  }

  has(key: string): boolean {
    return this.clones.has(key)
  }

  repos(): string[] {
    return [...this.clones.keys()].sort()
  }

  where(key: string): string {
    return `${this.folder}/${key}`
  }

  /** A clone as `git clone` leaves one — or, for chromosomix, as a morning's work leaves it. */
  private fresh(state: RepoState, busy: boolean): Clone {
    const graph = demoGraph(state)
    const heads = new Map(graph.refs.filter((ref) => ref.kind === 'branch').map((ref) => [ref.name, ref.sha]))
    const def = state.repo.defaultBranch
    const clone: Clone = { branch: def, head: heads.get(def) ?? '', local: new Map([[def, heads.get(def) ?? '']]), follows: new Map([[def, `origin/${def}`]]), made: [], files: [], stashes: [], tags: new Map(graph.refs.filter((ref) => ref.kind === 'tag').map((ref) => [ref.name, ref.sha])), operation: null, gone: new Set(), pushed: new Map() }
    if (!busy) return clone
    const branch = state.branches.find((each) => each.name !== def)?.name ?? def
    const tip = heads.get(branch) ?? clone.head
    const mine: GraphCommit = { sha: hex(this.random), parents: [tip], subject: 'Deck: keep the selected cell when the deck reflows', author: 'js2264', date: new Date(this.at() - 40 * 60_000).toISOString(), refs: [] }
    const fix: GraphCommit = { sha: hex(this.random), parents: [clone.head], subject: 'Plots: the legend outside the axes', author: 'js2264', date: new Date(this.at() - 3 * 3_600_000).toISOString(), refs: [] }
    clone.made = [mine, fix]
    clone.local.set(branch, mine.sha)
    clone.follows.set(branch, `origin/${branch}`)
    clone.local.set('js/legend-fix', fix.sha)
    clone.branch = branch
    clone.head = mine.sha
    clone.files = [
      { path: 'src/deck/structure.ts', from: null, staged: 'modified', unstaged: null, conflicted: false },
      { path: 'src/deck/cell.ts', from: null, staged: null, unstaged: 'modified', conflicted: false },
      { path: 'docs/deck.md', from: null, staged: null, unstaged: 'modified', conflicted: false },
      { path: 'notes/zoom-rungs.md', from: null, staged: null, unstaged: 'untracked', conflicted: false },
    ]
    clone.stashes = [{ index: 0, message: `On ${def}: half of the colour-scale fix`, date: new Date(this.at() - 2 * 86_400_000).toISOString() }]
    return clone
  }

  /** The working clone of a repository as the snapshot carries it. */
  working(state: RepoState, layout: Layout): Working {
    const key = state.repo.key
    const path = this.where(key)
    const clone = this.clones.get(key)
    const base: Working = { key, path, state: 'absent', message: `No working clone of ${key} yet: one would be made at ${path}.`, branch: null, head: null, upstream: null, branches: [], remote: [], tags: [], files: [], moreFiles: 0, stashes: [], operation: null, commits: [], truncated: false, progress: null, readAt: null }
    if (clone === undefined) return base
    const graph = demoGraph(state)
    const remoteAt = remoteHeads(clone, graph.refs)
    const authors = new Map(graph.refs.map((ref) => [ref.name, ref]))
    const remote = [...remoteAt].map(([name, sha]) => ({ kind: 'branch' as const, name, sha, author: authors.get(name)?.author ?? 'js2264', date: authors.get(name)?.date ?? '' }))
    // GitHub's branches drawn by the board's rule, as the desktop app draws a clone's.
    const judged = judgeBranches(remote, key, state.repo.defaultBranch, layout)
    const drawnRemote = remote.filter((ref) => judged.find((branch) => branch.name === ref.name)?.hiddenBy === null)
    const chips = new Map<string, GraphRef[]>()
    const add = (sha: string, ref: GraphRef): void => {
      chips.set(sha, [...(chips.get(sha) ?? []), ref])
    }
    for (const [name, sha] of clone.local) add(sha, { kind: 'branch', name })
    for (const ref of drawnRemote) if (clone.local.get(ref.name) !== ref.sha) add(ref.sha, { kind: 'remote', name: ref.name })
    for (const [name, sha] of clone.tags) add(sha, { kind: 'tag', name })
    const commits = [...clone.made, ...graph.commits].map((commit) => ({ ...commit, refs: chips.get(commit.sha) ?? [] }))
    // Ahead: the commits made here that the branch has and GitHub's copy does not; behind: GitHub's tip, if the branch lacks it.
    const ahead = (branch: string): number => clone.made.filter((commit) => this.reaches(clone, clone.local.get(branch) ?? '', commit.sha) && !this.reaches(clone, remoteAt.get(branch) ?? '', commit.sha, graph.commits)).length
    const behind = (branch: string): number => (remoteAt.get(branch) !== undefined && !this.reaches(clone, clone.local.get(branch) ?? '', remoteAt.get(branch) ?? '', graph.commits) ? 1 : 0)
    const branch = clone.branch
    const follows = branch === null ? undefined : clone.follows.get(branch)
    return {
      ...base,
      state: 'ready',
      message: '',
      branch,
      head: clone.head,
      upstream: branch === null || follows === undefined ? null : { name: follows, ahead: ahead(branch), behind: behind(branch), gone: !remoteAt.has(branch) },
      branches: [...clone.local].map(([name, sha]) => ({ name, sha, upstream: clone.follows.get(name) ?? null, ahead: clone.follows.has(name) ? ahead(name) : 0, behind: clone.follows.has(name) ? behind(name) : 0, gone: clone.follows.has(name) && !remoteAt.has(name) })),
      remote: remote.map((ref) => ref.name),
      tags: [...clone.tags.keys()],
      files: clone.files,
      stashes: clone.stashes,
      operation: clone.operation,
      commits,
      truncated: graph.truncated,
      readAt: new Date(this.at()).toISOString(),
    }
  }

  /** Whether `from` reaches `to` through the clone's own commits and GitHub's. */
  private reaches(clone: Clone, from: string, to: string, known: GraphCommit[] = []): boolean {
    const parents = new Map([...clone.made, ...known].map((commit) => [commit.sha, commit.parents]))
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length > 0) {
      const sha = stack.pop() as string
      if (sha === to) return true
      if (seen.has(sha)) continue
      seen.add(sha)
      stack.push(...(parents.get(sha) ?? []))
    }
    return false
  }

  /** A commit of the clone's or of GitHub's, as the demo's history has it. */
  private commitOf(state: RepoState, sha: string): GraphCommit | undefined {
    return [...(this.clones.get(state.repo.key)?.made ?? []), ...demoGraph(state).commits].find((each) => each.sha === sha)
  }

  /** Everything known of a commit, its files made up (src/demo/files.ts): read from the clone when it has the commit, else as GitHub would list it. */
  detail(state: RepoState, sha: string): CommitDetail | null {
    const commit = this.commitOf(state, sha)
    if (commit === undefined) return null
    const changes = demoChanges(state, commit)
    const people: Person[] = [OWNER, COLLABORATOR, STUDENT, DEPENDABOT]
    const author = people.find((person) => person.login === commit.author || person.name === commit.author) ?? { ...NOBODY, name: commit.author }
    const files = changes.map((change) => change.file)
    return {
      sha,
      message: `${commit.subject}\n\nMade up, like the rest of the demo: its files and their lines are samples, the same every time.`,
      author,
      authoredAt: commit.date,
      committedAt: commit.date,
      parents: commit.parents,
      files,
      more: false,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      url: `${state.repo.url}/commit/${sha}`,
      source: this.clones.has(state.repo.key) ? 'clone' : 'github',
      base: commit.parents[0] ?? null,
    }
  }

  /** One file's change in a commit. */
  diff(state: RepoState, sha: string, path: string): FileDiff | null {
    const commit = this.commitOf(state, sha)
    const change = commit === undefined ? undefined : demoChanges(state, commit).find((each) => each.file.path === path)
    if (change === undefined) return null
    return { path, from: change.file.from, status: change.file.status, patch: change.patch === '' ? null : change.patch, binary: change.image !== null, tooLarge: false, additions: change.file.additions, deletions: change.file.deletions }
  }

  /** A file at a commit: after a commit that changed it, or before it, at its parent. */
  blob(state: RepoState, ref: string, path: string): FileBlob | null {
    const commits = [...(this.clones.get(state.repo.key)?.made ?? []), ...demoGraph(state).commits]
    const at = commits.find((each) => each.sha === ref)
    const after = at === undefined ? undefined : demoChanges(state, at).find((each) => each.file.path === path)
    // Or the file as a child of `ref` found it, before its change.
    const child = after === undefined ? commits.find((each) => each.parents[0] === ref && demoChanges(state, each).some((change) => (change.file.from ?? change.file.path) === path)) : undefined
    const before = child === undefined ? undefined : demoChanges(state, child).find((change) => (change.file.from ?? change.file.path) === path)
    const change = after ?? before
    if (change === undefined) return null
    const text = after !== undefined ? change.after : change.before
    const image = change.image === null ? null : after !== undefined ? change.image.after : change.image.before
    return { path, ref, text: image === null ? text : null, binary: image !== null, size: image === null ? text.length : image.length, tooLarge: false, image }
  }

  /** Do to the made-up clone what git would; a refusal is thrown, as git's would be. */
  run(state: RepoState, op: GitOp): string {
    const key = state.repo.key
    if (op.op === 'clone') {
      if (this.clones.has(key)) throw new Error(`Something is at ${this.where(key)} already: ght clones into an empty place only.`)
      this.clones.set(key, this.fresh(state, false))
      return `Cloned ${key} into ${this.where(key)}.`
    }
    const clone = this.clones.get(key)
    if (clone === undefined) throw new Error(`There is no clone of ${key} to work in.`)
    const graph = demoGraph(state)
    const all = (): GraphCommit[] => [...clone.made, ...graph.commits]
    const find = (rev: string): GraphCommit | undefined => all().find((commit) => commit.sha.startsWith(rev))
    const remoteAt = remoteHeads(clone, graph.refs)
    const point = (at: string): string => {
      const sha = /^[0-9a-f]{7,64}$/.test(at) ? find(at)?.sha : at.startsWith('origin/') ? remoteAt.get(at.slice(7)) : (clone.local.get(at) ?? clone.tags.get(at))
      if (sha === undefined) throw new Error(`There is no ${at} in this clone.`)
      return sha
    }
    const commitHere = (subject: string, parents = [clone.head]): GraphCommit => {
      const made: GraphCommit = { sha: hex(this.random), parents, subject, author: 'js2264', date: new Date(this.at()).toISOString(), refs: [] }
      clone.made.unshift(made)
      clone.head = made.sha
      if (clone.branch !== null) clone.local.set(clone.branch, made.sha)
      return made
    }
    const listed = (paths: string[], keep: (file: WorkingFile) => boolean): WorkingFile[] => {
      const files = paths.map((path) => clone.files.find((file) => file.path === path))
      if (files.some((file) => file === undefined || !keep(file))) throw new Error('Some of those files are not changed as the page thought: read the clone again, then try.')
      return files as WorkingFile[]
    }
    const conflicted = (): WorkingFile[] => clone.files.filter((file) => file.conflicted)
    switch (op.op) {
      case 'remove':
        this.clones.delete(key)
        return `Deleted the working clone of ${key}, every file of it.`
      case 'fetch':
        return 'Fetched: GitHub’s branches and tags as they are now.'
      case 'pull': {
        if (clone.branch === null) throw new Error('No branch is checked out: switch to one to pull it.')
        if (!clone.follows.has(clone.branch)) throw new Error(`${clone.branch} follows no branch on GitHub: push it first.`)
        return `Pulled: ${clone.branch} is at ${clone.follows.get(clone.branch) ?? ''}.`
      }
      case 'push': {
        if (!clone.local.has(op.branch)) throw new Error(`There is no branch ${op.branch} here.`)
        // Pushed, its commits are GitHub's too: they stay drawn, and nothing is ahead any more.
        const tip = clone.local.get(op.branch) ?? ''
        const there = remoteAt.get(op.branch)
        if (there !== undefined && !this.reaches(clone, tip, there, graph.commits)) throw new Error(`GitHub has ${op.branch} at commits this clone lacks: pull or fetch, then push again. ght never pushes with force.`)
        clone.pushed.set(op.branch, tip)
        clone.follows.set(op.branch, `origin/${op.branch}`)
        clone.gone.delete(op.branch)
        return `Pushed ${op.branch} to GitHub.`
      }
      case 'switch': {
        if (clone.local.has(op.branch)) clone.head = clone.local.get(op.branch) ?? clone.head
        else if (remoteAt.has(op.branch)) {
          clone.local.set(op.branch, remoteAt.get(op.branch) ?? '')
          clone.follows.set(op.branch, `origin/${op.branch}`)
          clone.head = remoteAt.get(op.branch) ?? clone.head
        } else throw new Error(`There is no branch ${op.branch}, here or on GitHub.`)
        clone.branch = op.branch
        return `Switched to ${op.branch}.`
      }
      case 'checkout': {
        const sha = point(op.sha)
        clone.branch = null
        clone.head = sha
        return `Checked out ${short(sha)}, on no branch: make one here to keep what you commit.`
      }
      case 'branch-create': {
        if (clone.local.has(op.name)) throw new Error(`There is a branch ${op.name} already.`)
        const sha = point(op.at)
        clone.local.set(op.name, sha)
        if (op.switch) {
          clone.branch = op.name
          clone.head = sha
        }
        return `Made ${op.name} at ${short(sha)}${op.switch ? ', and switched to it' : ''}.`
      }
      case 'branch-rename': {
        const sha = clone.local.get(op.from)
        if (sha === undefined) throw new Error(`There is no branch ${op.from} here.`)
        if (clone.local.has(op.to)) throw new Error(`There is a branch ${op.to} already.`)
        clone.local.delete(op.from)
        clone.local.set(op.to, sha)
        const follows = clone.follows.get(op.from)
        clone.follows.delete(op.from)
        if (follows !== undefined) clone.follows.set(op.to, follows)
        if (clone.branch === op.from) clone.branch = op.to
        return `Renamed ${op.from} to ${op.to} here; on GitHub it keeps its name until pushed and deleted.`
      }
      case 'branch-delete': {
        const sha = clone.local.get(op.name)
        if (sha === undefined) throw new Error(`There is no branch ${op.name} here.`)
        if (clone.branch === op.name) throw new Error(`${op.name} is checked out: switch to another branch first.`)
        const own = clone.made.some((commit) => this.reaches(clone, sha, commit.sha) && ![...clone.local].some(([name, tip]) => name !== op.name && this.reaches(clone, tip, commit.sha)))
        if (own && !op.force) throw new Error(`${op.name} has commits no other branch here holds: delete it anyway to let them go (git keeps them a few weeks, in its reflog).`)
        clone.local.delete(op.name)
        clone.follows.delete(op.name)
        return `Deleted ${op.name} here.`
      }
      case 'branch-delete-remote': {
        if (op.name === state.repo.defaultBranch) throw new Error(`${op.name} is GitHub’s default branch: ght does not delete it.`)
        if (!remoteAt.has(op.name)) throw new Error(`GitHub has no branch ${op.name}.`)
        clone.gone.add(op.name)
        return `Deleted ${op.name} on GitHub.`
      }
      case 'merge': {
        if (clone.branch === null) throw new Error('No branch is checked out: switch to the one to merge into first.')
        const sha = point(op.ref)
        if (this.reaches(clone, clone.head, sha, graph.commits)) return `${clone.branch} already has everything ${op.ref} has.`
        commitHere(`Merge ${op.ref} into ${clone.branch}`, [clone.head, sha])
        return `Merged ${op.ref} into ${clone.branch}.`
      }
      case 'cherry-pick':
      case 'revert': {
        const picked = find(op.sha)
        if (picked === undefined) throw new Error(`There is no commit ${op.sha} in this clone: fetch, then try again.`)
        if (picked.parents.length > 1) throw new Error(`${short(picked.sha)} is a merge: ght ${op.op === 'revert' ? 'reverts' : 'cherry-picks'} single commits.`)
        if (op.op === 'cherry-pick' && /zoom/i.test(picked.subject)) {
          clone.operation = { kind: 'cherry-pick', what: picked.subject }
          clone.files = [{ path: 'src/view/zoom.ts', from: null, staged: null, unstaged: 'modified', conflicted: true }, ...clone.files.filter((file) => file.path !== 'src/view/zoom.ts')]
          return `Cherry-picking ${short(picked.sha)} stopped on conflicts in 1 file: resolve them and stage them, then continue — or abort.`
        }
        commitHere(op.op === 'revert' ? `Revert "${picked.subject}"` : picked.subject)
        return op.op === 'revert' ? `Reverted ${short(picked.sha)}: the undoing is a new commit.` : `Picked ${short(picked.sha)}: a new commit with its changes.`
      }
      case 'abort': {
        if (clone.operation === null) throw new Error('Nothing is under way to abort.')
        const kind = clone.operation.kind
        clone.operation = null
        clone.files = clone.files.filter((file) => !file.conflicted && file.path !== 'src/view/zoom.ts')
        return `Abandoned the ${kind}: everything is as it was before it.`
      }
      case 'continue': {
        if (clone.operation === null) throw new Error('Nothing is under way to continue.')
        const left = conflicted().map((file) => file.path)
        if (left.length > 0) throw new Error(`Resolve these first, and stage them: ${left.join(', ')}.`)
        const { kind, what } = clone.operation
        clone.operation = null
        clone.files = clone.files.filter((file) => file.path !== 'src/view/zoom.ts')
        commitHere(what)
        return `Finished the ${kind}.`
      }
      case 'resolve': {
        const files = listed(op.paths, (file) => file.conflicted)
        clone.files = clone.files.map((file) => (files.includes(file) ? { ...file, conflicted: false, staged: 'modified', unstaged: null } : file))
        return `Took ${op.side === 'ours' ? 'this branch’s side' : 'the other side'} of ${plural(files.length, 'file')}, and staged ${files.length === 1 ? 'it' : 'them'}.`
      }
      case 'tag-create': {
        if (clone.tags.has(op.name)) throw new Error(`There is a tag ${op.name} already.`)
        const sha = point(op.at)
        clone.tags.set(op.name, sha)
        return `Tagged ${short(sha)} ${op.name}; push the tag to publish it.`
      }
      case 'tag-delete': {
        if (!clone.tags.delete(op.name)) throw new Error(`There is no tag ${op.name} here.`)
        return `Deleted the tag ${op.name} here; GitHub keeps its own, if it has one.`
      }
      case 'tag-push': {
        if (!clone.tags.has(op.name)) throw new Error(`There is no tag ${op.name} here.`)
        return `Pushed the tag ${op.name} to GitHub.`
      }
      case 'reset': {
        const sha = point(op.to)
        const before = clone.branch ?? 'HEAD'
        clone.made = clone.made.filter((commit) => this.reaches(clone, sha, commit.sha))
        clone.head = sha
        if (clone.branch !== null) clone.local.set(clone.branch, sha)
        if (op.mode === 'hard') clone.files = clone.files.filter((file) => file.unstaged === 'untracked')
        else clone.files = clone.files.map((file) => (op.mode === 'soft' || file.unstaged === 'untracked' ? file : { ...file, staged: null, unstaged: file.staged ?? file.unstaged }))
        const kept = op.mode === 'hard' ? 'the changes in its files are gone' : op.mode === 'soft' ? 'the changes since are staged' : 'the changes since are in its files, unstaged'
        return `Reset ${before} to ${short(sha)}: ${kept}.`
      }
      case 'stash': {
        if (clone.files.length === 0) return 'Nothing to stash: the files are as committed.'
        if (conflicted().length > 0) throw new Error('Some files are in conflict: resolve them first.')
        clone.stashes = [{ index: 0, message: `On ${clone.branch ?? 'HEAD'}: ${op.message.trim() || 'the changes'}`, date: new Date(this.at()).toISOString() }, ...clone.stashes.map((stash) => ({ ...stash, index: stash.index + 1 }))]
        clone.files = []
        return 'Stashed the changes: the files are as committed.'
      }
      case 'stash-apply':
      case 'stash-drop': {
        if (!clone.stashes.some((stash) => stash.index === op.index)) throw new Error('That stash is gone: read the clone again.')
        if (op.op === 'stash-apply') clone.files = [...clone.files, { path: 'src/plot/colour-scale.ts', from: null, staged: null, unstaged: 'modified', conflicted: false }]
        if (op.op === 'stash-drop' || op.drop) clone.stashes = clone.stashes.filter((stash) => stash.index !== op.index).map((stash, index) => ({ ...stash, index }))
        return op.op === 'stash-drop' ? 'Dropped the stash.' : op.drop ? 'Applied the stash, and dropped it.' : 'Applied the stash; it is kept.'
      }
      case 'stage': {
        const files = listed(op.paths, () => true)
        clone.files = clone.files.map((file) => (files.includes(file) ? { ...file, staged: file.unstaged === 'untracked' ? 'added' : (file.unstaged ?? file.staged), unstaged: null, conflicted: false } : file))
        return `Staged ${plural(files.length, 'file')}.`
      }
      case 'unstage': {
        const files = listed(op.paths, (file) => file.staged !== null)
        clone.files = clone.files.map((file) => (files.includes(file) ? { ...file, staged: null, unstaged: file.staged === 'added' ? 'untracked' : file.staged } : file))
        return `Unstaged ${plural(files.length, 'file')}.`
      }
      case 'discard': {
        const files = listed(op.paths, (file) => !file.conflicted)
        clone.files = clone.files.filter((file) => !files.includes(file))
        return `Discarded the changes to ${plural(files.length, 'file')}.`
      }
      case 'commit': {
        if (conflicted().length > 0) throw new Error('Some files are still in conflict: resolve them and stage them first.')
        if (!clone.files.some((file) => file.staged !== null)) throw new Error('Nothing is staged: stage the files to commit first.')
        const made = commitHere(op.message.split('\n')[0]?.trim() ?? 'A commit')
        clone.files = clone.files.filter((file) => file.staged === null).map((file) => file)
        return `Committed ${short(made.sha)}${clone.branch === null ? '' : ` on ${clone.branch}`}.`
      }
    }
  }
}

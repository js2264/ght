/**
 * Working clones (SPECS §3.9): what the engine asks of them, how a git
 * operation the page asks for is checked, and how git's answers are read.
 *
 * A working clone is a full clone of a repository in the folder the reader
 * chose — `<folder>/<owner>/<name>`, an ordinary checkout they can open in an
 * editor — where ght switches, makes and deletes branches, merges,
 * cherry-picks and reverts, tags, resets and stashes, stages and commits,
 * fetches, pulls and pushes. git is the host's (node/working.ts): the
 * desktop app's main process and `ght serve` run it; a browser tab has none,
 * and the demo makes one up. The engine holds only this interface.
 *
 * Every operation crosses from the page as data and is checked here again,
 * whatever the page checked: a branch or a tag is a name git would take and
 * no option, a commit is hexadecimal, a path is relative and inside the
 * clone, a message is text. Nothing here can say *force* to a push: there is
 * no field for it, and a refspec is always built whole, `refs/heads/<name>:
 * refs/heads/<name>`, never from what the page sent.
 */

import type { CommitDetail, FileBlob, FileDiff, FileState, GitOp, GraphCommit, RefHead, WorkingBranch, WorkingFile, WorkingStash } from '../model'

/** What a read of a working clone brings: its state, without what the engine adds (its place, its state's word). */
export interface WorkingRead {
  branch: string | null
  head: string | null
  upstream: { name: string; ahead: number; behind: number; gone: boolean } | null
  branches: WorkingBranch[]
  remote: string[]
  tags: string[]
  files: WorkingFile[]
  /** Files changed beyond the ones listed. */
  moreFiles: number
  stashes: WorkingStash[]
  operation: { kind: 'merge' | 'cherry-pick' | 'revert' | 'rebase'; what: string } | null
  commits: GraphCommit[]
  truncated: boolean
}

export interface WorkingReadOptions {
  /** How many commits of the history to read. */
  limit: number
  /**
   * Which of GitHub's branches, as the clone last fetched them, to draw —
   * given every one with its newest commit's author, judged by the board's
   * rule as the history's are (SPECS §3.6). Every branch of the clone's own
   * is drawn, and the commit checked out.
   */
  choose?(remote: RefHead[]): RefHead[]
}

/** Who a commit made in a working clone is by. */
export interface Identity {
  name: string
  email: string
}

/** What an operation needs to know of the repository, from the engine. */
export interface OperationContext {
  /** GitHub's default branch: never deleted there from ght. */
  defaultBranch: string
  /** The reader, for a commit's author when git's own configuration names nobody. */
  identity: Identity | null
}

export interface WorkingStore {
  /** `null` when working clones can be made here, or why not, in a sentence. */
  available(): Promise<string | null>
  /** Where a repository's clone is, in a folder. Throws on a key that is not one. */
  where(folder: string, key: string): string
  /** Whether a repository has a clone there: a git checkout at that place. */
  has(folder: string, key: string): Promise<boolean>
  /** The clone's state and history. */
  read(folder: string, key: string, options: WorkingReadOptions): Promise<WorkingRead>
  /** Make the clone: from GitHub, whole, checked out on the default branch. */
  clone(folder: string, key: string, progress?: (fraction: number | null) => void): Promise<void>
  /** Do one operation, and say what happened in a sentence; a refusal is thrown, in git's words. */
  run(folder: string, key: string, op: GitOp, context: OperationContext): Promise<string>
  /** Delete the clone, whole: only one ght made, only inside the folder. */
  remove(folder: string, key: string): Promise<void>
  /** Whether the clone has a commit: its changes are then read there, unpushed ones too (SPECS §3.10). */
  hasCommit(folder: string, key: string, sha: string): Promise<boolean>
  /** A commit, whole: its message, and every file it changed against its first parent. */
  show(folder: string, key: string, sha: string, repoUrl: string): Promise<CommitDetail>
  /** One file's change in a commit, against its first parent. */
  diff(folder: string, key: string, sha: string, path: string): Promise<FileDiff>
  /** A file as it is at a commit. */
  blob(folder: string, key: string, ref: string, path: string): Promise<FileBlob>
}

/** A file's contents read, bytes as base64: whether it is text, and its text or its image. */
export function readBlob(path: string, ref: string, base64: string, size: number, imageType: string | null): FileBlob {
  const binaryText = typeof atob === 'function' ? atob(base64) : ''
  const bytes = Uint8Array.from(binaryText, (char) => char.charCodeAt(0))
  // A NUL in the first eight thousand bytes, as git judges a file binary.
  const binary = bytes.subarray(0, 8000).includes(0)
  const text = binary ? null : new TextDecoder('utf-8').decode(bytes)
  return { path, ref, text: imageType === 'image/svg+xml' ? text : imageType === null ? text : null, binary: binary || (imageType !== null && imageType !== 'image/svg+xml'), size, tooLarge: false, image: imageType === null ? null : `data:${imageType};base64,${base64}` }
}

/** Files larger than this are not read for a diff's context or an image: said too large. */
export const MOST_BLOB = 2 * 1024 * 1024

// ---- checking what the page asks ------------------------------------------------

/**
 * A branch or a tag name as git takes one (git-check-ref-format), and never
 * an option: no leading dash, no `..`, no space or control character, none of
 * `~ ^ : ? * [ \`, no `@{`, no part that begins with a dot or ends in `.lock`.
 */
export function isRefName(name: string): boolean {
  if (name.length === 0 || name.length > 200 || name === '@') return false
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false
  if (name.includes('..') || name.includes('//') || name.includes('@{')) return false
  if (/[\u0000- \u007f~^:?*[\\]/.test(name)) return false
  return name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
}

/** A commit, by its hash or the start of it. */
export const SHA = /^[0-9a-f]{7,64}$/

/** A path inside the clone, as `git status` names it: relative, no `..`, no NUL. */
export function isClonePath(path: string): boolean {
  if (path.length === 0 || path.length > 4096 || path.includes('\u0000') || path.startsWith('/') || path.startsWith('-')) return false
  return path.split('/').every((part) => part !== '..' && part !== '')
}

/** What a commit or a stash may say. */
const message = (value: unknown, most = 20_000): string | null => (typeof value === 'string' && value.length <= most && !value.includes('\u0000') ? value : null)

/** Where a branch or a tag is made: a commit, or a name the clone has (a branch here, one on GitHub, a tag). */
function startPoint(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (SHA.test(value)) return value
  const name = value.startsWith('origin/') ? value.slice('origin/'.length) : value
  return isRefName(name) ? value : null
}

function paths(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) return null
  return value.every((item) => typeof item === 'string' && isClonePath(item)) ? (value as string[]) : null
}

const name = (value: unknown): string | null => (typeof value === 'string' && isRefName(value) ? value : null)

/** The operation, checked, or why it is refused, in a sentence. */
export function checkGitOp(value: unknown): GitOp | string {
  const body = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const op = body['op']
  switch (op) {
    case 'clone':
    case 'remove':
    case 'fetch':
    case 'pull':
    case 'abort':
    case 'continue':
      return { op }
    case 'push':
    case 'switch': {
      const branch = name(body['branch'])
      return branch === null ? 'That is not a branch name git would take.' : { op, branch }
    }
    case 'checkout': {
      const sha = body['sha']
      return typeof sha === 'string' && SHA.test(sha) ? { op, sha } : 'No commit was named.'
    }
    case 'branch-create': {
      const branch = name(body['name'])
      const at = startPoint(body['at'])
      if (branch === null) return 'That is not a branch name git would take.'
      return at === null ? 'No commit to start it at was named.' : { op, name: branch, at, switch: body['switch'] === true }
    }
    case 'branch-rename': {
      const from = name(body['from'])
      const to = name(body['to'])
      return from === null || to === null ? 'That is not a branch name git would take.' : { op, from, to }
    }
    case 'branch-delete': {
      const branch = name(body['name'])
      return branch === null ? 'That is not a branch name git would take.' : { op, name: branch, force: body['force'] === true }
    }
    case 'branch-delete-remote': {
      const branch = name(body['name'])
      return branch === null ? 'That is not a branch name git would take.' : { op, name: branch }
    }
    case 'merge': {
      const ref = startPoint(body['ref'])
      return ref === null || SHA.test(ref) ? 'No branch or tag to merge was named.' : { op, ref }
    }
    case 'cherry-pick':
    case 'revert': {
      const sha = body['sha']
      return typeof sha === 'string' && SHA.test(sha) ? { op, sha } : 'No commit was named.'
    }
    case 'resolve': {
      const files = paths(body['paths'])
      const side = body['side']
      if (files === null) return 'No file was named.'
      return side === 'ours' || side === 'theirs' ? { op, paths: files, side } : 'Neither side was chosen.'
    }
    case 'tag-create': {
      const tag = name(body['name'])
      const at = startPoint(body['at'])
      const text = message(body['message'] ?? '', 10_000)
      if (tag === null) return 'That is not a tag name git would take.'
      if (at === null) return 'No commit to tag was named.'
      return text === null ? 'The tag’s message is not one git would take.' : { op, name: tag, at, message: text }
    }
    case 'tag-delete':
    case 'tag-push': {
      const tag = name(body['name'])
      return tag === null ? 'That is not a tag name git would take.' : { op, name: tag }
    }
    case 'reset': {
      const to = body['to']
      const mode = body['mode']
      if (typeof to !== 'string' || !SHA.test(to)) return 'No commit to reset to was named.'
      return mode === 'soft' || mode === 'mixed' || mode === 'hard' ? { op, to, mode } : 'No kind of reset was chosen.'
    }
    case 'stash': {
      const text = message(body['message'] ?? '', 1_000)
      return text === null ? 'The stash’s name is not one git would take.' : { op, message: text }
    }
    case 'stash-apply':
    case 'stash-drop': {
      const index = body['index']
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 999) return 'No stash was named.'
      return op === 'stash-apply' ? { op, index, drop: body['drop'] === true } : { op, index }
    }
    case 'stage':
    case 'unstage':
    case 'discard': {
      const files = paths(body['paths'])
      return files === null ? 'No file was named.' : { op, paths: files }
    }
    case 'commit': {
      const text = message(body['message'])
      return text === null || text.trim() === '' ? 'A commit needs a message.' : { op, message: text }
    }
    default:
      return 'That is not something ght does in a working clone.'
  }
}

/** The operations that reach GitHub: the ones the page confirms first, and after which the engine reads GitHub again. */
export const REACHES_GITHUB = new Set<GitOp['op']>(['push', 'branch-delete-remote', 'tag-push'])

// ---- reading git's answers --------------------------------------------------------

const STATES: Record<string, FileState> = { M: 'modified', T: 'typechange', A: 'added', D: 'deleted', R: 'renamed', C: 'copied' }

/** What `git status --porcelain=v2 --branch -z --untracked-files=all` says: the branch, where it stands, the files. */
export function parseStatus(output: string): {
  branch: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  /** The upstream is named and GitHub still has it: `branch.ab` was said. */
  tracked: boolean
  files: WorkingFile[]
} {
  const out = { branch: null as string | null, head: null as string | null, upstream: null as string | null, ahead: 0, behind: 0, tracked: false, files: [] as WorkingFile[] }
  const parts = output.split('\u0000')
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index] ?? ''
    if (entry === '') continue
    if (entry.startsWith('# ')) {
      const [, field, ...rest] = entry.split(' ')
      const value = rest.join(' ')
      if (field === 'branch.oid') out.head = value === '(initial)' ? null : value
      else if (field === 'branch.head') out.branch = value === '(detached)' ? null : value
      else if (field === 'branch.upstream') out.upstream = value
      else if (field === 'branch.ab') {
        const counts = /^\+(\d+) -(\d+)$/.exec(value)
        if (counts !== null) {
          out.ahead = Number(counts[1])
          out.behind = Number(counts[2])
          out.tracked = true
        }
      }
      continue
    }
    const kind = entry[0]
    if (kind === '?') {
      out.files.push({ path: entry.slice(2), from: null, staged: null, unstaged: 'untracked', conflicted: false })
      continue
    }
    if (kind !== '1' && kind !== '2' && kind !== 'u') continue
    // The fields before the path: eight for a change, nine for a rename (its score), ten for a conflict.
    const before = kind === '1' ? 8 : kind === '2' ? 9 : 10
    const fields = entry.split(' ')
    const xy = fields[1] ?? '..'
    const path = fields.slice(before).join(' ')
    let from: string | null = null
    if (kind === '2') {
      from = parts[index + 1] ?? null
      index += 1
    }
    if (kind === 'u') {
      out.files.push({ path, from: null, staged: null, unstaged: xy.includes('D') ? 'deleted' : 'modified', conflicted: true })
      continue
    }
    out.files.push({ path, from, staged: STATES[xy[0] ?? '.'] ?? null, unstaged: STATES[xy[1] ?? '.'] ?? null, conflicted: false })
  }
  return out
}

/**
 * The format a working clone's refs are read in, with `git for-each-ref`:
 * the ref, its commit (the peeled one for an annotated tag), what it follows
 * and how far apart they are, and its newest commit's author and date.
 */
export const WORKING_REF_FORMAT = '%(refname)%00%(objectname)%00%(*objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(authorname)%00%(*authorname)%00%(committerdate:iso-strict)%00%(*committerdate:iso-strict)'

/** `git for-each-ref refs/heads refs/remotes/origin refs/tags` in {@link WORKING_REF_FORMAT}. */
export function parseWorkingRefs(output: string): { branches: WorkingBranch[]; remote: RefHead[]; tags: RefHead[] } {
  const branches: WorkingBranch[] = []
  const remote: RefHead[] = []
  const tags: RefHead[] = []
  for (const line of output.split('\n')) {
    const [ref, object, peeled, upstream, track, author, peeledAuthor, date, peeledDate] = line.split('\u0000')
    if (ref === undefined || object === undefined || ref === '') continue
    if (ref.startsWith('refs/heads/')) {
      const ahead = /ahead (\d+)/.exec(track ?? '')
      const behind = /behind (\d+)/.exec(track ?? '')
      branches.push({
        name: ref.slice('refs/heads/'.length),
        sha: object,
        upstream: upstream !== undefined && upstream.startsWith('refs/remotes/') ? upstream.slice('refs/remotes/'.length) : null,
        ahead: ahead === null ? 0 : Number(ahead[1]),
        behind: behind === null ? 0 : Number(behind[1]),
        gone: track === 'gone',
      })
    } else if (ref.startsWith('refs/remotes/origin/')) {
      const branch = ref.slice('refs/remotes/origin/'.length)
      if (branch !== 'HEAD') remote.push({ kind: 'remote', name: branch, sha: object, author: author ?? '', date: date ?? '' })
    } else if (ref.startsWith('refs/tags/')) {
      const tagged = peeled !== undefined && peeled !== ''
      tags.push({ kind: 'tag', name: ref.slice('refs/tags/'.length), sha: tagged ? peeled : object, author: (tagged ? peeledAuthor : author) ?? '', date: (tagged ? peeledDate : date) ?? '' })
    }
  }
  return { branches, remote, tags }
}

/** `git stash list --format=%gd%x00%cI%x00%gs`. */
export function parseStashes(output: string): WorkingStash[] {
  const stashes: WorkingStash[] = []
  for (const line of output.split('\n')) {
    const [ref, date, subject] = line.split('\u0000')
    const index = /^stash@\{(\d+)\}$/.exec(ref ?? '')
    if (index === null) continue
    stashes.push({ index: Number(index[1]), date: date ?? '', message: subject ?? '' })
  }
  return stashes
}

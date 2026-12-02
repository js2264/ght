/**
 * What the page may ask the engine to do (SPECS §3.8), checked on the
 * engine's side whatever the page checked: the page is the less trusted side,
 * and an action writes to GitHub.
 *
 * Every repository named must be one ght tracks; every number a number; a
 * ref a ref; a workflow's inputs a short map of strings. Anything else is
 * refused with a sentence saying why.
 */

import type { Action, MergeMethod } from '../model'
import { REPO_KEY } from '../model'
import { checkGitOp, isClonePath } from './working'

const METHODS: MergeMethod[] = ['merge', 'squash', 'rebase']
/** A branch or a tag, as git allows one: no `..`, no space, no control character, no leading dash. */
const REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/+-]{1,200}$/

function obj(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

const whole = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null)

/** The action, checked, or why it is refused. `tracked` says whether ght tracks a repository. */
export function checkAction(value: unknown, tracked: (key: string) => boolean): Action | string {
  const body = obj(value)
  const kind = body['kind']
  if (kind === 'mark-all-read') return { kind }
  if (kind === 'mark-read') {
    const thread = body['thread']
    return typeof thread === 'string' && /^\d{1,20}$/.test(thread) ? { kind, thread } : 'That notification is not one GitHub could name.'
  }
  const repo = body['repo']
  if (typeof repo !== 'string' || !REPO_KEY.test(repo)) return 'No repository was named.'
  if (!tracked(repo)) return `${repo} is not a repository ght tracks.`
  switch (kind) {
    case 'rerun-failed':
    case 'cancel-run': {
      const run = whole(body['run'])
      return run === null ? 'No run was named.' : { kind, repo, run }
    }
    case 'checks':
    case 'commit': {
      const sha = body['sha']
      return typeof sha === 'string' && /^[0-9a-f]{40,64}$/.test(sha) ? { kind, repo, sha } : 'No commit was named.'
    }
    case 'diff':
    case 'blob': {
      // A file of a commit, by its path in the repository: relative, and nothing that climbs out.
      const sha = body[kind === 'diff' ? 'sha' : 'ref']
      const path = body['path']
      if (typeof sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(sha)) return 'No commit was named.'
      if (typeof path !== 'string' || !isClonePath(path)) return 'No file was named.'
      return kind === 'diff' ? { kind, repo, sha, path } : { kind, repo, ref: sha, path }
    }
    case 'git': {
      // A working clone's operation (SPECS §3.9), checked as its own (src/engine/working.ts).
      const git = checkGitOp(body['git'])
      return typeof git === 'string' ? git : { kind, repo, git }
    }
    case 'workflow-inputs': {
      const workflow = whole(body['workflow'])
      return workflow === null ? 'No workflow was named.' : { kind, repo, workflow }
    }
    case 'dispatch': {
      const workflow = whole(body['workflow'])
      const ref = body['ref']
      if (workflow === null) return 'No workflow was named.'
      if (typeof ref !== 'string' || !REF.test(ref)) return 'No branch to run it on was named.'
      const raw = obj(body['inputs'])
      const entries = Object.entries(raw)
      // GitHub takes at most ten inputs, of 64 kB in all.
      if (entries.length > 10 || entries.some(([name, input]) => !/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/.test(name) || typeof input !== 'string' || input.length > 10_000)) return 'The workflow’s inputs are not ones GitHub would take.'
      return { kind, repo, workflow, ref, inputs: Object.fromEntries(entries) as Record<string, string> }
    }
    case 'approve': {
      const pull = whole(body['pull'])
      const text = body['body']
      if (pull === null) return 'No pull request was named.'
      return { kind, repo, pull, body: typeof text === 'string' ? text.slice(0, 20_000) : '' }
    }
    case 'merge': {
      const pull = whole(body['pull'])
      const method = body['method']
      if (pull === null) return 'No pull request was named.'
      return METHODS.includes(method as MergeMethod) ? { kind, repo, pull, method: method as MergeMethod } : 'No way to merge was named.'
    }
    default:
      return 'ght does not know that action.'
  }
}

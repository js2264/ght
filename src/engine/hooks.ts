/**
 * Webhook forwarding (SPECS §3.7): what the engine asks of a forwarder, and
 * what a delivery means to it.
 *
 * GitHub tells a webhook of a change as it happens; polling hears of it at
 * the next poll, up to half an hour later for a quiet repository. Where you
 * administer a repository, `gh webhook forward` can bring its webhooks to
 * ght — the host runs it (node/hooks.ts), so the engine holds only the
 * interface below, and the demo forwards nothing.
 *
 * A delivery does not replace a poll: it says **which parts to poll now**,
 * and the poll — conditional as ever — reads what changed. So a forward that
 * drops an event, or stops, costs only the wait for the next poll, and the
 * cards never show what a webhook said and a poll would not.
 */

import type { HookRepo } from '../model'
import { REPO_KEY } from '../model'

/**
 * The events asked for: each moves something a card or a column shows — a
 * branch, a tag, a pull request and its reviews and comments, a run and its
 * jobs, a commit's checks and statuses, a release.
 */
export const HOOK_EVENTS = [
  'push',
  'issues',
  'create',
  'delete',
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'issue_comment',
  'workflow_run',
  'workflow_job',
  'check_suite',
  'status',
  'release',
] as const

/** How many repositories may be forwarded at most: each forward is a process of gh's of its own. */
export const MAX_HOOKS = 20

export interface HookListener {
  /** A delivery for a repository being forwarded: its payload, parsed and untrusted. */
  event(key: string, payload: unknown): void
  /** A forward's state moved, with what the forwarder said. */
  state(key: string, state: HookRepo['state'], message: string): void
}

export interface Forwarder {
  /** `null` when webhooks can be forwarded here, or why they cannot, in a sentence. */
  available(): Promise<string | null>
  /** Forward exactly these repositories' events: start the new ones, stop the others. */
  watch(keys: string[]): void
  listen(listener: HookListener): void
  /** Stop every forward: the host is closing. */
  stop(): void
}

/** The parts of a repository a delivery says to read again (src/engine/schedule.ts `Part`, and its info). */
export type HookPart = 'branches' | 'pulls' | 'runs' | 'jobs' | 'info' | 'issues' | 'releases'

/** What a delivery is news of. */
export interface HookNews {
  key: string
  /** The parts to poll at once. */
  parts: HookPart[]
  /**
   * The parts whose detail is read even if their list answers 304: what moved
   * is only in the detail — a review decision, a commit's checks.
   */
  stale: Array<'branches' | 'pulls'>
}

function obj(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/**
 * What a webhook payload is news of, from its shape: `gh webhook forward`
 * writes the payloads alone, so the event's name — in a header — is not
 * there to read. `null` for anything that is not a payload of a repository.
 */
export function hookNews(payload: unknown): HookNews | null {
  const body = obj(payload)
  const key = obj(body['repository'])['full_name']
  if (typeof key !== 'string' || !REPO_KEY.test(key)) return null
  const news = (parts: HookPart[], stale: HookNews['stale'] = []): HookNews => ({ key, parts, stale })
  // The ping GitHub sends a new webhook: it works, and nothing moved.
  if ('zen' in body) return news([])
  if ('workflow_job' in body) return news(['runs', 'jobs'])
  // A run that starts or ends moves the checks of its commit and pull
  // request: the runs poll sees that and marks them stale itself.
  if ('workflow_run' in body) return news(['runs'])
  // A commit's checks or statuses moved: only GraphQL says them.
  if ('check_suite' in body || ('sha' in body && 'context' in body && 'state' in body)) return news(['branches', 'pulls'], ['branches', 'pulls'])
  if ('pull_request' in body || 'pull_request' in obj(body['issue'])) return news(['pulls'], ['pulls'])
  // An issue, or a comment on one.
  if ('issue' in body) return news(['issues'])
  if ('release' in body) return news(['branches', 'info', 'releases'])
  if ('pusher' in body) {
    const ref = typeof body['ref'] === 'string' ? body['ref'] : ''
    const tag = ref.startsWith('refs/tags/')
    // A push to the default branch moves what it holds since the latest release.
    const onDefault = ref === `refs/heads/${String(obj(body['repository'])['default_branch'] ?? '')}`
    return news(tag ? ['branches', 'info', 'releases'] : onDefault ? ['branches', 'releases'] : ['branches'], ['branches'])
  }
  if ('ref_type' in body) return news(body['ref_type'] === 'tag' ? ['branches', 'info', 'releases'] : ['branches'])
  return news([])
}

/**
 * Pull the JSON payloads out of what a forward writes: each payload and a
 * newline, though a payload may itself hold newlines and a read may end
 * anywhere. Returns the whole values found and what is left to complete.
 */
export function splitPayloads(buffer: string): { values: string[]; rest: string } {
  const values: string[] = []
  let depth = 0
  let inString = false
  let escaped = false
  let start = -1
  for (let i = 0; i < buffer.length; i += 1) {
    const char = buffer[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = depth > 0
    else if (char === '{' || char === '[') {
      if (depth === 0) start = i
      depth += 1
    } else if ((char === '}' || char === ']') && depth > 0) {
      depth -= 1
      if (depth === 0 && start >= 0) {
        values.push(buffer.slice(start, i + 1))
        start = -1
      }
    }
  }
  if (depth > 0 && start >= 0) return { values, rest: buffer.slice(start) }
  return { values, rest: '' }
}

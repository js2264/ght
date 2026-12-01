/**
 * GitHub's words for what a job is doing, turned into chromokit's.
 *
 * GitHub describes a run with two fields — a `status` that moves (requested,
 * queued, waiting, pending, in_progress, completed) and a `conclusion` once it
 * has stopped (success, failure, cancelled, skipped, timed_out,
 * action_required, neutral, stale, startup_failure) — and a commit's checks
 * with a third vocabulary, the GraphQL `StatusState` (SUCCESS, FAILURE, ERROR,
 * PENDING, EXPECTED). A reader asks one question of all three, *what is it
 * doing*, and chromokit has one set of answers to it, each a colour and a
 * shape (`.cx-ring`): running, queued, done, failed, stale, bypassed, never.
 *
 * This file is the only place the three vocabularies meet the one, so a new
 * conclusion GitHub invents is taught here and nowhere else.
 */

import type { JobState } from '../model'

/** A run or a job, from its REST `status` and `conclusion`. */
export function runState(status: string | null | undefined, conclusion: string | null | undefined): JobState {
  switch (status) {
    case 'in_progress':
      return 'running'
    case 'queued':
    case 'requested':
    case 'waiting':
    case 'pending':
      return 'queued'
    case 'completed':
      return conclusionState(conclusion)
    default:
      return conclusion === null || conclusion === undefined ? 'queued' : conclusionState(conclusion)
  }
}

/**
 * A finished run's conclusion.
 *
 * `action_required` and `stale` are *look at this before you trust it* — a run
 * waiting on a person, or a check GitHub gave up on — which is chromokit's
 * stale (amber, dashed). `cancelled`, `skipped` and `neutral` say the run did
 * not decide anything, which is bypassed. Only a failure is a failure.
 */
export function conclusionState(conclusion: string | null | undefined): JobState {
  switch (conclusion) {
    case 'success':
      return 'done'
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failed'
    case 'action_required':
    case 'stale':
      return 'stale'
    case 'cancelled':
    case 'skipped':
    case 'neutral':
      return 'bypassed'
    default:
      return 'never'
  }
}

/** A commit's or a pull request's checks, from GraphQL's `StatusState`; `null` is no checks at all. */
export function rollupState(state: string | null | undefined): JobState {
  switch (state) {
    case 'SUCCESS':
      return 'done'
    case 'FAILURE':
    case 'ERROR':
      return 'failed'
    case 'PENDING':
      return 'running'
    case 'EXPECTED':
      return 'queued'
    default:
      return 'never'
  }
}

/** Whether a state can still change by itself: what makes a repository hot (SPECS §3.3). */
export function isMoving(state: JobState): boolean {
  return state === 'running' || state === 'queued'
}

/**
 * The words for a state, as the ring's label and a tooltip say them.
 *
 * Words because a state is never colour alone (chromokit's rule): the ring's
 * shape is the second cue and these are the third.
 */
export const STATE_WORDS: Record<JobState, string> = {
  running: 'running',
  queued: 'queued',
  done: 'passed',
  failed: 'failed',
  stale: 'needs a look',
  bypassed: 'skipped or cancelled',
  never: 'no checks',
}

/**
 * How bad a state is, for "the worst of" and for sorting failing first: a
 * failure outranks everything, then what needs a look, then what is moving.
 */
export const STATE_RANK: Record<JobState, number> = {
  failed: 6,
  stale: 5,
  running: 4,
  queued: 3,
  done: 2,
  bypassed: 1,
  never: 0,
}

/** The worst of some states, `never` for none. */
export function worst(states: Iterable<JobState>): JobState {
  let out: JobState = 'never'
  for (const state of states) if (STATE_RANK[state] > STATE_RANK[out]) out = state
  return out
}

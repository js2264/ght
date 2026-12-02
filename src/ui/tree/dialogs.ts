/**
 * The working clone's confirmations and questions (SPECS §3.9): what an
 * operation will do, in words, and the one button that does it — for what
 * reaches GitHub (a push, a branch or a tag deleted there) and what cannot
 * be taken back (a reset, discarded changes, a dropped stash, the clone
 * deleted); and the names a new branch or tag needs. Every one is an action
 * the engine checks again (src/engine/working.ts). Nothing here can push
 * with force: there is no such thing to ask for.
 */

import type { Action, GitOp, RepoState, Working, WorkingStash } from '../../model'
import { ask, type Actor } from '../confirm'
import { el } from '../dom'
import { icon } from '../icons'

const gitAction = (repo: string, git: GitOp): Action => ({ kind: 'git', repo, git })
const strong = (text: string): HTMLElement => el('strong', { text })
const code = (text: string): HTMLElement => el('code', { class: 'confirm-code', text })
const short = (sha: string): string => sha.slice(0, 7)

/** A field for a branch or tag name, checked as the engine checks it before the button is pressed. */
function nameField(label: string, hint: string, value = ''): { node: HTMLElement; input: HTMLInputElement } {
  const input = el('input', { class: 'cx-input', type: 'text', value, attrs: { 'aria-label': label, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' } })
  requestAnimationFrame(() => {
    input.focus()
    input.select()
  })
  return { node: el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: label }), input, el('span', { class: 'hint', text: hint })), input }
}

/** Where the branch checked out is, in a few words: the confirmations name it. */
const current = (working: Working): string => working.branch ?? `${short(working.head ?? '')} (no branch)`

export function confirmPush(state: RepoState, working: Working, branch: string, actor: Actor): void {
  const known = working.branches.find((each) => each.name === branch)
  const ahead = known?.ahead ?? 0
  const lead: Array<Node | string> = known?.upstream === null || known === undefined
    ? [strong(branch), ` goes to GitHub as a new branch of ${state.repo.key}, and follows it from now on.`]
    : [strong(branch), ahead === 0 ? ' goes to GitHub, which has all of it already, as far as the last fetch knows.' : ` goes to GitHub, with the ${ahead === 1 ? 'commit' : `${ahead} commits`} GitHub does not have yet.`]
  ask(
    `Push ${branch}?`,
    [...lead, el('span', { class: 'confirm-caution is-quiet' }, icon('circle-check', { size: 12 }), ' Never forced: if GitHub has commits this branch lacks, it refuses, and ght says so.')],
    [],
    'push',
    () => gitAction(state.repo.key, { op: 'push', branch }),
    actor,
  )
}

export function confirmDeleteRemote(state: RepoState, branch: string, actor: Actor): void {
  ask(
    `Delete ${branch} on GitHub?`,
    [strong(branch), ` is deleted from ${state.repo.key} on GitHub. A pull request from it is closed by GitHub. The branch here, if there is one, stays.`],
    [],
    'delete on GitHub',
    () => gitAction(state.repo.key, { op: 'branch-delete-remote', name: branch }),
    actor,
    true,
  )
}

export function promptBranch(state: RepoState, at: string, atLabel: string, actor: Actor): void {
  const { node, input } = nameField('name', 'As git takes one: no spaces, no ..; a slash makes a folder of branches, js/fix.')
  const switchTo = el('input', { type: 'checkbox', attrs: { 'aria-label': 'Switch to it' } })
  switchTo.checked = true
  ask(
    'Make a branch',
    ['A new branch at ', strong(atLabel), ', in the working clone of ', state.repo.key, '. It reaches GitHub when it is pushed.'],
    [node, el('label', { class: 'settings-check' }, switchTo, el('span', { text: 'and switch to it' }))],
    'make the branch',
    () => (input.value.trim() === '' ? null : gitAction(state.repo.key, { op: 'branch-create', name: input.value.trim(), at, switch: switchTo.checked })),
    actor,
  )
}

export function promptRename(state: RepoState, branch: string, actor: Actor): void {
  const { node, input } = nameField('new name', 'Renamed here only: on GitHub it keeps its name until the new one is pushed and the old one deleted.', branch)
  ask(
    `Rename ${branch}`,
    [strong(branch), ', in the working clone of ', state.repo.key, '.'],
    [node],
    'rename',
    () => (input.value.trim() === '' || input.value.trim() === branch ? null : gitAction(state.repo.key, { op: 'branch-rename', from: branch, to: input.value.trim() })),
    actor,
  )
}

export function confirmDeleteBranch(state: RepoState, branch: string, actor: Actor): void {
  const force = el('input', { type: 'checkbox', attrs: { 'aria-label': 'Even if its commits are on no other branch' } })
  ask(
    `Delete ${branch} here?`,
    [strong(branch), ' is deleted from the working clone. GitHub’s copy, if there is one, stays.'],
    [el('label', { class: 'settings-check' }, force, el('span', { text: 'even if it has commits no other branch holds (git keeps them a few weeks, in its reflog)' }))],
    'delete the branch',
    () => gitAction(state.repo.key, { op: 'branch-delete', name: branch, force: force.checked }),
    actor,
    true,
  )
}

export function promptTag(state: RepoState, sha: string, actor: Actor): void {
  const { node, input } = nameField('name', 'As git takes one: v1.2.3, say.')
  const message = el('textarea', { class: 'cx-textarea', attrs: { rows: '3', 'aria-label': 'Message', spellcheck: 'true' } })
  ask(
    `Tag ${short(sha)}`,
    ['A tag at ', code(short(sha)), ', in the working clone of ', state.repo.key, '. It reaches GitHub when it is pushed.'],
    [node, el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: 'message' }), message, el('span', { class: 'hint', text: 'Optional: with one, the tag is annotated, and says who made it and when.' }))],
    'tag',
    () => (input.value.trim() === '' ? null : gitAction(state.repo.key, { op: 'tag-create', name: input.value.trim(), at: sha, message: message.value })),
    actor,
  )
}

export function confirmTagPush(state: RepoState, tag: string, actor: Actor): void {
  ask(
    `Push the tag ${tag}?`,
    ['The tag ', strong(tag), ` goes to ${state.repo.key} on GitHub, where a release can be made of it, and workflows that run on tags start.`],
    [],
    'push the tag',
    () => gitAction(state.repo.key, { op: 'tag-push', name: tag }),
    actor,
  )
}

const RESETS: Array<{ mode: 'soft' | 'mixed' | 'hard'; label: string; hint: string }> = [
  { mode: 'soft', label: 'soft', hint: 'the changes since stay, staged' },
  { mode: 'mixed', label: 'mixed', hint: 'the changes since stay in the files, unstaged' },
  { mode: 'hard', label: 'hard', hint: 'the changes since, and every uncommitted change, are gone' },
]

export function confirmReset(state: RepoState, working: Working, sha: string, subject: string, actor: Actor): void {
  const choices = el('div', { class: 'confirm-methods', attrs: { role: 'radiogroup', 'aria-label': 'How to reset' } })
  for (const reset of RESETS) {
    const radio = el('input', { type: 'radio', value: reset.mode, attrs: { name: 'reset-mode' } })
    radio.checked = reset.mode === 'mixed'
    choices.appendChild(el('label', { class: 'settings-check' }, radio, el('span', {}, strong(reset.label), ` — ${reset.hint}`)))
  }
  ask(
    `Reset ${current(working)} to ${short(sha)}?`,
    [strong(current(working)), ' moves back to ', code(short(sha)), ` ${subject}. Commits after it leave the branch; if they were pushed, GitHub keeps them, and the branch here is behind it.`],
    [choices],
    'reset',
    () => {
      const mode = choices.querySelector<HTMLInputElement>('input:checked')?.value as 'soft' | 'mixed' | 'hard' | undefined
      return mode === undefined ? null : gitAction(state.repo.key, { op: 'reset', to: sha, mode })
    },
    actor,
    true,
  )
}

export function confirmPick(state: RepoState, working: Working, sha: string, subject: string, kind: 'cherry-pick' | 'revert', actor: Actor): void {
  ask(
    kind === 'revert' ? `Revert ${short(sha)}?` : `Cherry-pick ${short(sha)}?`,
    kind === 'revert'
      ? ['A new commit on ', strong(current(working)), ' undoes ', code(short(sha)), ` ${subject}. If the files moved on since, it may stop on conflicts, to resolve or abort.`]
      : ['A new commit on ', strong(current(working)), ' brings the changes of ', code(short(sha)), ` ${subject}. If they clash with the branch, it stops on conflicts, to resolve or abort.`],
    [],
    kind === 'revert' ? 'revert' : 'cherry-pick',
    () => gitAction(state.repo.key, kind === 'revert' ? { op: 'revert', sha } : { op: 'cherry-pick', sha }),
    actor,
  )
}

export function confirmMerge(state: RepoState, working: Working, ref: string, actor: Actor): void {
  ask(
    `Merge ${ref} into ${current(working)}?`,
    ['Everything ', strong(ref), ' has that ', strong(current(working)), ' lacks comes in: a fast-forward when it can be, a merge commit when not. If they clash, it stops on conflicts, to resolve or abort.'],
    [],
    'merge',
    () => gitAction(state.repo.key, { op: 'merge', ref }),
    actor,
  )
}

export function confirmCheckout(state: RepoState, sha: string, subject: string, actor: Actor): void {
  ask(
    `Check out ${short(sha)}?`,
    ['The files become those of ', code(short(sha)), ` ${subject}, on no branch. Make a branch there to keep what you commit.`],
    [],
    'check out',
    () => gitAction(state.repo.key, { op: 'checkout', sha }),
    actor,
  )
}

export function confirmDiscard(state: RepoState, paths: string[], actor: Actor): void {
  ask(
    paths.length === 1 ? `Discard the changes to ${paths[0] ?? ''}?` : `Discard the changes to ${paths.length} files?`,
    [paths.length === 1 ? 'The file goes back to its last commit' : 'The files go back to their last commit', '; a new file is deleted. Nothing keeps the changes.'],
    paths.length > 1 ? [el('ul', { class: 'confirm-list' }, ...paths.slice(0, 8).map((path) => el('li', {}, code(path))), paths.length > 8 ? el('li', { text: `and ${paths.length - 8} more` }) : null)] : [],
    'discard',
    () => gitAction(state.repo.key, { op: 'discard', paths }),
    actor,
    true,
  )
}

export function confirmDropStash(state: RepoState, stash: WorkingStash, actor: Actor): void {
  ask(
    'Drop the stash?',
    [strong(stash.message), ' is let go: its changes are in no other place.'],
    [],
    'drop it',
    () => gitAction(state.repo.key, { op: 'stash-drop', index: stash.index }),
    actor,
    true,
  )
}

export function confirmAbort(state: RepoState, working: Working, actor: Actor): void {
  const kind = working.operation?.kind ?? 'operation'
  ask(
    `Abort the ${kind}?`,
    ['Everything goes back to how it was before the ', kind, ' began, the conflicts resolved so far too.'],
    [],
    `abort the ${kind}`,
    () => gitAction(state.repo.key, { op: 'abort' }),
    actor,
    true,
  )
}

export function confirmRemoveClone(state: RepoState, working: Working, actor: Actor): void {
  const unpushed = working.branches.reduce((sum, branch) => sum + branch.ahead, 0)
  const cautions = [
    working.files.length + working.moreFiles > 0 ? `${working.files.length + working.moreFiles} changed file${working.files.length + working.moreFiles === 1 ? '' : 's'}` : null,
    unpushed > 0 ? `${unpushed} commit${unpushed === 1 ? '' : 's'} not pushed` : null,
    working.stashes.length > 0 ? `${working.stashes.length} stash${working.stashes.length === 1 ? '' : 'es'}` : null,
  ].filter((line): line is string => line !== null)
  ask(
    'Delete the working clone?',
    ['Every file of ', code(working.path), ' is deleted. GitHub keeps everything pushed.', cautions.length === 0 ? '' : el('span', { class: 'confirm-caution' }, icon('triangle-exclamation-point', { size: 12 }), ` Lost with it: ${cautions.join(', ')}.`)],
    [],
    'delete the clone',
    () => gitAction(state.repo.key, { op: 'remove' }),
    actor,
    true,
  )
}

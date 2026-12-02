/**
 * The actions' confirmations (SPECS §3.8): what will happen, in words, and
 * the one button that does it. Nothing is sent to GitHub before it is
 * pressed; the engine checks the action again, does it, and its answer is
 * said in a notice (src/ui/toast.ts). The cards change when the engine's
 * next poll says so, as they always do.
 */

import type { Action, ActionResult, MergeMethod, Pull, RepoState, Run, Workflow, WorkflowInput } from '../model'
import { STATE_WORDS } from '../engine/states'
import { el, link } from './dom'
import { icon } from './icons'
import { Modal } from './Modal'
import { ring } from './marks'

export interface Actor {
  act(action: Action): Promise<ActionResult>
  /** Say what happened. */
  say(result: ActionResult): void
}

const METHOD_WORDS: Record<MergeMethod, { label: string; hint: string }> = {
  merge: { label: 'merge commit', hint: 'Every commit kept, and a merge commit on top' },
  squash: { label: 'squash', hint: 'One commit on the base branch' },
  rebase: { label: 'rebase', hint: 'Its commits replayed on the base branch' },
}

/**
 * A dialog that asks once: its lead says what will happen, its fields what
 * the action needs, its button does it; the dialog waits for the answer, and
 * keeps a refusal in sight so it can be read.
 */
export function ask(title: string, lead: Array<Node | string>, fields: HTMLElement[], go: string, run: () => Action | null, actor: Actor, danger = false): void {
  void new Modal({
    title,
    variant: 'confirm',
    body: (close) => {
      const note = el('p', { class: 'confirm-note', attrs: { role: 'status' } })
      const button = el('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button', text: go })
      const cancel = el('button', { class: 'btn', type: 'button', text: 'cancel' })
      cancel.addEventListener('click', close)
      button.addEventListener('click', () => {
        const action = run()
        if (action === null) return
        button.setAttribute('disabled', '')
        note.textContent = 'Asking GitHub…'
        void actor.act(action).then((result) => {
          if (result.ok) {
            close()
            actor.say(result)
            return
          }
          button.removeAttribute('disabled')
          note.textContent = result.message
          note.classList.add('is-problem')
        })
      })
      return el('div', { class: 'confirm' }, el('p', { class: 'confirm-lead' }, ...lead), ...fields, note, el('div', { class: 'settings-actions' }, cancel, button))
    },
  })
}

const strong = (text: string): HTMLElement => el('strong', { text })

export function confirmRerun(state: RepoState, run: Run, actor: Actor): void {
  ask(
    'Re-run the failed jobs?',
    ['The jobs that failed in ', strong(`${run.name} #${run.number}`), ` on ${run.branch}, in ${state.repo.key}, run again; the ones that passed are kept. `, link(run.url, { text: 'The run on GitHub' }), '.'],
    [],
    're-run failed jobs',
    () => ({ kind: 'rerun-failed', repo: state.repo.key, run: run.id }),
    actor,
  )
}

export function confirmCancel(state: RepoState, run: Run, actor: Actor): void {
  ask(
    'Cancel this run?',
    [strong(`${run.name} #${run.number}`), ` on ${run.branch}, in ${state.repo.key}, stops: its jobs still running are cancelled. `, link(run.url, { text: 'The run on GitHub' }), '.'],
    [],
    'cancel the run',
    () => ({ kind: 'cancel-run', repo: state.repo.key, run: run.id }),
    actor,
    true,
  )
}

/** A field for one input, as its type asks: a box, a switch, a choice. */
function inputField(input: WorkflowInput): { node: HTMLElement; value(): string } {
  const label = el('span', { class: 'settings-label' }, input.name, input.required ? el('span', { class: 'confirm-required', text: ' (required)' }) : null)
  const hint = input.description === '' ? null : el('span', { class: 'hint', text: input.description })
  if (input.type === 'boolean') {
    const box = el('input', { type: 'checkbox', attrs: { 'aria-label': input.name } })
    box.checked = input.default === 'true'
    return { node: el('label', { class: 'settings-check' }, box, el('span', {}, input.name, hint === null ? '' : ` — ${input.description}`)), value: () => String(box.checked) }
  }
  if (input.type === 'choice' && input.options.length > 0) {
    const select = el('select', { class: 'cx-select', attrs: { 'aria-label': input.name } })
    for (const option of input.options) select.appendChild(el('option', { value: option, text: option }))
    if (input.options.includes(input.default)) select.value = input.default
    return { node: el('label', { class: 'settings-field' }, label, select, hint), value: () => select.value }
  }
  const box = el('input', { class: 'cx-input', type: input.type === 'number' ? 'number' : 'text', value: input.default, attrs: { 'aria-label': input.name, spellcheck: 'false' } })
  return { node: el('label', { class: 'settings-field' }, label, box, hint), value: () => box.value }
}

/** Start a manual workflow: what it asks for is read from its file first, then the branch and its inputs are asked. */
export function openDispatch(state: RepoState, workflow: Workflow, actor: Actor): void {
  void new Modal({
    title: `Run ${workflow.name}`,
    variant: 'confirm',
    body: (close) => {
      const lead = el('p', { class: 'confirm-lead' }, 'Starts ', strong(workflow.name), ` (${workflow.path}) in ${state.repo.key}, by hand, on the branch picked.`)
      const fields = el('div', { class: 'confirm-fields' }, el('p', { class: 'hint', text: `Reading what ${workflow.name} asks for…` }))
      const note = el('p', { class: 'confirm-note', attrs: { role: 'status' } })
      const button = el('button', { class: 'btn btn-primary', type: 'button', text: 'run workflow', attrs: { disabled: '' } })
      const cancel = el('button', { class: 'btn', type: 'button', text: 'cancel' })
      cancel.addEventListener('click', close)
      const branch = el('select', { class: 'cx-select', attrs: { 'aria-label': 'Branch' } })
      const names = [state.repo.defaultBranch, ...state.branches.map((each) => each.name).filter((name) => name !== state.repo.defaultBranch)]
      for (const name of names) branch.appendChild(el('option', { value: name, text: name === state.repo.defaultBranch ? `${name} (default)` : name }))
      let read: Array<{ input: WorkflowInput; node: HTMLElement; value(): string }> = []
      void actor.act({ kind: 'workflow-inputs', repo: state.repo.key, workflow: workflow.id }).then((answer) => {
        if (!answer.ok) {
          fields.replaceChildren(el('p', { class: 'confirm-note is-problem', text: answer.message }))
          return
        }
        read = (answer.inputs ?? []).map((input) => ({ input, ...inputField(input) }))
        fields.replaceChildren(el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: 'branch' }), branch), ...read.map((each) => each.node))
        button.removeAttribute('disabled')
      })
      button.addEventListener('click', () => {
        const missing = read.find((each) => each.input.required && each.value().trim() === '')
        if (missing !== undefined) {
          note.textContent = `${missing.input.name} is required.`
          note.classList.add('is-problem')
          return
        }
        button.setAttribute('disabled', '')
        note.classList.remove('is-problem')
        note.textContent = 'Asking GitHub…'
        const inputs = Object.fromEntries(read.map((each) => [each.input.name, each.value()]))
        void actor.act({ kind: 'dispatch', repo: state.repo.key, workflow: workflow.id, ref: branch.value, inputs }).then((result) => {
          if (result.ok) {
            close()
            actor.say(result)
            return
          }
          button.removeAttribute('disabled')
          note.textContent = result.message
          note.classList.add('is-problem')
        })
      })
      return el('div', { class: 'confirm' }, lead, fields, note, el('div', { class: 'settings-actions' }, cancel, button))
    },
  })
}

export function confirmApprove(state: RepoState, pull: Pull, actor: Actor): void {
  const comment = el('textarea', { class: 'cx-textarea', attrs: { rows: '3', 'aria-label': 'A comment, if you want one' } })
  ask(
    `Approve #${pull.number}?`,
    ['Your review of ', strong(pull.title), ` (${state.repo.key}#${pull.number}, by ${pull.author.name}) says `, strong('approved'), '. ', link(`${pull.url}/files`, { text: 'Its changes on GitHub' }), '.'],
    [el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: 'comment' }), comment, el('span', { class: 'hint', text: 'Optional: said with the approval.' }))],
    'approve',
    () => ({ kind: 'approve', repo: state.repo.key, pull: pull.number, body: comment.value }),
    actor,
  )
}

export function confirmMerge(state: RepoState, pull: Pull, actor: Actor): void {
  const methods = state.info?.mergeMethods ?? ['merge', 'squash', 'rebase']
  const preferred: MergeMethod = methods.includes('squash') ? 'squash' : (methods[0] ?? 'merge')
  const choices = el('div', { class: 'confirm-methods', attrs: { role: 'radiogroup', 'aria-label': 'How to merge' } })
  for (const method of methods) {
    const radio = el('input', { type: 'radio', value: method, attrs: { name: 'merge-method' } })
    radio.checked = method === preferred
    choices.appendChild(el('label', { class: 'settings-check' }, radio, el('span', {}, strong(METHOD_WORDS[method].label), ` — ${METHOD_WORDS[method].hint}`)))
  }
  // What a reader should know before merging, in words: never a colour alone.
  const cautions: string[] = []
  if (pull.checks === 'failed') cautions.push('its checks failed')
  else if (pull.checks === 'running' || pull.checks === 'queued') cautions.push('its checks are still running')
  if (pull.review === 'changes') cautions.push('a reviewer asked for changes')
  else if (pull.review !== 'approved') cautions.push('nobody approved it yet')
  ask(
    `Merge #${pull.number}?`,
    [
      strong(pull.title),
      ` (${state.repo.key}#${pull.number}) goes into ${pull.base}. `,
      el('span', { class: 'confirm-checks' }, ring(pull.checks), ` checks ${STATE_WORDS[pull.checks]}`),
      cautions.length === 0 ? '' : el('span', { class: 'confirm-caution' }, icon('triangle-exclamation-point', { size: 12 }), ` Note: ${cautions.join(', and ')}.`),
    ],
    [choices],
    'merge',
    () => {
      const picked = choices.querySelector<HTMLInputElement>('input:checked')?.value as MergeMethod | undefined
      return picked === undefined ? null : { kind: 'merge', repo: state.repo.key, pull: pull.number, method: picked }
    },
    actor,
    cautions.length > 0,
  )
}

export function confirmMarkAllRead(count: number, actor: Actor): void {
  ask('Mark every notification read?', [`Your ${count} unread notification${count === 1 ? '' : 's'}, and any older ones, are marked read on GitHub. They leave the inbox; GitHub has no way to mark them unread again.`], [], 'mark all read', () => ({ kind: 'mark-all-read' }), actor)
}


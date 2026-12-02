/**
 * The settings: the configuration file, from the app (SPECS §3.4).
 *
 * Which owners are tracked, which repositories are added or left out by name,
 * how many have their webhooks forwarded, the default rule for what is on the
 * board and the branches its histories leave out — the same lines as
 * `~/.config/ght/config.yml`, which the engine writes when they are saved. A
 * list is one entry per line, as a person would type it; the engine checks
 * every entry again, whatever this dialog checked.
 */

import type { ConfigPatch, Snapshot } from '../model'
import { MAX_HOOKS } from '../engine/hooks'
import { el } from './dom'
import { Modal } from './Modal'

function lines(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

export function openSettings(snapshot: Snapshot, save: (patch: ConfigPatch) => void, chooseFolder: (() => Promise<string | null>) | null = null): void {
  const demo = snapshot.status.source === 'demo'
  const clones = snapshot.status.clones
  const folder = el('input', { class: 'cx-input settings-folder', type: 'text', value: clones.folder ?? '', placeholder: '~/Code/ght', attrs: { spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Folder for working clones', ...(clones.able ? {} : { disabled: '' }) } })
  const choose = chooseFolder === null || !clones.able ? null : el('button', { class: 'btn btn-small', type: 'button', text: 'choose…', title: 'Choose the folder in the system’s dialog' })
  choose?.addEventListener('click', () => {
    void chooseFolder?.().then((path) => {
      if (path !== null) folder.value = path
    })
  })
  const owners = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '3', spellcheck: 'false', 'aria-label': 'Owners' }, value: snapshot.status.owners.join('\n') })
  const include = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '3', spellcheck: 'false', 'aria-label': 'Included repositories' }, value: snapshot.status.include.join('\n') })
  const exclude = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '3', spellcheck: 'false', 'aria-label': 'Excluded repositories' }, value: snapshot.status.exclude.join('\n') })
  const forwarded = el('input', { class: 'cx-input settings-months', type: 'number', value: String(snapshot.status.hooks.limit), attrs: { min: '0', max: String(MAX_HOOKS), step: '1', 'aria-label': 'Repositories whose webhooks are forwarded' } })
  const months = el('input', { class: 'cx-input settings-months', type: 'number', value: String(snapshot.layout.idleMonths), attrs: { min: '0', max: '120', step: '1', 'aria-label': 'Months' } })
  const masked = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '4', spellcheck: 'false', 'aria-label': 'Branches left out of the history' }, value: snapshot.layout.maskedBranches.join('\n') })
  const bots = el('input', { type: 'checkbox', attrs: { 'aria-label': 'And the branches a bot made' } })
  bots.checked = snapshot.layout.maskBotBranches
  const field = (label: string, hint: string, control: HTMLElement): HTMLElement => el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: label }), control, el('span', { class: 'hint', text: hint }))

  const modal = new Modal({
    title: 'Settings',
    variant: 'settings',
    body: (close) => {
      const saveButton = el('button', { class: 'btn btn-primary', type: 'button', text: 'save' })
      saveButton.addEventListener('click', () => {
        const idle = Number(months.value)
        const hooks = Number(forwarded.value)
        save({
          ...(demo ? {} : { owners: lines(owners.value), include: lines(include.value), exclude: lines(exclude.value), webhooks: Number.isInteger(hooks) && hooks >= 0 && hooks <= MAX_HOOKS ? hooks : snapshot.status.hooks.limit }),
          ...(clones.able && folder.value.trim() !== (clones.folder ?? '') ? { clones: folder.value.trim() } : {}),
          layout: {
            ...snapshot.layout,
            idleMonths: Number.isInteger(idle) && idle >= 0 && idle <= 120 ? idle : snapshot.layout.idleMonths,
            maskedBranches: lines(masked.value),
            maskBotBranches: bots.checked,
          },
        })
        close()
      })
      const cancel = el('button', { class: 'btn', type: 'button', text: 'cancel' })
      cancel.addEventListener('click', close)
      if (demo) for (const control of [owners, include, exclude, forwarded]) control.setAttribute('disabled', '')
      return el(
        'div',
        { class: 'settings' },
        demo
          ? el('p', { class: 'hint settings-note', text: 'The demo tracks a fixed set of repositories; the board’s rules — the months, the hidden branches — are kept, in this browser.' })
          : el('p', { class: 'hint settings-note', text: `Saved to ${snapshot.status.configPath || 'the configuration file'}.` }),
        field('owners', 'Every repository you can see of each, one login per line.', owners),
        field('include', 'More repositories, as owner/name, from owners not tracked whole.', include),
        field('exclude', 'Repositories left out, as owner/name.', exclude),
        field(
          'instant updates',
          'Of the repositories you administer, how many have their events forwarded as they happen, the most recently active first: through gh webhook forward (gh extension install cli/gh-webhook), which puts a webhook on each while ght runs. 0 for none.',
          el('span', { class: 'settings-unit' }, forwarded, 'repositories'),
        ),
        field('on the board', 'A repository nobody placed is on the board if it moved within this many months; 0 for always.', el('span', { class: 'settings-unit' }, months, 'months')),
        field('hidden branches', 'Branches the history leaves out until shown, one pattern per line: * stands for anything. A click on a branch in Tree overrides it.', masked),
        el('label', { class: 'settings-check' }, bots, el('span', { text: 'and every branch whose newest commit a bot made' })),
        field(
          'working clones',
          clones.able
            ? 'Where the full-window Tree makes a working clone of a repository, as owner/name inside it: a full path, or one under ~. Empty for none.'
            : (clones.absent ?? 'This page keeps no working clones.'),
          el('span', { class: 'settings-unit settings-folder-row' }, folder, choose),
        ),
        el('div', { class: 'settings-actions' }, cancel, saveButton),
      )
    },
  })
  void modal
}

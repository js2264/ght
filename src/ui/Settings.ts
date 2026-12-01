/**
 * The settings: the configuration file, from the app (SPECS §3.4).
 *
 * Which owners are tracked, which repositories are added or left out by name,
 * and the default rule for what is on the board — the same lines as
 * `~/.config/ght/config.yml`, which the engine writes when they are saved. A
 * list is one entry per line, as a person would type it; the engine checks
 * every entry again, whatever this dialog checked.
 */

import type { ConfigPatch, Snapshot } from '../model'
import { el } from './dom'
import { Modal } from './Modal'

function lines(text: string): string[] {
  return text
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

export function openSettings(snapshot: Snapshot, save: (patch: ConfigPatch) => void): void {
  const demo = snapshot.status.source === 'demo'
  const owners = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '3', spellcheck: 'false', 'aria-label': 'Owners' }, value: snapshot.status.owners.join('\n') })
  const include = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '3', spellcheck: 'false', 'aria-label': 'Included repositories' }, value: snapshot.status.include.join('\n') })
  const exclude = el('textarea', { class: 'cx-textarea settings-list', attrs: { rows: '3', spellcheck: 'false', 'aria-label': 'Excluded repositories' }, value: snapshot.status.exclude.join('\n') })
  const months = el('input', { class: 'cx-input settings-months', type: 'number', value: String(snapshot.layout.idleMonths), attrs: { min: '0', max: '120', step: '1', 'aria-label': 'Months' } })
  const field = (label: string, hint: string, control: HTMLElement): HTMLElement => el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: label }), control, el('span', { class: 'hint', text: hint }))

  const modal = new Modal({
    title: 'Settings',
    variant: 'settings',
    body: (close) => {
      const saveButton = el('button', { class: 'btn btn-primary', type: 'button', text: 'save' })
      saveButton.addEventListener('click', () => {
        const idle = Number(months.value)
        save({
          ...(demo ? {} : { owners: lines(owners.value), include: lines(include.value), exclude: lines(exclude.value) }),
          layout: { ...snapshot.layout, idleMonths: Number.isInteger(idle) && idle >= 0 && idle <= 120 ? idle : snapshot.layout.idleMonths },
        })
        close()
      })
      const cancel = el('button', { class: 'btn', type: 'button', text: 'cancel' })
      cancel.addEventListener('click', close)
      if (demo) for (const control of [owners, include, exclude]) control.setAttribute('disabled', '')
      return el(
        'div',
        { class: 'settings' },
        demo
          ? el('p', { class: 'hint settings-note', text: 'The demo tracks a fixed set of repositories; only the board’s rule is kept, in this browser.' })
          : el('p', { class: 'hint settings-note', text: `Saved to ${snapshot.status.configPath || 'the configuration file'}.` }),
        field('owners', 'Every repository you can see of each, one login per line.', owners),
        field('include', 'More repositories, as owner/name, from owners not tracked whole.', include),
        field('exclude', 'Repositories left out, as owner/name.', exclude),
        field('on the board', 'A repository nobody placed is on the board if it moved within this many months; 0 for always.', el('span', { class: 'settings-unit' }, months, 'months')),
        el('div', { class: 'settings-actions' }, cancel, saveButton),
      )
    },
  })
  void modal
}

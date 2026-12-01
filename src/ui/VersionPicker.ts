/**
 * About → *Run build*: every published build of the site, and the way to it
 * (chromosomix's `ui/VersionPicker.ts`).
 *
 * Picking one is a navigation, not a swap — two builds are two documents — and
 * the query and the hash come along, so the view in the address bar survives
 * the move. Pull request previews are listed after the builds, in a group of
 * their own: a preview is somebody's work in progress, and a reader should not
 * have to tell it apart from a release by its label.
 *
 * An archived build or a preview also says so in a bar across the foot of the
 * window, with one button back to the newest ({@link mountPinnedNotice}).
 */

import { COMMIT, TARGET } from '../version'
import { PINNED_COMMIT, PINNED_PULL, SITE_BASE, fetchVersions, pullLabel, pullPath, versionLabel, versionPath, type Versions } from '../versions'
import { button, el, link } from './dom'

const DISMISSED = 'ght:pinned-notice-dismissed'

function goTo(path: string): void {
  window.location.assign(`${path}${window.location.search}${window.location.hash}`)
}

/** The picker's rows, or `null` off the site. Fills itself in once the list has been read. */
export function versionPicker(): HTMLElement | null {
  if (TARGET !== 'web') return null
  const row = el('div', { class: 'version-picker' }, el('p', { class: 'version-note', text: 'Looking for other published builds…' }))
  void fetchVersions().then((versions) => {
    if (versions !== null) {
      row.replaceChildren(...picker(versions))
      return
    }
    if (PINNED_COMMIT === null && PINNED_PULL === null) {
      row.replaceChildren(el('p', { class: 'version-note', text: 'This copy has no list of other builds beside it.' }))
      return
    }
    row.replaceChildren(
      el('p', {
        class: 'version-note',
        text: PINNED_PULL !== null ? `This is the preview of pull request #${PINNED_PULL}, and the list of published builds could not be read.` : `This build is pinned to commit ${PINNED_COMMIT}, and the list of published builds could not be read.`,
      }),
      button('newest build', () => goTo(SITE_BASE), { class: 'btn btn-small' }),
    )
  })
  return row
}

function picker(versions: Versions): HTMLElement[] {
  const current = PINNED_COMMIT ?? COMMIT
  const running = versions.entries.find((entry) => entry.commit === current)
  const preview = PINNED_PULL === null ? undefined : versions.pulls.find((entry) => entry.number === PINNED_PULL && entry.commit === COMMIT)
  const known = running !== undefined || preview !== undefined
  const select = el('select', { class: 'cx-select version-select', attrs: { 'aria-label': 'Which build of ght to run' } })
  if (!known) {
    const unknown = el('option', { value: '', text: PINNED_PULL !== null ? `this preview of PR #${PINNED_PULL}${COMMIT === '' ? '' : ` · ${COMMIT}`}` : COMMIT === '' ? 'this build' : `this build · ${COMMIT}` })
    unknown.disabled = true
    select.appendChild(unknown)
  }
  for (const entry of versions.entries) {
    const option = el('option', { value: entry.commit, text: versionLabel(entry, entry.commit === versions.latest) })
    if (entry.subject !== '') option.title = entry.subject
    select.appendChild(option)
  }
  if (versions.pulls.length > 0) {
    const group = el('optgroup', { attrs: { label: 'Pull request previews' } })
    for (const entry of versions.pulls) {
      const option = el('option', { value: `pr:${entry.number}`, text: pullLabel(entry) })
      option.title = [entry.branch, entry.date.slice(0, 10)].filter((part) => part !== '').join(' · ')
      group.appendChild(option)
    }
    select.appendChild(group)
  }
  select.value = preview !== undefined ? `pr:${preview.number}` : known ? current : ''
  select.addEventListener('change', () => {
    const value = select.value
    if (value.startsWith('pr:')) {
      const number = Number(value.slice(3))
      if (number !== PINNED_PULL) goTo(pullPath(SITE_BASE, number))
      return
    }
    if (value === '' || value === current) return
    goTo(value === versions.latest ? SITE_BASE : versionPath(SITE_BASE, value))
  })

  const rows: HTMLElement[] = [
    el('div', { class: 'version-row' }, el('span', { text: 'Run build' }), select),
    el('p', { class: 'version-note', text: 'Switching reloads ght from that build; the address bar’s view comes with you.' }),
  ]
  if (preview !== undefined) {
    rows.push(
      el('p', {
        class: 'version-note',
        text: `This is the preview of pull request #${preview.number}${preview.branch === '' ? '' : ` (${preview.branch})`}, built from ${preview.commit}. It is replaced on every push to the pull request and removed when it closes, so it is not an address to cite.`,
      }),
    )
  }
  if (running !== undefined && running.tag !== '') {
    const href = new URL(versionPath(SITE_BASE, running.tag), window.location.href).href
    rows.push(el('p', { class: 'version-note' }, `This build is release ${running.tag}, so it also answers, permanently, at `, link(href, { text: href }), '.'))
  }
  return rows
}

/** The bar across the foot of an archived build or a preview, saying which one is running. */
export function mountPinnedNotice(): void {
  if (TARGET !== 'web' || (PINNED_COMMIT === null && PINNED_PULL === null)) return
  try {
    if (window.sessionStorage.getItem(DISMISSED) !== null) return
  } catch {
    /* show it */
  }
  const what = el('span', { text: PINNED_PULL !== null ? `You are running the preview of pull request #${PINNED_PULL}.` : `You are running the build from commit ${PINNED_COMMIT}.` })
  const close = el('button', { class: 'btn btn-quiet pinned-close', type: 'button', text: '×', title: 'Hide this until this tab is opened again' })
  const bar = el('div', { class: 'pinned-bar', attrs: { role: 'status' } }, what, button('newest build', () => goTo(SITE_BASE), { class: 'btn btn-small' }), close)
  close.addEventListener('click', () => {
    try {
      window.sessionStorage.setItem(DISMISSED, '1')
    } catch {
      /* hidden for this page */
    }
    bar.remove()
  })
  document.body.appendChild(bar)
  void fetchVersions().then((versions) => {
    if (PINNED_PULL !== null) {
      const pull = versions?.pulls.find((candidate) => candidate.number === PINNED_PULL)
      if (pull !== undefined) what.textContent = `You are running the preview of pull request #${PINNED_PULL}${pull.branch === '' ? '' : ` (${pull.branch})`}, built from ${pull.commit}.`
      return
    }
    const entry = versions?.entries.find((candidate) => candidate.commit === PINNED_COMMIT)
    if (entry !== undefined && entry.date !== '') what.textContent = `You are running the build from ${entry.date.slice(0, 10)} (commit ${PINNED_COMMIT}).`
  })
}

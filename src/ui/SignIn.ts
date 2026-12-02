/**
 * Signing the site in with a token (SPECS §2.3): what it does, where the token
 * is kept and who else can read it there, and the one field. Checked with
 * GitHub before it is kept; then the page opens again, signed in.
 */

import { forgetToken, signIn } from '../app/web'
import { el, link } from './dom'
import { Modal } from './Modal'

/** A classic token with the scopes gh asks for, its name filled in. */
export const NEW_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=ght%20on%20the%20web'

export function openSignIn(reload: () => void = () => window.location.reload()): void {
  void new Modal({
    title: 'Sign in with a token',
    variant: 'confirm',
    body: (close) => {
      const field = el('input', { class: 'cx-input', type: 'password', placeholder: 'ghp_… or github_pat_…', attrs: { 'aria-label': 'Your GitHub token', autocomplete: 'off', spellcheck: 'false' } })
      const note = el('p', { class: 'confirm-note', attrs: { role: 'status' } })
      const go = el('button', { class: 'btn btn-primary', type: 'button', text: 'sign in' })
      const cancel = el('button', { class: 'btn', type: 'button', text: 'cancel' })
      cancel.addEventListener('click', close)
      const submit = (): void => {
        go.setAttribute('disabled', '')
        note.classList.remove('is-problem')
        note.textContent = 'Asking GitHub whom it signs in as…'
        void signIn(field.value).then((answer) => {
          if (answer.ok) {
            note.textContent = `Signed in as ${answer.login}.`
            close()
            reload()
            return
          }
          go.removeAttribute('disabled')
          note.textContent = answer.message
          note.classList.add('is-problem')
        })
      }
      go.addEventListener('click', submit)
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') submit()
      })
      return el(
        'div',
        { class: 'confirm' },
        el('p', { class: 'confirm-lead' }, 'This page reads your repositories with a token you give it, from this tab, as the desktop app does with gh’s — your board, your inbox, the actions.'),
        el('label', { class: 'settings-field' }, el('span', { class: 'settings-label', text: 'token' }), field, el('span', { class: 'hint' }, link(NEW_TOKEN_URL, { text: 'Make a classic one' }), ' with repo, read:org and workflow, as gh has. A fine-grained one works too, but GitHub shows notifications only to a classic one.')),
        el('p', { class: 'hint sign-warning', text: `Kept in this browser, so the site opens signed in. Every page of ${window.location.origin} can read what is kept there — your other GitHub Pages sites, this site's previews — so give it no more than it needs; sign out in About to forget it.` }),
        el('p', { class: 'hint', text: 'What a tab cannot do: forward webhooks (that takes gh), clone histories (Tree reads them through GitHub instead), read Bioconductor (it does not let a browser).' }),
        note,
        el('div', { class: 'settings-actions' }, cancel, go),
      )
    },
  })
}

/** Forget the token, the board and the lists kept with it, and open the demo again. */
export function signOut(reload: () => void = () => window.location.reload()): void {
  forgetToken()
  reload()
}

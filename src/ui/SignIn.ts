/**
 * The site's sign-in (SPECS §2.3): with no token kept in this browser, the
 * page is this and nothing else — the mark, one field, a link to make a
 * token. A token pasted is sent at once, one typed on Enter; GitHub is asked
 * whose it is (`/user`) before it is kept, and the page opens again, signed
 * in. Nothing of GitHub's and nothing made up is drawn before that.
 */

import { forgetToken, looksLikeToken, signIn } from '../app/web'
import { el, link } from './dom'
import { icon } from './icons'
import { mark } from './mark'

/** A classic token with the scopes gh asks for, its name filled in. */
export const NEW_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=ght%20on%20the%20web'

const KEPT = 'Kept in this browser.'

export function signInPage(reload: () => void = () => window.location.reload()): HTMLElement {
  const field = el('input', {
    class: 'gate-input',
    type: 'password',
    placeholder: 'GitHub token',
    attrs: { 'aria-label': 'GitHub token', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' },
  })
  const go = el('button', { class: 'gate-go', type: 'submit', title: 'Sign in', attrs: { 'aria-label': 'Sign in' } }, icon('arrow-right', { size: 16 }))
  const note = el('p', { class: 'gate-note', text: KEPT, attrs: { role: 'status', 'aria-live': 'polite' } })
  const form = el(
    'form',
    { class: 'gate-card', attrs: { novalidate: '', 'aria-label': 'Sign in to ght' } },
    el('span', { class: 'gate-mark', attrs: { 'aria-hidden': 'true' } }, mark()),
    el('h1', { class: 'gate-title', text: 'ght' }),
    el('div', { class: 'gate-field' }, field, go),
    note,
    link(NEW_TOKEN_URL, { class: 'gate-new' }, 'Create a token', icon('arrow-up-right', { size: 12 })),
  )
  const page = el('main', { class: 'gate' }, form)

  let busy = false
  const say = (text: string, state: 'idle' | 'busy' | 'problem' | 'ok'): void => {
    note.textContent = text
    note.dataset['state'] = state
    form.dataset['state'] = state
  }
  const submit = (): void => {
    if (busy) return
    if (field.value.trim() === '') {
      field.focus()
      return
    }
    busy = true
    field.readOnly = true
    go.disabled = true
    say('Asking GitHub…', 'busy')
    void signIn(field.value).then((answer) => {
      busy = false
      field.readOnly = false
      go.disabled = false
      if (answer.ok) {
        say(`Signed in as ${answer.login}.`, 'ok')
        reload()
        return
      }
      say(answer.message, 'problem')
      // Drawn again, so that the shake plays at every refusal.
      form.classList.remove('is-refused')
      void form.offsetWidth
      form.classList.add('is-refused')
      field.focus()
      field.select()
    })
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    submit()
  })
  // A token pasted whole goes at once; anything typed waits for Enter.
  field.addEventListener('input', (event) => {
    if (form.dataset['state'] === 'problem') say(KEPT, 'idle')
    if ((event as InputEvent).inputType === 'insertFromPaste' && looksLikeToken(field.value)) submit()
  })
  form.addEventListener('animationend', () => form.classList.remove('is-refused'))
  requestAnimationFrame(() => field.focus())
  return page
}

/** Forget the token, the board and the lists kept with it: the sign-in again. */
export function signOut(reload: () => void = () => window.location.reload()): void {
  forgetToken()
  reload()
}

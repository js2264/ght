/**
 * The site signed in with a token (SPECS §2.3): what the reader gave it, kept
 * in this browser, and the engine it runs in the page.
 *
 * GitHub Pages runs no process that could hold a token, so the page holds
 * it: the reader pastes a token, it is checked against GitHub, kept in this
 * browser's storage — every page of this origin can read it, which the
 * sign-in says — and the same engine the desktop app runs in its main process
 * runs here, in the tab, with the browser's `fetch`. What a tab cannot do, it
 * says it cannot: run gh to forward webhooks, clone with git (the history is
 * read through GitHub's API instead), read Bioconductor (which does not let a
 * browser). The configuration is kept beside the token, as the board's
 * arrangement; signing out forgets all three.
 */

import type { Layout } from '../model'
import { GitHub, GitHubError, unbound } from '../engine/github'
import { GitHubEngine, type Config } from '../engine/sync'
import { GraphQLHistory } from '../engine/remote-history'
import { Registries } from '../engine/registries'
import { normalizeLayout } from '../layout'
import { readPref, writePref } from '../ui/dom'

const TOKEN = 'ght:web:token'
const CONFIG = 'ght:web:config'
const LAYOUT = 'ght:web:layout'

/** A token as GitHub writes them, and nothing that could carry anything else. */
const TOKEN_SHAPE = /^[A-Za-z0-9_]{20,255}$/

/** Whether a pasted text is shaped like a token, once trimmed: the sign-in sends it at once. */
export function looksLikeToken(text: string): boolean {
  return TOKEN_SHAPE.test(text.trim())
}

export function storedToken(): string | null {
  const token = readPref(TOKEN)
  return token !== null && TOKEN_SHAPE.test(token) ? token : null
}

export function forgetToken(): void {
  writePref(TOKEN, null)
  writePref(CONFIG, null)
  writePref(LAYOUT, null)
}

/**
 * Check a pasted token with GitHub and keep it: the login it signs in as, or
 * why it was refused, in a sentence.
 */
export async function signIn(pasted: string, fetcher?: typeof fetch): Promise<{ ok: true; login: string } | { ok: false; message: string }> {
  const token = pasted.trim()
  if (!TOKEN_SHAPE.test(token)) return { ok: false, message: 'That is not a GitHub token.' }
  try {
    const answer = await new GitHub({ token, browser: true, ...(fetcher === undefined ? {} : { fetch: fetcher }) }).get<{ login?: unknown }>('/user')
    const login = typeof answer.data.login === 'string' ? answer.data.login : ''
    if (login === '') return { ok: false, message: 'GitHub did not say whose token this is.' }
    writePref(TOKEN, token)
    return { ok: true, login }
  } catch (error) {
    if (error instanceof GitHubError && error.isAuth) return { ok: false, message: 'GitHub refused this token.' }
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

function storedConfig(): Config {
  try {
    const raw = JSON.parse(readPref(CONFIG) ?? '{}') as Partial<Record<keyof Config, unknown>>
    const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
    return { owners: strings(raw.owners), include: strings(raw.include), exclude: strings(raw.exclude), webhooks: 0 }
  } catch {
    return { owners: [], include: [], exclude: [], webhooks: 0 }
  }
}

function storedLayout(): Layout {
  try {
    return normalizeLayout(JSON.parse(readPref(LAYOUT) ?? '{}'))
  } catch {
    return normalizeLayout({})
  }
}

/** The engine, in this tab, with the token kept here. */
export function browserEngine(token: string): GitHubEngine {
  const fetcher = unbound()
  const engine = new GitHubEngine({
    token,
    browser: true,
    config: storedConfig(),
    layout: storedLayout(),
    configPath: 'this browser',
    fetch: fetcher,
    history: new GraphQLHistory(new GitHub({ token, browser: true, fetch: fetcher })),
    registries: new Registries({ fetch: fetcher, browser: true }),
    hooksAbsent: 'A browser tab cannot run gh, which forwards webhooks: the desktop app and ght serve can.',
    workingAbsent: 'A browser tab cannot run git: working clones are the desktop app’s and ght serve’s.',
    persist: (config, layout) => {
      writePref(CONFIG, JSON.stringify({ owners: config.owners, include: config.include, exclude: config.exclude }))
      writePref(LAYOUT, JSON.stringify(layout))
    },
  })
  return engine
}

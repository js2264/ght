/**
 * The token ght reads GitHub with: the one `gh` already holds (SPECS §3.1).
 *
 * ght never asks for a token of its own and never writes one down. It asks
 * `gh auth token`, which answers from wherever `gh` keeps it — the macOS
 * keychain, by default — each time ght starts.
 *
 * Finding `gh` is the part that is easy to get wrong: an app opened from the
 * Dock does not inherit the PATH a terminal has, so `/opt/homebrew/bin` (where
 * Homebrew puts `gh` on Apple silicon) is not on it. So the usual places are
 * tried by name, then a login shell is asked where `gh` is, as a terminal
 * would find it.
 *
 * `GHT_TOKEN`, then `GH_TOKEN` and `GITHUB_TOKEN` (which `gh` itself honours),
 * win over all of it, for a machine without `gh`.
 */

import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export interface TokenAnswer {
  token: string | null
  /** Where it came from, or why there is none, in a sentence for the status bar. */
  source: string
}

function run(file: string, args: string[], timeout = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, env: process.env }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolve(String(stdout).trim())
    })
  })
}

export async function executable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Where a command-line tool is, or `null`: on the PATH, then where Homebrew
 * and the usual installers put it, then where a login shell finds it. `skip`
 * leaves out a path that must not be run, such as macOS's stand-in for git
 * that asks to install the developer tools.
 */
export async function findTool(name: string, skip: (path: string) => boolean = () => false): Promise<string | null> {
  const home = homedir()
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/snap/bin',
    join(home, '.local', 'bin'),
    join(home, 'bin'),
  ].filter((dir) => dir !== '')
  for (const dir of [...new Set(dirs)]) {
    const candidate = join(dir, process.platform === 'win32' ? `${name}.exe` : name)
    if (!skip(candidate) && (await executable(candidate))) return candidate
  }
  // A login shell knows the PATH a terminal has.
  const shell = process.env.SHELL ?? (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh')
  try {
    const found = (await run(shell, ['-lc', `command -v ${name}`], 5000)).split('\n').pop()?.trim() ?? ''
    if (found !== '' && !skip(found) && (await executable(found))) return found
  } catch {
    /* no shell, or no such tool on its PATH either */
  }
  return null
}

/** Where `gh` is, or `null`. */
export function findGh(): Promise<string | null> {
  return findTool('gh')
}

export async function readToken(): Promise<TokenAnswer> {
  for (const name of ['GHT_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) {
    const value = process.env[name]
    if (value !== undefined && value.trim() !== '') return { token: value.trim(), source: `the ${name} environment variable` }
  }
  const gh = await findGh()
  if (gh === null) {
    return { token: null, source: 'gh is not installed, or not where ght can find it: install it (brew install gh), run gh auth login, and open ght again.' }
  }
  try {
    const token = await run(gh, ['auth', 'token'])
    if (token === '') return { token: null, source: 'gh has no token: run gh auth login, and open ght again.' }
    return { token, source: `gh (${gh})` }
  } catch {
    return { token: null, source: 'gh is not signed in: run gh auth login, and open ght again.' }
  }
}

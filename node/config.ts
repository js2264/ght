/**
 * `~/.config/ght/config.yml`: which repositories ght tracks (SPECS §3.4).
 *
 * A file a person can read and edit, and keep with their dotfiles, rather than
 * a store only the app can see:
 *
 *     # The owners whose repositories ght tracks.
 *     owners:
 *       - js2264
 *       - koszullab
 *     # More repositories, from owners not tracked whole.
 *     include:
 *       - Bioconductor/Contributions
 *     # Repositories to leave out.
 *     exclude:
 *       - js2264/old-thing
 *
 * Written once, with only your own login, the first time ght runs without one.
 * `XDG_CONFIG_HOME` moves it; `GHT_CONFIG` names the file itself. Step 2 adds
 * the board's arrangement and the metarepos to the same file (SPECS §11).
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parse } from 'yaml'
import type { Config } from '../src/engine/sync'
import { parseRepoKey } from '../src/engine/sync'

export function configPath(): string {
  if (process.env.GHT_CONFIG !== undefined && process.env.GHT_CONFIG !== '') return process.env.GHT_CONFIG
  const base = process.env.XDG_CONFIG_HOME !== undefined && process.env.XDG_CONFIG_HOME !== '' ? process.env.XDG_CONFIG_HOME : join(homedir(), '.config')
  return join(base, 'ght', 'config.yml')
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
}

/** Read a configuration's text, keeping what is well formed and dropping the rest. */
export function parseConfig(text: string): Config {
  let raw: unknown
  try {
    raw = parse(text)
  } catch {
    raw = null
  }
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const keys = (value: unknown): string[] => names(value).map(parseRepoKey).filter((key): key is string => key !== null)
  return {
    owners: names(record['owners']).filter((owner) => /^[A-Za-z0-9-]+$/.test(owner)),
    include: keys(record['include']),
    exclude: keys(record['exclude']),
  }
}

export function configText(config: Config): string {
  const list = (items: string[]): string => (items.length === 0 ? ' []' : `\n${items.map((item) => `  - ${item}`).join('\n')}`)
  return [
    '# ght: which repositories to track. Read when ght starts.',
    '#',
    '# The owners whose repositories ght tracks, every repository you can see of',
    '# each: your own login, and the organisations you maintain repositories in.',
    `owners:${list(config.owners)}`,
    '',
    '# More repositories, by owner/name, from owners not tracked whole.',
    `include:${list(config.include)}`,
    '',
    '# Repositories to leave out, by owner/name.',
    `exclude:${list(config.exclude)}`,
    '',
  ].join('\n')
}

/** The configuration, written first with `defaults` when there is none. */
export async function loadConfig(defaults: () => Config): Promise<{ config: Config; path: string; created: boolean }> {
  const path = configPath()
  try {
    return { config: parseConfig(await readFile(path, 'utf8')), path, created: false }
  } catch {
    const config = defaults()
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, configText(config), { flag: 'wx' })
      return { config, path, created: true }
    } catch {
      return { config, path, created: false }
    }
  }
}

/** Owners named on the command line or in `GHT_OWNERS`, which win over the file for that run. */
export function ownersOverride(argv: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--owner' && argv[i + 1] !== undefined) out.push(argv[i + 1] as string)
  }
  for (const owner of (process.env.GHT_OWNERS ?? '').split(',')) if (owner.trim() !== '') out.push(owner.trim())
  return out
}
